// Runs the real Edge Function in Deno. Messages to Telegram and email are caught, not sent.
// deno-lint-ignore-file no-explicit-any
let handler: (r: Request) => Promise<Response>;
const realServe = Deno.serve;
(Deno as any).serve = (h: any) => { handler = h; };
const realFetch = globalThis.fetch;
const sent: any[] = [];
globalThis.fetch = (async (input: any, init: any) => {
  const url = String(input?.url ?? input);
  if (!url.startsWith("https://api.telegram.org/")) return realFetch(input, init);
  const body = JSON.parse(init?.body ?? "{}");
  sent.push({ method: url.split("/").pop(), ...body });
  return new Response(JSON.stringify({ ok: true, result: { username: "kg_test_bot" } }));
}) as typeof fetch;
Deno.env.set("TELEGRAM_BOT_TOKEN", "test");
Deno.env.set("TELEGRAM_STAFF_CHAT_ID", "-100");
(globalThis as any).EdgeRuntime = { waitUntil: () => {} };
await import("../../supabase/functions/api/index.ts");
realServe({ port: Number(Deno.env.get("PORT")), hostname: "127.0.0.1" }, (r: Request) =>
  new URL(r.url).searchParams.has("sent") ? Response.json(sent) : handler(r));
