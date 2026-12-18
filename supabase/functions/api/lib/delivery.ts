import { rpc } from "./db.ts";

export interface CartItem { sku: string; qty: number; grind?: string | null }

/**
 * The ONE place that decides a delivery fee (in sen).
 * v1: postcode zone table in the database. null = we do not deliver there yet.
 * Later: replace the body with a call to the EasyParcel rate API. Nothing else changes.
 */
export async function getDeliveryFee(postcode: string, _items: CartItem[]): Promise<number | null> {
  if (!/^[0-9]{5}$/.test(postcode ?? "")) return null;
  return await rpc<number | null>("delivery_fee_for", { p_postcode: postcode });
}
