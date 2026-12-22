// Daily backup: every table to CSV in Supabase Storage, bucket "backups", 14 days.
import { db } from "./db.ts";

const TABLES = [
  "products", "roast_batches", "stock_movements", "customers", "orders", "order_items",
  "access_tokens", "settings", "delivery_zones", "delivery_zone_ranges", "staff",
  "notifications_log", "audit_log",
  "plans", "subscriptions", "allowance_grants", "allowance_ledger", "claims", "claim_items", "leads",
];
const BUCKET = "backups";
const KEEP_DAYS = 14;

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// deno-lint-ignore no-explicit-any
function toCsv(rows: any[]): string {
  if (rows.length === 0) return "";
  const cols = Object.keys(rows[0]);
  return [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n";
}

const klDate = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kuala_Lumpur" }).format(d);

export async function exportAll(): Promise<{ date: string; tables: Record<string, number>; removed: string[] }> {
  const date = klDate();
  const tables: Record<string, number> = {};
  for (const t of TABLES) {
    // deno-lint-ignore no-explicit-any
    const rows: any[] = [];
    for (let from = 0;; from += 1000) {
      const { data, error } = await db().from(t).select("*").range(from, from + 999);
      if (error) throw new Error(`export ${t}: ${error.message}`);
      rows.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    const { error } = await db().storage.from(BUCKET)
      .upload(`${date}/${t}.csv`, new Blob([toCsv(rows)], { type: "text/csv" }), { upsert: true });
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
