// All text that the server sends to customers and staff (emails, Telegram, API errors).
// The text of the web pages is in /src/content/site.ts.
import { orderNo, rm } from "./http.ts";

export const SHOP = {
  name: "Kool Guys Coffee Roastery",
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
  BAD_PAYMENT_REF: "Enter the payment reference from your banking app (4 to 40 letters and numbers).",
  BAD_STATUS: "This order cannot be changed now.",
  NOT_FOUND: "We cannot find this order.",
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

/** Emails to the customer and to the shop. Returns null for an unknown event. */
export function emailFor(event: string, ctx: Ctx): { subject: string; text: string } | null {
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

/** Telegram text for the STAFF GROUP. No customer name, phone or address here. */
export function telegramFor(event: string, ctx: Ctx): string | null {
  const p = ctx.payload ?? {};
  const pos = `${ctx.site_url}/pos/orders/`;
  switch (event) {
    case "new_order":
      return `New web order ${orderNo(p.order_no)}.\n${pos}`;
    case "payment_ref_submitted":
      return `Payment reference submitted for ${orderNo(p.order_no)}. Check the bank and confirm.\n${pos}`;
    case "low_stock":
      return `Low stock: ${p.sku} has ${p.available} bag(s).\n${ctx.site_url}/pos/stock/`;
    case "daily_summary": {
      const low = (p.low_stock ?? []).map((s: { sku: string; available: number }) => `${s.sku} (${s.available})`).join(", ");
      return `Daily summary for ${p.date}\n` +
        `Web orders: ${p.orders_web} | POS sales: ${p.sales_pos}\n` +
        `Waiting for payment: ${p.waiting_payment}\n` +
        `Payment to confirm: ${p.to_confirm}\n` +
        `To prepare: ${p.to_prepare} | Ready: ${p.ready}\n` +
        `Low stock: ${low || "none"}\n${pos}`;
    }
    default:
      return null;
  }
}
