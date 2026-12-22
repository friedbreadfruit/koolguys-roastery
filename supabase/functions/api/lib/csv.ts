// CSV format of the daily backup. scripts/restore.mjs reads it.

/** "value" in the table settings is JSON, also if it is only a text: BH-200 must stay "BH-200". */
function csvCell(v: unknown, json: boolean): string {
  if (!json && (v === null || v === undefined)) return "";
  const s = json || typeof v === "object" ? JSON.stringify(v ?? null) : String(v);
  return /[",\n\r]/.test(s) || s === "" ? `"${s.replace(/"/g, '""')}"` : s;   // "" = empty text, nothing = NULL
}

export function toCsv(table: string, rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "";
  const cols = Object.keys(rows[0]);
  return [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c], table === "settings" && c === "value")).join(","))].join("\n") + "\n";
}
