// End-to-end test in a real browser against the LIVE Supabase project.
// It writes test orders and stock rows. Run it only before launch, then reset the data
// (see README "Reset test data"). Needs: npm run build, E2E_EMAIL, E2E_PASSWORD (an owner account).
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const env = Object.fromEntries(readFileSync('.env', 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => l.split(/=(.*)/s).slice(0, 2)));
// E2E_BASE=https://... tests a deployed site instead of a local copy of dist.
const PORT = 4399, BASE = process.env.E2E_BASE || `http://localhost:${PORT}`;
const SKU_NAME = 'Ethiopia Lalesa Anaerobic';
const shots = process.env.E2E_SHOTS;
const step = (s) => console.log(`ok - ${s}`);

const server = process.env.E2E_BASE ? { close() {} } : await serve(PORT);
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost' } : undefined;
const browser = await chromium.launch({ proxy });
const errors = [];
try {
  const shopCtx = await browser.newContext({ viewport: { width: 390, height: 844 } }); // phone
  const posCtx = await browser.newContext({ viewport: { width: 1024, height: 768 } }); // tablet
  const shop = await shopCtx.newPage(), pos = await posCtx.newPage();
  for (const p of [shop, pos]) p.on('pageerror', (e) => errors.push(String(e)));
  pos.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'e2e test' : undefined));
  const shot = async (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });

  // --- the anon key cannot read private tables (live check)
  for (const t of ['orders', 'customers', 'order_items', 'access_tokens', 'settings', 'stock_movements']) {
    const r = await fetch(`${env.PUBLIC_SUPABASE_URL}/rest/v1/${t}?select=*`, { headers: { apikey: env.PUBLIC_SUPABASE_KEY } });
    const body = await r.text();
    assert.ok(r.status === 401 || r.status === 403 || body === '[]', `anon read of ${t}: ${r.status} ${body.slice(0, 80)}`);
    assert.ok(!body.includes('contact_phone') && !body.includes('token_hash'));
  }
  step('anon key cannot read orders, customers, tokens, settings, stock ledger');

  // --- POS login and stock
  await pos.goto(`${BASE}/pos/orders/`);
  await pos.waitForURL(/\/pos\/$/);                       // no login = back to the login page
  step('POS without login goes to the login page');
  await pos.fill('#email', process.env.E2E_EMAIL);
  await pos.fill('#password', process.env.E2E_PASSWORD);
  await pos.click('button[type=submit]');
  await pos.waitForURL(/\/pos\/orders\/$/);
  step('staff login works');

  const available = async () => {
    await pos.goto(`${BASE}/pos/stock/`);
    const row = pos.locator('#overview tr', { hasText: SKU_NAME });
    await row.waitFor();
    return Number(await row.locator('td').nth(3).innerText());
  };
  const before = await available();
  await pos.selectOption('#b-sku', 'ETH-LAL');
  await pos.fill('#b-bags', '6');
  await pos.fill('#b-note', 'e2e roast');
  await pos.click('#batch button[type=submit]');
  await pos.locator('#flash .good').waitFor();
  assert.equal(await available(), before + 6);
  step(`roast batch adds stock (${before} -> ${before + 6})`);
  await shot(pos, 'pos-stock');

  // --- shop: product list, cart, order
  await shop.goto(BASE);
  const card = shop.locator('.card', { hasText: SKU_NAME });
  await card.waitFor();
  await assert.doesNotReject(shop.locator('.card', { hasText: 'Bad Habit' }).getByText('Coming soon').waitFor());
  assert.equal(await shop.locator('.card', { hasText: 'Bad Habit' }).locator('button').count(), 0);
  step('shop lists products; a null price shows "Coming soon" with no order button');
  await shot(shop, 'shop');
  await card.locator('select').selectOption('Filter');
  await card.locator('input[type=number]').fill('2');
  await card.locator('button').click();
  await shop.goto(`${BASE}/cart/`);
  await shop.locator('#t-total', { hasText: 'RM130.00' }).waitFor();
  step('cart total comes from the server: 2 x RM65.00 = RM130.00');

  await shop.click('#submit');                             // empty form must not submit
  assert.match(shop.url(), /\/cart\/$/);
  await shop.fill('#name', 'E2E Tester');
  await shop.fill('#phone', '011-2345 6789');
  await shop.fill('#email', 'e2e@koolguys.invalid');
  await shop.check('#consent');
  await shot(shop, 'cart');
  await shop.click('#submit');
  await shop.waitForURL(/\/order\/[a-f0-9]{64}$/);
  const orderUrl = shop.url();
  await shop.getByText('Waiting for your payment').waitFor();
  const no = (await shop.locator('#order strong').first().innerText()).replace('Order ', '');
  step(`order placed: ${no}, private link opens the DuitNow page`);
  assert.equal(await available(), before + 4);
  step('stock is reserved at submit (-2)');

  await shop.fill('#ref', 'e2e-ref-001');
  await shop.locator('#order form button').click();
  await shop.getByText('We received your reference').waitFor();
  await shot(shop, 'order-pay');
  step('customer sends a payment reference');

  // --- a wrong link shows nothing
  await shop.goto(`${BASE}/order/${'0'.repeat(64)}`);
  await shop.getByText('There is nothing to show for this link').waitFor();
  step('a wrong private link shows nothing');

  // --- POS: paid -> ready -> completed
  await pos.goto(`${BASE}/pos/orders/`);
  const order = pos.locator('.order', { hasText: no });
  await order.waitFor();
  await assert.doesNotReject(order.getByText('E2E-REF-001').waitFor());
  await shot(pos, 'pos-orders');
  await order.getByRole('button', { name: 'Mark paid' }).click();
  await order.getByRole('button', { name: 'Ready' }).waitFor();
  await order.getByRole('button', { name: 'Ready' }).click();
  await order.getByText('Ready for pickup').waitFor();
  await order.getByRole('button', { name: 'Completed' }).click();
  await order.waitFor({ state: 'detached' });             // leaves the "Open" list
  step('POS: Mark paid -> Ready -> Completed');
  assert.equal(await available(), before + 4);
  await shop.goto(orderUrl);
  await shop.getByText('Completed. Thank you.').waitFor();
  step('customer page shows "Completed"; stock is correct after completion');

  // --- POS walk-in sale uses the same stock
  await pos.goto(`${BASE}/pos/sale/`);
  await pos.locator('#tiles button', { hasText: SKU_NAME }).click();
  await pos.locator('#total', { hasText: 'RM65.00' }).waitFor();
  await shot(pos, 'pos-sale');
  await pos.click('#submit');
  await pos.locator('#flash .good', { hasText: 'RM65.00' }).waitFor();
  assert.equal(await available(), before + 3);
  step('walk-in sale deducts the same stock (-1)');

  // --- cancel releases stock
  await shop.goto(BASE);
  await shop.locator('.card', { hasText: SKU_NAME }).locator('button').click();
  await shop.goto(`${BASE}/cart/`);
  await shop.locator('#t-total', { hasText: 'RM65.00' }).waitFor();
  await shop.fill('#name', 'E2E Tester'); await shop.fill('#phone', '+60112345678'); await shop.fill('#email', 'e2e@koolguys.invalid');
  await shop.check('#consent'); await shop.click('#submit');
  await shop.waitForURL(/\/order\/[a-f0-9]{64}$/);
  assert.equal(await available(), before + 2);
  await pos.goto(`${BASE}/pos/orders/`);
  await pos.locator('.order', { hasText: 'To pay' }).first().getByRole('button', { name: 'Cancel' }).click();
  await pos.waitForTimeout(1500);
  assert.equal(await available(), before + 3);
  step('cancel releases the reserved stock');

  // --- owner settings page
  await pos.goto(`${BASE}/pos/settings/`);
  await pos.locator('#rules tr', { hasText: 'unpaid_order_release_hours' }).waitFor();
  await shot(pos, 'pos-settings');
  step('owner settings page loads');

  assert.deepEqual(errors, [], 'no JavaScript errors in the pages');
  console.log('\nE2E PASSED');
} finally {
  await browser.close();
  server.close();
}
