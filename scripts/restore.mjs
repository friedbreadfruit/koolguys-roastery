// Restore the daily CSV backup into a NEW Supabase project. The steps are in README.md.
//   DATABASE_URL="postgresql://postgres...:5432/postgres" node scripts/restore.mjs path/to/2027-01-31
// Everything happens in one transaction: it works completely or it changes nothing.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

// Parents before children.
const TABLES = [
  'products', 'staff', 'settings', 'delivery_zones', 'delivery_zone_ranges', 'customers', 'orders', 'order_items',
  'roast_batches', 'stock_movements', 'plans', 'subscriptions', 'allowance_grants', 'claims', 'claim_items',
  'allowance_ledger', 'leads', 'event_packages', 'access_tokens', 'audit_log', 'notifications_log',
];
const SETUP = ['settings', 'plans', 'products', 'delivery_zone_ranges', 'delivery_zones', 'event_packages'];   // rows that the migrations or the seed made
const OPTIONAL = ['event_packages'];   // not in a backup from before Stage 3: the rows of the migration stay
const NUMBERS = [['order_no_seq', 'orders', 'order_no'], ['subscription_no_seq', 'subscriptions', 'sub_no'], ['claim_no_seq', 'claims', 'claim_no']];

/** CSV text -> rows of cells. An empty cell is null; "" is an empty text. */
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false, wasQuoted = false;
  const endCell = () => { row.push(cell === '' && !wasQuoted ? null : cell); cell = ''; wasQuoted = false; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"') quoted = wasQuoted = true;
    else if (c === ',') endCell();
    else if (c === '\n') { endCell(); rows.push(row); row = []; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { endCell(); rows.push(row); }
  return rows;
}

export async function restore(db, folder, log = console.log) {
  const counts = {};
  await db.query('begin');
  try {
    if ((await db.query('select 1 from public.orders union all select 1 from public.customers limit 1')).rowCount) {
      throw new Error('This database already has orders or customers. Restore only into a new project.');
    }
    // The jobs must not run on half of the data, and old messages must not go out.
    const cron = (await db.query(`select to_regclass('cron.job') is not null as yes`)).rows[0].yes;
    if (cron) await db.query(`select cron.alter_job(jobid, active := false) from cron.job where jobname like 'kg-%'`);
    const skip = OPTIONAL.filter((t) => !existsSync(path.join(folder, `${t}.csv`)));
    await db.query(`delete from ${SETUP.filter((t) => !skip.includes(t)).map((t) => `public.${t}`).join('; delete from ')}`);

    for (const table of TABLES) {
      const file = path.join(folder, `${table}.csv`);
      if (skip.includes(table)) { log(`${table}: not in this backup, kept as it is`); continue; }
      if (!existsSync(file)) throw new Error(`Missing file: ${file}`);
      const [cols, ...rows] = parseCsv(readFileSync(file, 'utf8'));
      counts[table] = rows.length;
      if (!rows.length) continue;
      if (table === 'staff') {
        const id = cols.indexOf('user_id'), name = cols.indexOf('name');
        const known = new Set((await db.query('select id::text from auth.users')).rows.map((r) => r.id));
        const missing = rows.filter((r) => !known.has(r[id])).map((r) => `  ${r[name]}: ${r[id]}`);
        if (missing.length) throw new Error(`Make these staff logins first, with exactly these user IDs (see README.md):\n${missing.join('\n')}`);
      }
      const types = Object.fromEntries((await db.query(
        `select attname, format_type(atttypid, atttypmod) as t from pg_attribute where attrelid = $1::regclass and attnum > 0 and not attisdropped`, [`public.${table}`])).rows.map((r) => [r.attname, r.t]));
      for (const c of cols) if (!types[c]) throw new Error(`${table}.csv: unknown column ${c}`);
      const names = cols.map((c) => `"${c}"`).join(', ');
      const values = cols.map((c, i) => `$${i + 1}::${types[c]}`).join(', ');
      for (const r of rows) await db.query(`insert into public.${table} (${names}) overriding system value values (${values})`, r);
      const ident = await db.query(`select attname from pg_attribute where attrelid = $1::regclass and attidentity <> ''`, [`public.${table}`]);
      for (const { attname } of ident.rows) {
        await db.query(`select setval(pg_get_serial_sequence($1, $2), (select max("${attname}") from public.${table}))`, [`public.${table}`, attname]);
      }
    }
    for (const [seq, table, col] of NUMBERS) {
      await db.query(`select setval('public.${seq}', (select max(${col}) from public.${table})) where exists (select 1 from public.${table})`);
    }
    // Nothing goes to a customer before you checked the new project.
    await db.query(`update public.notifications_log set status = 'skipped' where status not in ('sent', 'skipped', 'failed')`);
    await db.query(`update public.settings set value = 'false' where key like 'notify\\_%\\_enabled'`);
    await db.query('commit');
  } catch (e) {
    await db.query('rollback');
    throw e;
  }
  log(counts);
  log('Restore is complete. The jobs and the messages are OFF. Continue with the last steps in README.md.');
  return counts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2];
  if (!folder || !process.env.DATABASE_URL) { console.error('Use: DATABASE_URL=... node scripts/restore.mjs <folder with the CSV files>'); process.exit(1); }
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  try { await db.connect(); await restore(db, folder); } catch (e) { console.error(String(e.message)); process.exitCode = 1; } finally { await db.end(); }
}
