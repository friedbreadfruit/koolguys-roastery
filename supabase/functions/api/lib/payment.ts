import { db, rpc } from "./db.ts";

/**
 * Payment module. v1 = DuitNow QR + a reference that the customer types.
 * Staff confirm the payment in /pos.
 *
 * To add a gateway later: write a second provider with the same two functions
 * (instructions = hosted checkout URL, submit = not used; a webhook calls the
 * database function that marks the order paid) and switch `provider` below.
 */
export interface PaymentInstructions {
  method: "duitnow_manual";
  qr_url: string;
  account_name: string;
  amount_sen: number;
}

export interface PaymentProvider {
  // deno-lint-ignore no-explicit-any
  instructions(order: any): Promise<PaymentInstructions | null>;
  submitReference(token: string, ref: string): Promise<void>;
}

const duitnowManual: PaymentProvider = {
  async instructions(order) {
    if (order.status !== "pending_payment") return null;
    const { data } = await db()
      .from("settings").select("key, value").in("key", ["duitnow_qr_url", "duitnow_account_name"]);
    const s = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
    return {
      method: "duitnow_manual",
      qr_url: s.duitnow_qr_url ?? "/duitnow-qr.png",
      account_name: s.duitnow_account_name ?? "",
      amount_sen: order.total_sen,
    };
  },
  async submitReference(token, ref) {
    await rpc("submit_payment_ref", { p_token: token, p_ref: ref });
  },
};

export const provider: PaymentProvider = duitnowManual;
