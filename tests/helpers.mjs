// Test harness: builds a fresh local Postgres database from the real migrations.
// Needs a local Postgres where the current OS user is a superuser.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { userInfo } from 'node:os';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DB = process.env.KG_TEST_DB || 'kg_test';
const HOST = process.env.PGHOST || '/var/run/postgresql';

function psql(db, args) {
  execFileSync('psql', ['-h', HOST, '-d', db, '-v', 'ON_ERROR_STOP=1', '-q', ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
}

export function buildDatabase() {
  psql('postgres', ['-c', `drop database if exists ${DB} with (force)`]);
  psql('postgres', ['-c', `create database ${DB}`]);
  psql(DB, ['-f', path.join(root, 'tests/supabase_stub.sql')]);
  const dir = path.join(root, 'supabase/migrations');
  for (const f of readdirSync(dir).sort()) {
    // Files marked "remote-only" need pg_cron, pg_net, vault or storage.
    if (readFileSync(path.join(dir, f), 'utf8').startsWith('-- remote-only')) continue;
    psql(DB, ['-f', path.join(dir, f)]);
  }
  psql(DB, ['-f', path.join(root, 'supabase/seed.sql')]);
}

export async function connect() {
  const c = new pg.Client({ host: HOST, database: DB, user: process.env.PGUSER || userInfo().username });
  await c.connect();
  return c;
}

/** A connection that acts as a Supabase role. sub = auth.uid(). */
export async function connectAs(role, sub = '') {
  const c = await connect();
  await c.query(`select set_config('request.jwt.claim.sub', $1, false)`, [sub]);
  await c.query(`set role ${role}`);
  return c;
}

export const one = async (c, text, params = []) => (await c.query(text, params)).rows[0];
export const val = async (c, text, params = []) => Object.values((await one(c, text, params)) ?? {})[0];

export async function fails(promise, code) {
  try {
    await promise;
  } catch (e) {
    if (code && !String(e.message).includes(code)) throw new Error(`expected ${code}, got: ${e.message}`);
    return e;
  }
  throw new Error(`expected failure ${code ?? ''}, but the call passed`);
}

let n = 0;
/** New product with its own SKU, so tests do not share stock. */
export async function newSku(admin, { price = 5000, stock = 0, type = 'beans', active = true } = {}) {
  const sku = `T${Date.now() % 100000}-${++n}`;
  await admin.query(
    `insert into products (sku, name, type, size_g, price_sen, active) values ($1, $2, $3, 200, $4, $5)`,
    [sku, `Test ${sku}`, type, price, active]);
  if (stock > 0) await admin.query(`select _stock_move($1, $2, 'packed', 'test', null)`, [sku, stock]);
  return sku;
}

let phoneSeq = 10000000;
export const newPhone = () => `+601${++phoneSeq}`;

export function orderPayload(sku, qty = 1, over = {}) {
  return {
    idempotency_key: randomUUID(),
    name: 'Test Customer',
    phone: newPhone(),
    email: 'customer@example.com',
    fulfilment: 'pickup',
    items: [{ sku, qty, grind: 'Whole bean' }],
    consent: true,
    ...over,
  };
}

export const place = async (c, payload) => val(c, `select place_order($1::jsonb)`, [JSON.stringify(payload)]);
export const stock = async (admin, sku) => val(admin, `select _stock_available($1)`, [sku]);

export async function newStaff(admin, role = 'partner') {
  const id = randomUUID();
  await admin.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${id}@example.com`]);
  await admin.query(`insert into staff (user_id, name, role) values ($1, $2, $3)`, [id, `Staff ${role}`, role]);
  return id;
}
