// Stage 3: enquiry pages (/wholesale, /events) and the leads list in /pos.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { buildDatabase, connect, connectAs, one, val, fails, newStaff, newPhone } from './helpers.mjs';

let admin, server, anon, staff, owner, stranger, staffId, ownerId;

before(async () => {
  buildDatabase();
  admin = await connect();
  staffId = await newStaff(admin, 'partner');
  ownerId = await newStaff(admin, 'owner');
  server = await connectAs('service_role');
  anon = await connectAs('anon');
  staff = await connectAs('authenticated', staffId);
  owner = await connectAs('authenticated', ownerId);
  stranger = await connectAs('authenticated', randomUUID());
});
after(async () => { for (const c of [admin, server, anon, staff, owner, stranger]) await c?.end(); });

const klDay = (plus) => val(admin, `select (kl_today() + $1::int)::text`, [plus]);
const submit = (p, c = server) => val(c, `select submit_lead($1::jsonb)`, [JSON.stringify(p)]);
const wholesale = (over = {}) => ({ type: 'wholesale', idempotency_key: randomUUID(), business: 'Kopi Kita Cafe', area: 'Bangi',
  phone: newPhone(), kg_per_month: '10', consent: true, ...over });
const event = async (over = {}) => ({ type: 'event', idempotency_key: randomUUID(), name: 'Aina Test', phone: newPhone(), package: 'FILTER_BAR',
  event_date: await klDay(30), venue: 'Dewan Kajang', guests: '80', message: 'Morning session', consent: true, ...over });
const lead = (key) => one(admin, `select * from leads where idempotency_key = $1`, [key]);
const queued = (id) => admin.query(`select event, recipient, channel, payload from notifications_log where ref = $1 order by channel`, [id]).then((r) => r.rows);

test('the public key reads the event packages through the catalogue only, with no price', async () => {
  const cat = await val(anon, `select enquiry_catalog()`);
  assert.deepEqual(cat.packages.map((p) => p.code), ['FILTER_BAR', 'ESPRESSO_BAR', 'CUPPING', 'WORKSHOP']);
  assert.deepEqual(Object.keys(cat.packages[0]).sort(), ['code', 'description', 'name']);
  assert.equal(cat.event_min_days, 7);
  assert.equal(cat.event_first_date, await klDay(7));
  assert.match(cat.whatsapp, /^60[0-9]{8,11}$/);
  assert.doesNotMatch(JSON.stringify(cat), /RM ?[0-9]|price|sen\b|tier|margin|cost/i);
  await fails(anon.query(`select * from event_packages`), 'permission denied');
  await fails(anon.query(`select * from leads`), 'permission denied');
  await fails(anon.query(`select submit_lead('{}'::jsonb)`), 'permission denied');
  await fails(anon.query(`select pos_update_lead($1, 'won')`, [randomUUID()]), 'permission denied');
});

test('a package that is not active is not public', async () => {
  await owner.query(`select pos_set_event_package('CUPPING', '{"active": false}'::jsonb)`);
  const cat = await val(anon, `select enquiry_catalog()`);
  assert.equal(cat.packages.some((p) => p.code === 'CUPPING'), false);
  await fails(submit(await event({ package: 'CUPPING' })), 'KG:BAD_PACKAGE');
  await owner.query(`select pos_set_event_package('CUPPING', '{"active": true}'::jsonb)`);
});

test('a wholesale enquiry becomes one lead: type wholesale, source web, status new', async () => {
  const p = wholesale({ business: '  Kopi   Kita\nCafe ', kg_per_month: '12.5' });
  assert.deepEqual(await submit(p), { ok: true });
  const l = await lead(p.idempotency_key);
  assert.equal(l.type, 'wholesale'); assert.equal(l.source, 'web'); assert.equal(l.status, 'new');
  assert.equal(l.owner_staff_id, null); assert.ok(l.consent_at);
  assert.deepEqual(l.payload, { business: 'Kopi Kita Cafe', area: 'Bangi', phone: p.phone, kg_per_month: 12.5 });
});

test('the same form sent two times makes one lead and one alert', async () => {
  const p = wholesale();
  await submit(p); await submit(p);
  await submit({ ...p, business: 'Changed on the second try' });
  assert.equal(await val(admin, `select count(*)::int from leads where payload->>'phone' = $1`, [p.phone]), 1);
  const l = await lead(p.idempotency_key);
  assert.equal(l.payload.business, 'Kopi Kita Cafe');
  assert.equal((await queued(l.id)).length, 2);
});

test('the staff alert has no phone number and no name; the shop email has no phone number', async () => {
  const p = await event({ name: 'Private Person' });
  await submit(p);
  const l = await lead(p.idempotency_key);
  const [mail, tg] = await queued(l.id);
  assert.deepEqual([tg.event, tg.recipient, tg.channel], ['lead_new', 'staff_group', 'telegram']);
  assert.deepEqual(tg.payload, { type: 'event' });
  assert.deepEqual([mail.event, mail.recipient, mail.channel], ['lead_new', 'shop', 'email']);
  for (const n of [mail, tg]) {
    assert.equal(JSON.stringify(n.payload).includes(p.phone), false);
    assert.equal(JSON.stringify(n.payload).includes('Private Person'), false);
  }
  assert.equal(mail.payload.package_name, 'Filter brew bar');
});

test('the message texts: Telegram gives the type and the /pos link only', async () => {
  // The text module has no Deno imports except http.ts, so Node can load a copy of it.
  const src = readFileSync(new URL('../supabase/functions/api/lib/content.ts', import.meta.url), 'utf8');
  assert.match(src, /case "lead_new":\s*\n\s*return `New \$\{p\.type === "wholesale" \? "wholesale" : "event"\} enquiry from the website\.\\n\$\{ctx\.site_url\}\/pos\/leads\/`;/);
  const mailBlock = src.slice(src.indexOf('if (event === "lead_new")'), src.indexOf('if (ctx.subscription)'));
  assert.ok(mailBlock.length > 100);
  assert.doesNotMatch(mailBlock, /p\.phone|p\.name\b/);
});

test('wholesale: each wrong answer is refused with its own code', async () => {
  const count = () => val(admin, `select count(*)::int from leads`);
  const n = await count();
  await fails(submit(wholesale({ business: ' ' })), 'KG:BAD_BUSINESS');
  await fails(submit(wholesale({ business: 'x'.repeat(121) })), 'KG:BAD_BUSINESS');
  await fails(submit(wholesale({ area: '' })), 'KG:BAD_AREA');
  await fails(submit(wholesale({ phone: '0123456789' })), 'KG:BAD_PHONE');
  await fails(submit(wholesale({ phone: '+6512345678' })), 'KG:BAD_PHONE');
  for (const kg of ['', '0', '-5', 'ten', '1e5', '20001', '1.25', '10 kg']) await fails(submit(wholesale({ kg_per_month: kg })), 'KG:BAD_KG');
  await fails(submit(wholesale({ consent: false })), 'KG:NO_CONSENT');
  await fails(submit(wholesale({ idempotency_key: 'short' })), 'KG:BAD_IDEMPOTENCY_KEY');
  await fails(submit(wholesale({ type: 'waitlist' })), 'KG:BAD_REQUEST');
  await fails(submit(wholesale({ type: null })), 'KG:BAD_REQUEST');
  assert.equal(await count(), n, 'a refused form saves nothing');
});

test('event: the date must be at least event_min_days ahead', async () => {
  await fails(submit(await event({ event_date: await klDay(6) })), 'KG:EVENT_TOO_SOON');
  await fails(submit(await event({ event_date: await klDay(-1) })), 'KG:EVENT_TOO_SOON');
  const ok = await event({ event_date: await klDay(7) });
  await submit(ok);
  const l = await lead(ok.idempotency_key);
  assert.equal(l.type, 'event');
  assert.deepEqual(l.payload, { name: 'Aina Test', phone: ok.phone, package: 'FILTER_BAR', package_name: 'Filter brew bar',
    event_date: ok.event_date, venue: 'Dewan Kajang', guests: 80, message: 'Morning session' });
  // the owner changes the rule in /pos, with no new code
  await owner.query(`select pos_set_setting('event_min_days', '14'::jsonb)`);
  await fails(submit(await event({ event_date: await klDay(13) })), 'KG:EVENT_TOO_SOON');
  assert.equal((await val(anon, `select enquiry_catalog()`)).event_first_date, await klDay(14));
  await submit(await event({ event_date: await klDay(14) }));
  // a value typed wrong by the owner does not break the forms
  for (const [typed, days] of [['7.5', 7], ['-3', 0], ['9999', 365]]) {
    await owner.query(`select pos_set_setting('event_min_days', $1::jsonb)`, [typed]);
    assert.equal((await val(anon, `select enquiry_catalog()`)).event_min_days, days);
    await submit(wholesale());
  }
  await owner.query(`select pos_set_setting('event_min_days', '7'::jsonb)`);
});

test('event: each wrong answer is refused with its own code', async () => {
  await fails(submit(await event({ name: '' })), 'KG:BAD_NAME');
  await fails(submit(await event({ package: 'FOOD_TRUCK' })), 'KG:BAD_PACKAGE');
  await fails(submit(await event({ package: null })), 'KG:BAD_PACKAGE');
  for (const d of ['', 'tomorrow', '2027-02-30', '02/03/2027', await klDay(731)]) await fails(submit(await event({ event_date: d })), 'KG:BAD_EVENT_DATE');
  await fails(submit(await event({ venue: '' })), 'KG:BAD_VENUE');
  for (const g of ['', '0', '-1', '2.5', 'many', '20001']) await fails(submit(await event({ guests: g })), 'KG:BAD_GUESTS');
  const long = await event({ message: 'm'.repeat(1500) });
  await submit(long);
  assert.equal((await lead(long.idempotency_key)).payload.message.length, 1000);
});

test('one phone number cannot fill the list: the 4th enquiry in 24 hours is not saved', async () => {
  const phone = newPhone();
  for (let i = 0; i < 3; i++) await submit(wholesale({ phone }));
  // The answer stays ok (a stranger must not be able to block a real customer), but nothing more is saved.
  const more = wholesale({ phone });
  assert.deepEqual(await submit(more), { ok: true });
  assert.deepEqual(await submit(await event({ phone })), { ok: true });
  assert.equal(await lead(more.idempotency_key), undefined);
  assert.equal(await val(admin, `select count(*)::int from leads where payload->>'phone' = $1`, [phone]), 3);
  assert.equal(await val(admin, `select count(*)::int from notifications_log n join leads l on l.id::text = n.ref where l.payload->>'phone' = $1`, [phone]), 6);
  // 4 forms at the same moment from a number that has 2 leads: only 1 more is saved
  const p2 = newPhone();
  await submit(wholesale({ phone: p2 })); await submit(wholesale({ phone: p2 }));
  const conns = await Promise.all([1, 2, 3, 4].map(() => connectAs('service_role')));
  await Promise.all(conns.map((c) => submit(wholesale({ phone: p2 }), c)));
  await Promise.all(conns.map((c) => c.end()));
  assert.equal(await val(admin, `select count(*)::int from leads where payload->>'phone' = $1`, [p2]), 3);
  await admin.query(`update leads set created_at = now() - interval '25 hours' where payload->>'phone' = $1`, [phone]);
  await submit(wholesale({ phone }));
});

test('/pos leads: staff change the status, the owner of the lead and the notes', async () => {
  const p = wholesale();
  await submit(p);
  const other = wholesale(); await submit(other); const wholesaleKey = other.idempotency_key;
  const id = (await lead(p.idempotency_key)).id;
  assert.equal((await staff.query(`select id from leads where id = $1`, [id])).rowCount, 1);
  assert.equal((await stranger.query(`select id from leads`)).rowCount, 0);

  await staff.query(`select pos_update_lead($1, 'contacted', 'Called. Wants a sample.')`, [id]);
  let l = await lead(p.idempotency_key);
  assert.deepEqual([l.status, l.notes, l.owner_staff_id], ['contacted', 'Called. Wants a sample.', staffId]);   // first worker = owner

  await staff.query(`select pos_update_lead(p_lead => $1, p_owner => $2)`, [id, ownerId]);                       // hand over
  l = await lead(p.idempotency_key);
  assert.deepEqual([l.status, l.notes, l.owner_staff_id], ['contacted', 'Called. Wants a sample.', ownerId]);

  for (const s of ['sampled', 'won', 'lost', 'new']) {
    await owner.query(`select pos_update_lead($1, $2)`, [id, s]);
    assert.equal((await lead(p.idempotency_key)).status, s);
  }
  await owner.query(`select pos_update_lead(p_lead => $1, p_notes => '')`, [id]);
  assert.equal((await lead(p.idempotency_key)).notes, null);
  assert.ok((await lead(p.idempotency_key)).updated_at > l.created_at);

  await fails(staff.query(`select pos_update_lead($1, 'sold')`, [id]), 'KG:BAD_VALUE');
  await fails(staff.query(`select pos_update_lead(p_lead => $1, p_owner => $2)`, [id, randomUUID()]), 'KG:BAD_VALUE');
  await fails(staff.query(`select pos_update_lead(p_lead => $1, p_notes => $2)`, [id, 'n'.repeat(2001)]), 'KG:BAD_VALUE');
  await fails(staff.query(`select pos_update_lead($1, 'won')`, [randomUUID()]), 'KG:NOT_FOUND');
  await fails(stranger.query(`select pos_update_lead($1, 'won')`, [id]), 'KG:NOT_STAFF');
  // the owner of the lead leaves the company: the lead can still be worked on, and handed over
  await staff.query(`select pos_update_lead(p_lead => $1, p_owner => $2)`, [id, staffId]);
  const gone = await newStaff(admin, 'partner');
  await admin.query(`update leads set owner_staff_id = $2 where id = $1`, [id, gone]);
  await admin.query(`update staff set active = false where user_id = $1`, [gone]);
  await staff.query(`select pos_update_lead($1, 'contacted', 'Called again.', $2)`, [id, gone]);
  assert.deepEqual(Object.values(await one(admin, `select status, owner_staff_id from leads where id = $1`, [id])), ['contacted', gone]);
  await fails(owner.query(`select pos_update_lead(p_lead => $1, p_owner => $2)`, [(await lead(wholesaleKey)).id, gone]), 'KG:BAD_VALUE');
  await staff.query(`select pos_update_lead(p_lead => $1, p_owner => $2)`, [id, ownerId]);
  await fails(staff.query(`update leads set status = 'won' where id = $1`, [id]), 'permission denied');
  await fails(staff.query(`insert into leads (type, source) values ('wholesale', 'staff')`), 'permission denied');
  assert.ok(await val(admin, `select count(*)::int from audit_log where action = 'lead.update' and entity_id = $1`, [id]) >= 7);
});

test('the waitlist buttons of Stage 2 still work with the new function', async () => {
  const phone = newPhone();
  await val(server, `select join_waitlist($1::jsonb)`, [JSON.stringify({ idempotency_key: randomUUID(), name: 'Wait', phone, email: '', plan: 'REGULAR', consent: true })]);
  const id = await val(admin, `select id from leads where type = 'waitlist' and payload->>'phone' = $1`, [phone]);
  await staff.query(`select pos_update_lead(p_lead => $1, p_status => 'contacted')`, [id]);   // the call of /pos/subscriptions
  assert.equal(await val(admin, `select status from leads where id = $1`, [id]), 'contacted');
});

test('the leads table is ready for a lead that a salesperson types in later (source staff)', async () => {
  const id = await val(admin, `insert into leads (type, source, payload, owner_staff_id) values ('wholesale', 'staff', $1::jsonb, $2) returning id`,
    [JSON.stringify({ business: 'Cafe from WhatsApp', area: 'Semenyih', phone: newPhone(), kg_per_month: 8 }), staffId]);
  await staff.query(`select pos_update_lead($1, 'sampled', 'Sent 2 bags.')`, [id]);
  const l = await one(admin, `select * from leads where id = $1`, [id]);
  assert.deepEqual([l.source, l.status, l.owner_staff_id, l.consent_at, l.idempotency_key], ['staff', 'sampled', staffId, null, null]);
  await fails(admin.query(`insert into leads (type, source) values ('wholesale', 'phone')`), 'leads_source_check');
  await fails(admin.query(`insert into leads (type, source) values ('retail', 'web')`), 'leads_type_check');
});

test('event packages: only the owner changes them, and a new code makes a new package', async () => {
  await fails(staff.query(`select pos_set_event_package('CUPPING', '{"name": "Hack"}'::jsonb)`), 'KG:NOT_OWNER');
  await fails(stranger.query(`select pos_set_event_package('CUPPING', '{"name": "Hack"}'::jsonb)`), 'KG:NOT');
  await fails(owner.query(`select pos_set_event_package('bad code', '{"name": "X Y"}'::jsonb)`), 'KG:BAD_VALUE');
  await fails(owner.query(`select pos_set_event_package('CUPPING', '{"name": "X"}'::jsonb)`), 'KG:BAD_VALUE');
  await fails(owner.query(`select pos_set_event_package('CUPPING', '{"active": "yes"}'::jsonb)`), 'KG:BAD_VALUE');
  await fails(owner.query(`select pos_set_event_package('NEW_ONE', '{}'::jsonb)`), 'KG:BAD_VALUE');   // a new package needs a name
  // "Add package" with a code that exists must not overwrite the live package
  await fails(owner.query(`select pos_set_event_package('CUPPING', '{"new": true, "name": "CUPPING", "active": false}'::jsonb)`), 'KG:CODE_EXISTS');
  assert.deepEqual(Object.values(await one(admin, `select name, active from event_packages where code = 'CUPPING'`)), ['Cupping session', true]);
  await owner.query(`select pos_set_event_package('DRAFT_ONE', '{"new": true, "name": "DRAFT_ONE", "active": false}'::jsonb)`);
  await owner.query(`select pos_set_event_package('TEAM_DAY', $1::jsonb)`, [JSON.stringify({ name: 'Team day', description: 'Coffee for your team.', sort: 5, active: true })]);
  await owner.query(`select pos_set_event_package('WORKSHOP', '{"name": "Home brew workshop"}'::jsonb)`);
  const cat = await val(anon, `select enquiry_catalog()`);
  assert.equal(cat.packages[0].code, 'TEAM_DAY');
  const w = cat.packages.find((p) => p.code === 'WORKSHOP');
  assert.equal(w.name, 'Home brew workshop');
  assert.match(w.description, /hands-on class/);                       // a value that is not in the patch stays
  assert.equal(await val(admin, `select count(*)::int from audit_log where action = 'event_package.set'`), 5);
  assert.equal((await staff.query(`select code from event_packages`)).rowCount, 6);
  assert.equal((await stranger.query(`select code from event_packages`)).rowCount, 0);
  await owner.query(`select pos_set_event_package('TEAM_DAY', '{"active": false}'::jsonb)`);
});

test('the public pages and the content file have no wholesale prices', async () => {
  const text = ['src/content/site.ts', 'src/pages/wholesale.astro', 'src/pages/events.astro', 'src/lib/enquiry.ts']
    .map((f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
  for (const [i, t] of text.entries()) {
    if (i > 0) assert.doesNotMatch(t, /RM ?[0-9]|per kg|tier|MOQ|minimum order|discount/i);
    assert.doesNotMatch(t, /RM ?(115|95|88|52\.50)\b|25% below|14-day terms/);   // numbers of the internal plan, sections 7 to 9
  }
});

test('access: row level security is on, and the backup and the restore know the new table', async () => {
  assert.equal(await val(admin, `select relrowsecurity from pg_class where oid = 'public.event_packages'::regclass`), true);
  const exe = await admin.query(`select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute') order by 1`);
  assert.deepEqual(exe.rows.map((r) => r.proname), ['enquiry_catalog', 'is_staff', 'shop_catalog', 'subscription_catalog']);
  const snap = await val(server, `select backup_snapshot(array['event_packages', 'leads'])`);
  assert.ok(snap.event_packages.length >= 4);
  for (const f of ['supabase/functions/api/lib/export.ts', 'scripts/restore.mjs']) {
    assert.match(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /event_packages/);
  }
});

test('the shop email of a new lead goes through the real context: shop mailbox, no phone number', async () => {
  const p = wholesale({ business: 'Mail Test Cafe' });
  await submit(p);
  const l = await lead(p.idempotency_key);
  const n = await one(admin, `select id, payload from notifications_log where ref = $1 and channel = 'email'`, [l.id]);
  const ctx = await val(server, `select notification_context($1)`, [n.id]);
  assert.equal(ctx.shop_email, 'koolguyscoffeeroastery@gmail.com');
  assert.match(ctx.site_url, /^https:\/\//);
  assert.equal(ctx.order, undefined); assert.equal(ctx.subscription, undefined); assert.equal(ctx.customer_name, undefined);
  assert.equal(JSON.stringify([ctx, n.payload]).includes(p.phone), false);
  assert.deepEqual(n.payload, { type: 'wholesale', business: 'Mail Test Cafe', area: 'Bangi', kg_per_month: 10 });
});
