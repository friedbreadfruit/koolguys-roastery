// The daily backup is only useful if a restore works: export -> new database -> import -> sell coffee.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { toCsv } from '../supabase/functions/api/lib/csv.ts';
import { restore } from '../scripts/restore.mjs';
import { buildDatabase, connect, connectAs, one, val, newSku, newStaff, orderPayload, place, stock } from './helpers.mjs';

const TABLES = [...readFileSync(new URL('../supabase/functions/api/lib/export.ts', import.meta.url), 'utf8').match(/const TABLES = \[([^\]]+)\]/)[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
/** The same JSON that the API of Supabase gives to the export. */
const read = async (db, t) => (await db.query(`select to_jsonb(x) as r from public.${t} x`)).rows.map((x) => x.r);
const sorted = (rows) => rows.map((r) => JSON.stringify(r)).sort();

test('a backup can be restored into a new project', async () => {
  buildDatabase();
  let admin = await connect();
  const staffId = await newStaff(admin, 'owner');
  let server = await connectAs('service_role');
  let staff = await connectAs('authenticated', staffId);
  const sku = await newSku(admin, { stock: 20 });
  await admin.query(`update products set subscribable = true, price_sen = 7000 where sku in ($1, 'BH-200')`, [sku]);
  await admin.query(`update settings set value = 'true' where key in ('subscription_enabled', 'notify_email_enabled')`);
  const order = await place(server, orderPayload(sku, 2, { name: 'Ali "Quote", Comma', note: 'line 1\nline 2' }));
  const sub = await val(staff, `select pos_sell_subscription($1::jsonb)`, [JSON.stringify({ idempotency_key: randomUUID(), plan: 'REGULAR', months: 3,
    name: 'Aina', phone: '+60123456789', email: '', consent: true, accept_expiry: true, payment_method: 'cash' })]);
  await val(staff, `select pos_claim_now($1, $2::jsonb)`, [sub.customer_id, JSON.stringify({ idempotency_key: randomUUID(), items: [{ sku, qty: 1, grind: 'Filter' }] })]);

  const all = (await admin.query(`select tablename from pg_tables where schemaname = 'public'`)).rows.map((r) => r.tablename);
  assert.deepEqual(all.filter((t) => !TABLES.includes(t)).sort(), ['rate_limits', 'telegram_codes'], 'each table with real data is in the backup');
  const src = readFileSync(new URL('../supabase/functions/api/lib/export.ts', import.meta.url), 'utf8');
  const keys = Object.fromEntries([...src.match(/const KEY[^{]*= \{([^}]+)\}/)[1].matchAll(/([a-z_]+): "([a-z_]+)"/g)].map((m) => [m[1], m[2]]));
  for (const t of TABLES) await admin.query(`select 1 from public.${t} order by "${keys[t] ?? 'id'}"`);   // the sort column exists
  const dir = mkdtempSync(path.join(tmpdir(), 'kg-restore-'));
  const before = {};
  for (const t of TABLES) { before[t] = await read(admin, t); writeFileSync(path.join(dir, `${t}.csv`), toCsv(t, before[t])); }
  for (const c of [admin, server, staff]) await c.end();

  buildDatabase();                                    // the new project
  admin = await connect();
  await assert.rejects(restore(admin, dir, () => {}), new RegExp(`Make these staff logins first[\\s\\S]*${staffId}`));
  assert.ok(await val(admin, `select count(*)::int from settings`) > 0, 'a failed restore changes nothing');
  await admin.query(`insert into auth.users (id) values ($1)`, [staffId]);
  await restore(admin, dir, () => {});
  for (const t of TABLES.filter((x) => !['settings', 'notifications_log'].includes(x))) assert.deepEqual(sorted(await read(admin, t)), sorted(before[t]), t);
  const set = (rows) => Object.fromEntries(rows.map((r) => [r.key, r.value]));
  assert.deepEqual(set(await read(admin, 'settings')), { ...set(before.settings), notify_email_enabled: false });
  await assert.rejects(restore(admin, dir, () => {}), /already has orders/);

  // the shop works on the restored data
  server = await connectAs('service_role');
  staff = await connectAs('authenticated', staffId);
  assert.equal(await stock(admin, sku), 17);
  assert.equal((await val(server, `select order_status($1)`, [order.token])).order_no, order.order_no, 'old private links work');
  assert.equal((await val(server, `select my_page($1)`, [sub.token])).customer.bags_left, 3);
  assert.equal((await place(server, orderPayload(sku, 1))).order_no, order.order_no + 1);
  await val(staff, `select pos_claim_now($1, $2::jsonb)`, [sub.customer_id, JSON.stringify({ idempotency_key: randomUUID(), items: [{ sku, qty: 1, grind: 'Filter' }] })]);
  assert.equal(await stock(admin, sku), 15);
  for (const c of [admin, server, staff]) await c.end();
});
