// Kool Guys public API. One Edge Function, one action for each call.
//   Shop:         quote, create_order, order_status, payment_ref
//   Subscription: subscribe, waitlist, my_page, sub_payment_ref, claim_quote, claim_book,
//                 claim_cancel, claim_payment_ref, telegram_code
//   Enquiries:    enquiry (wholesale or event)
//   Machines:     job (pg_cron), Telegram webhook (secret header)
// All public writes come through here: validation, rate limit, then ONE database function.
import { ApiError, clientIp, cors, json, normalisePhone } from "./lib/http.ts";
import { rateLimit, rpc } from "./lib/db.ts";
import { errorText } from "./lib/content.ts";
import { CartItem, getDeliveryFee } from "./lib/delivery.ts";
import { provider as payment } from "./lib/payment.ts";
import { dispatch } from "./lib/notify.ts";
import { exportAll } from "./lib/export.ts";
import { isTelegramCall, setupTelegram, telegramWebhook } from "./lib/telegram.ts";

// deno-lint-ignore no-explicit-any
type Body = Record<string, any>;

function cleanItems(raw: unknown): CartItem[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 30) throw new ApiError("EMPTY_CART");
  // Only sku, qty and grind are read. A price from the browser is ignored.
  return raw.map((i) => {
    const qty = Number(i?.qty);
    if (typeof i?.sku !== "string" || !Number.isInteger(qty) || qty < 1 || qty > 99) throw new ApiError("BAD_ITEM");
    return { sku: i.sku.slice(0, 40), qty, grind: typeof i.grind === "string" ? i.grind.slice(0, 40) : null };
  });
}

function cleanAddress(raw: Body | undefined) {
  const s = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);
  return {
    line1: s(raw?.line1, 200), line2: s(raw?.line2, 200), city: s(raw?.city, 80),
    state: s(raw?.state, 80), postcode: s(raw?.postcode, 5),
  };
}

async function quote(body: Body, ip: string) {
  await rateLimit(`quote:${ip}`, 120, 60);
  const items = cleanItems(body.items);
  const fulfilment = body.fulfilment === "delivery" ? "delivery" : "pickup";
  const address = cleanAddress(body.address);
  let fee: number | null = 0;
  if (fulfilment === "delivery") {
    if (!/^[0-9]{5}$/.test(address.postcode)) throw new ApiError("BAD_ADDRESS");
    fee = await getDeliveryFee(address.postcode, items);
    if (fee === null) throw new ApiError("NO_DELIVERY");
  }
  return await rpc("quote_order", { p: { items, fulfilment, address, delivery_fee_sen: fee } });
}

async function createOrder(body: Body, ip: string) {
  // Honeypot: a person never fills this hidden field. Answer like a normal failure.
  if (String(body.website ?? "") !== "") throw new ApiError("BAD_REQUEST");
  await rateLimit(`create_order:${ip}`, 10, 3600);

  const phone = normalisePhone(body.phone);
  if (!phone) throw new ApiError("BAD_PHONE");
  if (body.consent !== true) throw new ApiError("NO_CONSENT");
  const key = String(body.idempotency_key ?? "");
  if (!/^[A-Za-z0-9-]{16,80}$/.test(key)) throw new ApiError("BAD_IDEMPOTENCY_KEY");

  const items = cleanItems(body.items);
  const fulfilment = body.fulfilment === "delivery" ? "delivery" : body.fulfilment === "pickup" ? "pickup" : null;
  if (!fulfilment) throw new ApiError("BAD_FULFILMENT");
  const address = cleanAddress(body.address);
  let fee: number | null = 0;
  if (fulfilment === "delivery") {
    fee = await getDeliveryFee(address.postcode, items);
    if (fee === null) throw new ApiError(/^[0-9]{5}$/.test(address.postcode) ? "NO_DELIVERY" : "BAD_ADDRESS");
  }

  const result = await rpc("place_order", {
    p: {
      idempotency_key: key,
      name: String(body.name ?? "").trim().slice(0, 120),
      phone,
      email: String(body.email ?? "").trim().slice(0, 200),
      fulfilment, address, items,
      consent: true,
      delivery_fee_sen: fee,
      note: String(body.note ?? "").slice(0, 500),
    },
  });
  background(dispatch());
  return { order_no: result.order_no, total_sen: result.total_sen, token: result.token };
}

async function orderStatus(body: Body, ip: string) {
  await rateLimit(`status:${ip}`, 120, 60);
  const token = String(body.token ?? "");
  // A wrong or revoked link shows nothing.
  const order = /^[a-f0-9]{64}$/.test(token) ? await rpc("order_status", { p_token: token }) : null;
  if (!order) throw new ApiError("NOT_FOUND", 404);
  return { order, payment: await payment.instructions(order) };
}

async function paymentRef(body: Body, ip: string) {
  await rateLimit(`payment_ref:${ip}`, 20, 3600);
  const token = String(body.token ?? "");
  if (!/^[a-f0-9]{64}$/.test(token)) throw new ApiError("NOT_FOUND", 404);
  await payment.submitReference(token, String(body.ref ?? "").slice(0, 60));
  background(dispatch());
  return { ok: true };
}

// ---------------------------------------------------------------- subscription

const TOKEN = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function linkToken(body: Body): string {
  const token = String(body.token ?? "");
  if (!TOKEN.test(token)) throw new ApiError("LINK_NOT_FOUND", 404);
  return token;
}
function id(v: unknown): string {
  if (!UUID.test(String(v ?? ""))) throw new ApiError("BAD_REQUEST");
  return String(v);
}

/** The checks that each public form has: honeypot, consent, phone, idempotency key. */
function cleanPerson(body: Body) {
  if (String(body.website ?? "") !== "") throw new ApiError("BAD_REQUEST");
  const phone = normalisePhone(body.phone);
  if (!phone) throw new ApiError("BAD_PHONE");
  if (body.consent !== true) throw new ApiError("NO_CONSENT");
  const key = String(body.idempotency_key ?? "");
  if (!/^[A-Za-z0-9-]{16,80}$/.test(key)) throw new ApiError("BAD_IDEMPOTENCY_KEY");
  return {
    idempotency_key: key, phone, consent: true,
    name: String(body.name ?? "").trim().slice(0, 120),
    email: String(body.email ?? "").trim().slice(0, 200),
    plan: String(body.plan ?? "").slice(0, 20),
  };
}

async function subscribe(body: Body, ip: string) {
  const person = cleanPerson(body);
  await rateLimit(`subscribe:${ip}`, 10, 3600);
  const months = Number(body.months);
  if (!Number.isInteger(months)) throw new ApiError("BAD_PLAN");
  const link = String(body.link_token ?? "");   // "Renew" on the private page
  const r = await rpc("subscribe", {
    p: { ...person, months, accept_expiry: body.accept_expiry === true, link_token: TOKEN.test(link) ? link : null },
  });
  background(dispatch());
  return r;
}

async function waitlist(body: Body, ip: string) {
  const person = cleanPerson(body);
  await rateLimit(`waitlist:${ip}`, 5, 3600);
  const r = await rpc("join_waitlist", { p: person });
  background(dispatch());
  return r;
}

/** /wholesale and /events. The answers go to the leads table. Staff give prices on WhatsApp, not here. */
async function enquiry(body: Body, ip: string) {
  if (String(body.website ?? "") !== "") throw new ApiError("BAD_REQUEST");   // honeypot
  const type = body.type === "wholesale" ? "wholesale" : body.type === "event" ? "event" : null;
  if (!type) throw new ApiError("BAD_REQUEST");
  const phone = normalisePhone(body.phone);
  if (!phone) throw new ApiError("BAD_PHONE");
  if (body.consent !== true) throw new ApiError("NO_CONSENT");
  const key = String(body.idempotency_key ?? "");
  if (!/^[A-Za-z0-9-]{16,80}$/.test(key)) throw new ApiError("BAD_IDEMPOTENCY_KEY");
  await rateLimit(`enquiry:${ip}`, 5, 3600);

  const s = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);
  const answers = type === "wholesale"
    ? { business: s(body.business, 120), area: s(body.area, 120), kg_per_month: s(body.kg_per_month, 8) }
    : {
      name: s(body.name, 120), package: s(body.package, 30), event_date: s(body.event_date, 10),
      venue: s(body.venue, 200), guests: s(body.guests, 6), message: s(body.message, 1000),
    };
  const r = await rpc("submit_lead", { p: { type, idempotency_key: key, phone, consent: true, ...answers } });
  background(dispatch());
  return r;
}

async function myPage(body: Body, ip: string) {
  await rateLimit(`status:${ip}`, 120, 60);
  const page = await rpc("my_page", { p_token: linkToken(body) });
  if (!page) throw new ApiError("LINK_NOT_FOUND", 404);
  // deno-lint-ignore no-explicit-any
  const open = page.pending.some((s: any) => s.status === "pending_payment") ||
    // deno-lint-ignore no-explicit-any
    page.customer?.claims.some((c: any) => c.payment_status === "due" && ["booked", "ready"].includes(c.status));
  return { ...page, payment: open ? await payment.instructions({ status: "pending_payment", total_sen: 0 }) : null };
}

async function claimInput(body: Body) {
  const items = cleanItems(body.items);
  const method = body.method === "delivery" ? "delivery" : "pickup";
  const address = cleanAddress(body.address);
  let fee: number | null = 0;
  if (method === "delivery") {
    if (!/^[0-9]{5}$/.test(address.postcode)) throw new ApiError("BAD_ADDRESS");
    fee = await getDeliveryFee(address.postcode, items);
    if (fee === null) throw new ApiError("NO_DELIVERY");
  }
  return { items, method, address, delivery_fee_sen: fee };
}

async function claimQuote(body: Body, ip: string) {
  await rateLimit(`quote:${ip}`, 120, 60);
  return await rpc("my_quote_claim", { p_token: linkToken(body), p: await claimInput(body) });
}

async function claimBook(body: Body, ip: string) {
  const token = linkToken(body);
  await rateLimit(`claim:${ip}`, 30, 3600);
  const key = String(body.idempotency_key ?? "");
  if (!/^[A-Za-z0-9-]{16,80}$/.test(key)) throw new ApiError("BAD_IDEMPOTENCY_KEY");
  const requested_for = String(body.requested_for ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(requested_for)) throw new ApiError("BAD_CLAIM_DATE");
  const claim = await rpc("my_book_claim", {
    p_token: token, p: { ...(await claimInput(body)), requested_for, idempotency_key: key },
  });
  background(dispatch());
  return { claim };
}

async function claimCancel(body: Body, ip: string) {
  await rateLimit(`claim:${ip}`, 30, 3600);
  const r = await rpc("my_cancel_claim", { p_token: linkToken(body), p_claim: id(body.claim_id) });
  background(dispatch());
  return r;
}

async function typedRef(fn: string, args: Record<string, unknown>, body: Body, ip: string) {
  await rateLimit(`payment_ref:${ip}`, 20, 3600);
  const r = await rpc(fn, { p_token: linkToken(body), p_ref: String(body.ref ?? "").slice(0, 60), ...args });
  background(dispatch());
  return r;
}

async function telegramCode(body: Body, ip: string) {
  await rateLimit(`telegram:${ip}`, 20, 3600);
  return await rpc("create_telegram_code", { p_token: linkToken(body) });
}

// Called by pg_cron. The secret is in Supabase Vault; the database checks it.
async function job(body: Body, req: Request) {
  const ok = await rpc<boolean>("verify_cron_secret", { p_secret: req.headers.get("x-cron-secret") ?? "" });
  if (!ok) throw new ApiError("NOT_FOUND", 404);
  if (body.job === "dispatch") return await dispatch(50);
  if (body.job === "export") return await exportAll();
  if (body.job === "telegram_setup") return await setupTelegram();
  throw new ApiError("BAD_REQUEST");
}

function background(p: Promise<unknown>) {
  const safe = p.catch((e) => console.error("background", e));
  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime?.waitUntil?.(safe);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "BAD_REQUEST", message: errorText.BAD_REQUEST }, 405);
  try {
    const text = await req.text();
    if (text.length > 20_000) throw new ApiError("BAD_REQUEST", 413);
    let body: Body;
    try { body = JSON.parse(text); } catch { throw new ApiError("BAD_REQUEST"); }
    if (!body || typeof body !== "object") throw new ApiError("BAD_REQUEST");
    if (isTelegramCall(req)) return json(await telegramWebhook(req, body));
    const ip = clientIp(req);

    switch (body.action) {
      case "quote": return json(await quote(body, ip));
      case "create_order": return json(await createOrder(body, ip));
      case "order_status": return json(await orderStatus(body, ip));
      case "payment_ref": return json(await paymentRef(body, ip));
      case "subscribe": return json(await subscribe(body, ip));
      case "waitlist": return json(await waitlist(body, ip));
      case "my_page": return json(await myPage(body, ip));
      case "sub_payment_ref": return json(await typedRef("submit_subscription_ref", { p_sub: id(body.sub_id) }, body, ip));
      case "claim_quote": return json(await claimQuote(body, ip));
      case "claim_book": return json(await claimBook(body, ip));
      case "claim_cancel": return json(await claimCancel(body, ip));
      case "claim_payment_ref": return json(await typedRef("my_claim_ref", { p_claim: id(body.claim_id) }, body, ip));
      case "telegram_code": return json(await telegramCode(body, ip));
      case "enquiry": return json(await enquiry(body, ip));
      case "job": return json(await job(body, req));
      default: throw new ApiError("BAD_REQUEST");
    }
  } catch (e) {
    if (e instanceof ApiError) {
      return json({ error: e.code, message: errorText[e.code] ?? errorText.SERVER_ERROR, detail: e.detail || undefined }, e.status);
    }
    console.error("unhandled", e);
    return json({ error: "SERVER_ERROR", message: errorText.SERVER_ERROR }, 500);
  }
});
