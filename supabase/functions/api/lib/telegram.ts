// Telegram webhook: customer opt-in with a one-time code.
// Telegram sends the secret in a header. The secret is in Supabase Vault; no person has to copy it.
import { db, rpc } from "./db.ts";
import { ApiError } from "./http.ts";
import { sendTelegram } from "./adapters.ts";
import { botText } from "./content.ts";

const HEADER = "x-telegram-bot-api-secret-token";

/** A Telegram update has an update_id and no action. The header is checked in telegramWebhook(). */
export function isTelegramCall(req: Request): boolean {
  return req.headers.has(HEADER) || new URL(req.url).searchParams.get("hook") === "telegram";
}

function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// deno-lint-ignore no-explicit-any
export async function telegramWebhook(req: Request, update: any): Promise<{ ok: true }> {
  const secret = await rpc<string | null>("telegram_webhook_secret");
  if (!secret || !same(req.headers.get(HEADER) ?? "", secret)) throw new ApiError("NOT_FOUND", 404);

  const chat = update?.message?.chat;
  const text = String(update?.message?.text ?? "").trim();
  if (!chat?.id || !text.startsWith("/")) return { ok: true };
  const [command, arg = ""] = text.split(/\s+/);
  const name = command.split("@")[0];

  let answer: string | null = null;
  if (name === "/id") {
    answer = `Chat ID: ${chat.id}`; // helps the owner to set TELEGRAM_STAFF_CHAT_ID
  } else if (chat.type === "private") {
    if (name === "/start") {
      answer = arg === "" ? botText.hello
        : (await rpc<boolean>("telegram_link", { p_code: arg.slice(0, 64), p_chat_id: chat.id })) ? botText.linked
        : botText.badCode;
    } else if (name === "/stop") {
      await rpc("telegram_unlink", { p_chat_id: chat.id });
      answer = botText.stopped;
    }
  }
  // A failed answer must not make Telegram send the same update again.
  if (answer) await sendTelegram(String(chat.id), answer).catch((e) => console.error("telegram answer", e));
  return { ok: true };
}

/** Run one time after TELEGRAM_BOT_TOKEN is set: connects the webhook and saves the bot name. */
export async function setupTelegram(): Promise<{ ok: true; bot: string }> {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  const call = async (method: string, body: unknown) => {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(`telegram ${method}: ${data.description}`);
    return data.result;
  };
  const me = await call("getMe", {});
  await call("setWebhook", {
    url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/api?hook=telegram`,
    secret_token: await rpc<string>("telegram_webhook_secret"),
    allowed_updates: ["message"],
    drop_pending_updates: true,
  });
  const { error } = await db().from("settings").update({ value: me.username }).eq("key", "telegram_bot_username");
  if (error) throw new Error(error.message);
  return { ok: true, bot: me.username };
}
