// Stage 3 in a real browser against the LOCAL stack (see local-stack.mjs). It never uses the live project.
// Run: KG_POSTGREST=... KG_DENO=... node tests/e2e/stage3.e2e.mjs
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { start } from './local-stack.mjs';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.env.E2E_SHOTS;
const step = (s) => console.log(`ok - ${s}`);
const stack = await start(5410);
const db = (q, p) => stack.admin.query(q, p).then((r) => r.rows);
execFileSync('npx', ['astro', 'build', '--outDir', 'dist-local'], { stdio: 'ignore', env: { ...process.env, PUBLIC_SUPABASE_URL: stack.url, PUBLIC_SUPABASE_KEY: 'local' } });
const site = await serve(4397, 'dist-local');
const BASE = 'http://localhost:4397';
const api = async (body, headers = {}) => { const r = await fetch(`${stack.url}/functions/v1/api`, { method: 'POST', headers, body: JSON.stringify(body) }); return [r.status, await r.json()]; };
const sentList = async () => (await fetch(`${stack.url}/functions/v1/api?sent=1`)).json();
const browser = await chromium.launch();
const errors = [];
try {
  await db(`update settings set value = 'true' where key = 'notify_telegram_enabled'`);
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const tabletCtx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  const me = await phoneCtx.newPage(), pos = await tabletCtx.newPage();
  for (const p of [me, pos]) p.on('pageerror', (e) => errors.push(String(e)));
  const shot = async (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
  // WhatsApp is not opened for real: the test catches the address.
  let wa = [];
  await phoneCtx.route('https://wa.me/**', (route) => { wa.push(route.request().url()); route.fulfill({ contentType: 'text/html', body: '<p>whatsapp</p>' }); });
  const waText = () => decodeURIComponent(new URL(wa.at(-1)).searchParams.get('text'));
  const before = (await sentList()).length;   // the API sends the alerts in the background, right after each form
  const firstDate = (await db(`select (kl_today() + 7)::text as d`))[0].d;
  const eventDate = (await db(`select (kl_today() + 40)::text as d`))[0].d;

  // ---- /wholesale
  await me.goto(BASE);
  await me.getByRole('link', { name: 'Wholesale' }).click();
  await me.waitForURL(/wholesale/);
  const wsText = await me.locator('main').innerText();
  assert.match(wsText, /We supply cafes and offices/);
  assert.match(wsText, /WhatsApp us for the wholesale plan/);
  assert.doesNotMatch(wsText, /RM ?[0-9]|price list|tier|per kg/i);
  assert.equal(await me.locator('#form > input').count(), 4);                           // a 4-field form (the honeypot is not a direct child)
  await shot(me, 's3-wholesale');

  await me.click('button[type=submit]');                                                    // empty form
  assert.equal((await db(`select count(*)::int as n from leads`))[0].n, 0);
  await me.fill('#business', 'Kopi Kita Cafe'); await me.fill('#area', 'Bangi'); await me.fill('#phone', '12345'); await me.fill('#kg', '12');
  await me.check('#consent'); await me.click('button[type=submit]');
  await me.getByText('Enter a Malaysian phone number').waitFor();
  assert.equal(wa.length, 0);
  assert.equal((await db(`select count(*)::int as n from leads`))[0].n, 0);
  step('/wholesale: no prices on the page; an empty form and a wrong phone number save nothing');

  await me.fill('#phone', '012-345 6789');
  await me.click('button[type=submit]');
  await me.waitForURL(/wa\.me/);
  assert.match(wa[0], /^https:\/\/wa\.me\/60127811730\?text=/);
  assert.equal(waText(), 'Hi Kool Guys, please send me the wholesale plan.\nBusiness: Kopi Kita Cafe\nArea: Bangi\nPhone: +60123456789\nEstimated kg per month: 12');
  let leads = await db(`select * from leads order by created_at`);
  assert.equal(leads.length, 1);
  assert.deepEqual([leads[0].type, leads[0].source, leads[0].status], ['wholesale', 'web', 'new']);
  assert.deepEqual(leads[0].payload, { business: 'Kopi Kita Cafe', area: 'Bangi', phone: '+60123456789', kg_per_month: 12 });
  step('/wholesale: the lead is saved (wholesale, web), then WhatsApp opens with the 4 answers');

  // ---- /events
  await me.goto(`${BASE}/events/`);
  await me.locator('#packages .card').nth(3).waitFor();
  assert.deepEqual(await me.locator('#packages .card h3').allInnerTexts(), ['Filter brew bar', 'Espresso bar', 'Cupping session', 'Brew workshop']);
  assert.doesNotMatch(await me.locator('main').innerText(), /RM ?[0-9]|price/i);
  assert.equal(await me.locator('#date').getAttribute('min'), firstDate);
  await shot(me, 's3-events');
  await me.fill('#name', 'Aina Test'); await me.fill('#phone', '+60 11-2300 7870'); await me.selectOption('#package', 'ESPRESSO_BAR');
  await me.fill('#date', eventDate); await me.fill('#venue', 'Dewan Kajang'); await me.fill('#guests', '80');
  await me.fill('#message', 'Morning session.\nHalal venue.'); await me.check('#consent');
  wa = [];
  await me.click('button[type=submit]');
  await me.waitForURL(/wa\.me/);
  assert.match(waText(), /^Hi Kool Guys, I have an event enquiry\.\nName: Aina Test\nPhone: \+601123007870\nPackage: Espresso bar\nEvent date: .+\nVenue or area: Dewan Kajang\nGuests: 80\nMessage: Morning session\. Halal venue\.$/);
  leads = await db(`select * from leads order by created_at`);
  assert.equal(leads.length, 2);
  assert.deepEqual(leads[1].payload, { name: 'Aina Test', phone: '+601123007870', package: 'ESPRESSO_BAR', package_name: 'Espresso bar',
    event_date: eventDate, venue: 'Dewan Kajang', guests: 80, message: 'Morning session.\nHalal venue.' });
  step('/events: 4 packages from the database, no prices; the lead is saved (event), then WhatsApp opens');

  // ---- alerts
  await api({ action: 'job', job: 'dispatch' }, { 'x-cron-secret': 'cron-secret' });
  await new Promise((r) => setTimeout(r, 500));
  const sent = (await sentList()).slice(before);
  assert.deepEqual(sent.map((s) => [s.chat_id, s.text]).sort(), [
    ['-100', `New event enquiry from the website.\n${(await db(`select value #>> '{}' as v from settings where key = 'site_url'`))[0].v}/pos/leads/`],
    ['-100', `New wholesale enquiry from the website.\n${(await db(`select value #>> '{}' as v from settings where key = 'site_url'`))[0].v}/pos/leads/`],
  ]);
  for (const s of sent) assert.doesNotMatch(s.text, /6012|6011|Aina|Kopi/);
  const mail = JSON.parse(execFileSync(process.env.KG_DENO, ['eval', '--node-modules-dir=none', `
    import { emailFor } from "./supabase/functions/api/lib/content.ts";
    const rows = ${JSON.stringify((await db(`select payload from notifications_log where event = 'lead_new' and channel = 'email' order by id`)).map((r) => r.payload))};
    console.log(JSON.stringify(rows.map((payload) => emailFor("lead_new", { site_url: "https://shop.test", payload }))));`], { encoding: 'utf8' }));
  assert.equal(mail[0].subject, 'New wholesale enquiry - Kopi Kita Cafe');
  assert.match(mail[0].text, /Business: Kopi Kita Cafe\nArea: Bangi\nEstimate: 12 kg per month[\s\S]*https:\/\/shop\.test\/pos\/leads\//);
  assert.match(mail[1].subject, /^New event enquiry - Espresso bar, /);
  for (const m of mail) assert.doesNotMatch(m.subject + m.text, /\+60|0123456789|Aina/);
  step('alerts: Telegram gets the type and the /pos link only; the shop email has no phone number and no name');

  // ---- /pos leads
  await pos.goto(`${BASE}/pos/leads/`);
  await pos.waitForURL(/\/pos\/$/);                                                          // no login = no list
  await pos.fill('#email', 'partner@test.local'); await pos.fill('#password', 'x'); await pos.click('button[type=submit]');
  await pos.waitForURL(/orders/);
  await pos.getByRole('link', { name: 'Leads' }).click();
  await pos.locator('article.order').nth(1).waitFor();
  assert.equal(await pos.locator('#count').innerText(), '2 leads');
  const card = pos.locator('article.order', { hasText: 'Kopi Kita Cafe' });
  assert.match(await card.innerText(), /Wholesale[\s\S]*Bangi[\s\S]*\+60123456789[\s\S]*12/);
  assert.match(await card.getByRole('link', { name: 'WhatsApp this lead' }).getAttribute('href'), /^https:\/\/wa\.me\/60123456789\?text=Hi%20Kopi%20Kita%20Cafe/);
  await card.getByLabel('Status').selectOption('sampled');
  await card.getByLabel('Notes').fill('Sent 2 bags on Monday.');
  await card.getByRole('button', { name: 'Save' }).click();
  await pos.locator('#flash .good').waitFor();
  const partner = (await db(`select user_id from staff where role = 'partner'`))[0].user_id;
  let l = (await db(`select * from leads where type = 'wholesale'`))[0];
  assert.deepEqual([l.status, l.notes, l.owner_staff_id], ['sampled', 'Sent 2 bags on Monday.', partner]);
  await shot(pos, 's3-leads');

  const ownerName = (await db(`select name from staff where role = 'owner'`))[0].name;
  const card2 = pos.locator('article.order', { hasText: 'Kopi Kita Cafe' });
  await card2.getByLabel('Owner').selectOption({ label: ownerName });                         // hand over
  await card2.getByLabel('Status').selectOption('won');
  await card2.getByRole('button', { name: 'Save' }).click();
  await pos.locator('article.order', { hasText: 'Kopi Kita Cafe' }).waitFor({ state: 'detached' });   // "Open" does not show a won lead
  l = (await db(`select l.status, s.role from leads l join staff s on s.user_id = l.owner_staff_id where l.type = 'wholesale'`))[0];
  assert.deepEqual([l.status, l.role], ['won', 'owner']);
  await pos.locator('#statuses').getByRole('button', { name: 'Won' }).click();
  await pos.locator('article.order', { hasText: 'Kopi Kita Cafe' }).waitFor();
  await pos.locator('#types').getByRole('button', { name: 'Events' }).click();
  await pos.getByText('No leads here.').waitFor();
  await pos.locator('#statuses').getByRole('button', { name: 'Open' }).click();
  await pos.locator('article.order', { hasText: 'Aina Test' }).waitFor();
  step('/pos leads: login needed; status, owner and notes are saved; the filters work');

  // ---- the owner changes a package, with no new code
  await pos.evaluate(() => { localStorage.clear(); });
  await pos.goto(`${BASE}/pos/`);
  await pos.fill('#email', 'owner@test.local'); await pos.fill('#password', 'x'); await pos.click('button[type=submit]');
  await pos.waitForURL(/orders/);
  await pos.goto(`${BASE}/pos/settings/`);
  const row = pos.locator('#packages tr', { hasText: 'CUPPING' });
  await row.locator('input[type=text]').fill('Coffee tasting');
  await row.getByRole('button', { name: 'Save' }).click();
  await pos.locator('#flash .good').waitFor();
  const w = pos.locator('#packages tr', { hasText: 'WORKSHOP' });
  await w.locator('input[type=checkbox]').uncheck(); await w.getByRole('button', { name: 'Save' }).click();
  await pos.waitForTimeout(600);
  assert.ok(await pos.locator('#rules tr', { hasText: 'enquiry_whatsapp' }).count());
  assert.ok(await pos.locator('#rules tr', { hasText: 'event_min_days' }).count());
  await me.goto(`${BASE}/events/`);
  await me.locator('#packages .card').nth(2).waitFor();
  assert.deepEqual(await me.locator('#packages .card h3').allInnerTexts(), ['Filter brew bar', 'Espresso bar', 'Coffee tasting']);
  step('/pos settings: the owner changes and hides a package; /events shows the change');

  // ---- API abuse
  const ok = (over = {}) => ({ action: 'enquiry', type: 'wholesale', idempotency_key: crypto.randomUUID(), business: 'Test Cafe', area: 'KL', phone: '0198887777', kg_per_month: '5', consent: true, ...over });
  assert.equal((await api(ok({ website: 'http://spam' })))[1].error, 'BAD_REQUEST');
  assert.equal((await api(ok({ consent: false })))[1].error, 'NO_CONSENT');
  assert.equal((await api(ok({ type: 'waitlist' })))[1].error, 'BAD_REQUEST');
  assert.equal((await api(ok({ idempotency_key: 'x' })))[1].error, 'BAD_IDEMPOTENCY_KEY');
  assert.equal((await api({ action: 'enquiry', type: 'event', idempotency_key: crypto.randomUUID(), name: 'A', phone: '0198887777', package: 'FILTER_BAR', event_date: (await db(`select (kl_today() + 3)::text as d`))[0].d, venue: 'KL', guests: '10', consent: true }))[1].error, 'EVENT_TOO_SOON');
  assert.equal((await api(ok({ kg_per_month: '5', price_sen: 1, status: 'won', owner_staff_id: partner, source: 'staff' })))[0], 200);   // extra values are ignored
  const extra = (await db(`select * from leads where payload->>'business' = 'Test Cafe'`))[0];
  assert.deepEqual([extra.status, extra.source, extra.owner_staff_id, Object.keys(extra.payload).sort().join()], ['new', 'web', null, 'area,business,kg_per_month,phone']);
  assert.equal((await api(ok({ phone: '0197776666' })))[0], 200);                             // 5th call from this address in the hour
  const [code, body] = await api(ok({ phone: '0196665555' }));
  assert.deepEqual([code, body.error], [429, 'RATE_LIMITED']);
  assert.equal((await db(`select count(*)::int as n from leads`))[0].n, 4);
  step('API: honeypot, no consent, wrong type, early date and the 6th call in one hour are refused; extra values are ignored');

  assert.deepEqual(errors, [], 'no JavaScript errors in the pages');
  console.log('\nSTAGE 3 E2E PASSED');
} finally {
  await browser.close(); site.close(); await stack.stop();
}
process.exit(0);
