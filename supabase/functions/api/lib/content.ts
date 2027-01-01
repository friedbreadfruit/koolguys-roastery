// All text that the server sends to customers and staff (emails, Telegram, API errors).
// The text of the web pages is in /src/content/site.ts.
import { orderNo, rm } from "./http.ts";

export const SHOP = {
  name: "Kool Guys Coffee Roastery",
  email: "koolguyscoffeeroastery@gmail.com",
  pickup: "No. G-6, Enigma Square, Jalan Puteri 3A/5, Bandar Bukit Mahkota, 43000 Kajang, Selangor",
};

/** Plain-text messages for the API error codes. The web page shows these. */
export const errorText: Record<string, string> = {
  EMPTY_CART: "Your cart is empty.",
  BAD_ITEM: "One item in your cart is not valid. Clear the cart and try again.",
  UNKNOWN_SKU: "One coffee in your cart is no longer available.",
  NOT_ORDERABLE: "One coffee in your cart is not on sale yet.",
  INSUFFICIENT_STOCK: "Sorry, there is not enough stock for one coffee in your cart.",
  TOO_MANY_BAGS: "The order is too large. Please contact us for a large order.",
  BAD_GRIND: "Choose a grind for each coffee.",
  BAD_NAME: "Enter your name.",
  BAD_PHONE: "Enter a Malaysian phone number, for example 012-345 6789.",
  BAD_EMAIL: "Enter a valid email address.",
  BAD_FULFILMENT: "Choose pickup or delivery.",
  BAD_ADDRESS: "Enter your address and a 5-digit postcode.",
  NO_DELIVERY: "We do not deliver to this postcode yet. Choose pickup, or contact us.",
  NO_CONSENT: "Tick the consent box to continue.",
  TOO_MANY_OPEN_ORDERS: "You have unpaid orders. Pay or wait for them to expire before you make a new order.",
  BAD_IDEMPOTENCY_KEY: "Reload the page and try again.",
  KEY_USED: "Your first try was saved. Look at your bookings below before you book again.",
  BAD_PAYMENT_REF: "Enter the payment reference from your banking app (4 to 40 letters and numbers).",
  BAD_STATUS: "This order cannot be changed now.",
  NOT_FOUND: "We cannot find this order.",
  LINK_NOT_FOUND: "There is nothing to show for this link. Check the link, or contact us.",
  SUBSCRIPTION_CLOSED: "The bean subscription is not open yet.",
  SUBSCRIPTION_FULL: "All places are taken. Join the waitlist and we will contact you.",
  BAD_PLAN: "Choose a plan and a term.",
  NO_EXPIRY_CONSENT: "Tick the box about the expiry of unclaimed bags to continue.",
  NOT_ENOUGH_BAGS: "You do not have this many bags left.",
  NOT_IN_PLAN: "One coffee is not part of the subscription.",
  BAD_CLAIM_DATE: "Choose a date.",
  DATE_TOO_EARLY: "This date is too soon. Choose a later date.",
  DATE_AFTER_EXPIRY: "This date is after the expiry date of your bags. Choose an earlier date.",
  CLAIM_LOCKED: "This booking cannot be cancelled online now. Contact us.",
  TELEGRAM_OFF: "Telegram reminders are not available yet.",
  BAD_BUSINESS: "Enter the name of your cafe or business.",
  BAD_AREA: "Enter your area, for example Kajang or Bangsar.",
  BAD_KG: "Enter the estimated kilograms per month as a number, for example 10.",
  BAD_PACKAGE: "Choose a package.",
  BAD_EVENT_DATE: "Choose the date of your event.",
  EVENT_TOO_SOON: "This date is too soon. Choose a later date, or WhatsApp us.",
  BAD_VENUE: "Enter the venue or the area of your event.",
  BAD_GUESTS: "Enter the number of guests as a number, for example 50.",
  RATE_LIMITED: "Too many tries. Wait some minutes and try again.",
  BAD_REQUEST: "The request is not valid.",
  SERVER_ERROR: "Something went wrong on our side. Try again.",
};

// deno-lint-ignore no-explicit-any
type Ctx = any;

function itemLines(order: Ctx): string {
  return (order.items ?? [])
    // deno-lint-ignore no-explicit-any
    .map((i: any) => `  ${i.qty} x ${i.name}${i.grind ? ` (${i.grind})` : ""}  ${rm(i.line_total_sen)}`)
    .join("\n");
}

function totals(order: Ctx): string {
  const lines = [`Subtotal: ${rm(order.subtotal_sen)}`];
  if (order.fulfilment === "delivery") lines.push(`Delivery: ${rm(order.delivery_fee_sen)}`);
  lines.push(`Total: ${rm(order.total_sen)}`);
  return lines.join("\n");
}

const footer = `\n\n${SHOP.name}\n${SHOP.pickup}`;

const day = (iso: string) =>
  new Intl.DateTimeFormat("en-MY", { timeZone: "Asia/Kuala_Lumpur", dateStyle: "medium" }).format(new Date(iso));
const bags = (n: number) => `${n} ${n === 1 ? "bag" : "bags"}`;
export const claimNo = (n: number | string) => "C-" + n;
export const subNo = (n: number | string) => "S-" + n;

/** The core text of each customer message. Email and Telegram use the same text. */
function customerMessage(event: string, ctx: Ctx): { subject: string; body: string } | null {
  const p = ctx.payload ?? {};
  const c = ctx.claim;
  const lines = (c?.items ?? [])
    // deno-lint-ignore no-explicit-any
    .map((i: any) => `  ${i.qty} x ${i.name}${i.grind ? ` (${i.grind})` : ""}`).join("\n");
  switch (event) {
    case "grant_reminder": {
      const when = p.days_left === 0 ? "today" : p.days_left === 1 ? "tomorrow" : `in ${p.days_left} days`;
      return {
        subject: `${bags(p.bags)} left - expires ${when}`,
        body: `You have ${bags(p.bags)} left. ${p.bags === 1 ? "It expires" : "They expire"} ${when}, on ${day(p.expires_on)}. ` +
          `Unclaimed bags are not refunded and do not carry over.\n\n` +
          (p.can_book === false ? "It is too late to book online. Take them at our roastery." : "Take them at our roastery, or book a claim on your page."),
      };
    }
    case "grant_added":
      return { subject: "Your new month of coffee has started", body: `A new month has started. We added ${bags(p.bags)} to your plan.` };
    case "grant_expired":
      return { subject: `${bags(p.bags)} expired`, body: `${bags(p.bags)} in your plan expired because they were not claimed in time.` };
    case "claim_booked":
      return c && {
        subject: `Booking ${claimNo(c.claim_no)} received`,
        body: `We received your booking ${claimNo(c.claim_no)} for ${day(c.requested_for)} (${c.method}).\n\n${lines}` +
          (c.method === "delivery" ? `\n\nDelivery to: ${[c.address?.line1, c.address?.line2, c.address?.postcode, c.address?.city, c.address?.state].filter(Boolean).join(", ")}` : "") +
          (c.due_sen > 0
            ? `\n\nTo pay: ${rm(c.due_sen)}. ` + (c.method === "delivery"
              ? "Pay on your page before we ship."
              : "Pay when you collect, or on your page.")
            : ""),
      };
    case "claim_ready":
      return c && { subject: `Booking ${claimNo(c.claim_no)} is ready for pickup`, body: `Your booking ${claimNo(c.claim_no)} is ready.\n\n${lines}\n\nPickup at: ${SHOP.pickup}` };
    case "claim_shipped":
      return c && {
        subject: `Booking ${claimNo(c.claim_no)} is shipped`,
        body: `We shipped your booking ${claimNo(c.claim_no)}.\n\n${lines}` + (c.tracking_no ? `\n\nTracking number: ${c.tracking_no}` : ""),
      };
    case "claim_cancelled": {
      if (!c) return null;
      const expired = p.reason === "plan_expired";
      const all = (c.items ?? []).reduce((n: number, i: { qty: number }) => n + i.qty, 0);
      const back = expired ? "" : p.returned === all ? " The bags are back in your plan."
        : p.returned > 0 ? ` ${bags(p.returned)} of ${all} are back in your plan. The other bags are past their last day.`
        : " The last day of these bags is over, so they are not back in your plan.";
      return {
        subject: `Booking ${claimNo(c.claim_no)} is cancelled`,
        body: `We cancelled your booking ${claimNo(c.claim_no)}.${back}\n` +
          `Reason: ${expired ? "you did not collect the bags before their last day" : p.reason ?? "-"}\n` +
          `If you paid for this booking, contact us at ${SHOP.email} with your payment reference.`,
      };
    }
    default:
      return null;
  }
}

/** Telegram text to a customer who turned it on. */
export function customerTelegramFor(event: string, ctx: Ctx): string | null {
  const m = customerMessage(event, ctx);
  return m && m.body + (ctx.token ? `\n\nYour page:\n${ctx.site_url}/my/${ctx.token}` : "");
}

function subscriptionEmail(event: string, ctx: Ctx): { subject: string; text: string } | null {
  const s = ctx.subscription;
  const no = subNo(s.sub_no);
  const link = ctx.token ? `${ctx.site_url}/my/${ctx.token}` : "";
  if (event === "sub_received" && !link) return null;   // paid, cancelled or replaced before this email went out
  const plan = `${s.plan_name}: ${bags(s.bags_per_month)} each month, ${s.months} ${s.months === 1 ? "month" : "months"}, ${rm(s.total_sen)}`;
  switch (event) {
    case "sub_received":
      return {
        subject: `Bean subscription ${no} received - payment needed`,
        text: `Hello ${s.contact_name},\n\nWe received your bean subscription ${no}.\n${plan}\n\n` +
          `To pay, open your private page. It shows our DuitNow QR code:\n${link}\n\n` +
          `Your plan starts on the day we confirm your payment.` + footer,
      };
    case "sub_activated":
      return {
        subject: `Your bean subscription ${no} has started`,
        text: `Hello ${s.contact_name},\n\nWe confirmed your payment. Your plan has started.\n${plan}\n\n` +
          `The bags of each month are valid for ${s.validity_days} days. Unclaimed bags expire, with no refund and no carry-over.\n\n` +
          (link
            ? `Your private page shows your bags, the expiry date and a QR code for our counter. Do not share this link:\n${link}`
            : `Your private link is not in this email, because we must first check that it goes to the correct person. Ask us for it: ${SHOP.email}, or at our counter.`) + footer,
      };
    case "sub_cancelled":
      return {
        subject: `Bean subscription ${no} is cancelled`,
        text: `Hello ${s.contact_name},\n\nYour bean subscription ${no} is cancelled` +
          (ctx.payload?.reason === "unpaid_timeout" ? " because we did not receive a payment in time." : `.\nReason: ${ctx.payload?.reason ?? "-"}`) +
          `\nIf you paid, reply to this email with your payment reference.` + footer,
      };
    case "new_subscription": // to the shop mailbox
      return { subject: `New bean subscription ${no} - ${rm(s.total_sen)}`, text: `New bean subscription ${no}.\n${plan}\n\nOpen the POS:\n${ctx.site_url}/pos/subscriptions/` };
    default:
      return null;
  }
}

/** Emails to the customer and to the shop. Returns null for an unknown event. */
export function emailFor(event: string, ctx: Ctx): { subject: string; text: string } | null {
  // Queue it by hand with recipient 'shop' to check the Gmail password. See README.
  if (event === "email_test") {
    return { subject: "Test email from your shop system", text: `Email works. The shop can now send order messages.\n\nYou do not need to do anything.\n${ctx.site_url}` };
  }
  // A new enquiry, to the shop mailbox. No phone number and no person's name: they are in /pos.
  if (event === "lead_new") {
    const p = ctx.payload ?? {};
    const open = `\n\nOpen the leads list for the phone number:\n${ctx.site_url}/pos/leads/`;
    return p.type === "wholesale"
      ? {
        subject: `New wholesale enquiry - ${p.business}`,
        text: `New wholesale enquiry from the website.\n\nBusiness: ${p.business}\nArea: ${p.area}\nEstimate: ${p.kg_per_month} kg per month` + open,
      }
      : {
        subject: `New event enquiry - ${p.package_name}, ${day(p.event_date)}`,
        text: `New event enquiry from the website.\n\nPackage: ${p.package_name}\nDate: ${day(p.event_date)}\nVenue or area: ${p.venue}\nGuests: ${p.guests}` + open,
      };
  }
  if (ctx.subscription) return subscriptionEmail(event, ctx);
  if (ctx.customer_name) {
    const m = customerMessage(event, ctx);
    return m && {
      subject: m.subject,
      text: `Hello ${ctx.customer_name},\n\n${m.body}` + (ctx.token ? `\n\nYour private page:\n${ctx.site_url}/my/${ctx.token}` : "") + footer,
    };
  }
  const o = ctx.order;
  if (!o) return null;
  const no = orderNo(o.order_no);
  const link = ctx.token ? `${ctx.site_url}/order/${ctx.token}` : "";
  const where = o.fulfilment === "pickup" ? `Pickup at: ${SHOP.pickup}` : "Delivery to the address in your order.";

  switch (event) {
    case "order_received":
      return {
        subject: `Order ${no} received - payment needed`,
        text: `Hello ${o.contact_name},\n\nWe received your order ${no}.\n\n${itemLines(o)}\n\n${totals(o)}\n\n${where}\n\n` +
          `To pay, open your private order page. It shows our DuitNow QR code:\n${link}\n\n` +
          `After you pay, type the payment reference on that page. We then confirm your payment.\n` +
          `We hold your coffee until the time shown on the order page. An unpaid order is then cancelled.` + footer,
      };
    case "payment_confirmed":
      return {
        subject: `Order ${no} - payment confirmed`,
        text: `Hello ${o.contact_name},\n\nWe confirmed your payment of ${rm(o.total_sen)} for order ${no}.\n` +
          `We will tell you when it is ready.\n\n${where}\n\nYour order page:\n${link}` + footer,
      };
    case "order_ready":
      return o.fulfilment === "pickup"
        ? {
          subject: `Order ${no} is ready for pickup`,
          text: `Hello ${o.contact_name},\n\nYour order ${no} is ready.\n\n${where}\n\nYour order page:\n${link}` + footer,
        }
        : {
          subject: `Order ${no} is shipped`,
          text: `Hello ${o.contact_name},\n\nWe shipped your order ${no}.` +
            (o.tracking_no ? `\nTracking number: ${o.tracking_no}` : "") + `\n\nYour order page:\n${link}` + footer,
        };
    case "order_cancelled":
      return {
        subject: `Order ${no} is cancelled`,
        text: `Hello ${o.contact_name},\n\nYour order ${no} is cancelled` +
          (ctx.payload?.reason === "unpaid_timeout" ? " because we did not receive a payment in time." : ".") +
          `\nIf you paid, reply to this email with your payment reference.` + footer,
      };
    case "new_order": // to the shop mailbox
      return {
        subject: `New web order ${no} - ${rm(o.total_sen)}`,
        text: `New web order ${no} (${o.fulfilment}).\n\n${itemLines(o)}\n\n${totals(o)}\n\nOpen the POS:\n${ctx.site_url}/pos/orders/`,
      };
    default:
      return null;
  }
}

/** Answers of the bot in a private chat. */
export const botText = {
  linked: "Done. You will get your Kool Guys coffee reminders here. Send /stop to stop them.",
  badCode: "This link is not valid any more. Open your private page again and tap \"Get reminders on Telegram\".",
  stopped: "Reminders on Telegram are off. You still get them by email.",
  hello: "Hello from Kool Guys Coffee Roastery. To get reminders here, open your private page and tap \"Get reminders on Telegram\".",
};

/** Telegram text for the STAFF GROUP. No customer name, phone or address here. */
export function telegramFor(event: string, ctx: Ctx): string | null {
  const p = ctx.payload ?? {};
  const pos = `${ctx.site_url}/pos/orders/`;
  switch (event) {
    case "new_order":
      return `New web order ${orderNo(p.order_no)}.\n${pos}`;
    case "payment_ref_submitted":
      return `Payment reference submitted for ${orderNo(p.order_no)}. Check the bank and confirm.\n${pos}`;
    case "new_subscription":
      return `New bean subscription ${subNo(p.sub_no)}.\n${ctx.site_url}/pos/subscriptions/`;
    case "sub_ref_submitted":
      return `Payment reference submitted for ${subNo(p.sub_no)}. Check the bank and confirm.\n${ctx.site_url}/pos/subscriptions/`;
    case "lead_new":
      return `New ${p.type === "wholesale" ? "wholesale" : "event"} enquiry from the website.\n${ctx.site_url}/pos/leads/`;
    case "waitlist_joined":
      return `One more person on the subscription waitlist.\n${ctx.site_url}/pos/subscriptions/`;
    case "claim_booked":
      return `Claim ${claimNo(p.claim_no)} booked for ${day(p.date)} (${p.method}).\n${ctx.site_url}/pos/bookings/`;
    case "claim_cancelled":
      return `Claim ${claimNo(p.claim_no)} is cancelled by the customer.\n${ctx.site_url}/pos/bookings/`;
    case "claim_paid_expired":
      return `Claim ${claimNo(p.claim_no)} was not collected before the last day and is cancelled. ` +
        (p.confirmed ? `The customer already paid ${rm(p.due_sen)}. Decide about this money.` : `The customer sent a payment reference for ${rm(p.due_sen)} that nobody confirmed. Check the bank first.`) + `\n${ctx.site_url}/pos/bookings/`;
    case "claim_ref_submitted":
      return `Payment reference submitted for claim ${claimNo(p.claim_no)}. Check the bank and confirm.\n${ctx.site_url}/pos/bookings/`;
    case "low_stock":
      return `Low stock: ${p.sku} has ${p.available} bag(s).\n${ctx.site_url}/pos/stock/`;
    case "daily_summary": {
      const low = (p.low_stock ?? []).map((s: { sku: string; available: number }) => `${s.sku} (${s.available})`).join(", ");
      return `Daily summary for ${p.date}\n` +
        `Web orders: ${p.orders_web} | POS sales: ${p.sales_pos}\n` +
        `Waiting for payment: ${p.waiting_payment}\n` +
        `Payment to confirm: ${p.to_confirm}\n` +
        `To prepare: ${p.to_prepare} | Ready: ${p.ready}\n` +
        (p.subs_waiting || p.subs_to_confirm || p.claims_today
          ? `Subscriptions waiting for payment: ${p.subs_waiting} | to confirm: ${p.subs_to_confirm} | Claims due today: ${p.claims_today}\n` : "") +
        `Low stock: ${low || "none"}\n${pos}`;
    }
    default:
      return null;
  }
}
