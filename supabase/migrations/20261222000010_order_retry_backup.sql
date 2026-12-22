-- place_order: a second try after a lost answer does not stop the link in the email any more.
-- Only the branch for a repeated idempotency key is different from migration 2.

create or replace function public.place_order(p jsonb) returns jsonb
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
    -- The link that we sent by email stays valid. A repeat gets one more link, but only while the order
    -- waits for payment: an old request must not bring back a link that staff replaced.
    return jsonb_build_object('order_id', v_order.id, 'order_no', v_order.order_no,
                              'total_sen', v_order.total_sen, 'duplicate', true,
                              'token', case when v_order.status = 'pending_payment' then public._issue_order_token(v_order.id) end);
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

-- Same result as before, but the products are locked in SKU order before the first cancel,
-- so that the job and a web order with two coffees cannot block each other.
create or replace function public.release_unpaid_orders(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_hours integer := public._setting_int('unpaid_order_release_hours', 24);
  v_ids   uuid[];
  v_id    uuid;
begin
  select array_agg(x.id order by x.created_at) into v_ids from (
    select id, created_at from public.orders
    where status = 'pending_payment' and channel = 'web' and payment_ref is null
      and created_at < p_now - make_interval(hours => v_hours)
    order by created_at for update skip locked) x;
  if v_ids is null then return 0; end if;
  perform 1 from public.products
  where sku in (select i.sku from public.order_items i where i.order_id = any(v_ids)) order by sku for update;
  foreach v_id in array v_ids loop
    perform public._cancel_order(v_id, 'unpaid_timeout');
  end loop;
  return cardinality(v_ids);
end $$;
-- The daily backup. One call = one snapshot: an order during the backup is in all tables or in none.
create or replace function public.backup_snapshot(p_tables text[]) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  t      text;
  v_rows jsonb;
  v_out  jsonb := '{}'::jsonb;
begin
  foreach t in array p_tables loop
    if not exists (select 1 from pg_tables where schemaname = 'public' and tablename = t) then perform public._fail('NOT_FOUND', t); end if;
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x', t) into v_rows;
    v_out := v_out || jsonb_build_object(t, v_rows);
  end loop;
  return v_out;
end $$;

select public._lock_down();
