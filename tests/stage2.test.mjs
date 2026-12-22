import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  buildDatabase, connect, connectAs, one, val, fails, newSku, orderPayload, place, stock, newStaff, newPhone,
} from './helpers.mjs';

let admin, server, anon, staff, staff2, owner, stranger;

before(async () => {
  buildDatabase();
  admin = await connect();
  const staffId = await newStaff(admin, 'partner');
  const ownerId = await newStaff(admin, 'owner');
  server = await connectAs('service_role');
  anon = await connectAs('anon');
  staff = await connectAs('authenticated', staffId);
  staff2 = await connectAs('authenticated', staffId);
  owner = await connectAs('authenticated', ownerId);
  stranger = await connectAs('authenticated', randomUUID());
  await admin.query(`update products set price_sen = 7000 where sku = 'BH-200'`);
  await setting('subscription_enabled', true);
  await setting('max_active_subscribers', 1000);
});
after(async () => { for (const c of [admin, server, anon, staff, staff2, owner, stranger]) await c?.end(); });

const setting = (k, v) => admin.query(`update settings set value = $2::jsonb where key = $1`, [k, JSON.stringify(v)]);
const form = (over = {}) => ({ idempotency_key: randomUUID(), plan: 'REGULAR', months: 1, name: 'Aina Test', phone: newPhone(),
  email: 'aina@example.com', consent: true, accept_expiry: true, ...over });
const subscribe = (p) => val(server, `select subscribe($1::jsonb)`, [JSON.stringify(p)]);
/** A new subscriber with a confirmed payment. */
async function buy(over = {}) {
  const p = form(over);
  const r = await subscribe(p);
  const sub = await one(admin, `select id, customer_id from subscriptions where sub_no = $1`, [r.sub_no]);
  await staff.query(`select pos_confirm_subscription($1)`, [sub.id]);
  return { token: r.token, sub: sub.id, customer: sub.customer_id, phone: p.phone };
}
const beans = async (over = {}) => {
  const sku = await newSku(admin, { stock: 50, price: 6500, ...over });
  await admin.query(`update products set subscribable = true where sku = $1`, [sku]);
  return sku;
};
const claimNow = (c, customer, sku, qty, over = {}) => val(c, `select pos_claim_now($1, $2::jsonb)`,
  [customer, JSON.stringify({ idempotency_key: randomUUID(), items: [{ sku, qty, grind: 'Filter' }], ...over })]);
const day = (n) => val(admin, `select (kl_today() + $1::int)::text`, [n]);
const book = async (token, sku, qty, over = {}) => val(server, `select my_book_claim($1, $2::jsonb)`,
  [token, JSON.stringify({ idempotency_key: randomUUID(), method: 'pickup', requested_for: await day(3), items: [{ sku, qty, grind: 'Filter' }], ...over })]);
/** Time travel: moves a plan into the past. */
async function age(sub, days) {
  await admin.query(`update subscriptions set starts_at = starts_at - make_interval(days => $2), ends_at = ends_at - make_interval(days => $2) where id = $1`, [sub, days]);
  await admin.query(`update allowance_grants set granted_at = granted_at - make_interval(days => $2), expires_at = expires_at - make_interval(days => $2) where subscription_id = $1`, [sub, days]);
}
const tick = (when = 'now()') => val(server, `select subscription_tick(${when})`);
const left = (sub) => val(admin, `select coalesce(sum(l.qty), 0)::int from allowance_ledger l join allowance_grants g on g.id = l.grant_id where g.subscription_id = $1`, [sub]);
const ledger = async (sub) => (await admin.query(`select l.reason, l.qty from allowance_ledger l join allowance_grants g on g.id = l.grant_id where g.subscription_id = $1 order by l.id`, [sub])).rows.map((r) => `${r.reason}:${r.qty}`);
const status = (sub) => val(admin, `select status from subscriptions where id = $1`, [sub]);
const page = (token) => val(server, `select my_page($1)`, [token]);

// ------------------------------------------------------------------ tests from the brief

test('buy 4, claim 1, claim 2, expire 1: the ledger sums to zero and the stock is correct', async () => {
  const sku = await beans({ stock: 10 });
  const s = await buy();
  await claimNow(staff, s.customer, sku, 1);
  await claimNow(staff, s.customer, sku, 2);
  assert.equal(await left(s.sub), 1);
  assert.equal(await stock(admin, sku), 7);
  await age(s.sub, 31);
  await tick();
  assert.deepEqual(await ledger(s.sub), ['granted:4', 'claimed:-1', 'claimed:-2', 'expired:-1']);
  assert.equal(await left(s.sub), 0);
  assert.equal(await stock(admin, sku), 7, 'an expired bag stays on the shelf');
  assert.equal(await status(s.sub), 'ended');
  await tick();
  assert.equal((await ledger(s.sub)).length, 4, 'a second run changes nothing');
});

test('a claim above the balance is refused and changes nothing', async () => {
  const sku = await beans({ stock: 20 });
  const s = await buy();
  await fails(claimNow(staff, s.customer, sku, 5), 'KG:NOT_ENOUGH_BAGS');
  await fails(book(s.token, sku, 5), 'KG:NOT_ENOUGH_BAGS');
  assert.equal(await left(s.sub), 4);
  assert.equal(await stock(admin, sku), 20);
});

test('a claim after the expiry is refused, also before the expiry job runs', async () => {
  const sku = await beans();
  const s = await buy();
  await age(s.sub, 31);
  await fails(claimNow(staff, s.customer, sku, 1), 'KG:NOT_ENOUGH_BAGS');
  await fails(book(s.token, sku, 1), 'KG:NOT_ENOUGH_BAGS');
});

test('the last day counts: a claim on day 30 is accepted', async () => {
  const sku = await beans();
  const s = await buy();
  await age(s.sub, 30);
  assert.equal((await tick()).ended >= 0, true);
  assert.equal(await status(s.sub), 'active');
  await claimNow(staff, s.customer, sku, 4);
  assert.equal(await left(s.sub), 0);
});

test('a 3-month plan creates grants on the correct dates and each grant expires alone', async () => {
  const s = await buy({ months: 3 });
  const grants = async () => (await admin.query(`select month_no, kl_today() - _kl_date(granted_at) as from_day, _kl_date(expires_at) - kl_today() as to_day, _grant_balance(id) as b from allowance_grants where subscription_id = $1 order by month_no`, [s.sub])).rows;
  await tick();
  assert.equal((await grants()).length, 1);
  await age(s.sub, 29); await tick();
  assert.equal((await grants()).length, 1, 'day 29: only month 1');
  await age(s.sub, 1); await tick();
  assert.deepEqual(await grants(), [
    { month_no: 1, from_day: 30, to_day: 0, b: 4 }, { month_no: 2, from_day: 0, to_day: 30, b: 4 }], 'day 30: month 2 starts');
  await age(s.sub, 1); await tick();
  assert.deepEqual((await grants()).map((g) => g.b), [0, 4], 'day 31: month 1 expired alone');
  assert.equal(await status(s.sub), 'active');
  await age(s.sub, 29); await tick();
  assert.deepEqual((await grants()).map((g) => g.b), [0, 4, 4], 'day 60: month 3 starts');
  await age(s.sub, 31); await tick();
  assert.deepEqual((await grants()).map((g) => g.b), [0, 0, 0]);
  assert.equal(await status(s.sub), 'ended');
  assert.equal((await ledger(s.sub)).filter((l) => l === 'granted:4').length, 3);
});

test('if the job stops for a long time, it catches up without extra bags', async () => {
  const s = await buy({ months: 3 });
  await age(s.sub, 95);
  await tick();
  assert.equal(await left(s.sub), 0);
  assert.equal(await status(s.sub), 'ended');
});

test('reminders: at 7 and 2 days, never twice, not for an empty balance', async () => {
  const sku = await beans();
  const s = await buy();
  const empty = await buy();
  await claimNow(staff, empty.customer, sku, 4);
  const count = (c) => val(admin, `select count(*)::int from notifications_log where event = 'grant_reminder' and recipient = $1 and channel = 'email'`, ['customer:' + c]);
  const run = () => server.query(`select send_expiry_reminders()`);
  await age(s.sub, 22); await run();
  assert.equal(await count(s.customer), 0, '8 days left');
  await age(s.sub, 1); await age(empty.sub, 23); await run(); await run();
  assert.equal(await count(s.customer), 1, '7 days left: one reminder');
  await age(s.sub, 2); await run();
  assert.equal(await count(s.customer), 1, '5 days left: no new reminder');
  await age(s.sub, 3); await run(); await run();
  assert.equal(await count(s.customer), 2, '2 days left: second reminder');
  await age(s.sub, 1); await run();
  assert.equal(await count(s.customer), 2, '1 day left: no new reminder');
  assert.equal(await count(empty.customer), 0, 'balance zero: no reminder');
});

test('two tablets at the same time cannot spend the same bags', async () => {
  for (let i = 0; i < 15; i++) {
    const sku = await beans({ stock: 50 });
    const s = await buy();
    const r = await Promise.allSettled([claimNow(staff, s.customer, sku, 3), claimNow(staff2, s.customer, sku, 3)]);
    assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
    assert.match(r.find((x) => x.status === 'rejected').reason.message, /KG:NOT_ENOUGH_BAGS/);
    assert.equal(await left(s.sub), 1);
    assert.equal(await stock(admin, sku), 47);
  }
  // two different coffees: the stock lock does not help here, only the lock of the customer
  for (let i = 0; i < 25; i++) {
    const [a, b] = [await beans(), await beans()];
    const s = await buy();
    const r = await Promise.allSettled([claimNow(staff, s.customer, a, 3), claimNow(staff2, s.customer, b, 3)]);
    assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal(await left(s.sub), 1);
    assert.equal(await stock(admin, a) + await stock(admin, b), 97);
  }
});

test('a claim and a web order at the same time cannot take the same last bag', async () => {
  for (let i = 0; i < 10; i++) {
    const sku = await beans({ stock: 1 });
    const s = await buy();
    const r = await Promise.allSettled([claimNow(staff, s.customer, sku, 1), place(server, orderPayload(sku, 1))]);
    assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal(await stock(admin, sku), 0);
  }
});

test('a wrong or revoked link shows nothing', async () => {
  const sku = await beans();
  const s = await buy();
  assert.equal((await page(s.token)).customer.bags_left, 4);
  assert.equal(await page('0'.repeat(64)), null);
  assert.equal(await page(null), null);
  const { token } = await val(staff, `select pos_reissue_customer_link($1)`, [s.customer]);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(await page(s.token), null, 'the old link is dead');
  await fails(book(s.token, sku, 1), 'KG:LINK_NOT_FOUND');
  assert.equal((await page(token)).customer.bags_left, 4);
  await staff.query(`select pos_revoke_customer_link($1)`, [s.customer]);
  assert.equal(await page(token), null);
  assert.equal(await val(admin, `select count(*)::int from access_tokens where token_hash = $1`, [token]), 0, 'only the hash is stored');
});

test('Telegram opt-in links the correct customer; a used or old code is refused', async () => {
  await setting('telegram_bot_username', 'kg_test_bot');
  const a = await buy(), b = await buy();
  const code = async (s) => new URL((await val(server, `select create_telegram_code($1)`, [s.token])).url).searchParams.get('start');
  const link = (c, chat) => val(server, `select telegram_link($1, $2)`, [c, chat]);
  const chat = (s) => val(admin, `select telegram_chat_id from customers where id = $1`, [s.customer]);
  const c1 = await code(a);
  assert.equal(await link(c1, 111), true);
  assert.equal(await chat(a), '111');
  assert.equal(await chat(b), null);
  assert.equal(await link(c1, 222), false, 'reused code');
  assert.equal(await chat(a), '111');
  assert.equal(await link('nonsense', 333), false);
  const c2 = await code(b);
  await admin.query(`update telegram_codes set expires_at = now() - interval '1 minute' where customer_id = $1`, [b.customer]);
  assert.equal(await link(c2, 444), false, 'old code');
  assert.equal(await chat(b), null);
  await setting('telegram_bot_username', '');
});

// ------------------------------------------------------------------ more rules

test('plan prices are the prices of the plan (RM70 per bag)', async () => {
  const cat = await val(anon, `select subscription_catalog()`);
  const t = Object.fromEntries(cat.options.map((o) => [`${o.plan}${o.months}`, [o.total_sen, o.per_bag_sen, o.saving_sen]]));
  assert.deepEqual(t.STARTER1, [13300, 6650, 700]);
  assert.deepEqual(t.REGULAR1, [25200, 6300, 2800]);
  assert.deepEqual(t.HEAVY1, [47600, 5950, 8400]);
  assert.deepEqual(t.REGULAR3, [74088, 6174, 9912]);
  assert.equal(cat.options.find((o) => o.is_default).plan, 'REGULAR');
});

test('closed: no price or the switch is off', async () => {
  await setting('subscription_enabled', false);
  assert.equal((await val(anon, `select subscription_catalog()`)).enabled, false);
  await fails(subscribe(form()), 'KG:SUBSCRIPTION_CLOSED');
  await setting('subscription_enabled', true);
  await admin.query(`update products set price_sen = null where sku = 'BH-200'`);
  const cat = await val(anon, `select subscription_catalog()`);
  assert.equal(cat.enabled, false);
  assert.deepEqual(cat.options, []);
  await fails(subscribe(form()), 'KG:SUBSCRIPTION_CLOSED');
  await admin.query(`update products set price_sen = 7000 where sku = 'BH-200'`);
});

test('the browser cannot set a price; both checkboxes are required; the same key makes one plan', async () => {
  const p = form({ total_sen: 1, unit_price_sen: 1, discount_pct: 99 });
  const r = await subscribe(p);
  assert.equal(r.total_sen, 25200);
  const again = await subscribe(p);
  assert.equal(again.sub_no, r.sub_no);
  assert.equal((await page(r.token)).pending[0].sub_no, r.sub_no, 'the link in the email still works');
  await fails(subscribe({ ...p, phone: newPhone() }), 'KG:BAD_IDEMPOTENCY_KEY');
  // another plan before the second try: the first plan is replaced
  const other = await subscribe({ ...p, plan: 'HEAVY' });
  assert.equal(other.total_sen, 47600);
  assert.equal((await page(r.token)).pending[0].status, 'cancelled');
  const typo = form({ email: 'typo@gmial.test' });
  const t1 = await subscribe(typo), t2 = await subscribe({ ...typo, email: 'right@example.com' });
  assert.notEqual(t1.sub_no, t2.sub_no, 'a corrected email makes a new plan');
  await fails(subscribe(form({ accept_expiry: false })), 'KG:NO_EXPIRY_CONSENT');
  await fails(subscribe(form({ consent: false })), 'KG:NO_CONSENT');
  await fails(subscribe(form({ plan: 'NOPE' })), 'KG:BAD_PLAN');
  await fails(subscribe(form({ months: 6 })), 'KG:BAD_PLAN');
  await fails(subscribe(form({ phone: '0123' })), 'KG:BAD_PHONE');
  await fails(subscribe(form({ email: '' })), 'KG:BAD_EMAIL');
  await fails(subscribe(form({ phone: p.phone })), 'KG:TOO_MANY_OPEN_ORDERS');
});

test('before the payment is confirmed the link shows only the payment step', async () => {
  const sku = await beans();
  const old = await buy();
  // a stranger uses the phone number of a real subscriber
  const r = await subscribe(form({ phone: old.phone, name: 'Stranger', email: 'x@example.com' }));
  const p = await page(r.token);
  assert.equal(p.customer, null);
  assert.equal(p.pending.length, 1);
  assert.ok(!JSON.stringify(p).includes('Aina'), 'no name of the real customer');
  await fails(book(r.token, sku, 1), 'KG:LINK_NOT_FOUND');
  await fails(server.query(`select create_telegram_code($1)`, [r.token]), 'KG:LINK_NOT_FOUND');
  const id = await val(admin, `select id from subscriptions where sub_no = $1`, [r.sub_no]);
  await server.query(`select submit_subscription_ref($1, $2, 'MB 998877')`, [r.token, id]);
  assert.equal(await val(admin, `select payment_ref from subscriptions where id = $1`, [id]), 'MB 998877');
  await fails(server.query(`select submit_subscription_ref($1, $2, 'MB 1111')`, ['f'.repeat(64), id]), 'KG:LINK_NOT_FOUND');
});

test('the limit of places: refused at the cap, a renewal is still possible, an unpaid plan frees its place', async () => {
  const s = await buy();
  const used = await val(admin, `select count(distinct customer_id)::int from subscriptions where status in ('active', 'pending_payment')`);
  await setting('max_active_subscribers', used + 1);
  const [a, b] = [await connectAs('service_role'), await connectAs('service_role')];
  const both = await Promise.allSettled([a, b].map((c) => c.query(`select subscribe($1::jsonb)`, [JSON.stringify(form())])));
  await a.end(); await b.end();
  assert.equal(both.filter((x) => x.status === 'fulfilled').length, 1, 'only one takes the last place');
  assert.match(both.find((x) => x.status === 'rejected').reason.message, /KG:SUBSCRIPTION_FULL/);
  assert.equal((await val(anon, `select subscription_catalog()`)).has_place, false);
  // without the private link the answer is the same for each phone number
  await fails(subscribe(form({ phone: s.phone })), 'KG:SUBSCRIPTION_FULL');
  await fails(val(staff, `select pos_sell_subscription($1::jsonb)`, [JSON.stringify(form({ payment_method: 'cash' }))]), 'KG:SUBSCRIPTION_FULL');
  await subscribe(form({ phone: s.phone, link_token: s.token }));   // renewal
  // a plan with a payment reference is never cancelled by the clock
  const ref = await admin.query(`update subscriptions set payment_ref = 'MB 4321' where id = (select id from subscriptions where status = 'pending_payment' and via_link limit 1) returning id`);
  assert.ok(await val(server, `select release_unpaid_subscriptions(now() + interval '25 hours')`) >= 1);
  assert.equal(await status(ref.rows[0].id), 'pending_payment');
  await staff.query(`select pos_cancel_subscription($1, 'test', 'pending_payment')`, [ref.rows[0].id]);
  assert.equal((await val(anon, `select subscription_catalog()`)).has_place, true);
  await setting('max_active_subscribers', 1000);
});

test('waitlist: saved once for each phone, no personal data in the staff alert', async () => {
  const phone = newPhone();
  for (let i = 0; i < 2; i++) await server.query(`select join_waitlist($1::jsonb)`, [JSON.stringify(form({ phone, name: 'Wait Person' }))]);
  assert.equal(await val(admin, `select count(*)::int from leads where type = 'waitlist' and payload->>'phone' = $1`, [phone]), 1);
  const rows = (await admin.query(`select payload::text as p, recipient, ref from notifications_log where recipient = 'staff_group'`)).rows;
  assert.ok(!JSON.stringify(rows).match(/\+60|Aina|Wait Person/));
});

test('booking: reserves stock, collect turns it into a claim, cancel gives everything back', async () => {
  const sku = await beans({ stock: 10 });
  const s = await buy();
  const c = await book(s.token, sku, 2);
  assert.equal(c.status, 'booked');
  assert.equal(await stock(admin, sku), 8);
  assert.equal(await left(s.sub), 2);
  await staff.query(`select pos_claim_ready($1)`, [c.id]);
  await fails(server.query(`select my_cancel_claim($1, $2)`, [s.token, c.id]), 'KG:CLAIM_LOCKED');
  await staff.query(`select pos_claim_collect($1)`, [c.id]);
  assert.equal(await stock(admin, sku), 8);
  await fails(staff.query(`select pos_claim_collect($1)`, [c.id]), 'KG:BAD_STATUS');
  await fails(staff.query(`select pos_cancel_claim($1, 'x')`, [c.id]), 'KG:BAD_STATUS');

  const d = await book(s.token, sku, 1);
  await server.query(`select my_cancel_claim($1, $2)`, [s.token, d.id]);
  assert.equal(await stock(admin, sku), 8);
  assert.equal(await left(s.sub), 2);
  const other = await buy();
  const e = await book(s.token, sku, 1);
  await fails(server.query(`select my_cancel_claim($1, $2)`, [other.token, e.id]), 'KG:LINK_NOT_FOUND');
});

test('booking dates: not too early, not after the expiry', async () => {
  const sku = await beans();
  const s = await buy();
  await fails(book(s.token, sku, 1, { requested_for: await day(0) }), 'KG:DATE_TOO_EARLY');
  await fails(book(s.token, sku, 1, { requested_for: await day(31) }), 'KG:DATE_AFTER_EXPIRY');
  await fails(book(s.token, sku, 1, { requested_for: 'tomorrow-ish' }), 'KG:BAD_CLAIM_DATE');
  await book(s.token, sku, 1, { requested_for: await day(30) });
  const first = (t) => val(admin, `select claim_first_date($1::timestamptz)::text`, [t]);
  assert.equal(await first('2027-01-04 10:00+08'), '2027-01-05');
  assert.equal(await first('2027-01-04 15:00+08'), '2027-01-06');
  assert.equal(await first('2027-01-04 23:30+08'), '2027-01-06');
});

test('a dearer coffee adds a top-up; delivery needs a payment before it ships', async () => {
  const sku = await beans({ price: 7500, stock: 10 });
  const s = await buy();
  await fails(claimNow(staff, s.customer, sku, 1), 'KG:BAD_PAYMENT_METHOD');
  const now = await claimNow(staff, s.customer, sku, 1, { payment_method: 'cash' });
  assert.deepEqual([now.top_up_sen, now.payment_status, now.status], [500, 'paid', 'collected']);

  const address = { line1: '1 Jalan Test', postcode: '43000' };
  await fails(book(s.token, sku, 1, { method: 'delivery', address, delivery_fee_sen: null }), 'KG:NO_DELIVERY');
  await fails(book(s.token, sku, 1, { method: 'delivery', address: {}, delivery_fee_sen: 700 }), 'KG:BAD_ADDRESS');
  const d = await book(s.token, sku, 2, { method: 'delivery', address, delivery_fee_sen: 700 });
  assert.deepEqual([d.top_up_sen, d.delivery_fee_sen, d.due_sen, d.payment_status], [1000, 700, 1700, 'due']);
  await fails(staff.query(`select pos_claim_ship($1, 'TRK1')`, [d.id]), 'KG:NOT_PAID');
  await server.query(`select my_claim_ref($1, $2, 'REF 5555')`, [s.token, d.id]);
  await staff.query(`select pos_claim_confirm_payment($1)`, [d.id]);
  await staff.query(`select pos_claim_ship($1, 'TRK1')`, [d.id]);
  assert.equal(await val(admin, `select status from claims where id = $1`, [d.id]), 'shipped');
  assert.equal(await stock(admin, sku), 7);

  const pick = await book(s.token, sku, 1);
  await fails(staff.query(`select pos_claim_collect($1)`, [pick.id]), 'KG:BAD_PAYMENT_METHOD');
  await staff.query(`select pos_claim_collect($1, 'duitnow')`, [pick.id]);
});

test('at the expiry: an open pickup is cancelled and expires, a paid delivery stays', async () => {
  const sku = await beans({ stock: 10 });
  const s = await buy();
  const address = { line1: '1 Jalan Test', postcode: '43000' };
  const pickup = await book(s.token, sku, 1);
  const unpaid = await book(s.token, sku, 1, { method: 'delivery', address, delivery_fee_sen: 700 });
  const paid = await book(s.token, sku, 1, { method: 'delivery', address, delivery_fee_sen: 700 });
  await staff.query(`select pos_claim_confirm_payment($1)`, [paid.id]);
  assert.equal(await stock(admin, sku), 7);
  await age(s.sub, 31); await tick();
  const st = (c) => val(admin, `select status from claims where id = $1`, [c.id]);
  assert.deepEqual([await st(pickup), await st(unpaid), await st(paid)], ['cancelled', 'cancelled', 'booked']);
  assert.equal(await stock(admin, sku), 9);
  assert.equal(await left(s.sub), 0);
  await staff.query(`select pos_claim_ship($1)`, [paid.id]);
  assert.equal(await stock(admin, sku), 9);
  assert.equal(await val(admin, `select count(*)::int from notifications_log where event = 'grant_expired' and recipient = $1 and channel = 'email'`, ['customer:' + s.customer]), 1);
});

test('two plans: the grant that expires first is used first', async () => {
  const sku = await beans();
  const s = await buy({ plan: 'STARTER' });
  await age(s.sub, 20);
  const r = await subscribe(form({ phone: s.phone }));
  const sub2 = await val(admin, `select id from subscriptions where sub_no = $1`, [r.sub_no]);
  await staff.query(`select pos_confirm_subscription($1)`, [sub2]);
  await claimNow(staff, s.customer, sku, 3);
  assert.equal(await left(s.sub), 0);
  assert.equal(await left(sub2), 3);
});

test('only coffees in the plan; no stock = no claim', async () => {
  const s = await buy();
  const no = await newSku(admin, { stock: 5 });
  await fails(claimNow(staff, s.customer, no, 1), 'KG:NOT_IN_PLAN');
  const empty = await beans({ stock: 0 });
  await fails(claimNow(staff, s.customer, empty, 1), 'KG:INSUFFICIENT_STOCK');
  assert.equal(await left(s.sub), 4, 'the balance does not change if the stock fails');
});

test('the same claim key makes one claim', async () => {
  const sku = await beans({ stock: 10 });
  const s = await buy();
  const k = { idempotency_key: randomUUID() };
  const a = await claimNow(staff, s.customer, sku, 2, k);
  const b = await claimNow(staff, s.customer, sku, 2, k);
  assert.equal(a.id, b.id);
  assert.equal(await left(s.sub), 2);
  await fails(claimNow(staff, s.customer, sku, 1, k), 'KG:KEY_USED');   // other bags with the same key: look first
  const other = await buy();
  await fails(claimNow(staff, other.customer, sku, 2, k), 'KG:BAD_IDEMPOTENCY_KEY');
});

test('counter sale: active at once, then "claim all now"', async () => {
  const sku = await beans({ stock: 10 });
  const phone = newPhone();
  const r = await val(staff, `select pos_sell_subscription($1::jsonb)`, [JSON.stringify(form({ phone, email: '', payment_method: 'cash' }))]);
  assert.equal(r.total_sen, 25200);
  await claimNow(staff, r.customer_id, sku, 4);
  assert.equal((await page(r.token)).customer.bags_left, 0);
  await fails(stranger.query(`select pos_sell_subscription('{}'::jsonb)`), 'KG:NOT_STAFF');
});

test('staff search: by QR text, phone and name', async () => {
  const s = await buy({ name: 'Zulaikha Unik' });
  const find = async (q) => (await val(staff, `select pos_find_customer($1)`, [q])).map((c) => c.id);
  assert.deepEqual(await find(`https://example.com/my/${s.token}/`), [s.customer]);
  assert.deepEqual(await find('0' + s.phone.slice(3)), [s.customer]);
  assert.deepEqual(await find('zulaikha'), [s.customer]);
  assert.deepEqual(await find('a'), []);
  assert.deepEqual(await find('f'.repeat(64)), []);
});

test('cancel of an active plan: owner only, stops the next months', async () => {
  const sku = await beans({ stock: 10 });
  const s = await buy({ months: 3 });
  await claimNow(staff, s.customer, sku, 1);
  await book(s.token, sku, 1);
  await fails(staff.query(`select pos_cancel_subscription($1, 'moved', 'active')`, [s.sub]), 'KG:NOT_OWNER');
  await fails(owner.query(`select pos_cancel_subscription($1, 'moved', 'pending_payment')`, [s.sub]), 'KG:BAD_STATUS');   // an old screen
  assert.equal(await status(s.sub), 'active');
  await owner.query(`select pos_cancel_subscription($1, 'moved', 'active')`, [s.sub]);
  assert.equal(await left(s.sub), 0);
  assert.equal(await stock(admin, sku), 9);
  await age(s.sub, 40); await tick();
  assert.equal(await val(admin, `select count(*)::int from allowance_grants where subscription_id = $1`, [s.sub]), 1);
  await fails(claimNow(staff, s.customer, sku, 1), 'KG:NOT_ENOUGH_BAGS');
});

test('a change of a plan does not change a plan that is already sold', async () => {
  const s = await buy({ months: 3 });
  await owner.query(`select pos_set_plan('REGULAR', '{"bags_per_month": 6}')`);
  await fails(staff.query(`select pos_set_plan('REGULAR', '{"discount_pct": 50}')`), 'KG:NOT_OWNER');
  await age(s.sub, 30); await tick();
  assert.equal(await val(admin, `select bags from allowance_grants where subscription_id = $1 and month_no = 2`, [s.sub]), 4);
  await owner.query(`select pos_set_plan('REGULAR', '{"bags_per_month": 4}')`);
});

test('dashboard: what we owe', async () => {
  const before = await val(staff, `select pos_dashboard()`);
  const sku = await beans({ stock: 10 });
  const s = await buy({ months: 3 });
  await book(s.token, sku, 1);
  const d = await val(staff, `select pos_dashboard()`);
  assert.equal(d.subscribers - before.subscribers, 1);
  assert.equal(d.bags_unclaimed - before.bags_unclaimed, 3);
  assert.equal(d.bags_booked - before.bags_booked, 1);
  assert.equal(d.bags_future - before.bags_future, 8);
  assert.ok(d.to_roast.some((r) => r.name === `Test ${sku}` && r.bags === 1));
  await age(s.sub, 24);
  assert.ok((await val(staff, `select pos_dashboard()`)).expiring.some((e) => e.customer_id === s.customer && e.days_left === 6 && e.bags === 3));
});

test('messages: context has the correct address and a link that works', async () => {
  const sku = await beans();
  const s = await buy();
  const c = await book(s.token, sku, 1);
  const ctx = async (event, ref) => val(server, `select notification_context(id) from notifications_log where event = $1 and ref = $2 and channel = 'email' limit 1`, [event, ref]);
  const a = await ctx('sub_activated', s.sub);
  assert.equal(a.to, 'aina@example.com');
  assert.equal((await page(a.token)).customer.name, 'Aina Test');
  const b = await ctx('claim_booked', c.id);
  assert.equal(b.claim.claim_no, c.claim_no);
  assert.ok((await page(b.token)).customer);
});

// ------------------------------------------------------------------ rules from the review of 22 Dec 2026

const sent = async (event, recipient) => (await admin.query(`select channel, ref, payload from notifications_log where event = $1 and recipient = $2 order by channel`, [event, recipient])).rows;
const context = async (event, recipient, channel = 'email') => val(server, `select notification_context(id) from notifications_log where event = $1 and recipient = $2 and channel = $3 order by id desc limit 1`, [event, recipient, channel]);
const sell = (over = {}) => val(staff, `select pos_sell_subscription($1::jsonb)`, [JSON.stringify(form({ payment_method: 'cash', ...over }))]);

test('a stranger with the phone number of a subscriber cannot reach the page, also after a payment', async () => {
  const phone = newPhone();
  const victim = await sell({ phone, email: '', name: 'Victim' });
  const bad = await subscribe(form({ phone, email: 'mallory@evil.test', name: 'Mallory' }));
  const id = await val(admin, `select id from subscriptions where sub_no = $1`, [bad.sub_no]);
  assert.deepEqual((await page(victim.token)).pending, [], 'the plan of the stranger is not on the page of the victim');
  await fails(server.query(`select submit_subscription_ref($1, $2, 'MB 1111')`, [victim.token, id]), 'KG:');
  const renew = await subscribe(form({ phone, email: 'v@example.com', link_token: victim.token }));   // the stranger cannot block a renewal
  assert.equal((await page(victim.token)).pending[0].sub_no, renew.sub_no);
  await staff.query(`select pos_confirm_subscription($1)`, [id]);
  const p = await page(bad.token);
  assert.equal(p.customer, null);
  assert.ok(!JSON.stringify(p).includes(phone));
  assert.deepEqual(await one(admin, `select name, email from customers where id = $1`, [victim.customer_id]), { name: 'Victim', email: null });
  assert.equal((await context('sub_activated', 'sub:' + id)).token, undefined);
  assert.equal((await page(victim.token)).customer.bags_left, 8, 'the bags go to the owner of the phone number');
  // staff checked the person: now the link works
  const same = await subscribe(form({ phone, email: 'new@example.com' }));
  await staff.query(`select pos_confirm_subscription(id, true) from subscriptions where sub_no = $1`, [same.sub_no]);
  assert.equal((await page(same.token)).customer.phone, phone);
});

test('the same phone and the same email: only the mailbox gets the private link, not the browser', async () => {
  const s = await buy();
  const r = await subscribe(form({ phone: s.phone, name: 'Mallory', email: 'AINA@example.com' }));
  const id = await val(admin, `select id from subscriptions where sub_no = $1`, [r.sub_no]);
  await staff.query(`select pos_confirm_subscription($1)`, [id]);
  assert.equal((await page(r.token)).customer, null);
  const mail = await context('sub_activated', 'sub:' + id);
  assert.equal(mail.to, 'AINA@example.com');
  assert.deepEqual([(await page(mail.token)).customer.name, (await page(mail.token)).customer.bags_left], ['Aina Test', 8]);
});

test('a renewal from a leaked link does not keep its email after staff replace or block the link', async () => {
  for (const fn of ['pos_reissue_customer_link', 'pos_revoke_customer_link']) {
    const s = await buy();
    const r = await subscribe(form({ phone: s.phone, name: 'Mallory', email: 'mallory@evil.test', link_token: s.token }));
    const { token } = await val(staff, `select ${fn}($1)`, [s.customer]);
    if (token) assert.equal((await page(token)).pending[0].sub_no, r.sub_no, 'the customer can still pay the renewal');
    const id = await val(admin, `select id from subscriptions where sub_no = $1`, [r.sub_no]);
    await staff.query(`select pos_confirm_subscription($1)`, [id]);
    assert.deepEqual(await one(admin, `select name, email from customers where id = $1`, [s.customer]), { name: 'Aina Test', email: 'aina@example.com' });
    assert.equal((await context('sub_activated', 'sub:' + id)).to, 'aina@example.com');
  }
});

test('a booking sent again with another address is not reported as saved', async () => {
  const sku = await beans();
  const s = await buy();
  const k = { idempotency_key: randomUUID(), method: 'delivery', delivery_fee_sen: 700 };
  const a = await book(s.token, sku, 1, { ...k, address: { line1: '1 OLD', postcode: '43000' } });
  assert.equal((await book(s.token, sku, 1, { ...k, address: { line1: '1 OLD', postcode: '43000' } })).id, a.id);
  await fails(book(s.token, sku, 1, { ...k, address: { line1: '99 NEW', postcode: '88000' } }), 'KG:KEY_USED');
});

test('the first paid plan replaces an email from an unpaid form; staff can correct the email', async () => {
  const sku = await beans({ stock: 5 });
  const phone = newPhone();
  await place(server, orderPayload(sku, 1, { phone, email: 'mallory@evil.test' }));
  const s = await sell({ phone, email: '' });
  assert.equal(await val(admin, `select email from customers where id = $1`, [s.customer_id]), null);
  await fails(staff.query(`select pos_set_customer_email($1, 'nonsense')`, [s.customer_id]), 'KG:BAD_EMAIL');
  const { token } = await val(staff, `select pos_set_customer_email($1, 'right@example.com')`, [s.customer_id]);
  assert.equal(await page(s.token), null);
  assert.equal((await page(token)).customer.email, 'right@example.com');
  await sell({ phone, email: '' });
  assert.equal(await val(admin, `select email from customers where id = $1`, [s.customer_id]), 'right@example.com', 'a renewal without an email keeps it');
});

test('a blocked link stays blocked: no message, no old request and no Telegram code opens the page', async () => {
  await setting('telegram_bot_username', 'kg_test_bot');
  const sku = await beans();
  const p = form();
  const r = await subscribe(p);
  const { id, customer_id: cust } = await one(admin, `select id, customer_id from subscriptions where sub_no = $1`, [r.sub_no]);
  await staff.query(`select pos_confirm_subscription($1)`, [id]);
  const code = async (t) => new URL((await val(server, `select create_telegram_code($1)`, [t])).url).searchParams.get('start');
  await val(server, `select telegram_link($1, 666)`, [await code(r.token)]);
  const unused = await code(r.token);
  const c = await book(r.token, sku, 1);
  await staff.query(`select pos_revoke_customer_link($1)`, [cust]);
  assert.equal(await page(r.token), null);
  assert.equal((await subscribe(p)).token, null, 'an old request gives no new link');
  assert.equal(await val(server, `select telegram_link($1, 777)`, [unused]), false);
  await staff.query(`select pos_claim_ready($1)`, [c.id]);
  const mail = await context('claim_ready', 'customer:' + cust);
  assert.equal(mail.to, 'aina@example.com', 'the message still goes out');
  assert.equal(mail.token, undefined);
  assert.equal((await context('claim_ready', 'customer:' + cust, 'telegram')).chat_id, null);
  assert.equal((await context('sub_activated', 'sub:' + id)).token, undefined);
  const { token } = await val(staff, `select pos_reissue_customer_link($1)`, [cust]);
  assert.ok((await page(token)).customer);
  assert.ok((await context('claim_ready', 'customer:' + cust)).token);
  await setting('telegram_bot_username', '');
});

test('many cancels, orders and the hourly job at the same time: no deadlock', async () => {
  const [lo, hi] = (await Promise.all([beans({ stock: 90 }), beans({ stock: 90 })])).sort();
  const two = [await connectAs('service_role'), await connectAs('service_role')];
  for (let i = 0; i < 25; i++) {
    const [a, b] = [await buy(), await buy()];
    const [ca, cb] = [await book(a.token, lo, 1), await book(b.token, lo, 1)];
    await Promise.all([two[0].query(`select my_cancel_claim($1, $2)`, [a.token, ca.id]), two[1].query(`select my_cancel_claim($1, $2)`, [b.token, cb.id])]);
  }
  for (let i = 0; i < 10; i++) {
    const [a, b] = [await buy(), await buy()];
    await book(a.token, hi, 1); await book(b.token, lo, 1);
    await age(a.sub, 32); await age(b.sub, 31);        // the job closes "hi" first, an order locks "lo" first
    const order = orderPayload(lo, 1); order.items.push({ ...order.items[0], sku: hi });
    await Promise.all([two[0].query(`select subscription_tick()`), place(two[1], order)]);
    assert.deepEqual([await status(a.sub), await status(b.sub)], ['ended', 'ended']);
  }
  for (const c of two) await c.end();
});

test('a payment that arrives during a cancel wins', async () => {
  const sku = await beans();
  const s = await buy();
  const address = { line1: '1 Jalan Test', postcode: '43000' };
  const c = await book(s.token, sku, 1, { method: 'delivery', address, delivery_fee_sen: 700 });
  await staff.query('begin');
  await staff.query(`select pos_claim_confirm_payment($1)`, [c.id]);
  const cancel = fails(server.query(`select my_cancel_claim($1, $2)`, [s.token, c.id]), 'KG:CLAIM_LOCKED');
  await new Promise((r) => setTimeout(r, 100));
  await staff.query('commit');
  await cancel;
  assert.equal(await val(admin, `select status from claims where id = $1`, [c.id]), 'booked');
});

test('at the expiry: a reference protects a delivery; a paid pickup is reported to the staff and the customer', async () => {
  const sku = await beans({ price: 7500 });
  const s = await buy();
  const address = { line1: '1 Jalan Test', postcode: '43000' };
  const ref = await book(s.token, sku, 1, { method: 'delivery', address, delivery_fee_sen: 700 });
  await server.query(`select my_claim_ref($1, $2, 'REF 5555')`, [s.token, ref.id]);
  const pick = await book(s.token, sku, 1);
  await server.query(`select my_claim_ref($1, $2, 'REF 6666')`, [s.token, pick.id]);
  await staff.query(`select pos_claim_confirm_payment($1)`, [pick.id]);
  await age(s.sub, 31); await tick();
  assert.equal(await val(admin, `select status from claims where id = $1`, [ref.id]), 'booked');
  assert.equal(await val(admin, `select status from claims where id = $1`, [pick.id]), 'cancelled');
  assert.deepEqual((await sent('claim_paid_expired', 'staff_group')).filter((x) => x.ref === pick.id).map((x) => x.payload), [{ claim_no: pick.claim_no, due_sen: 500, confirmed: true }]);
  assert.deepEqual((await sent('claim_cancelled', 'customer:' + s.customer)).map((x) => x.channel), ['email', 'telegram']);
  // staff cancel the delivery after the last day: only if they accept the loss, and the message is true
  await fails(staff.query(`select pos_cancel_claim($1, 'broken')`, [ref.id]), 'KG:GRANT_EXPIRED');
  await staff.query(`select pos_cancel_claim($1, 'broken', true)`, [ref.id]);
  assert.equal(await left(s.sub), 0);
  assert.equal((await sent('claim_cancelled', 'customer:' + s.customer)).find((x) => x.ref === ref.id).payload.returned, 0);
  const n = (await sent('grant_expired', 'customer:' + s.customer)).length;
  await tick();
  assert.equal((await sent('grant_expired', 'customer:' + s.customer)).length, n);
});

test('each event goes to email AND Telegram; /stop turns Telegram off', async () => {
  const sku = await beans();
  const s = await buy({ months: 3 });
  await admin.query(`update customers set telegram_chat_id = '4242' where id = $1`, [s.customer]);
  const address = { line1: '1 Jalan Test', postcode: '43000' };
  const a = await book(s.token, sku, 1);
  await staff.query(`select pos_claim_ready($1)`, [a.id]);
  const b = await book(s.token, sku, 1, { method: 'delivery', address, delivery_fee_sen: 700 });
  await staff.query(`select pos_claim_confirm_payment($1)`, [b.id]);
  await staff.query(`select pos_claim_ship($1, 'TRK')`, [b.id]);
  await age(s.sub, 23); await server.query(`select send_expiry_reminders()`);
  await age(s.sub, 8); await tick();
  for (const e of ['claim_ready', 'claim_shipped', 'grant_reminder', 'grant_added', 'grant_expired']) {
    assert.deepEqual([...new Set((await sent(e, 'customer:' + s.customer)).map((x) => x.channel))], ['email', 'telegram'], e);
  }
  assert.equal(String((await context('claim_ready', 'customer:' + s.customer, 'telegram')).chat_id), '4242');
  await server.query(`select telegram_unlink(4242)`);
  assert.equal(await val(admin, `select telegram_chat_id from customers where id = $1`, [s.customer]), null);
});

test('the owner can put a new coffee in the subscription', async () => {
  const sku = await newSku(admin, { stock: 5 });
  const s = await buy();
  await fails(claimNow(staff, s.customer, sku, 1), 'KG:NOT_IN_PLAN');
  await owner.query(`select pos_update_product($1, '{"subscribable": true}')`, [sku]);
  await claimNow(staff, s.customer, sku, 1);
  await owner.query(`select pos_update_product($1, '{"subscribable": false}')`, [sku]);
  await fails(claimNow(staff, s.customer, sku, 1), 'KG:NOT_IN_PLAN');
});

test('access: anon and strangers get nothing, the allowance ledger is append-only', async () => {
  for (const t of ['plans', 'subscriptions', 'allowance_grants', 'allowance_ledger', 'claims', 'claim_items', 'leads', 'telegram_codes']) {
    await fails(anon.query(`select * from ${t}`), 'permission denied');
    if (t !== 'telegram_codes') assert.equal((await stranger.query(`select * from ${t}`)).rowCount, 0);
    await fails(staff.query(`delete from ${t}`), 'permission denied');
  }
  await fails(staff.query(`select * from telegram_codes`), 'permission denied');
  for (const f of [`my_page('x')`, `subscribe('{}'::jsonb)`, `subscription_tick()`, `telegram_link('x', 1)`, `pos_dashboard()`, `_customer_view('${randomUUID()}')`]) {
    await fails(anon.query(`select ${f}`), 'permission denied');
  }
  for (const f of [`my_page('x')`, `_allowance_move('${randomUUID()}', 5, 'granted')`, `subscription_tick()`]) {
    await fails(staff.query(`select ${f}`), 'permission denied');
  }
  for (const f of [`pos_dashboard()`, `pos_find_customer('test')`, `pos_customer_view('${randomUUID()}')`]) {
    await fails(stranger.query(`select ${f}`), 'KG:NOT_STAFF');
  }
  await fails(admin.query(`update allowance_ledger set qty = 9`), 'KG:APPEND_ONLY');
  await fails(admin.query(`delete from allowance_ledger`), 'KG:APPEND_ONLY');
  assert.equal(await val(admin, `select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity`), 0);
  assert.equal(await val(admin, `select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proconfig is null`), 0);
});

test('no grant is ever below zero and stock is never below zero after all tests', async () => {
  assert.equal(await val(admin, `select count(*)::int from allowance_grants where _grant_balance(id) < 0`), 0);
  assert.equal(await val(admin, `select count(*)::int from products where _stock_available(sku) < 0`), 0);
});
