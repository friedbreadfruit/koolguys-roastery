// Daily backup: every table to CSV in Supabase Storage, bucket "backups", 14 days.
import { db, rpc } from "./db.ts";
import { toCsv } from "./csv.ts";

const TABLES = [
  "products", "roast_batches", "stock_movements", "customers", "orders", "order_items",
  "access_tokens", "settings", "delivery_zones", "delivery_zone_ranges", "staff",
  "notifications_log", "audit_log",
  "plans", "subscriptions", "allowance_grants", "allowance_ledger", "claims", "claim_items", "leads", "event_packages",
];
const BUCKET = "backups";
const KEEP_DAYS = 14;

const klDate = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur" }).format(d);

export async function exportAll(): Promise<{ date: string; tables: Record<string, number>; removed: string[] }> {
  const date = klDate();
  const tables: Record<string, number> = {};
  // One call = one snapshot, so that the tables always agree with each other.
  const all = await rpc<Record<string, Record<string, unknown>[]>>("backup_snapshot", { p_tables: TABLES });
  for (const t of TABLES) {
    const rows = all[t];
    const { error } = await db().storage.from(BUCKET)
      .upload(`${date}/${t}.csv`, new Blob([toCsv(t, rows)], { type: "text/csv" }), { upsert: true });
    if (error) throw new Error(`upload ${t}: ${error.message}`);
    tables[t] = rows.length;
  }

  // remove folders older than KEEP_DAYS
  const cutoff = klDate(new Date(Date.now() - KEEP_DAYS * 86400_000));
  const removed: string[] = [];
  const { data: folders } = await db().storage.from(BUCKET).list("", { limit: 1000 });
  for (const f of folders ?? []) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(f.name) && f.name < cutoff) {
      const { data: files } = await db().storage.from(BUCKET).list(f.name, { limit: 1000 });
      const paths = (files ?? []).map((x) => `${f.name}/${x.name}`);
      if (paths.length) await db().storage.from(BUCKET).remove(paths);
      removed.push(f.name);
    }
  }
  return { date, tables, removed };
}
