import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";
import { ApiError } from "./http.ts";

let client: SupabaseClient | null = null;

/** Server client (service role). Never send this key to a browser. */
export function db(): SupabaseClient {
  client ??= createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return client;
}

/** Calls a database function. A database error "KG:<CODE>" becomes an ApiError. */
// deno-lint-ignore no-explicit-any
export async function rpc<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db().rpc(fn, args);
  if (error) {
    const m = /KG:([A-Z_]+)/.exec(error.message ?? "");
    if (m) throw new ApiError(m[1], m[1].endsWith("NOT_FOUND") ? 404 : 400, error.details ?? "");
    console.error("db error", fn, error.message);
    throw new ApiError("SERVER_ERROR", 500);
  }
  return data as T;
}

export async function rateLimit(key: string, max: number, windowSeconds: number): Promise<void> {
  const ok = await rpc<boolean>("check_rate_limit", { p_key: key, p_max: max, p_window_seconds: windowSeconds });
  if (!ok) throw new ApiError("RATE_LIMITED", 429);
}
