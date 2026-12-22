import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  buildDatabase, connect, connectAs, one, val, fails, newSku, orderPayload, place, stock, newStaff, newPhone,
} from './helpers.mjs';

let admin, server, anon, staff, owner, stranger;
let staffId, ownerId;

before(async () => {
  buildDatabase();
  admin = await connect();                       // superuser: test set-up only
  staffId = await newStaff(admin, 'partner');
  ownerId = await newStaff(admin, 'owner');
  server = await connectAs('service_role');      // what the Edge Function uses
  anon = await connectAs('anon');                // what the browser uses
  staff = await connectAs('authenticated', staffId);
  owner = await connectAs('authenticated', ownerId);
  stranger = await connectAs('authenticated', randomUUID()); // logged in, but not staff
});

after(async () => {
  for (const c of [admin, server, anon, staff, owner, stranger]) await c?.end();
});

const movements = async (sku) =>
  (await admin.query(`select reason, qty from stock_movements where sku = $1 order by id`, [sku])).rows
    .map((r) => `${r.reason}:${r.qty}`);

// ------------------------------------------------------------------ required tests

test('order -> reserve -> paid -> completed shows correct stock at each step', async () => {
  const sku = await newSku(admin, { stock: 5 });
  assert.equal(await stock(admin, sku), 5);

  const o = await place(server, orderPayload(sku, 2));
  assert.equal(await stock(admin, sku), 3, 'reserved at submit');
  assert.equal(await val(admin, `select status from orders where id = $1`, [o.order_id]), 'pending_payment');

  await staff.query(`select pos_confirm_payment($1)`, [o.order_id]);
  assert.equal(await stock(admin, sku), 3, 'paid: no change');

  await staff.query(`select pos_mark_ready($1)`, [o.order_id]);
  assert.equal(await stock(admin, sku), 3, 'ready: no change');

  await staff.query(`select pos_complete_order($1)`, [o.order_id]);
  assert.equal(await stock(admin, sku), 3, 'completed: reservation became a sale');
  assert.deepEqual(await movements(sku), ['packed:5', 'reserve:-2', 'release:2', 'sale_web:-2']);

  const row = await one(staff, `select available, reserved from pos_stock_overview() where sku = $1`, [sku]);
  assert.deepEqual(row, { available: 3, reserved: 0 });
});

test('expiry of an unpaid order releases stock', async () => {
  const sku = await newSku(admin, { stock: 4 });
  const o = await place(server, orderPayload(sku, 3));
  assert.equal(await stock(admin, sku), 1);

  // 23 hours later: nothing happens
  assert.equal(await val(server, `select release_unpaid_orders(now() + interval '23 hours')`), 0);
  assert.equal(await stock(admin, sku), 1);

  // 25 hours later: cancelled, stock is back
  assert.equal(await val(server, `select release_unpaid_orders(now() + interval '25 hours')`), 1);
  assert.equal(await stock(admin, sku), 4);
  const row = await one(admin, `select status, cancel_reason from orders where id = $1`, [o.order_id]);
  assert.deepEqual(row, { status: 'cancelled', cancel_reason: 'unpaid_timeout' });

  // a second run does not release again
  assert.equal(await val(server, `select release_unpaid_orders(now() + interval '25 hours')`), 0);
  assert.equal(await stock(admin, sku), 4);
});

test('an order with a payment reference is not auto-cancelled', async () => {
  const sku = await newSku(admin, { stock: 2 });
  const o = await place(server, orderPayload(sku, 1));
  await server.query(`select submit_payment_ref($1, $2)`, [o.token, 'ref 12345']);
  assert.equal(await val(server, `select release_unpaid_orders(now() + interval '30 hours')`), 0);
  assert.equal(await val(admin, `select status from orders where id = $1`, [o.order_id]), 'pending_payment');
  assert.equal(await val(admin, `select payment_ref from orders where id = $1`, [o.order_id]), 'REF 12345');
});

test('two orders at the same time for the last bag = one succeeds', async () => {
  const a = await connectAs('service_role');
  const b = await connectAs('service_role');
  try {
    for (let round = 0; round < 15; round++) {
      const sku = await newSku(admin, { stock: 1 });
      const results = await Promise.allSettled([
        place(a, orderPayload(sku, 1)),
        place(b, orderPayload(sku, 1)),
      ]);
      const ok = results.filter((r) => r.status === 'fulfilled');
      const bad = results.filter((r) => r.status === 'rejected');
      assert.equal(ok.length, 1, `round ${round}: exactly one order succeeds`);
      assert.match(bad[0].reason.message, /KG:INSUFFICIENT_STOCK/);
      assert.equal(await stock(admin, sku), 0);
      assert.equal(await val(admin, `select count(*)::int from order_items where sku = $1`, [sku]), 1);
    }
  } finally {
    await a.end(); await b.end();
  }
});

test('a POS sale and a web order at the same time cannot oversell', async () => {
  const s2 = await connectAs('authenticated', staffId);
  try {
    for (let round = 0; round < 10; round++) {
      const sku = await newSku(admin, { stock: 1 });
      const results = await Promise.allSettled([
        place(server, orderPayload(sku, 1)),
        s2.query(`select pos_sale($1::jsonb)`, [JSON.stringify({
          idempotency_key: randomUUID(), payment_method: 'cash', items: [{ sku, qty: 1, grind: 'Filter' }] })]),
      ]);
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
      assert.equal(await stock(admin, sku), 0);
    }
  } finally { await s2.end(); }
});

test('the anon key cannot read customers or orders', async () => {
  const sku = await newSku(admin, { stock: 1 });
  await place(server, orderPayload(sku, 1));
  for (const t of ['customers', 'orders', 'order_items', 'access_tokens', 'stock_movements', 'settings',
    'staff', 'audit_log', 'notifications_log', 'roast_batches', 'rate_limits', 'delivery_zones']) {
    await fails(anon.query(`select * from ${t}`), 'permission denied');
  }
  for (const call of [`place_order('{}'::jsonb)`, `pos_sale('{}'::jsonb)`, `order_status('x')`,
    `release_unpaid_orders()`, `_stock_move('${sku}', 5, 'adjust', null, null)`, `claim_notifications(5)`,
    `pos_adjust_stock('${sku}', 5, 'x')`, `notification_context(1)`]) {
    await fails(anon.query(`select ${call}`), 'permission denied');
  }
  await fails(anon.query(`insert into products (sku, name, type) values ('X', 'X', 'beans')`), 'permission denied');
  await fails(anon.query(`update products set price_sen = 1`), 'permission denied');
});

test('the anon key reads active products only', async () => {
  const hidden = await newSku(admin, { active: false });
  const shown = await newSku(admin, { stock: 50 });
  const skus = (await anon.query(`select sku from products`)).rows.map((r) => r.sku);
  assert.ok(skus.includes(shown));
  assert.ok(!skus.includes(hidden));

  const cat = await val(anon, `select shop_catalog()`);
  const p = cat.products.find((x) => x.sku === shown);
  assert.equal(p.available, 12, 'public stock is capped at max_bags_per_order');
  assert.ok(!cat.products.some((x) => x.sku === hidden));
  assert.ok(!JSON.stringify(cat).includes('cost'));
});

test('a logged-in user who is not staff gets nothing', async () => {
  const sku = await newSku(admin, { stock: 3 });
  await place(server, orderPayload(sku, 1));
  assert.equal((await stranger.query(`select * from orders`)).rowCount, 0);
  assert.equal((await stranger.query(`select * from customers`)).rowCount, 0);
  assert.equal((await stranger.query(`select * from settings`)).rowCount, 0);
  await fails(stranger.query(`select pos_adjust_stock($1, 5, 'gift')`, [sku]), 'KG:NOT_STAFF');
  await fails(stranger.query(`select * from pos_stock_overview()`), 'KG:NOT_STAFF');
  await fails(stranger.query(`select place_order('{}'::jsonb)`), 'permission denied');
  await fails(stranger.query(`insert into staff (user_id, name, role) values ($1, 'me', 'owner')`, [randomUUID()]), 'permission denied');
});

test('a POS sale and a web sale change the same stock number', async () => {
  const sku = await newSku(admin, { stock: 10, price: 6500 });
  await place(server, orderPayload(sku, 3));
  assert.equal(await stock(admin, sku), 7);

  const sale = await val(staff, `select pos_sale($1::jsonb)`, [JSON.stringify({
    idempotency_key: randomUUID(), payment_method: 'cash', items: [{ sku, qty: 2, grind: 'Espresso' }] })]);
  assert.equal(sale.total_sen, 13000);
  assert.equal(await stock(admin, sku), 5);

  const row = await one(staff, `select available, reserved from pos_stock_overview() where sku = $1`, [sku]);
  assert.deepEqual(row, { available: 5, reserved: 3 });
  const cat = await val(anon, `select shop_catalog()`);
  assert.equal(cat.products.find((x) => x.sku === sku).available, 5, 'the website shows the same number');

  await fails(staff.query(`select pos_sale($1::jsonb)`, [JSON.stringify({
    idempotency_key: randomUUID(), payment_method: 'cash', items: [{ sku, qty: 6, grind: 'Espresso' }] })]),
  'KG:INSUFFICIENT_STOCK');
  assert.equal(await stock(admin, sku), 5);
});

// ------------------------------------------------------------------ rules that must hold

test('the browser cannot set a price or a total', async () => {
  const sku = await newSku(admin, { stock: 5, price: 7500 });
  const p = orderPayload(sku, 2);
  p.items[0].price_sen = 1; p.items[0].unit_price_sen = 1; p.total_sen = 1; p.subtotal_sen = 1;
  const o = await place(server, p);
  assert.equal(o.total_sen, 15000);
  assert.equal(await val(admin, `select unit_price_sen from order_items where order_id = $1`, [o.order_id]), 7500);
});

test('a null price cannot be ordered', async () => {
  const sku = await newSku(admin, { stock: 5, price: null });
  await fails(place(server, orderPayload(sku, 1)), 'KG:NOT_ORDERABLE');
  await fails(place(server, orderPayload('BH-200', 1)), 'KG:NOT_ORDERABLE'); // seed: Bad Habit has no price yet
  assert.equal(await stock(admin, sku), 5);
});

test('the stock ledger and the audit log are append-only', async () => {
  const sku = await newSku(admin, { stock: 5 });
  await fails(admin.query(`update stock_movements set qty = 99 where sku = $1`, [sku]), 'KG:APPEND_ONLY');
  await fails(admin.query(`delete from stock_movements where sku = $1`, [sku]), 'KG:APPEND_ONLY');
  await fails(admin.query(`truncate stock_movements`), 'KG:APPEND_ONLY');
  await staff.query(`select pos_adjust_stock($1, -1, 'damaged bag')`, [sku]);
  await fails(admin.query(`delete from audit_log`), 'KG:APPEND_ONLY');
  assert.equal(await stock(admin, sku), 4);
});

test('stock cannot go below zero', async () => {
  const sku = await newSku(admin, { stock: 2 });
  await fails(staff.query(`select pos_adjust_stock($1, -3, 'count fix')`, [sku]), 'KG:INSUFFICIENT_STOCK');
  await fails(place(server, orderPayload(sku, 3)), 'KG:INSUFFICIENT_STOCK');
  assert.equal(await stock(admin, sku), 2);
  assert.equal(await val(admin, `select count(*)::int from order_items where sku = $1`, [sku]), 0, 'failed order left no rows');
});

test('the same idempotency key makes one order', async () => {
  const sku = await newSku(admin, { stock: 5 });
  const p = orderPayload(sku, 2);
  const first = await place(server, p);
  const second = await place(server, p);
  assert.equal(second.order_id, first.order_id);
  assert.equal(second.duplicate, true);
  assert.equal(await stock(admin, sku), 3, 'reserved one time only');
  assert.equal((await val(server, `select order_status($1)`, [first.token])).order_no, first.order_no, 'the link in the email still works');
  assert.equal((await val(server, `select order_status($1)`, [second.token])).order_no, first.order_no);
  // another person cannot use the key to get a link to this order
  await fails(place(server, { ...p, phone: newPhone() }), 'KG:BAD_IDEMPOTENCY_KEY');
  // after the payment an old request gives no new link
  await staff.query(`select pos_confirm_payment($1)`, [first.order_id]);
  assert.equal((await place(server, p)).token, null);
});

test('cancel releases stock; a completed order cannot be cancelled', async () => {
  const sku = await newSku(admin, { stock: 5 });
  const o = await place(server, orderPayload(sku, 2));
  await staff.query(`select pos_confirm_payment($1)`, [o.order_id]);
  await fails(staff.query(`select pos_cancel_order($1, '')`, [o.order_id]), 'KG:REASON_REQUIRED');
  await staff.query(`select pos_cancel_order($1, 'customer asked')`, [o.order_id]);
  assert.equal(await stock(admin, sku), 5);
  await fails(staff.query(`select pos_cancel_order($1, 'again')`, [o.order_id]), 'KG:BAD_STATUS');
  assert.equal(await stock(admin, sku), 5);

  const o2 = await place(server, orderPayload(sku, 1));
  await fails(staff.query(`select pos_complete_order($1)`, [o2.order_id]), 'KG:BAD_STATUS'); // not paid
  await staff.query(`select pos_confirm_payment($1)`, [o2.order_id]);
  await staff.query(`select pos_complete_order($1)`, [o2.order_id]);
  await fails(staff.query(`select pos_cancel_order($1, 'late')`, [o2.order_id]), 'KG:BAD_STATUS');
  assert.equal(await stock(admin, sku), 4);
});

test('a wrong or revoked link shows nothing; staff can reissue', async () => {
  const sku = await newSku(admin, { stock: 5 });
  const o = await place(server, orderPayload(sku, 1));
  assert.equal(o.token.length, 64);
  assert.equal(await val(admin, `select count(*)::int from access_tokens where token_hash = $1`, [o.token]), 0, 'the token is not stored');
  assert.equal(await val(server, `select order_status($1)`, ['a'.repeat(64)]), null);
  assert.equal(await val(server, `select order_status($1)`, [null]), null);
  assert.equal((await val(server, `select order_status($1)`, [o.token])).status, 'pending_payment');

  const re = await val(staff, `select pos_reissue_order_link($1)`, [o.order_id]);
  assert.equal(await val(server, `select order_status($1)`, [o.token]), null, 'old link is dead');
  assert.equal((await val(server, `select order_status($1)`, [re.token])).status, 'pending_payment');
  await fails(server.query(`select submit_payment_ref($1, 'ABC123')`, [o.token]), 'KG:NOT_FOUND');
});

test('only the owner can change settings, prices and delivery fees', async () => {
  const sku = await newSku(admin, { stock: 1 });
  await fails(staff.query(`select pos_set_setting('low_stock_bags', '9'::jsonb)`), 'KG:NOT_OWNER');
  await fails(staff.query(`select pos_update_product($1, '{"price_sen": 1}'::jsonb)`, [sku]), 'KG:NOT_OWNER');
  await fails(staff.query(`select pos_set_delivery_fee('KV', 100)`), 'KG:NOT_OWNER');
  await fails(staff.query(`update settings set value = '1'`), 'permission denied');

  await fails(owner.query(`select pos_set_setting('low_stock_bags', '"many"'::jsonb)`), 'KG:BAD_VALUE');
  await fails(owner.query(`select pos_set_setting('no_such_key', '1'::jsonb)`), 'KG:UNKNOWN_SETTING');
  await owner.query(`select pos_set_setting('low_stock_bags', '9'::jsonb)`);
  assert.equal(await val(admin, `select value from settings where key = 'low_stock_bags'`), 9);
  await owner.query(`select pos_set_setting('low_stock_bags', '5'::jsonb)`);

  await owner.query(`select pos_update_product($1, '{"price_sen": 8800}'::jsonb)`, [sku]);
  assert.equal((await place(server, orderPayload(sku, 1))).total_sen, 8800);
  await owner.query(`select pos_update_product($1, '{"price_sen": null}'::jsonb)`, [sku]);
  assert.equal(await val(admin, `select price_sen from products where sku = $1`, [sku]), null);
  assert.ok(await val(admin, `select count(*)::int from audit_log where action = 'settings.set' and staff_id = $1`, [ownerId]) >= 2);
});

test('delivery fee comes from the zone table; no fee = no delivery', async () => {
  assert.equal(await val(admin, `select delivery_zone_for('43000')`), 'KV');   // Kajang
  assert.equal(await val(admin, `select delivery_zone_for('50450')`), 'KV');   // Kuala Lumpur
  assert.equal(await val(admin, `select delivery_zone_for('30000')`), 'PEN');  // Ipoh
  assert.equal(await val(admin, `select delivery_zone_for('88000')`), 'EAST'); // Kota Kinabalu
  assert.equal(await val(admin, `select delivery_zone_for('93000')`), 'EAST'); // Kuching
  assert.equal(await val(admin, `select delivery_zone_for('99999')`), null);
  assert.equal(await val(admin, `select delivery_zone_for('4300')`), null);

  const sku = await newSku(admin, { stock: 5, price: 6500 });
  const body = { fulfilment: 'delivery', address: { line1: '1 Jalan Test', postcode: '43000' }, items: [{ sku, qty: 2, grind: 'Filter' }] };
  await fails(server.query(`select quote_order($1::jsonb)`, [JSON.stringify(body)]), 'KG:NO_DELIVERY');
  await owner.query(`select pos_set_delivery_fee('KV', 800)`);
  const q = await val(server, `select quote_order($1::jsonb)`, [JSON.stringify(body)]);
  assert.deepEqual(q, { subtotal_sen: 13000, delivery_fee_sen: 800, total_sen: 13800 });
  assert.equal(await stock(admin, sku), 5, 'a quote reserves nothing');

  const o = await place(server, orderPayload(sku, 2, { ...body, delivery_fee_sen: 800 }));
  assert.equal(o.total_sen, 13800);
  await fails(place(server, orderPayload(sku, 1, { fulfilment: 'delivery', address: { line1: '', postcode: '43000' }, delivery_fee_sen: 800 })), 'KG:BAD_ADDRESS');
  await owner.query(`select pos_set_delivery_fee('KV', null)`);
});

test('delivery extra: a charge for each bag after the included bags', async () => {
  const fee = (pc, ...qty) => val(server, `select delivery_fee_for($1, $2::jsonb)`, [pc, JSON.stringify(qty.map((q) => ({ sku: 'X', qty: q })))]);
  await owner.query(`select pos_set_delivery_fee('EAST', 1500, 3, 400)`);
  await owner.query(`select pos_set_delivery_fee('PEN', 700)`);
  assert.equal(await fee('88000', 1), 1500);
  assert.equal(await fee('88000', 3), 1500);
  assert.equal(await fee('88000', 4), 1900);
  assert.equal(await fee('88000', 2, 4), 2700, 'bags of all lines count together');
  assert.equal(await fee('88000', 12), 5100);
  assert.equal(await fee('30000', 12), 700, 'no extra in this zone');
  assert.equal(await fee('43000', 12), null, 'no minimum fee = no delivery');

  const sku = await newSku(admin, { stock: 6, price: 6500 });
  const q = await val(server, `select quote_order($1::jsonb)`, [JSON.stringify({ fulfilment: 'delivery', address: { postcode: '88000' }, items: [{ sku, qty: 6, grind: 'Filter' }] })]);
  assert.deepEqual(q, { subtotal_sen: 39000, delivery_fee_sen: 2700, total_sen: 41700 });

  await owner.query(`select pos_set_delivery_fee('EAST', 1600)`); // the old two-value call keeps the extra
  assert.equal(await fee('88000', 4), 2000);
  await fails(owner.query(`select pos_set_delivery_fee('EAST', 1500, 0, 400)`), 'KG:BAD_VALUE');
  await fails(owner.query(`select pos_set_delivery_fee('EAST', 1500, 3, -1)`), 'KG:BAD_VALUE');
  await owner.query(`select pos_set_delivery_fee('EAST', null, 3, 0)`);
  await owner.query(`select pos_set_delivery_fee('PEN', null)`);
});

test('order limits and form validation', async () => {
  const sku = await newSku(admin, { stock: 40 });
  await fails(place(server, orderPayload(sku, 13)), 'KG:TOO_MANY_BAGS');
  await fails(place(server, orderPayload(sku, 0)), 'KG:BAD_ITEM');
  await fails(place(server, orderPayload(sku, 1, { items: [] })), 'KG:EMPTY_CART');
  await fails(place(server, orderPayload(sku, 1, { consent: false })), 'KG:NO_CONSENT');
  await fails(place(server, orderPayload(sku, 1, { phone: '0123456789' })), 'KG:BAD_PHONE');
  await fails(place(server, orderPayload(sku, 1, { phone: '+6512345678' })), 'KG:BAD_PHONE');
  await fails(place(server, orderPayload(sku, 1, { name: ' ' })), 'KG:BAD_NAME');
  await fails(place(server, orderPayload(sku, 1, { email: 'not-an-email' })), 'KG:BAD_EMAIL');
  await fails(place(server, orderPayload(sku, 1, { items: [{ sku, qty: 1, grind: 'Powder' }] })), 'KG:BAD_GRIND');
  await fails(place(server, orderPayload(sku, 1, { items: [{ sku: 'NOPE', qty: 1, grind: 'Filter' }] })), 'KG:UNKNOWN_SKU');
  assert.equal(await stock(admin, sku), 40);

  const phone = newPhone();
  await place(server, orderPayload(sku, 1, { phone }));
  await place(server, orderPayload(sku, 1, { phone }));
  await fails(place(server, orderPayload(sku, 1, { phone })), 'KG:TOO_MANY_OPEN_ORDERS');
  assert.equal(await stock(admin, sku), 38);
});

test('a repeat customer keeps the first name and email; the order keeps its own copy', async () => {
  const sku = await newSku(admin, { stock: 5 });
  const phone = newPhone();
  await place(server, orderPayload(sku, 1, { phone, name: 'Real Owner', email: 'real@example.com' }));
  const o2 = await place(server, orderPayload(sku, 1, { phone, name: 'Somebody Else', email: 'other@example.com' }));
  const c = await one(admin, `select name, email from customers where phone = $1`, [phone]);
  assert.deepEqual(c, { name: 'Real Owner', email: 'real@example.com' });
  assert.equal(await val(admin, `select contact_name from orders where id = $1`, [o2.order_id]), 'Somebody Else');
  const pub = await val(server, `select order_status($1)`, [o2.token]);
  assert.ok(!JSON.stringify(pub).includes('real@example.com'));
});

test('notifications: one row for each event, claimed once, no phone or address', async () => {
  const sku = await newSku(admin, { stock: 20 });
  const o = await place(server, orderPayload(sku, 1, { phone: '+60123456789' }));
  await server.query(`select submit_payment_ref($1, 'TXN-778899')`, [o.token]);
  await server.query(`select submit_payment_ref($1, 'TXN-778899')`, [o.token]); // same reference again
  const rows = (await admin.query(
    `select event, channel, recipient, payload::text from notifications_log where ref like $1 order by id`, [`${o.order_id}%`])).rows;
  assert.deepEqual(rows.map((r) => `${r.event}/${r.channel}`),
    ['order_received/email', 'new_order/email', 'new_order/telegram', 'payment_ref_submitted/telegram']);
  for (const r of rows) {
    assert.ok(!(r.recipient + r.payload).includes('60123456789'), 'no phone number in the notification row');
  }

  await admin.query(`select _enqueue('new_order', 'staff_group', 'telegram', $1)`, [o.order_id]);
  assert.equal(await val(admin, `select count(*)::int from notifications_log where event = 'new_order' and channel = 'telegram' and ref = $1`, [o.order_id]), 1);

  const s2 = await connectAs('service_role');
  try {
    const [x, y] = await Promise.all([
      server.query(`select id from claim_notifications(500)`),
      s2.query(`select id from claim_notifications(500)`),
    ]);
    const ids = [...x.rows, ...y.rows].map((r) => r.id);
    assert.equal(new Set(ids).size, ids.length, 'no notification is claimed by two senders');
    assert.ok(ids.length >= 4);
    assert.equal((await server.query(`select id from claim_notifications(500)`)).rowCount, 0);

    const id = (await one(admin, `select id from notifications_log where event = 'order_received' and ref = $1`, [o.order_id])).id;
    const ctx = await val(server, `select notification_context($1)`, [id]);
    assert.equal(ctx.to, 'customer@example.com');
    assert.equal((await val(server, `select order_status($1)`, [ctx.token])).order_no, o.order_no);
    await server.query(`select finish_notification($1, 'sent')`, [id]);
    assert.equal(await val(admin, `select status from notifications_log where id = $1`, [id]), 'sent');
  } finally { await s2.end(); }
});

test('low stock alert: one for each SKU each day', async () => {
  const sku = await newSku(admin, { stock: 8 });
  const count = () => val(admin, `select count(*)::int from notifications_log where event = 'low_stock' and ref like $1`, [`${sku}:%`]);
  await staff.query(`select pos_adjust_stock($1, -2, 'samples')`, [sku]);   // 6 left
  assert.equal(await count(), 0);
  await staff.query(`select pos_adjust_stock($1, -1, 'samples')`, [sku]);   // 5 left
  assert.equal(await count(), 1);
  await staff.query(`select pos_adjust_stock($1, -1, 'samples')`, [sku]);   // 4 left
  assert.equal(await count(), 1);
});

test('roast batch adds stock and is recorded', async () => {
  const sku = await newSku(admin);
  const r = await val(staff, `select pos_add_roast_batch($1, current_date, 2.5, 11, 'LOT-7', 'first roast')`, [sku]);
  assert.equal(r.available, 11);
  assert.deepEqual(await movements(sku), ['packed:11']);
  assert.equal(await val(admin, `select staff_id from stock_movements where sku = $1`, [sku]), staffId);
  await fails(staff.query(`select pos_add_roast_batch($1, current_date + 1, 1, 5)`, [sku]), 'KG:BAD_DATE');
  await fails(staff.query(`select pos_add_roast_batch($1, current_date, 1, 0)`, [sku]), 'KG:BAD_QTY');
  await fails(staff.query(`select pos_adjust_stock($1, 1, ' ')`, [sku]), 'KG:REASON_REQUIRED');
});

test('rate limit counts calls in a window', async () => {
  const key = `test:${randomUUID()}`;
  assert.equal(await val(server, `select check_rate_limit($1, 2, 3600)`, [key]), true);
  assert.equal(await val(server, `select check_rate_limit($1, 2, 3600)`, [key]), true);
  assert.equal(await val(server, `select check_rate_limit($1, 2, 3600)`, [key]), false);
});

test('database time zone is Asia/Kuala_Lumpur and every table has RLS', async () => {
  assert.equal(await val(await connectAsOnce(), `show timezone`), 'Asia/Kuala_Lumpur');
  const open = (await admin.query(
    `select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`)).rows;
  assert.deepEqual(open, []);
});

let extra;
async function connectAsOnce() { extra = await connect(); return extra; }
after(async () => { await extra?.end(); });
