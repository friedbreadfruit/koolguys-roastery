import { rpc } from "./db.ts";

export interface CartItem { sku: string; qty: number; grind?: string | null }

/**
 * The ONE place that decides a delivery fee (in sen).
 * v1: zone table in the database: minimum fee + an extra for each bag after the included bags.
 * null = we do not deliver there yet.
 * Later: replace the body with a call to the EasyParcel rate API. Nothing else changes.
 */
export async function getDeliveryFee(postcode: string, items: CartItem[]): Promise<number | null> {
  if (!/^[0-9]{5}$/.test(postcode ?? "")) return null;
  return await rpc<number | null>("delivery_fee_for", { p_postcode: postcode, p_items: items });
}
