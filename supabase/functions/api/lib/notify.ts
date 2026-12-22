// Notifications. Every message goes through this module.
//
//   notify(recipient, event, data)  puts ONE row in notifications_log (the outbox).
//   dispatch()                      sends the queued rows through the channel adapters.
//
// The database functions put rows in the same outbox inside their transaction, so a
// message is queued only if the order change is saved. The unique key
// (event, recipient, channel, ref) makes sure that the same event is never sent twice.
import { db, rpc } from "./db.ts";
import { customerTelegramFor, emailFor, telegramFor } from "./content.ts";
import { sendEmail, sendTelegram, sendWhatsapp } from "./adapters.ts";

export type Channel = "email" | "telegram" | "whatsapp";

/** recipient: "order:<id>" | "sub:<id>" | "customer:<id>" | "shop" | "staff_group". data.ref identifies the occurrence. */
export async function notify(
  recipient: string,
  event: string,
  data: { ref: string; channel?: Channel; [k: string]: unknown },
): Promise<void> {
  const { ref, channel, ...payload } = data;
  const ch: Channel = channel ?? (recipient === "staff_group" ? "telegram" : "email");
  const { error } = await db().from("notifications_log").upsert(
    { event, recipient, channel: ch, ref, payload },
    { onConflict: "event,recipient,channel,ref", ignoreDuplicates: true },
  );
  if (error) console.error("notify: cannot queue", event, error.message);
}

/** Sends queued notifications. Safe to run from several places at the same time. */
export async function dispatch(limit = 20): Promise<{ sent: number; failed: number; skipped: number }> {
  const out = { sent: 0, failed: 0, skipped: 0 };
  // deno-lint-ignore no-explicit-any
  const rows = await rpc<any[]>("claim_notifications", { p_limit: limit });
  for (const n of rows ?? []) {
    try {
      const ctx = { ...(await rpc("notification_context", { p_id: n.id })), payload: n.payload };
      const result = await sendOne(n, ctx);
      await rpc("finish_notification", { p_id: n.id, p_status: result, p_error: null });
      out[result]++;
    } catch (e) {
      const msg = String((e as Error)?.message ?? e).slice(0, 300);
      console.error("notify: send failed", n.id, n.event, msg);
      await rpc("finish_notification", { p_id: n.id, p_status: "failed", p_error: msg });
      out.failed++;
    }
  }
  return out;
}

// deno-lint-ignore no-explicit-any
async function sendOne(n: any, ctx: any): Promise<"sent" | "skipped"> {
  if (n.channel === "email") {
    if (!ctx.email_enabled) return "skipped";
    const to = n.recipient === "shop" ? ctx.shop_email : ctx.to;
    const mail = emailFor(n.event, ctx);
    if (!to || !mail) return "skipped"; // the customer gave no email address
    await sendEmail({ to, ...mail });
    return "sent";
  }
  if (n.channel === "telegram") {
    if (!ctx.telegram_enabled) return "skipped";
    const staff = n.recipient === "staff_group";
    const text = staff ? telegramFor(n.event, ctx) : customerTelegramFor(n.event, ctx);
    if (!text || (!staff && !ctx.chat_id)) return "skipped"; // the customer did not turn on Telegram
    await sendTelegram(staff ? Deno.env.get("TELEGRAM_STAFF_CHAT_ID") ?? "" : String(ctx.chat_id), text);
    return "sent";
  }
  if (n.channel === "whatsapp") {
    if (!ctx.whatsapp_enabled) return "skipped";
    await sendWhatsapp(n.recipient, "");
    return "sent";
  }
  return "skipped";
}
