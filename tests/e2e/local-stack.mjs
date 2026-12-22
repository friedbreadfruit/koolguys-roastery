// A local copy of the Supabase parts that the app uses: PostgREST + the real Edge Function in Deno
// + a small gateway with a fake login. No live data is read or changed.
// Needs: local Postgres, KG_POSTGREST=/path/to/postgrest, KG_DENO=/path/to/deno.
import { createServer, request } from 'node:http';
import { createHmac } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { buildDatabase, connect, newStaff, DB } from '../helpers.mjs';

const SECRET = 'local-test-secret-local-test-secret-1234';
const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const jwt = (claims) => {
  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ aud: 'authenticated', exp: 4000000000, ...claims })}`;
  return `${head}.${createHmac('sha256', SECRET).update(head).digest('base64url')}`;
};
const pipe = (req, res, port, url, headers) => {
  const r = request({ port, host: '127.0.0.1', method: req.method, path: url, headers }, (x) => {
    res.writeHead(x.statusCode, { ...x.headers, 'access-control-allow-origin': '*', 'access-control-expose-headers': '*' }); x.pipe(res);
  });
  r.on('error', () => { res.writeHead(502); res.end('{}'); });
  req.pipe(r);
};

export async function start(port = 5400) {
  buildDatabase();
  const admin = await connect();
  await admin.query(`create or replace function auth.uid() returns uuid language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                    nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid $$`);
  await admin.query(`create or replace function telegram_webhook_secret() returns text language sql as $$ select 'hook-secret' $$`);
  await admin.query(`create or replace function verify_cron_secret(p_secret text) returns boolean language sql as $$ select p_secret = 'cron-secret' $$`);
  await admin.query(`select _lock_down()`);
  const users = { 'owner@test.local': await newStaff(admin, 'owner'), 'partner@test.local': await newStaff(admin, 'partner') };

  const env = { ...process.env, NO_PROXY: '127.0.0.1,localhost,api.telegram.org' };
  const children = [
    spawn(process.env.KG_POSTGREST, [], { stdio: 'ignore', env: { ...env,
      PGRST_DB_URI: `postgres:///${DB}?host=/var/run/postgresql`, PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon',
      PGRST_JWT_SECRET: SECRET, PGRST_SERVER_PORT: String(port + 1), PGRST_SERVER_HOST: '127.0.0.1' } }),
    spawn(process.env.KG_DENO, ['run', '-A', '--node-modules-dir=none', path.resolve('tests/e2e/deno-entry.ts')], { stdio: ['ignore', 'ignore', 'inherit'],
      env: { ...env, PORT: String(port + 2), SUPABASE_URL: `http://127.0.0.1:${port}`, SUPABASE_SERVICE_ROLE_KEY: jwt({ role: 'service_role' }) } }),
  ];
  const gateway = createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }); return res.end(); }
    const headers = { ...req.headers };
    if (u.pathname.startsWith('/rest/v1/')) {
      if ((headers.authorization ?? '').split('.').length !== 3) delete headers.authorization; // the public key = anon
      return pipe(req, res, port + 1, req.url.slice('/rest/v1'.length), headers);
    }
    if (u.pathname.startsWith('/functions/v1/api')) return pipe(req, res, port + 2, '/' + u.search, headers);
    if (u.pathname === '/auth/v1/token') {
      let body = ''; req.on('data', (d) => (body += d));
      return req.on('end', () => {
        const { email } = JSON.parse(body); const sub = users[email];
        res.writeHead(sub ? 200 : 400, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
        res.end(JSON.stringify(sub ? { access_token: jwt({ role: 'authenticated', sub }), token_type: 'bearer', expires_in: 99999, expires_at: 4000000000, refresh_token: 'x', user: { id: sub, email } } : { error: 'x' }));
      });
    }
    res.writeHead(404); res.end('{}');
  });
  await new Promise((ok) => gateway.listen(port, '127.0.0.1', ok));
  for (let i = 0; i < 50; i++) {   // wait for both servers
    const r = await fetch(`http://127.0.0.1:${port}/functions/v1/api`, { method: 'POST', body: JSON.stringify({ action: 'my_page', token: '0'.repeat(64) }) }).catch(() => null);
    if (r?.status === 404 && (await r.json()).error === 'LINK_NOT_FOUND') break;
    if (i === 49) { children.forEach((c) => c.kill()); throw new Error('the local stack did not start'); }
    await new Promise((ok) => setTimeout(ok, 500));
  }
  return { url: `http://127.0.0.1:${port}`, admin, stop: async () => { children.forEach((c) => c.kill()); gateway.close(); await admin.end(); } };
}
