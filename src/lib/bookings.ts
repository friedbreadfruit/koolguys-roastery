// One booked claim with its buttons. Used on the Bookings page and on the Claim page.
import { el, $, show, rm, dayText, claimNo } from './client';
import { call, flash } from './pos';
import { pos, my } from '../content/site';
const t = pos.bookings;

export function bookingCard(c: any, reload: () => unknown): HTMLElement {
  const no = claimNo(c.claim_no);
  const open = c.status === 'booked' || c.status === 'ready';
  const due = c.payment_status === 'due';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date());
  const act = async (fn: string, args: Record<string, unknown>) => { try { await call(fn, { p_claim: c.id, ...args }); await reload(); } catch { /* call() shows the error */ } };
  const cancel = async () => {
    const reason = prompt(t.cancelReason, '');
    if (!reason) return;
    const send = (loss: boolean) => call('pos_cancel_claim', { p_claim: c.id, p_reason: reason, p_accept_loss: loss });
    try { await send(false); }
    catch (e) {
      if (!/KG:GRANT_EXPIRED/.test((e as Error).message) || !confirm(t.loss)) return;
      try { await send(true); } catch { return; /* call() shows the error */ }
      show($('#flash'));
    }
    await reload();
  };
  const button = (text: string, onclick: () => void, second = false) => el('button', { type: 'button', class: second ? 'secondary' : '', onclick }, text);
  const a = c.address ?? {};

  return el('article', { class: 'order' },
    el('p', {}, el('strong', {}, no), ' ', el('span', { class: 'tag' }, my.claimStatus[c.status]), ` · ${dayText(c.requested_for)}`,
      open && c.requested_for < today && el('span', { class: 'bad' }, ` ${t.late}`), ` · ${c.method === 'pickup' ? 'Pickup' : 'Delivery'}`),
    c.customer && el('p', {}, `${c.customer.name} · ${c.customer.phone}`, c.method === 'delivery' && el('br'), c.method === 'delivery' && [a.line1, a.line2, a.postcode, a.city, a.state].filter(Boolean).join(', ')),
    el('ul', {}, ...c.items.map((i: any) => el('li', {}, `${i.qty} x ${i.name}${i.grind ? ` (${i.grind})` : ''}`))),
    c.due_sen > 0 && el('p', { class: due && open ? 'bad' : '' }, due ? t.due(rm(c.due_sen)) : t.paid(rm(c.due_sen)), c.payment_ref ? ` · ${pos.orders.ref}: ${c.payment_ref}` : ''),
    c.tracking_no && el('p', {}, c.tracking_no),
    c.cancel_reason && el('p', { class: 'muted' }, `Cancel: ${c.cancel_reason}`),
    open && el('div', { class: 'row' },
      due && (c.method === 'delivery' || c.payment_ref) && button(t.confirmPay, () => { if (confirm(t.askPaid(no, rm(c.due_sen), c.payment_ref ?? ''))) act('pos_claim_confirm_payment', {}); }),
      c.method === 'pickup' && c.status === 'booked' && button(t.ready, () => act('pos_claim_ready', {})),
      c.method === 'pickup' && button(t.collect, () => {
        let method: string | null = null;
        if (due) {
          const answer = (prompt(t.counter(rm(c.due_sen), c.payment_ref ?? ''), 'c') ?? '').trim().toLowerCase();
          method = answer === 'c' ? 'cash' : answer === 'd' ? 'duitnow' : null;
          if (!method) return flash('Type c or d', true);
        }
        act('pos_claim_collect', { p_payment_method: method });
      }),
      c.method === 'delivery' && !due && button(t.ship, () => { const tr = prompt(t.tracking, ''); if (tr !== null) act('pos_claim_ship', { p_tracking_no: tr }); }),
      button(t.cancel, cancel, true)));
}
