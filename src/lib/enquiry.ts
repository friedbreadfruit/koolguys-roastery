// Shared code of the enquiry pages (/wholesale and /events):
// save the answers as a lead, then open WhatsApp with the answers filled in.
import { api, ApiFail, el, $, show, uuid, supabase } from './client';
import { business, enquiry as t } from '../content/site';

export interface Catalog { whatsapp: string; event_min_days: number; event_first_date: string; packages: { code: string; name: string; description: string }[] }

/** The public number is the fallback if the settings cannot be read. */
const fallbackNumber = business.phone.replace(/\D/g, '');

export async function loadCatalog(): Promise<Catalog | null> {
  const { data, error } = await supabase.rpc('enquiry_catalog');
  return error || !data ? null : (data as Catalog);
}

/** https://wa.me/<number>?text=<intro + one line for each answer> */
export function waLink(number: string | undefined, intro: string, lines: [string, string][]): string {
  const digits = (number || '').replace(/\D/g, '') || fallbackNumber;
  const text = [intro, ...lines.filter(([, v]) => v.trim() !== '').map(([k, v]) => `${k}: ${v.trim()}`)].join('\n');
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/**
 * Connects a form. `answers()` gives the values for the API, `link()` gives the WhatsApp link.
 * One idempotency key for each form until the server accepts it: a double tap makes one lead.
 */
export function connect(opts: { type: 'wholesale' | 'event'; form: HTMLFormElement; answers: () => Record<string, unknown>; link: () => string }) {
  const { form, type } = opts;
  const err = $('#error');
  const store = `kg_enquiry_${type}`;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    show(err);
    if (!form.reportValidity()) return;
    const btn = form.querySelector('button[type=submit]') as HTMLButtonElement;
    btn.disabled = true; btn.textContent = t.submitting;
    const key = sessionStorage.getItem(store) ?? uuid();
    sessionStorage.setItem(store, key);
    const url = opts.link();
    try {
      await api('enquiry', {
        type, idempotency_key: key, ...opts.answers(),
        website: (form.elements.namedItem('website') as HTMLInputElement).value,
        consent: (form.elements.namedItem('consent') as HTMLInputElement).checked,
      });
      sessionStorage.removeItem(store);
      form.hidden = true;
      show($('#msg'), el('h2', {}, t.doneTitle), el('p', {}, t.doneText),
        el('p', {}, el('a', { href: url, rel: 'noopener', id: 'wa-link' }, t.openWhatsapp)));
      $('#msg').focus();
      // The same tab: a new window after a network call is blocked on phones.
      setTimeout(() => { location.href = url; }, 700);
    } catch (x) {
      const code = x instanceof ApiFail ? x.code : '';
      if (code && code !== 'SERVER_ERROR') sessionStorage.removeItem(store);
      btn.disabled = false; btn.textContent = t.submit;
      // Our side failed: the customer can still reach us.
      const ours = !code || code === 'SERVER_ERROR' || code === 'RATE_LIMITED';
      show(err, (x as Error).message, ours && ' ', ours && t.failWhatsapp, ours && ' ', ours && el('a', { href: url, rel: 'noopener' }, t.openWhatsapp));
    }
  });
}
