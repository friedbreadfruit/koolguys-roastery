// Small HTTP helpers for the public API.
export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export class ApiError extends Error {
  constructor(public code: string, public status = 400, public detail = "") {
    super(code);
  }
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for") ?? "";
  return fwd.split(",")[0].trim() || "unknown";
}

/** Malaysian phone to +60 format. Returns null if it is not valid. */
export function normalisePhone(input: unknown): string | null {
  let p = String(input ?? "").replace(/[\s\-().]/g, "");
  if (p.startsWith("+60")) p = p.slice(1);
  if (p.startsWith("60")) p = "+" + p;
  else if (p.startsWith("0")) p = "+6" + p;
  else return null;
  return /^\+60[1-9][0-9]{7,9}$/.test(p) ? p : null;
}

export const rm = (sen: number) => "RM" + (sen / 100).toFixed(2);
export const orderNo = (n: number | string) => "KG-" + n;
