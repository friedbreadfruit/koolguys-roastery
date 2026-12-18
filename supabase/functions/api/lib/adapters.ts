// Channel adapters for notify(). One function for each channel.
import nodemailer from "npm:nodemailer@6";

export interface Email { to: string; subject: string; text: string }

/**
 * The ONE place that sends email. v1: Gmail SMTP with an app password.
 * To change provider (for example Resend), replace the body of this function.
 * Secrets: GMAIL_USER, GMAIL_APP_PASSWORD (Supabase > Edge Functions > Secrets).
 */
export async function sendEmail(mail: Email): Promise<void> {
  const user = Deno.env.get("GMAIL_USER");
  const pass = Deno.env.get("GMAIL_APP_PASSWORD");
  if (!user || !pass) throw new Error("email not configured: GMAIL_USER / GMAIL_APP_PASSWORD missing");
  const transport = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass: pass.replace(/\s/g, "") },
  });
  await transport.sendMail({
    from: `"Kool Guys Coffee Roastery" <${user}>`,
    to: mail.to,
    subject: mail.subject,
    text: mail.text,
  });
}

/** Telegram message to the staff group. Secrets: TELEGRAM_BOT_TOKEN, TELEGRAM_STAFF_CHAT_ID. */
export async function sendTelegram(chatId: string, text: string): Promise<void> {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!token || !chatId) throw new Error("telegram not configured: TELEGRAM_BOT_TOKEN / chat id missing");
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  if (!res.ok) throw new Error(`telegram ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

/** Stub. Does nothing yet. Add the WhatsApp API call here later. */
export function sendWhatsapp(_to: string, _text: string): Promise<void> {
  return Promise.resolve();
}
