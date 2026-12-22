// Stage 2 in a real browser against the LOCAL stack (see local-stack.mjs). It never uses the live project.
// Run: KG_POSTGREST=... KG_DENO=... node tests/e2e/stage2.e2e.mjs
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { start } from './local-stack.mjs';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.env.E2E_SHOTS;
const step = (s) => console.log(`ok - ${s}`);
const stack = await start();
const db = (q, p) => stack.admin.query(q, p).then((r) => r.rows);
execFileSync('npx', ['astro', 'build', '--outDir', 'dist-local'], { stdio: 'ignore', env: { ...process.env, PUBLIC_SUPABASE_URL: stack.url, PUBLIC_SUPABASE_KEY: 'local' } });
const site = await serve(4398, 'dist-local');
const BASE = 'http://localhost:4398';
const api = async (body, headers = {}, q = '') => { const r = await fetch(`${stack.url}/functions/v1/api${q}`, { method: 'POST', headers, body: JSON.stringify(body) }); return [r.status, await r.json()]; };
const browser = await chromium.launch();
const errors = [];
try {
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const tabletCtx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  const me = await phoneCtx.newPage(), pos = await tabletCtx.newPage();
  for (const p of [me, pos]) p.on('pageerror', (e) => errors.push(String(e)));
  let answers = [];                                      // answers to the next prompts, in order
  let dialogs = [];
  pos.on('dialog', (d) => { dialogs.push(`${d.message()} ${d.defaultValue()}`); d.accept(d.type() === 'prompt' ? answers.shift() ?? d.defaultValue() : undefined); });
  me.on('dialog', (d) => d.accept());
  const shot = async (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
  const stock = async (sku) => (await db(`select _stock_available($1) as n`, [sku]))[0].n;

  await me.goto(`${BASE}/subscribe/`);
  await me.getByText('not open yet').waitFor();
  await me.goto(BASE); await me.locator('.card').nth(1).waitFor();
  assert.equal(await me.locator('#sub').isVisible(), false);
  await me.goto(`${BASE}/terms/`); await me.waitForTimeout(500);
  assert.equal(await me.locator('#subscription').isVisible(), false);
  step('closed: /subscribe says "not open", the shop and the terms do not show it');

  // the owner sets the price and opens the subscription
  await pos.goto(`${BASE}/pos/`);
  await pos.fill('#email', 'owner@test.local'); await pos.fill('#password', 'x'); await pos.click('button[type=submit]');
  await pos.waitForURL(/orders/);
  await pos.goto(`${BASE}/pos/settings/`);
  const bh = pos.locator('#products tr', { hasText: 'Bad Habit' });
  await bh.locator('input[type=number]').fill('70'); await bh.getByRole('button').click(); await pos.locator('#flash .good').waitFor();
  const sw = pos.locator('#rules tr', { hasText: 'subscription_enabled' });
  await sw.locator('input').fill('true'); await sw.getByRole('button').click(); await pos.waitForTimeout(500);
  assert.equal(await pos.locator('#plans tr').count(), 3);
  await shot(pos, 's2-settings');
  await db(`select _stock_move(sku, 10, 'packed', 'test', null) from products where sku in ('BH-200', 'COL-PB')`);
  await db(`update delivery_zones set fee_sen = 700 where code = 'KV'`);
  step('owner sets the Bad Habit price and turns the subscription on in /pos');

  await me.goto(BASE); await me.locator('#sub a').click(); await me.waitForURL(/subscribe/);
  await me.locator('#sum', { hasText: 'RM252.00' }).waitFor();
  assert.equal(await me.locator('input[name=plan]:checked').inputValue(), 'REGULAR');
  await me.getByLabel('3 months').check();
  await me.locator('#sum', { hasText: 'RM740.88' }).waitFor();
  await shot(me, 's2-subscribe');
  await me.fill('#name', 'Siti Subscriber'); await me.fill('#phone', '012-345 6789'); await me.fill('#email', 'siti@example.com');
  await me.check('#consent'); await me.click('#submit'); await me.waitForTimeout(300);
  assert.match(me.url(), /subscribe/, 'the expiry box is required');
  await me.check('#accept'); await me.click('#submit');
  await me.waitForURL(/\/my\/[a-f0-9]{64}$/);
  const link = me.url();
  await me.getByText('Pay exactly RM740.88').waitFor();
  assert.equal(await me.locator('#left').count(), 0);
  await shot(me, 's2-my-pay');
  await me.getByLabel('Payment reference').fill('MBB 12345'); await me.getByRole('button', { name: 'Send reference' }).click();
  await me.getByText('We are checking it').waitFor();
  step('customer chooses 3 months, sees RM740.88, pays, types the reference');

  await pos.goto(`${BASE}/pos/subscriptions/`);
  await pos.locator('.order', { hasText: 'MBB 12345' }).getByRole('button', { name: 'Mark paid' }).click();
  await pos.getByText('No subscriptions.').waitFor();
  await me.reload();
  await me.locator('#left', { hasText: '4 bags left' }).waitFor();
  await me.getByText('Month 1 of 3').waitFor(); await me.getByText('Your next month starts on').waitFor();
  await me.locator('img.qr[src^=data]').waitFor();
  step('staff mark it paid: the SAME link now shows 4 bags, the expiry, the next month and a QR code');

  // book: 1 Colombia (RM75, top-up) by delivery
  await me.locator('#sku0').selectOption('COL-PB');
  await me.getByLabel('Delivery', { exact: true }).check();
  await me.fill('#line1', '1 Jalan Test'); await me.fill('#postcode', '43000'); await me.locator('#postcode').blur();
  await me.getByText('To pay: RM12.00').waitFor();
  const first = await me.locator('#date').getAttribute('min');
  await me.fill('#date', first);
  await me.getByRole('button', { name: 'Book', exact: true }).click();
  await me.getByText('Booking C-501 is saved.').waitFor();
  await me.locator('#left', { hasText: '3 bags left' }).waitFor();
  assert.equal(await stock('COL-PB'), 9);
  await shot(me, 's2-my');
  await me.getByLabel('Payment reference').fill('MBB 777'); await me.getByRole('button', { name: 'Send reference' }).click();
  await me.getByText('We are checking it').waitFor();
  step('booking: RM5 difference + RM7 delivery = RM12, the bag is reserved, the reference is sent');

  await pos.goto(`${BASE}/pos/bookings/`);
  const b1 = pos.locator('.order', { hasText: 'C-501' });
  await b1.waitFor(); await shot(pos, 's2-pos-bookings');
  assert.equal(await b1.getByRole('button', { name: 'Shipped' }).count(), 0, 'no shipping before the payment');
  await b1.getByRole('button', { name: 'Mark paid' }).click();
  answers = ['JNT123'];
  await b1.getByRole('button', { name: 'Shipped' }).click();
  await pos.getByText('No open bookings.').waitFor();
  await me.reload(); await me.getByText('JNT123').waitFor();
  step('POS: mark paid, ship with a tracking number; the customer sees it');

  // counter claim with the QR text (a USB scanner types the same text)
  await pos.goto(`${BASE}/pos/claim/`);
  await pos.fill('#q', link); await pos.click('#find button[type=submit]');
  await pos.locator('#left', { hasText: '3 bags left' }).waitFor();
  const bad = pos.locator('.tiles button', { hasText: 'Bad Habit' });
  await bad.click(); await bad.click();
  await shot(pos, 's2-pos-claim');
  await pos.getByRole('button', { name: 'Confirm claim' }).click();
  await pos.locator('#left', { hasText: '1 bag left' }).waitFor();
  assert.equal(await stock('BH-200'), 8);
  await pos.fill('#q', '0123456789'); await pos.click('#find button[type=submit]');
  await pos.locator('#left', { hasText: '1 bag left' }).waitFor();
  step('counter claim: find by QR text and by phone, 2 bags out, 1 left, stock 10 -> 8');

  // the worst case at the counter: the claim is saved, but the answer is lost, and staff tap again
  await db(`select _allowance_move(id, 2, 'returned') from allowance_grants limit 1`);   // two more bags for this test
  await pos.locator('#find button[type=submit]').click(); await pos.locator('#left', { hasText: '3 bags left' }).waitFor();
  const colombia = pos.locator('.tiles button', { hasText: 'Colombia' });
  await colombia.click(); await pos.locator('input[name=pm][value=duitnow]').check();
  await colombia.click();
  assert.equal(await pos.locator('input[name=pm]:checked').inputValue(), 'duitnow', 'the payment choice stays');
  const claims = async () => (await db(`select count(*)::int as n from claims`))[0].n;
  const claimsBefore = await claims();
  await pos.route('**/rpc/pos_claim_now', async (r) => { await r.fetch(); await r.abort(); }, { times: 1 });
  await pos.getByRole('button', { name: 'Confirm claim' }).click();
  await pos.getByText('We do not know if the claim was saved').waitFor();
  assert.equal(await claims(), claimsBefore + 1);
  assert.equal(await pos.getByRole('button', { name: 'More' }).isDisabled(), true, 'the bags cannot be changed now');
  await shot(pos, 's2-pos-unsure');
  await pos.getByRole('button', { name: 'Try again' }).click();
  await pos.locator('#left', { hasText: '1 bag left' }).waitFor();
  assert.equal(await claims(), claimsBefore + 1, 'one claim only');
  assert.deepEqual((await db(`select payment_method, due_sen from claims order by claim_no desc limit 1`))[0], { payment_method: 'duitnow', due_sen: 1000 });
  // the claim is saved and only the reload of the page fails
  await db(`select _allowance_move(id, 1, 'returned') from allowance_grants limit 1`);
  await pos.locator('#find button[type=submit]').click(); await pos.locator('#left', { hasText: '2 bags left' }).waitFor();
  await bad.click();
  await pos.route('**/rpc/pos_customer_view', (r) => r.abort(), { times: 1 });
  await pos.getByRole('button', { name: 'Confirm claim' }).click();
  await pos.getByText('The page did not reload').waitFor();
  assert.equal(await pos.getByRole('button', { name: 'Confirm claim' }).count(), 0);
  assert.equal(await claims(), claimsBefore + 2);
  await db(`select _stock_move('BH-200', 1, 'release', 'test', null)`);
  step('counter: a lost answer and a second tap make ONE claim; the DuitNow choice stays');

  // booking for pickup, top-up paid at the counter
  await me.reload(); await me.locator('#sku0').selectOption('COL-PB'); await me.fill('#date', first);
  await me.getByRole('button', { name: 'Book', exact: true }).click(); await me.getByText('Booking C-505 is saved.').waitFor();
  await pos.goto(`${BASE}/pos/bookings/`);
  await pos.getByRole('button', { name: 'Ready' }).click();
  await pos.locator('.tag', { hasText: 'Ready for pickup' }).waitFor();
  answers = ['c'];
  await pos.getByRole('button', { name: 'Collected' }).click(); await pos.getByText('No open bookings.').waitFor();
  assert.deepEqual((await db(`select status, payment_status, payment_method, due_sen from claims where claim_no = 505`))[0], { status: 'collected', payment_status: 'paid', payment_method: 'cash', due_sen: 500 });
  step('pickup booking: Ready, then Collected with RM5 cash');

  // sale at the counter, then claim all
  dialogs = []; answers = [];
  await pos.goto(`${BASE}/pos/subscriptions/`);
  await pos.locator('#plan option').first().waitFor({ state: 'attached' });
  await pos.fill('#name', 'Counter Customer'); await pos.fill('#phone', '019 876 5432'); await pos.check('#accept'); await pos.check('#consent');
  await shot(pos, 's2-pos-subscriptions');
  await pos.getByRole('button', { name: 'Paid – start the plan' }).click();
  await pos.waitForURL(/claim\/\?id=/); await pos.locator('#left', { hasText: '4 bags left' }).waitFor();
  assert.ok(dialogs.some((d) => /\/my\/[a-f0-9]{64}/.test(d)), 'staff get the private link');
  for (let i = 0; i < 4; i++) await bad.click();
  await pos.getByRole('button', { name: 'Confirm claim' }).click();
  await pos.locator('#left', { hasText: '0 bags left' }).waitFor();
  assert.equal(await stock('BH-200'), 4);
  step('counter sale: plan is active at once, "claim all now" works');

  // new link: the old one is dead
  await pos.goto(`${BASE}/pos/claim/`); await pos.fill('#q', 'siti'); await pos.click('#find button[type=submit]');
  await pos.getByRole('button', { name: 'New customer link' }).waitFor();
  dialogs = []; await pos.getByRole('button', { name: 'New customer link' }).click(); await pos.waitForTimeout(800);
  await me.reload(); await me.getByText('There is nothing to show for this link').waitFor();
  const fresh = dialogs.join(' ').match(/https?:\S+\/my\/[a-f0-9]{64}/)[0];
  await me.goto(fresh); await me.getByText('Hello Siti Subscriber').waitFor();
  step('new customer link: the old link shows nothing, the new link works');

  // renew
  await me.getByRole('button', { name: 'Renew' }).click(); await me.waitForURL(/subscribe\/\?plan=REGULAR&months=3/);
  await me.locator('#sum', { hasText: 'RM740.88' }).waitFor();
  assert.equal(await me.inputValue('#phone'), '+60123456789');
  await me.check('#consent'); await me.check('#accept'); await me.click('#submit');
  await me.waitForURL(/\/my\/[a-f0-9]{64}$/); await me.getByText('Pay exactly RM740.88').waitFor();
  await me.goto(fresh); await me.getByText('Pay exactly RM740.88').waitFor();
  step('renew: the plan and the details are filled in, the new plan is on the same private page');

  // an old screen: the plan is paid on another tablet, then the owner presses Cancel on the old card
  await pos.goto(`${BASE}/pos/subscriptions/`); const oldCard = pos.locator('.order', { hasText: 'Siti' }); await oldCard.waitFor();
  assert.equal(await pos.getByText('already belongs to a subscriber').count(), 0, 'a renewal from the private page has no warning');
  const [{ id: renewed }] = await db(`select id from subscriptions where status = 'pending_payment'`);
  const [{ user_id: ownerId }] = await db(`select user_id from staff limit 1`);
  await db(`select set_config('request.jwt.claim.sub', $1, false)`, [ownerId]);
  await db(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: ownerId })]);
  await db(`select pos_confirm_subscription($1)`, [renewed]);
  answers = ['no payment'];
  await oldCard.getByRole('button', { name: 'Cancel' }).click();
  await pos.getByText('does not permit this').waitFor(); await pos.getByText('No subscriptions.').waitFor();
  assert.equal((await db(`select status from subscriptions where id = $1`, [renewed]))[0].status, 'active');
  step('an old screen cannot cancel a plan that is paid now');

  // the last day: no booking is possible any more, the page says so
  await db(`update subscriptions set status = 'ended' where id = $1`, [renewed]);
  await db(`update allowance_grants set expires_at = (kl_today() + time '23:59:59') at time zone 'Asia/Kuala_Lumpur' where subscription_id <> $1`, [renewed]);
  await db(`select _allowance_move(g.id, 1, 'returned') from allowance_grants g join customers c on c.id = g.customer_id where c.name = 'Siti Subscriber' and g.subscription_id <> $1`, [renewed]);
  await me.goto(fresh); await me.getByText('You cannot book online for').waitFor();
  assert.equal(await me.getByRole('button', { name: 'Book', exact: true }).count(), 0);
  await shot(me, 's2-my-late');
  await db(`update allowance_grants set expires_at = expires_at + interval '30 days' where subscription_id <> $1`, [renewed]);
  await me.reload(); await me.getByRole('button', { name: 'Book', exact: true }).waitFor();
  step('last day: the page sends the customer to the counter, not to a form without dates');

  // time travel: 24 days later
  await db(`update allowance_grants set granted_at = granted_at - interval '24 days', expires_at = expires_at - interval '24 days'`);
  await db(`select _allowance_move(id, 1, 'returned') from allowance_grants limit 1`);
  await pos.goto(`${BASE}/pos/dashboard/`);
  const wa = pos.locator('#expiring a', { hasText: 'Send WhatsApp' }).first();
  await wa.waitFor(); assert.match(await wa.getAttribute('href'), /^https:\/\/wa\.me\/60\d+\?text=Hello/);
  await shot(pos, 's2-pos-dashboard');
  step('overview: expiring bags with a WhatsApp button');

  // waitlist
  await db(`update settings set value = '1' where key = 'max_active_subscribers'`);
  const newbie = await (await browser.newContext()).newPage();
  await newbie.goto(`${BASE}/subscribe/`); await newbie.getByText('All places are taken').waitFor();
  assert.equal(await newbie.locator('#accept-row').isVisible(), false);
  await newbie.fill('#name', 'Wait W'); await newbie.fill('#phone', '0111 222 3333'); await newbie.fill('#email', 'w@example.com'); await newbie.check('#consent');
  await newbie.getByRole('button', { name: 'Join the waitlist' }).click(); await newbie.getByText('You are on the waitlist').waitFor();
  await pos.goto(`${BASE}/pos/subscriptions/`); await pos.locator('#wait', { hasText: 'Wait W' }).waitFor();
  step('full: the form becomes a waitlist, staff see it');

  // Telegram
  const SECRET = { 'x-telegram-bot-api-secret-token': 'hook-secret' };
  const msg = (text, id = 555) => ({ update_id: 1, message: { chat: { id, type: 'private' }, text } });
  assert.equal((await api({ action: 'job', job: 'telegram_setup' }))[0], 404);
  assert.deepEqual(await api({ action: 'job', job: 'telegram_setup' }, { 'x-cron-secret': 'cron-secret' }), [200, { ok: true, bot: 'kg_test_bot' }]);
  await db(`update settings set value = 'true' where key = 'notify_telegram_enabled'`);
  const token = fresh.split('/').pop();
  const [, tg] = await api({ action: 'telegram_code', token });
  const code = new URL(tg.url).searchParams.get('start');
  assert.equal((await api(msg(`/start ${code}`), {}, '?hook=telegram'))[0], 404, 'no secret');
  assert.equal((await api(msg(`/start ${code}`), { 'x-telegram-bot-api-secret-token': 'wrong' }))[0], 404, 'wrong secret');
  assert.equal((await db(`select count(*)::int as n from customers where telegram_chat_id is not null`))[0].n, 0);
  assert.equal((await api(msg(`/start ${code}`), SECRET))[0], 200);
  await api(msg(`/start ${code}`, 999), SECRET);
  assert.deepEqual(await db(`select name, telegram_chat_id from customers where telegram_chat_id is not null`), [{ name: 'Siti Subscriber', telegram_chat_id: '555' }]);
  step('Telegram: webhook without the secret is rejected; the code links the correct customer one time only');

  await db(`update notifications_log set status = 'skipped' where status = 'queued'`);
  await db(`select _enqueue('grant_reminder', 'customer:' || id, 'telegram', 'x:7', '{"bags":2,"days_left":7,"expires_on":"2027-02-03"}') from customers`);
  await db(`select _enqueue('claim_booked', 'staff_group', 'telegram', 'y', '{"claim_no":9,"date":"2027-02-03","method":"pickup"}')`);
  const before = (await (await fetch(`${stack.url}/functions/v1/api?sent=1`)).json()).length;
  await api({ action: 'job', job: 'dispatch' }, { 'x-cron-secret': 'cron-secret' });
  const sent = (await (await fetch(`${stack.url}/functions/v1/api?sent=1`)).json()).slice(before);
  assert.equal(sent.length, 2);
  assert.match(sent.find((s) => s.chat_id === '555').text, /You have 2 bags left[\s\S]*\/my\/[a-f0-9]{64}/);
  assert.match(sent.find((s) => s.chat_id === '-100').text, /Claim C-9 booked/);
  step('Telegram: the reminder goes to the customer, the booking alert goes to the staff group');

  // API abuse
  assert.equal((await api({ action: 'my_page', token: 'x' }))[0], 404);
  assert.equal((await api({ action: 'subscribe', website: 'spam' }))[1].error, 'BAD_REQUEST');
  assert.equal((await api({ action: 'claim_book', token: '0'.repeat(64), idempotency_key: 'k'.repeat(20), requested_for: '2027-01-01', items: [{ sku: 'BH-200', qty: 1 }] }))[1].error, 'LINK_NOT_FOUND');
  step('API: wrong link, honeypot and unknown token are refused');

  assert.deepEqual(errors, [], 'no JavaScript errors in the pages');
  console.log('\nSTAGE 2 E2E PASSED');
} finally {
  await browser.close(); site.close(); await stack.stop();
}
process.exit(0);
