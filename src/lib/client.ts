// Browser helpers: Supabase client, API calls, cart, small DOM tools.
import { createClient } from '@supabase/supabase-js';

// Public values (safe to publish). Build variables override them.
export const SUPABASE_URL = (import.meta.env.PUBLIC_SUPABASE_URL as string) || 'https://svandmhmbvdibpxaxtrj.supabase.co';
const SUPABASE_KEY = (import.meta.env.PUBLIC_SUPABASE_KEY as string) || 'sb_publishable_2EkkW3dtObl1KozFzW-ESQ__wYQUFhS';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

export class ApiFail extends Error {
  constructor(public code: string, message: string) { super(message); }
}

/** Calls the public API (Edge Function). The server calculates all money. */
export async function api<T = any>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
    body: JSON.stringify({ action, ...body }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiFail(data.error ?? 'SERVER_ERROR', data.message ?? 'Something went wrong. Try again.');
  return data as T;
}

export const rm = (sen: number) => 'RM' + (sen / 100).toFixed(2);
export const orderNo = (n: number | string) => 'KG-' + n;
export const dateTime = (iso: string) =>
  new Intl.DateTimeFormat('en-MY', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

/** Same rule as the API: 012-345 6789 -> +60123456789. */
export function normalisePhone(input: string): string | null {
  let p = input.replace(/[\s\-().+]/g, '');
  p = p.startsWith('60') ? '+' + p : p.startsWith('0') ? '+6' + p : '';
  return /^\+60[1-9][0-9]{7,9}$/.test(p) ? p : null;
}
export const claimNo = (n: number | string) => 'C-' + n;
export const subNo = (n: number | string) => 'S-' + n;
/** For a time (ISO) or a plain date (2027-02-01). */
export const dayText = (iso: string) =>
  new Intl.DateTimeFormat('en-MY', { timeZone: 'Asia/Kuala_Lumpur', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
    .format(new Date(iso.length === 10 ? `${iso}T00:00:00+08:00` : iso));

// ---------------------------------------------------------------- cart (browser storage)

export interface CartLine { sku: string; qty: number; grind: string | null }
const CART_KEY = 'kg_cart';

export function getCart(): CartLine[] {
  try {
    const v = JSON.parse(localStorage.getItem(CART_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((l) => l && typeof l.sku === 'string' && l.qty > 0) : [];
  } catch { return []; }
}
export function setCart(lines: CartLine[]) {
  localStorage.setItem(CART_KEY, JSON.stringify(lines));
  document.querySelectorAll('[data-cart-count]').forEach((n) => (n.textContent = String(cartCount())));
}
export function addToCart(line: CartLine) {
  const cart = getCart();
  const found = cart.find((l) => l.sku === line.sku && l.grind === line.grind);
  if (found) found.qty += line.qty; else cart.push(line);
  setCart(cart);
}
export const cartCount = () => getCart().reduce((n, l) => n + l.qty, 0);

// ---------------------------------------------------------------- DOM

type Child = Node | string | null | undefined | false;
/** el('button', { class: 'x', onclick: fn }, 'Text') */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs: Record<string, any> = {}, ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'list' && k !== 'form') (node as any)[k] = v;
    else node.setAttribute(k, String(v));
  }
  for (const c of children) if (c) node.append(c);
  return node;
}
export const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
export function show(target: HTMLElement, ...children: Child[]) {
  target.replaceChildren(...(children.filter(Boolean) as (Node | string)[]));
}
export function uuid(): string {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}
