-- Kool Guys - Stage 1 functions.
-- Rule: every stock change runs inside ONE of these functions (one transaction).
-- Errors use the form  KG:<CODE>  so that the API can map them to plain text.

-- ---------------------------------------------------------------- helpers

create function public._fail(p_code text, p_detail text default null) returns void
language plpgsql as $$
begin
  raise exception 'KG:%', p_code using detail = coalesce(p_detail, '');
end $$;

create function public.kl_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Kuala_Lumpur')::date $$;

create function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff where user_id = auth.uid() and active)
$$;

create function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.staff where user_id = auth.uid() and active and role = 'owner')
$$;

create function public._require_staff() returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then perform public._fail('NOT_STAFF'); end if;
  return auth.uid();
end $$;

create function public._require_owner() returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then perform public._fail('NOT_OWNER'); end if;
  return auth.uid();
end $$;

create function public._setting(p_key text) returns jsonb
language sql stable security definer set search_path = public as $$
  select value from public.settings where key = p_key
$$;

create function public._setting_int(p_key text, p_default integer) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::integer from public.settings
                   where key = p_key and jsonb_typeof(value) = 'number'), p_default)
$$;

create function public._setting_bool(p_key text, p_default boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::boolean from public.settings
                   where key = p_key and jsonb_typeof(value) = 'boolean'), p_default)
$$;

create function public._audit(p_action text, p_entity text, p_entity_id text, p_data jsonb default null)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log (staff_id, action, entity, entity_id, data)
  values (auth.uid(), p_action, p_entity, p_entity_id, p_data)
$$;

create function public._enqueue(p_event text, p_recipient text, p_channel text, p_ref text,
                                p_payload jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications_log (event, recipient, channel, ref, payload)
  values (p_event, p_recipient, p_channel, p_ref, coalesce(p_payload, '{}'::jsonb))
  on conflict (event, recipient, channel, ref) do nothing
$$;

create function public._hash_token(p_token text) returns text
language sql immutable as $$ select encode(sha256(convert_to(p_token, 'UTF8')), 'hex') $$;

-- 64 hex characters, 244 random bits. Only the hash is stored.
create function public._issue_order_token(p_order uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_token text;
begin
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into public.access_tokens (kind, order_id, token_hash)
  values ('order', p_order, public._hash_token(v_token));
  return v_token;
end $$;

create function public._order_by_token(p_token text) returns uuid
language sql stable security definer set search_path = public as $$
  select order_id from public.access_tokens
  where token_hash = public._hash_token(coalesce(p_token, ''))
    and kind = 'order' and revoked_at is null
$$;

-- ---------------------------------------------------------------- stock

create function public._stock_available(p_sku text) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(sum(qty), 0)::integer from public.stock_movements where sku = p_sku
$$;

-- The ONLY writer of stock_movements. Locks the product row, so two callers
-- cannot both take the last bag. Stock cannot go below zero.
create function public._stock_move(p_sku text, p_qty integer, p_reason text,
                                   p_ref_type text, p_ref_id text,
                                   p_note text default null, p_staff uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_avail integer;
begin
  perform 1 from public.products where sku = p_sku for update;
  if not found then perform public._fail('UNKNOWN_SKU', p_sku); end if;

  v_avail := public._stock_available(p_sku);
  if v_avail + p_qty < 0 then perform public._fail('INSUFFICIENT_STOCK', p_sku); end if;

  insert into public.stock_movements (sku, qty, reason, ref_type, ref_id, note, staff_id)
  values (p_sku, p_qty, p_reason, p_ref_type, p_ref_id, p_note, p_staff);

  v_avail := v_avail + p_qty;
  if p_qty < 0 and v_avail <= public._setting_int('low_stock_bags', 5) then
    perform public._enqueue('low_stock', 'staff_group', 'telegram',
                            p_sku || ':' || public.kl_today()::text,
                            jsonb_build_object('sku', p_sku, 'available', v_avail));
  end if;
  return v_avail;
end $$;

-- ---------------------------------------------------------------- delivery

-- v1 zone table lookup. The narrowest matching postcode range wins.
create function public.delivery_zone_for(p_postcode text) returns text
language sql stable security definer set search_path = public as $$
  select r.zone_code
  from public.delivery_zone_ranges r
  where p_postcode ~ '^[0-9]{5}$'
    and p_postcode::integer between r.postcode_from and r.postcode_to
  order by (r.postcode_to - r.postcode_from) asc
  limit 1
$$;

-- Returns null when the postcode has no zone or the zone has no fee yet.
create function public.delivery_fee_for(p_postcode text) returns integer
language sql stable security definer set search_path = public as $$
  select z.fee_sen from public.delivery_zones z where z.code = public.delivery_zone_for(p_postcode)
$$;

-- ---------------------------------------------------------------- public catalogue

create function public.shop_catalog() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
               'sku', p.sku, 'name', p.name, 'type', p.type, 'size_g', p.size_g,
               'price_sen', p.price_sen, 'details', p.details,
               -- capped, so the public cannot read the exact stock level
               'available', least(greatest(public._stock_available(p.sku), 0),
                                  public._setting_int('max_bags_per_order', 12)))
             order by p.sort, p.name)
      from public.products p where p.active), '[]'::jsonb),
    'config', jsonb_build_object(
      'grind_options', coalesce(public._setting('grind_options'), '[]'::jsonb),
      'max_bags_per_order', public._setting_int('max_bags_per_order', 12),
      'delivery_available', exists (select 1 from public.delivery_zones where fee_sen is not null)))
$$;

-- ---------------------------------------------------------------- pricing (server only)

-- Reads items [{sku, qty, grind}] and returns priced lines. The caller never sends a price.
create function public._price_items(p_items jsonb, p_lock boolean)
returns table (sku text, name text, grind text, qty integer, unit_price_sen integer, line_total_sen integer)
language plpgsql security definer set search_path = public as $$
declare
  v_max   integer := public._setting_int('max_bags_per_order', 12);
  v_total integer;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    perform public._fail('EMPTY_CART');
  end if;
  if exists (select 1 from jsonb_to_recordset(p_items) as i(sku text, qty integer)
             where i.sku is null or i.qty is null or i.qty < 1) then
    perform public._fail('BAD_ITEM');
  end if;
  select sum(i.qty) into v_total from jsonb_to_recordset(p_items) as i(qty integer);
  if v_total > v_max then perform public._fail('TOO_MANY_BAGS', v_max::text); end if;

  if p_lock then   -- lock in SKU order to prevent deadlocks
    perform 1 from public.products p
    where p.sku in (select i.sku from jsonb_to_recordset(p_items) as i(sku text))
    order by p.sku for update;
  end if;

  return query
    select p.sku, p.name, nullif(trim(i.grind), ''), sum(i.qty)::integer,
           p.price_sen, (sum(i.qty) * p.price_sen)::integer
    from jsonb_to_recordset(p_items) as i(sku text, qty integer, grind text)
    left join public.products p on p.sku = i.sku and p.active
    group by p.sku, p.name, nullif(trim(i.grind), ''), p.price_sen, i.sku
    order by p.sku;
end $$;

create function public._check_lines(p_items jsonb, p_lock boolean) returns integer
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_grinds   jsonb := coalesce(public._setting('grind_options'), '[]'::jsonb);
  v_subtotal integer := 0;
  v_type     text;
begin
  for r in select * from public._price_items(p_items, p_lock) loop
    if r.sku is null then perform public._fail('UNKNOWN_SKU'); end if;
    if r.unit_price_sen is null then perform public._fail('NOT_ORDERABLE', r.sku); end if;
    select type into v_type from public.products where sku = r.sku;
    if v_type = 'beans' and (r.grind is null or not v_grinds ? r.grind) then
      perform public._fail('BAD_GRIND', r.sku);
    end if;
    v_subtotal := v_subtotal + r.line_total_sen;
  end loop;
  return v_subtotal;
end $$;

create function public._check_contact(p jsonb) returns void
language plpgsql as $$
begin
  if coalesce(trim(p->>'name'), '') = '' or length(p->>'name') > 120 then perform public._fail('BAD_NAME'); end if;
  if coalesce(p->>'phone', '') !~ '^\+60[1-9][0-9]{7,9}$' then perform public._fail('BAD_PHONE'); end if;
  if coalesce(p->>'email', '') <> '' and
     (p->>'email' !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(p->>'email') > 200) then
    perform public._fail('BAD_EMAIL');
  end if;
  if (p->>'fulfilment') is null or p->>'fulfilment' not in ('pickup', 'delivery') then
    perform public._fail('BAD_FULFILMENT');
  end if;
  if p->>'fulfilment' = 'delivery' then
    if coalesce(trim(p#>>'{address,line1}'), '') = '' or coalesce(p#>>'{address,postcode}', '') !~ '^[0-9]{5}$' then
      perform public._fail('BAD_ADDRESS');
    end if;
  end if;
end $$;

-- Totals for the cart page. Writes nothing.
create function public.quote_order(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_subtotal integer;
  v_fee      integer := 0;
begin
  v_subtotal := public._check_lines(p->'items', false);
  if p->>'fulfilment' = 'delivery' then
    -- the API passes the fee from getDeliveryFee(); the zone table is the fallback
    v_fee := coalesce((p->>'delivery_fee_sen')::integer, public.delivery_fee_for(p#>>'{address,postcode}'));
    if v_fee is null or v_fee < 0 then perform public._fail('NO_DELIVERY'); end if;
  end if;
  return jsonb_build_object('subtotal_sen', v_subtotal, 'delivery_fee_sen', v_fee,
                            'total_sen', v_subtotal + v_fee);
end $$;

-- ---------------------------------------------------------------- web order

-- p: { idempotency_key, name, phone, email, fulfilment, address{line1,line2,city,state,postcode},
--      items[{sku, qty, grind}], consent, delivery_fee_sen, note }
-- delivery_fee_sen comes from the server-side getDeliveryFee(), never from the browser.
create function public.place_order(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_key      text := nullif(p->>'idempotency_key', '');
  v_order    public.orders;
  v_customer uuid;
  v_subtotal integer;
  v_fee      integer := 0;
  v_open     integer;
  r          record;
begin
  if v_key is null or length(v_key) < 16 or length(v_key) > 80 then perform public._fail('BAD_IDEMPOTENCY_KEY'); end if;

  -- One request at a time for each key. A repeat returns the first order.
  perform pg_advisory_xact_lock(hashtext('order:' || v_key));
  select * into v_order from public.orders where idempotency_key = v_key;
  if found then
    if v_order.contact_phone is distinct from p->>'phone' then perform public._fail('BAD_IDEMPOTENCY_KEY'); end if;
    update public.access_tokens set revoked_at = now()
      where order_id = v_order.id and revoked_at is null;
    return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no,
                              'total_sen', v_order.total_sen, 'duplicate', true,
                              'token', public._issue_order_token(v_order.id));
  end if;

  perform public._check_contact(p);
  if coalesce((p->>'consent')::boolean, false) is not true then perform public._fail('NO_CONSENT'); end if;

  select count(*) into v_open from public.orders
  where contact_phone = p->>'phone' and status = 'pending_payment' and channel = 'web';
  if v_open >= public._setting_int('max_open_unpaid_orders_per_phone', 2) then
    perform public._fail('TOO_MANY_OPEN_ORDERS');
  end if;

  v_subtotal := public._check_lines(p->'items', true);

  if p->>'fulfilment' = 'delivery' then
    v_fee := (p->>'delivery_fee_sen')::integer;
    if v_fee is null or v_fee < 0 then perform public._fail('NO_DELIVERY'); end if;
  end if;

  insert into public.customers (name, phone, email, consent_at)
  values (trim(p->>'name'), p->>'phone', nullif(trim(p->>'email'), ''), now())
  on conflict (phone) do update
    set consent_at = coalesce(public.customers.consent_at, excluded.consent_at)
  returning id into v_customer;

  insert into public.orders (channel, customer_id, contact_name, contact_phone, contact_email,
                             fulfilment, address, subtotal_sen, delivery_fee_sen, total_sen,
                             payment_method, status, idempotency_key, note)
  values ('web', v_customer, trim(p->>'name'), p->>'phone', nullif(trim(p->>'email'), ''),
          p->>'fulfilment',
          case when p->>'fulfilment' = 'delivery' then p->'address' end,
          v_subtotal, v_fee, v_subtotal + v_fee, 'duitnow', 'pending_payment', v_key,
          nullif(left(trim(p->>'note'), 500), ''))
  returning * into v_order;

  for r in select * from public._price_items(p->'items', false) loop
    insert into public.order_items (order_id, sku, name, qty, unit_price_sen, grind, line_total_sen)
    values (v_order.id, r.sku, r.name, r.qty, r.unit_price_sen, r.grind, r.line_total_sen);
  end loop;

  -- reserve stock (one row per SKU)
  for r in select oi.sku, sum(oi.qty)::integer as qty from public.order_items oi
           where oi.order_id = v_order.id group by oi.sku order by oi.sku loop
    perform public._stock_move(r.sku, -r.qty, 'reserve', 'order', v_order.id::text);
  end loop;

  perform public._enqueue('order_received', 'order:' || v_order.id, 'email', v_order.id::text);
  perform public._enqueue('new_order', 'shop', 'email', v_order.id::text);
  perform public._enqueue('new_order', 'staff_group', 'telegram', v_order.id::text,
                          jsonb_build_object('order_no', v_order.order_no));

  return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no,
                            'total_sen', v_order.total_sen, 'duplicate', false,
                            'token', public._issue_order_token(v_order.id));
end $$;

create function public.submit_payment_ref(p_token text, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id    uuid := public._order_by_token(p_token);
  v_order public.orders;
  v_ref   text := upper(trim(coalesce(p_ref, '')));
begin
  if v_id is null then perform public._fail('NOT_FOUND'); end if;
  if v_ref !~ '^[A-Z0-9 ./_-]{4,40}$' then perform public._fail('BAD_PAYMENT_REF'); end if;
  select * into v_order from public.orders where id = v_id for update;
  if v_order.status <> 'pending_payment' then perform public._fail('BAD_STATUS', v_order.status); end if;

  update public.orders set payment_ref = v_ref, payment_ref_at = now() where id = v_id;
  perform public._enqueue('payment_ref_submitted', 'staff_group', 'telegram',
                          v_id::text || ':' || md5(v_ref),
                          jsonb_build_object('order_no', v_order.order_no, 'order_id', v_id));
  return jsonb_build_object('ok', true);
end $$;

create function public._order_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'order_no', o.order_no, 'status', o.status, 'fulfilment', o.fulfilment,
    'contact_name', o.contact_name, 'address', o.address,
    'subtotal_sen', o.subtotal_sen, 'delivery_fee_sen', o.delivery_fee_sen, 'total_sen', o.total_sen,
    'payment_ref_submitted', o.payment_ref is not null,
    'tracking_no', o.tracking_no,
    'created_at', o.created_at,
    'pay_by', o.created_at + make_interval(hours => public._setting_int('unpaid_order_release_hours', 24)),
    'items', (select jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty, 'grind', i.grind,
                                                  'unit_price_sen', i.unit_price_sen,
                                                  'line_total_sen', i.line_total_sen) order by i.id)
              from public.order_items i where i.order_id = o.id))
  from public.orders o where o.id = p_id
$$;

-- A wrong or revoked token returns null: the page shows nothing.
create function public.order_status(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select public._order_json(public._order_by_token(p_token))
$$;

-- ---------------------------------------------------------------- order life cycle

create function public._cancel_order(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  r record;
begin
  select * into v_order from public.orders where id = p_id for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  if v_order.status not in ('pending_payment', 'paid', 'ready') then
    perform public._fail('BAD_STATUS', v_order.status);
  end if;
  for r in select oi.sku, sum(oi.qty)::integer as qty from public.order_items oi
           where oi.order_id = p_id group by oi.sku order by oi.sku loop
    perform public._stock_move(r.sku, r.qty, 'release', 'order', p_id::text, p_reason, auth.uid());
  end loop;
  update public.orders set status = 'cancelled', cancelled_at = now(), cancel_reason = p_reason where id = p_id;
  perform public._enqueue('order_cancelled', 'order:' || p_id, 'email', p_id::text,
                          jsonb_build_object('reason', p_reason));
end $$;

-- pg_cron, every hour. An order with a payment reference waits for staff and is NOT cancelled.
create function public.release_unpaid_orders(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_hours integer := public._setting_int('unpaid_order_release_hours', 24);
  v_count integer := 0;
  r record;
begin
  for r in select id from public.orders
           where status = 'pending_payment' and channel = 'web' and payment_ref is null
             and created_at < p_now - make_interval(hours => v_hours)
           order by created_at for update skip locked loop
    perform public._cancel_order(r.id, 'unpaid_timeout');
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

create function public.pos_confirm_payment(p_order uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_order public.orders;
begin
  select * into v_order from public.orders where id = p_order for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  if v_order.status <> 'pending_payment' then perform public._fail('BAD_STATUS', v_order.status); end if;
  update public.orders set status = 'paid', paid_at = now() where id = p_order;
  perform public._audit('order.confirm_payment', 'order', p_order::text,
                        jsonb_build_object('payment_ref', v_order.payment_ref, 'total_sen', v_order.total_sen));
  perform public._enqueue('payment_confirmed', 'order:' || p_order, 'email', p_order::text);
  return jsonb_build_object('ok', true, 'status', 'paid');
end $$;

create function public.pos_mark_ready(p_order uuid, p_tracking_no text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_order public.orders;
begin
  select * into v_order from public.orders where id = p_order for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  if v_order.status <> 'paid' then perform public._fail('BAD_STATUS', v_order.status); end if;
  update public.orders set status = 'ready', ready_at = now(),
         tracking_no = nullif(trim(p_tracking_no), '') where id = p_order;
  perform public._audit('order.ready', 'order', p_order::text, jsonb_build_object('tracking_no', p_tracking_no));
  perform public._enqueue('order_ready', 'order:' || p_order, 'email', p_order::text);
  return jsonb_build_object('ok', true, 'status', 'ready');
end $$;

-- The goods leave the shop: the reservation becomes a sale.
create function public.pos_complete_order(p_order uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_order public.orders;
  r record;
begin
  select * into v_order from public.orders where id = p_order for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  if v_order.status not in ('paid', 'ready') then perform public._fail('BAD_STATUS', v_order.status); end if;
  for r in select oi.sku, sum(oi.qty)::integer as qty from public.order_items oi
           where oi.order_id = p_order group by oi.sku order by oi.sku loop
    perform public._stock_move(r.sku, r.qty, 'release', 'order', p_order::text, null, v_staff);
    perform public._stock_move(r.sku, -r.qty, 'sale_web', 'order', p_order::text, null, v_staff);
  end loop;
  update public.orders set status = 'completed', completed_at = now() where id = p_order;
  perform public._audit('order.complete', 'order', p_order::text);
  return jsonb_build_object('ok', true, 'status', 'completed');
end $$;

create function public.pos_cancel_order(p_order uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
begin
  if coalesce(trim(p_reason), '') = '' then perform public._fail('REASON_REQUIRED'); end if;
  perform public._cancel_order(p_order, trim(p_reason));
  perform public._audit('order.cancel', 'order', p_order::text, jsonb_build_object('reason', p_reason));
  return jsonb_build_object('ok', true, 'status', 'cancelled');
end $$;

create function public.pos_reissue_order_link(p_order uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
begin
  perform 1 from public.orders where id = p_order;
  if not found then perform public._fail('NOT_FOUND'); end if;
  update public.access_tokens set revoked_at = now() where order_id = p_order and revoked_at is null;
  perform public._audit('order.reissue_link', 'order', p_order::text);
  return jsonb_build_object('token', public._issue_order_token(p_order));
end $$;

-- ---------------------------------------------------------------- POS walk-in sale

-- p: { idempotency_key, items[{sku, qty, grind}], payment_method: cash|duitnow, payment_ref, note }
create function public.pos_sale(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff    uuid := public._require_staff();
  v_key      text := nullif(p->>'idempotency_key', '');
  v_order    public.orders;
  v_subtotal integer;
  r          record;
begin
  if v_key is null or length(v_key) < 16 then perform public._fail('BAD_IDEMPOTENCY_KEY'); end if;
  if coalesce(p->>'payment_method', '') not in ('cash', 'duitnow') then perform public._fail('BAD_PAYMENT_METHOD'); end if;

  perform pg_advisory_xact_lock(hashtext('order:' || v_key));
  select * into v_order from public.orders where idempotency_key = v_key;
  if found then
    return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no,
                              'total_sen', v_order.total_sen, 'duplicate', true);
  end if;

  v_subtotal := public._check_lines(p->'items', true);

  insert into public.orders (channel, fulfilment, subtotal_sen, total_sen, payment_method, payment_ref,
                             status, idempotency_key, note, staff_id, paid_at, completed_at)
  values ('pos', 'pickup', v_subtotal, v_subtotal, p->>'payment_method', nullif(trim(p->>'payment_ref'), ''),
          'completed', v_key, nullif(trim(p->>'note'), ''), v_staff, now(), now())
  returning * into v_order;

  for r in select * from public._price_items(p->'items', false) loop
    insert into public.order_items (order_id, sku, name, qty, unit_price_sen, grind, line_total_sen)
    values (v_order.id, r.sku, r.name, r.qty, r.unit_price_sen, r.grind, r.line_total_sen);
  end loop;
  for r in select oi.sku, sum(oi.qty)::integer as qty from public.order_items oi
           where oi.order_id = v_order.id group by oi.sku order by oi.sku loop
    perform public._stock_move(r.sku, -r.qty, 'sale_pos', 'order', v_order.id::text, null, v_staff);
  end loop;

  perform public._audit('pos.sale', 'order', v_order.id::text,
                        jsonb_build_object('total_sen', v_order.total_sen, 'payment_method', v_order.payment_method));
  return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no,
                            'total_sen', v_order.total_sen, 'duplicate', false);
end $$;

-- ---------------------------------------------------------------- POS stock

create function public.pos_add_roast_batch(p_sku text, p_roast_date date, p_roasted_kg numeric,
                                           p_bags_packed integer, p_green_lot text default null,
                                           p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_id    uuid;
  v_avail integer;
begin
  if p_bags_packed is null or p_bags_packed < 1 then perform public._fail('BAD_QTY'); end if;
  if p_roast_date is null or p_roast_date > public.kl_today() then perform public._fail('BAD_DATE'); end if;
  insert into public.roast_batches (sku, roast_date, roasted_kg, bags_packed, green_lot, note, staff_id)
  values (p_sku, p_roast_date, p_roasted_kg, p_bags_packed, nullif(trim(p_green_lot), ''), nullif(trim(p_note), ''), v_staff)
  returning id into v_id;
  v_avail := public._stock_move(p_sku, p_bags_packed, 'packed', 'roast_batch', v_id::text, p_note, v_staff);
  perform public._audit('stock.roast_batch', 'roast_batch', v_id::text,
                        jsonb_build_object('sku', p_sku, 'bags', p_bags_packed));
  return jsonb_build_object('batch_id', v_id, 'available', v_avail);
end $$;

create function public.pos_adjust_stock(p_sku text, p_qty integer, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_avail integer;
begin
  if p_qty is null or p_qty = 0 then perform public._fail('BAD_QTY'); end if;
  if coalesce(trim(p_note), '') = '' then perform public._fail('REASON_REQUIRED'); end if;
  v_avail := public._stock_move(p_sku, p_qty, 'adjust', 'manual', null, trim(p_note), v_staff);
  perform public._audit('stock.adjust', 'product', p_sku, jsonb_build_object('qty', p_qty, 'note', p_note));
  return jsonb_build_object('available', v_avail);
end $$;

create function public.pos_stock_overview()
returns table (sku text, name text, type text, active boolean, price_sen integer,
               available integer, reserved integer)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_staff();
  return query
    select p.sku, p.name, p.type, p.active, p.price_sen,
           coalesce(sum(m.qty), 0)::integer,
           coalesce(-sum(m.qty) filter (where m.reason in ('reserve', 'release')), 0)::integer
    from public.products p left join public.stock_movements m on m.sku = p.sku
    group by p.sku order by p.sort, p.name;
end $$;

-- ---------------------------------------------------------------- owner: settings and prices

create function public.pos_set_setting(p_key text, p_value jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid := public._require_owner();
  v_old   jsonb;
begin
  if p_value is null then perform public._fail('BAD_VALUE'); end if;
  select value into v_old from public.settings where key = p_key;
  if not found then perform public._fail('UNKNOWN_SETTING', p_key); end if;
  if jsonb_typeof(v_old) <> jsonb_typeof(p_value) and jsonb_typeof(v_old) <> 'null' then
    perform public._fail('BAD_VALUE', 'expected ' || jsonb_typeof(v_old));
  end if;
  update public.settings set value = p_value, updated_at = now(), updated_by = v_owner where key = p_key;
  perform public._audit('settings.set', 'setting', p_key, jsonb_build_object('old', v_old, 'new', p_value));
  return jsonb_build_object('ok', true);
end $$;

create function public.pos_set_delivery_fee(p_zone text, p_fee_sen integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid := public._require_owner();
  v_old   integer;
begin
  if p_fee_sen is not null and p_fee_sen < 0 then perform public._fail('BAD_VALUE'); end if;
  select fee_sen into v_old from public.delivery_zones where code = p_zone;
  if not found then perform public._fail('NOT_FOUND'); end if;
  update public.delivery_zones set fee_sen = p_fee_sen where code = p_zone;
  perform public._audit('delivery.set_fee', 'delivery_zone', p_zone, jsonb_build_object('old', v_old, 'new', p_fee_sen));
  return jsonb_build_object('ok', true);
end $$;

-- p_patch may hold: name, price_sen (null = "Coming soon"), active, subscribable, sort
create function public.pos_update_product(p_sku text, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid := public._require_owner();
  v_old   public.products;
begin
  select * into v_old from public.products where sku = p_sku for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  if p_patch ? 'price_sen' and jsonb_typeof(p_patch->'price_sen') not in ('number', 'null') then
    perform public._fail('BAD_VALUE');
  end if;
  update public.products set
    name         = coalesce(nullif(trim(p_patch->>'name'), ''), name),
    price_sen    = case when p_patch ? 'price_sen' then (p_patch->>'price_sen')::integer else price_sen end,
    active       = coalesce((p_patch->>'active')::boolean, active),
    subscribable = coalesce((p_patch->>'subscribable')::boolean, subscribable),
    sort         = coalesce((p_patch->>'sort')::integer, sort),
    updated_at   = now()
  where sku = p_sku;
  perform public._audit('product.update', 'product', p_sku,
                        jsonb_build_object('patch', p_patch, 'old_price_sen', v_old.price_sen));
  return jsonb_build_object('ok', true);
end $$;

create function public.pos_whoami() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('name', s.name, 'role', s.role)
  from public.staff s where s.user_id = auth.uid() and s.active
$$;

-- ---------------------------------------------------------------- notifications (outbox)

create function public.claim_notifications(p_limit integer default 20)
returns setof public.notifications_log
language plpgsql security definer set search_path = public as $$
begin
  -- a sender that stopped half-way: try again after 10 minutes
  update public.notifications_log set status = 'queued'
  where status = 'sending' and claimed_at < now() - interval '10 minutes';

  return query
    update public.notifications_log n
    set status = 'sending', claimed_at = now(), attempts = n.attempts + 1
    where n.id in (select id from public.notifications_log
                   where status = 'queued' order by id limit p_limit for update skip locked)
    returning n.*;
end $$;

create function public.finish_notification(p_id bigint, p_status text, p_error text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.notifications_log set
    status  = case when p_status = 'failed' and attempts < 5 then 'queued' else p_status end,
    error   = p_error,
    sent_at = case when p_status = 'sent' then now() else sent_at end
  where id = p_id and status = 'sending';
end $$;

-- Data for one message. A customer email gets a NEW private link each time,
-- because the database keeps only token hashes.
create function public.notification_context(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  n       public.notifications_log;
  v_order uuid;
  v_out   jsonb;
begin
  select * into n from public.notifications_log where id = p_id;
  if not found then return null; end if;
  v_out := jsonb_build_object(
    'site_url', public._setting('site_url') #>> '{}',
    'shop_email', public._setting('shop_email') #>> '{}',
    'email_enabled', public._setting_bool('notify_email_enabled', false),
    'telegram_enabled', public._setting_bool('notify_telegram_enabled', false),
    'whatsapp_enabled', public._setting_bool('notify_whatsapp_enabled', false));

  if n.recipient like 'order:%' or n.event = 'new_order' then
    v_order := case when n.recipient like 'order:%' then substr(n.recipient, 7)::uuid else n.ref::uuid end;
    v_out := v_out || jsonb_build_object('order_id', v_order, 'order', public._order_json(v_order));
    if n.recipient like 'order:%' and n.channel = 'email' then
      v_out := v_out || jsonb_build_object(
        'to', (select contact_email from public.orders where id = v_order),
        'token', public._issue_order_token(v_order));
    end if;
  end if;
  return v_out;
end $$;

create function public.enqueue_daily_summary() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_day date := public.kl_today() - 1;
begin
  perform public._enqueue('daily_summary', 'staff_group', 'telegram', public.kl_today()::text,
    jsonb_build_object(
      'date', v_day,
      'orders_web', (select count(*) from public.orders where channel = 'web'
                     and (created_at at time zone 'Asia/Kuala_Lumpur')::date = v_day),
      'sales_pos', (select count(*) from public.orders where channel = 'pos'
                    and (created_at at time zone 'Asia/Kuala_Lumpur')::date = v_day),
      'waiting_payment', (select count(*) from public.orders where status = 'pending_payment' and payment_ref is null),
      'to_confirm', (select count(*) from public.orders where status = 'pending_payment' and payment_ref is not null),
      'to_prepare', (select count(*) from public.orders where status = 'paid'),
      'ready', (select count(*) from public.orders where status = 'ready'),
      'low_stock', coalesce((select jsonb_agg(jsonb_build_object('sku', s.sku, 'available', s.available))
                    from (select p.sku, public._stock_available(p.sku) as available
                          from public.products p where p.active and p.price_sen is not null) s
                    where s.available <= public._setting_int('low_stock_bags', 5)), '[]'::jsonb)));
end $$;

-- ---------------------------------------------------------------- rate limit

create function public.check_rate_limit(p_key text, p_max integer, p_window_seconds integer) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_count  integer;
begin
  insert into public.rate_limits (key, window_start, count) values (p_key, v_window, 1)
  on conflict (key, window_start) do update set count = public.rate_limits.count + 1
  returning count into v_count;
  return v_count <= p_max;
end $$;

create function public.cleanup_rate_limits() returns void
language sql security definer set search_path = public as $$
  delete from public.rate_limits where window_start < now() - interval '2 days'
$$;
