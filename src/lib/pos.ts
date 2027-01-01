// Shared code for the staff POS pages.
import { supabase, el, $ } from './client';
import { pos as t } from '../content/site';

export interface Staff { name: string; role: 'owner' | 'partner' }

/** Every POS page calls this first. No staff login = back to the login page. */
export async function requireStaff(): Promise<Staff> {
  const { data } = await supabase.auth.getSession();
  if (!data.session) { location.replace('/pos/'); return new Promise<Staff>(() => {}); } // page is leaving
  const { data: me } = await supabase.rpc('pos_whoami');
  if (!me) { await supabase.auth.signOut(); location.replace('/pos/?e=notstaff'); return new Promise<Staff>(() => {}); }
  const who = $('#pos-who');
  if (who) who.textContent = `${me.name} (${me.role})`;
  $('#pos-logout')?.addEventListener('click', async () => { await supabase.auth.signOut(); location.replace('/pos/'); });
  if (me.role !== 'owner') $('#nav-settings')?.remove();
  return me as Staff;
}

/** Calls a pos_* database function. Shows the error text if it fails. */
export async function call<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    const code = /KG:([A-Z_]+)/.exec(error.message)?.[1];
    const text = code ? `${codeText[code] ?? code}${error.details ? ` (${error.details})` : ''}` : error.message;
    flash(`${t.error}: ${text}`, true);
    throw error;
  }
  return data as T;
}

const codeText: Record<string, string> = {
  INSUFFICIENT_STOCK: 'Not enough stock',
  NOT_STAFF: 'You are not logged in as staff',
  NOT_OWNER: 'Only the owner can do this',
  BAD_STATUS: 'The order status does not permit this',
  REASON_REQUIRED: 'A reason is required',
  BAD_QTY: 'The quantity is not valid',
  BAD_DATE: 'The date is not valid (not in the future)',
  NOT_ORDERABLE: 'This product has no price',
  BAD_GRIND: 'Choose a grind',
  TOO_MANY_BAGS: 'Too many bags in one sale',
  EMPTY_CART: 'Add a product first',
  BAD_VALUE: 'The value is not valid',
  CODE_EXISTS: 'This code is already in the list. Change that package in its row',
  NOT_FOUND: 'Not found. Refresh the list',
  UNKNOWN_SKU: 'Unknown product',
  KEY_USED: 'The first try was saved, and this one is different. Check the list before you try again',
  GRANT_EXPIRED: 'The last day of these bags is over',
  NOT_ENOUGH_BAGS: 'The customer does not have this many bags left',
  NOT_IN_PLAN: 'This coffee is not part of the subscription',
  BAD_PAYMENT_METHOD: 'Choose cash or DuitNow',
  NOT_PAID: 'The customer did not pay yet. Mark it paid first',
  SUBSCRIPTION_FULL: 'All subscriber places are taken',
  SUBSCRIPTION_CLOSED: 'Plans have no price yet',
  BAD_PLAN: 'Choose a plan',
  BAD_NAME: 'Enter a name',
  BAD_PHONE: 'The phone number is not valid',
  BAD_EMAIL: 'The email is not valid',
  NO_CONSENT: 'Tick the consent box',
  NO_EXPIRY_CONSENT: 'Tick the box about the expiry',
};

export function flash(text: string, bad = false) {
  const box = $('#flash');
  if (!box) return alert(text);
  box.replaceChildren(el('p', { class: bad ? 'bad' : 'good', role: 'status' }, text));
  if (!bad) setTimeout(() => box.replaceChildren(), 6000);
}
