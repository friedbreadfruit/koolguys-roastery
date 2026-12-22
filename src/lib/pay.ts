// The DuitNow payment step. Used by the order page and the subscription page.
import { el, rm, dateTime } from './client';
import { order as t } from '../content/site';

export interface PayBox {
  qr_url: string; account_name: string; amount_sen: number; pay_by?: string | null;
  title?: string; note?: string;
  send: (ref: string) => Promise<void>;
}

let n = 0;
export function payBox(p: PayBox): HTMLElement {
  const id = `ref${++n}`;
  const ref = el('input', { id, type: 'text', required: true, minLength: 4, maxLength: 40, autocomplete: 'off' });
  const err = el('p', { class: 'bad', role: 'alert' });
  return el('section', { class: 'card' },
    el('h2', {}, p.title ?? t.payTitle),
    p.note && el('p', {}, p.note),
    el('ol', {},
      el('li', {}, p.qr_url ? t.payStep1 : t.payStep1Transfer),
      el('li', {}, el('strong', {}, t.payStep2(rm(p.amount_sen)))),
      el('li', {}, t.payStep3)),
    // An empty duitnow_qr_url setting means: no QR yet, pay by transfer to the account shown below.
    ...(p.qr_url ? [el('p', {}, el('img', { class: 'qr', src: p.qr_url, alt: 'DuitNow QR', width: 300, height: 300 }), el('br'), el('a', { href: p.qr_url, download: 'koolguys-duitnow-qr.png' }, t.saveQr))] : []),
    el('p', {}, `${t.payTo}: `, el('strong', {}, p.account_name)),
    p.pay_by && el('p', {}, `${t.payBy}: `, el('strong', {}, dateTime(p.pay_by)), el('br'), el('span', { class: 'muted' }, t.payByNote)),
    el('form', {
      onsubmit: async (e: Event) => {
        e.preventDefault();
        err.textContent = '';
        try { await p.send(ref.value); } catch (x) { err.textContent = (x as Error).message; }
      },
    }, el('label', { htmlFor: id }, t.refLabel), ref, err, el('p', {}, el('button', { type: 'submit' }, t.refSubmit))));
}
