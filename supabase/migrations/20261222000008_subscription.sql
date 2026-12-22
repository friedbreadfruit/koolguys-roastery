-- Kool Guys - Stage 2: retail bean subscription (tables and functions).
-- The customer pays once. Each month of the term is one grant of bags with its own expiry date.
-- allowance_ledger is append-only. Balance of a grant = sum(qty). It can never go below zero.

-- ---------------------------------------------------------------- tables

create table public.plans (
  code           text primary key,
  name           text not null,
  bags_per_month integer not null check (bags_per_month > 0),
  discount_pct   numeric(5,2) not null default 0 check (discount_pct >= 0 and discount_pct < 100),
  active         boolean not null default true,
  is_default     boolean not null default false,
  sort           integer not null default 0
);

create sequence public.subscription_no_seq start 101;

-- Prices, bags and validity are copied at the sale. A later change of the settings
-- does not change a plan that a customer already bought.
create table public.subscriptions (
  id                uuid primary key default gen_random_uuid(),
  sub_no            bigint not null unique default nextval('public.subscription_no_seq'),
  customer_id       uuid not null references public.customers(id),
  plan_code         text not null references public.plans(code),
  plan_name         text not null,
  bags_per_month    integer not null check (bags_per_month > 0),
  term_months       integer not null check (term_months > 0),
  plan_discount_pct numeric(5,2) not null,
  term_discount_pct numeric(5,2) not null,
  unit_price_sen    integer not null,
  total_sen         integer not null check (total_sen > 0),
  validity_days     integer not null check (validity_days > 0),
  channel           text not null check (channel in ('web', 'pos')),
  contact_name      text not null,
  contact_email     text,
  payment_method    text not null check (payment_method in ('duitnow', 'cash')),
  payment_ref       text,
  payment_ref_at    timestamptz,
  status            text not null check (status in ('pending_payment', 'active', 'ended', 'cancelled')),
  idempotency_key   text unique,
  via_link          boolean not null default false,       -- bought from the customer's own private page
  link_ok           boolean not null default false,       -- its link may open the customer page (set at the payment)
  accepted_at       timestamptz not null default now(),   -- "I understand that unclaimed bags expire"
  cancel_reason     text,
  staff_id          uuid,
  created_at        timestamptz not null default now(),
  paid_at           timestamptz,
  starts_at         timestamptz,
  ends_at           timestamptz,
  cancelled_at      timestamptz
);
create index subscriptions_customer_idx on public.subscriptions (customer_id);
create index subscriptions_status_idx on public.subscriptions (status, created_at);

create table public.allowance_grants (
  id              uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.subscriptions(id),
  customer_id     uuid not null references public.customers(id),
  month_no        integer not null check (month_no > 0),
  bags            integer not null check (bags > 0),
  granted_at      timestamptz not null,
  expires_at      timestamptz not null,
  closed_at       timestamptz,
  unique (subscription_id, month_no),
  check (expires_at > granted_at)
);
create index allowance_grants_customer_idx on public.allowance_grants (customer_id, expires_at);

create sequence public.claim_no_seq start 501;

create table public.claims (
  id               uuid primary key default gen_random_uuid(),
  claim_no         bigint not null unique default nextval('public.claim_no_seq'),
  customer_id      uuid not null references public.customers(id),
  subscription_id  uuid not null references public.subscriptions(id), -- the first plan that it uses
  method           text not null check (method in ('pickup', 'delivery')),
  requested_for    date not null,
  address          jsonb,
  top_up_sen       integer not null default 0 check (top_up_sen >= 0),
  delivery_fee_sen integer not null default 0 check (delivery_fee_sen >= 0),
  due_sen          integer not null default 0 check (due_sen = top_up_sen + delivery_fee_sen),
  payment_status   text not null check (payment_status in ('none', 'due', 'paid')),
  payment_method   text check (payment_method in ('duitnow', 'cash')),
  payment_ref      text,
  payment_ref_at   timestamptz,
  paid_at          timestamptz,
  status           text not null check (status in ('booked', 'ready', 'collected', 'shipped', 'cancelled')),
  source           text not null check (source in ('web', 'pos')),
  idempotency_key  text not null unique,
  tracking_no      text,
  cancel_reason    text,
  staff_id         uuid,
  created_at       timestamptz not null default now(),
  ready_at         timestamptz,
  closed_at        timestamptz
);
create index claims_customer_idx on public.claims (customer_id, created_at);
create index claims_status_idx on public.claims (status, requested_for);
create index claims_subscription_idx on public.claims (subscription_id);

create table public.claim_items (
  id              bigint generated always as identity primary key,
  claim_id        uuid not null references public.claims(id),
  sku             text not null references public.products(sku),
  name            text not null,
  qty             integer not null check (qty > 0),
  grind           text,
  top_up_each_sen integer not null default 0 check (top_up_each_sen >= 0)
);
create index claim_items_claim_idx on public.claim_items (claim_id);
create index claim_items_sku_idx on public.claim_items (sku);

-- APPEND-ONLY.
create table public.allowance_ledger (
  id         bigint generated always as identity primary key,
  grant_id   uuid not null references public.allowance_grants(id),
  qty        integer not null check (qty <> 0),
  reason     text not null check (reason in ('granted', 'claimed', 'returned', 'expired', 'cancelled')),
  sku        text references public.products(sku),
  claim_id   uuid references public.claims(id),
  note       text,
  staff_id   uuid,
  created_at timestamptz not null default now()
);
create index allowance_ledger_grant_idx on public.allowance_ledger (grant_id);
create index allowance_ledger_claim_idx on public.allowance_ledger (claim_id);

create trigger allowance_ledger_append_only before update or delete on public.allowance_ledger
  for each row execute function public._forbid_change();
create trigger allowance_ledger_no_truncate before truncate on public.allowance_ledger
  for each statement execute function public._forbid_change();

-- Leads: waitlist now, wholesale and event enquiries in Stage 3 (web form or typed in by staff).
create table public.leads (
  id              uuid primary key default gen_random_uuid(),
  type            text not null check (type in ('wholesale', 'event', 'waitlist')),
  source          text not null check (source in ('web', 'staff')),
  payload         jsonb not null default '{}'::jsonb,
  status          text not null default 'new' check (status in ('new', 'contacted', 'sampled', 'won', 'lost')),
  owner_staff_id  uuid,
  notes           text,
  consent_at      timestamptz,
  idempotency_key text unique,
  created_at      timestamptz not null default now()
);
create index leads_type_idx on public.leads (type, status, created_at);

-- One-time codes for t.me/<bot>?start=<code>. Only the hash is stored.
create table public.telegram_codes (
  code_hash   text primary key,
  customer_id uuid not null references public.customers(id),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz
);
create index telegram_codes_customer_idx on public.telegram_codes (customer_id);

alter table public.customers
  add column subscriber_since timestamptz,   -- first paid plan
  add column link_blocked_at  timestamptz;   -- "Block link": no link opens the page and no message contains a link

-- A 'subscription' token shows only the payment step until staff confirm the payment.
-- After that it opens the customer page, the same as a 'customer' token.
alter table public.access_tokens add column subscription_id uuid references public.subscriptions(id);
alter table public.access_tokens drop constraint access_tokens_kind_check;
alter table public.access_tokens add constraint access_tokens_kind_check
  check (kind in ('order', 'customer', 'subscription'));
create index access_tokens_customer_idx on public.access_tokens (customer_id);
create index access_tokens_subscription_idx on public.access_tokens (subscription_id);

alter table public.plans            enable row level security;
alter table public.subscriptions    enable row level security;
alter table public.allowance_grants enable row level security;
alter table public.allowance_ledger enable row level security;
alter table public.claims           enable row level security;
alter table public.claim_items      enable row level security;
alter table public.leads            enable row level security;
alter table public.telegram_codes   enable row level security;  -- no policy: server only

create policy staff_read on public.plans            for select to authenticated using (public.is_staff());
create policy staff_read on public.subscriptions    for select to authenticated using (public.is_staff());
create policy staff_read on public.allowance_grants for select to authenticated using (public.is_staff());
create policy staff_read on public.allowance_ledger for select to authenticated using (public.is_staff());
create policy staff_read on public.claims           for select to authenticated using (public.is_staff());
create policy staff_read on public.claim_items      for select to authenticated using (public.is_staff());
create policy staff_read on public.leads            for select to authenticated using (public.is_staff());

-- ---------------------------------------------------------------- helpers

create function public._kl_date(p timestamptz) returns date
language sql immutable set search_path = public as $$ select (p at time zone 'Asia/Kuala_Lumpur')::date $$;

-- One customer = one queue. Two tablets that claim at the same time wait for each other.
-- Lock order everywhere: customer, then products in SKU order.
create function public._lock_customer(p_customer uuid) returns void
language sql set search_path = public as $$
  select pg_advisory_xact_lock(hashtextextended('customer:' || p_customer::text, 0))
$$;

create function public._new_token() returns text
language sql volatile set search_path = public as $$
  select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
$$;

create function public._issue_customer_token(p_customer uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_token text := public._new_token();
begin
  insert into public.access_tokens (kind, customer_id, token_hash)
  values ('customer', p_customer, public._hash_token(v_token));
  return v_token;
end $$;

create function public._issue_subscription_token(p_sub uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_token text := public._new_token();
begin
  insert into public.access_tokens (kind, customer_id, subscription_id, token_hash)
  select 'subscription', s.customer_id, s.id, public._hash_token(v_token)
  from public.subscriptions s where s.id = p_sub;
  return v_token;
end $$;

-- The customer of a live link. A 'subscription' link opens the customer page only after the payment,
-- and only if link_ok is set (see _activate_subscription): a person who types the phone number of
-- another person in the form must not get the page of that person.
create function public._customer_by_token(p_token text) returns uuid
language sql stable security definer set search_path = public as $$
  select t.customer_id
  from public.access_tokens t join public.customers c on c.id = t.customer_id
  left join public.subscriptions s on s.id = t.subscription_id
  where t.token_hash = public._hash_token(coalesce(p_token, '')) and t.revoked_at is null
    and c.link_blocked_at is null
    and (t.kind = 'customer' or (t.kind = 'subscription' and s.paid_at is not null and s.link_ok))
$$;

create function public._require_customer(p_token text) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v uuid := public._customer_by_token(p_token);
begin
  if v is null then perform public._fail('LINK_NOT_FOUND'); end if;
  return v;
end $$;

create function public._grant_balance(p_grant uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(sum(qty), 0)::integer from public.allowance_ledger where grant_id = p_grant
$$;

-- The ONLY writer of allowance_ledger. A balance cannot go below zero.
create function public._allowance_move(p_grant uuid, p_qty integer, p_reason text, p_sku text default null,
                                       p_claim uuid default null, p_note text default null, p_staff uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare v_balance integer;
begin
  perform 1 from public.allowance_grants where id = p_grant for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  v_balance := public._grant_balance(p_grant) + p_qty;
  if v_balance < 0 then perform public._fail('NOT_ENOUGH_BAGS'); end if;
  insert into public.allowance_ledger (grant_id, qty, reason, sku, claim_id, note, staff_id)
  values (p_grant, p_qty, p_reason, p_sku, p_claim, p_note, p_staff);
  return v_balance;
end $$;

-- ---------------------------------------------------------------- plans and prices

create function public._subscription_terms() returns table (months integer, discount_pct numeric)
language sql stable security definer set search_path = public as $$
  select (t->>'months')::integer, coalesce((t->>'discount_pct')::numeric, 0)
  from jsonb_array_elements(coalesce(public._setting('subscription_terms'), '[]'::jsonb)) t
$$;

create function public._subscription_unit_price() returns integer
language sql stable security definer set search_path = public as $$
  select price_sen from public.products
  where sku = (public._setting('subscription_unit_sku') #>> '{}') and active
$$;

create function public._plan_total(p_unit integer, p_bags integer, p_months integer, p_plan_pct numeric, p_term_pct numeric)
returns integer language sql immutable set search_path = public as $$
  select round(p_unit * p_bags * p_months * (100 - p_plan_pct) * (100 - p_term_pct) / 10000)::integer
$$;

-- Places = people with an active plan + people who have a plan that waits for payment.
create function public._subscription_has_place(p_customer uuid default null) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.subscriptions where customer_id = p_customer and status = 'active')
      or (select count(distinct customer_id) from public.subscriptions
          where status in ('active', 'pending_payment') and customer_id is distinct from p_customer)
         < public._setting_int('max_active_subscribers', 30)
$$;

-- Public. Shows prices and rules. Never costs, never the number of subscribers.
create function public.subscription_catalog() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'enabled', public._setting_bool('subscription_enabled', false) and public._subscription_unit_price() is not null,
    'has_place', public._subscription_has_place(),
    'unit_price_sen', public._subscription_unit_price(),
    'validity_days', public._setting_int('validity_days', 30),
    'claim_lead_hours', public._setting_int('claim_lead_hours', 24),
    'reminder_days', coalesce(public._setting('reminder_days'), '[]'::jsonb),
    'included_price_cap_sen', public._setting_int('included_price_cap_sen', 7000),
    'options', case when public._subscription_unit_price() is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object(
               'plan', p.code, 'name', p.name, 'bags_per_month', p.bags_per_month, 'is_default', p.is_default,
               'months', t.months, 'discount_pct', p.discount_pct, 'term_discount_pct', t.discount_pct,
               'full_sen', x.full_sen, 'total_sen', x.total_sen, 'saving_sen', x.full_sen - x.total_sen,
               'per_bag_sen', round(x.total_sen::numeric / (p.bags_per_month * t.months))::integer)
             order by t.months, p.sort)
      from public.plans p cross join public._subscription_terms() t
      cross join lateral (select
        public._subscription_unit_price() * p.bags_per_month * t.months as full_sen,
        public._plan_total(public._subscription_unit_price(), p.bags_per_month, t.months, p.discount_pct, t.discount_pct) as total_sen) x
      where p.active), '[]'::jsonb) end)
$$;

-- ---------------------------------------------------------------- buy a plan

create function public._new_subscription(p jsonb, p_channel text, p_method text, p_staff uuid)
returns public.subscriptions language plpgsql security definer set search_path = public as $$
declare
  v_plan  public.plans;
  v_term  record;
  v_unit  integer := public._subscription_unit_price();
  v_cust  uuid;
  v_sub   public.subscriptions;
  v_email text := nullif(trim(p->>'email'), '');
begin
  if v_unit is null then perform public._fail('SUBSCRIPTION_CLOSED'); end if;
  perform public._check_contact(p || '{"fulfilment":"pickup"}'::jsonb);
  if coalesce((p->>'consent')::boolean, false) is not true then perform public._fail('NO_CONSENT'); end if;
  if coalesce((p->>'accept_expiry')::boolean, false) is not true then perform public._fail('NO_EXPIRY_CONSENT'); end if;

  select * into v_plan from public.plans where code = p->>'plan' and active;
  if not found then perform public._fail('BAD_PLAN'); end if;
  select * into v_term from public._subscription_terms() t where t.months = (p->>'months')::integer;
  if not found then perform public._fail('BAD_PLAN'); end if;

  insert into public.customers (name, phone, email, consent_at)
  values (trim(p->>'name'), p->>'phone', v_email, now())
  on conflict (phone) do update set consent_at = coalesce(public.customers.consent_at, excluded.consent_at)
  returning id into v_cust;

  insert into public.subscriptions (customer_id, plan_code, plan_name, bags_per_month, term_months,
      plan_discount_pct, term_discount_pct, unit_price_sen, total_sen, validity_days, channel,
      contact_name, contact_email, payment_method, payment_ref, status, idempotency_key, staff_id)
  values (v_cust, v_plan.code, v_plan.name, v_plan.bags_per_month, v_term.months,
      v_plan.discount_pct, v_term.discount_pct, v_unit,
      public._plan_total(v_unit, v_plan.bags_per_month, v_term.months, v_plan.discount_pct, v_term.discount_pct),
      public._setting_int('validity_days', 30), p_channel,
      trim(p->>'name'), v_email, p_method, nullif(upper(left(trim(p->>'payment_ref'), 40)), ''),
      'pending_payment', p->>'idempotency_key', p_staff)
  returning * into v_sub;
  return v_sub;
end $$;

-- p: { idempotency_key, plan, months, name, phone(+60), email, consent, accept_expiry, link_token }. No price.
-- link_token: the private link of the customer, sent by the "Renew" button.
create function public.subscribe(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_key  text := nullif(p->>'idempotency_key', '');
  v_sub  public.subscriptions;
  v_cust uuid;
  v_link boolean;
begin
  if v_key is null or length(v_key) < 16 then perform public._fail('BAD_IDEMPOTENCY_KEY'); end if;
  if not public._setting_bool('subscription_enabled', false) then perform public._fail('SUBSCRIPTION_CLOSED'); end if;
  -- one queue for all new plans, so that two people cannot take the last place
  perform pg_advisory_xact_lock(hashtextextended('subscribe', 0));

  select * into v_sub from public.subscriptions where idempotency_key = v_key for update;
  if found then
    if p->>'phone' is distinct from (select phone from public.customers where id = v_sub.customer_id) then
      perform public._fail('BAD_IDEMPOTENCY_KEY');
    end if;
    -- a repeat after a lost answer gets a link only while the plan waits for payment:
    -- an old request must not bring back a link that staff blocked
    if v_sub.status <> 'pending_payment' then
      return jsonb_build_object('sub_no', v_sub.sub_no, 'total_sen', v_sub.total_sen, 'token', null);
    end if;
    if (v_sub.plan_code = p->>'plan' and v_sub.term_months = (p->>'months')::integer
        and lower(v_sub.contact_email) = lower(trim(p->>'email'))) or v_sub.payment_ref is not null then
      return jsonb_build_object('sub_no', v_sub.sub_no, 'total_sen', v_sub.total_sen,
                                'token', public._issue_subscription_token(v_sub.id));
    end if;
    -- the customer changed the plan or the email before the second try: the first one is replaced
    update public.subscriptions set status = 'cancelled', cancelled_at = now(), cancel_reason = 'replaced',
           idempotency_key = null where id = v_sub.id;
  end if;

  if nullif(trim(p->>'email'), '') is null then perform public._fail('BAD_EMAIL'); end if;
  select c.id into v_cust from public.customers c
  where c.id = public._customer_by_token(p->>'link_token') and c.phone = p->>'phone';
  v_link := v_cust is not null;
  -- Without a private link the answer is the same for each phone number,
  -- so that nobody can find out who is a subscriber.
  if not public._subscription_has_place(v_cust) then perform public._fail('SUBSCRIPTION_FULL'); end if;
  if v_link then
    if exists (select 1 from public.subscriptions where customer_id = v_cust and status = 'pending_payment' and via_link) then
      perform public._fail('TOO_MANY_OPEN_ORDERS');
    end if;
  elsif exists (select 1 from public.subscriptions s join public.customers c on c.id = s.customer_id
                where c.phone = p->>'phone' and s.status = 'pending_payment' and not s.via_link
                  and lower(s.contact_email) = lower(trim(p->>'email')))
     or (select count(*) from public.subscriptions s join public.customers c on c.id = s.customer_id
         where c.phone = p->>'phone' and s.status = 'pending_payment' and not s.via_link) >= 3 then
    perform public._fail('TOO_MANY_OPEN_ORDERS');
  end if;

  v_sub := public._new_subscription(p - 'payment_ref', 'web', 'duitnow', null);
  update public.subscriptions set via_link = v_link where id = v_sub.id;
  perform public._enqueue('sub_received', 'sub:' || v_sub.id, 'email', v_sub.id::text);
  perform public._enqueue('new_subscription', 'shop', 'email', v_sub.id::text);
  perform public._enqueue('new_subscription', 'staff_group', 'telegram', v_sub.id::text,
                          jsonb_build_object('sub_no', v_sub.sub_no));
  return jsonb_build_object('sub_no', v_sub.sub_no, 'total_sen', v_sub.total_sen,
                            'token', public._issue_subscription_token(v_sub.id));
end $$;

-- Month n starts at 00:00 on (start date + (n - 1) x validity days). Month 1 starts at the payment.
-- A grant is valid to the end of its last day, 23:59:59 Malaysia time.
create function public._add_grant(p_sub public.subscriptions, p_month integer, p_staff uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_day date := public._kl_date(p_sub.starts_at) + (p_month - 1) * p_sub.validity_days;
  v_id  uuid;
begin
  insert into public.allowance_grants (subscription_id, customer_id, month_no, bags, granted_at, expires_at)
  values (p_sub.id, p_sub.customer_id, p_month, p_sub.bags_per_month,
          case when p_month = 1 then p_sub.starts_at else v_day::timestamp at time zone 'Asia/Kuala_Lumpur' end,
          (v_day + p_sub.validity_days + time '23:59:59') at time zone 'Asia/Kuala_Lumpur')
  on conflict (subscription_id, month_no) do nothing
  returning id into v_id;
  if v_id is not null then
    perform public._allowance_move(v_id, p_sub.bags_per_month, 'granted', null, null, null, p_staff);
  end if;
  return v_id;
end $$;

-- The bags always go to the customer with this phone number. The contact details and the link of the form
-- are trusted only if it is the first plan, a counter sale, a renewal from the private page,
-- or if staff checked that it is the same person. The same email is not enough to trust the browser that
-- sent the form: in that case the private link goes only to the mailbox (see notification_context).
create function public._activate_subscription(p_sub uuid, p_staff uuid, p_same_person boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_sub   public.subscriptions;
  v_cust  public.customers;
  v_first boolean;
  v_ok    boolean;
begin
  select * into v_sub from public.subscriptions where id = p_sub;
  select * into v_cust from public.customers where id = v_sub.customer_id for update;
  v_first := v_cust.subscriber_since is null;
  v_ok := v_first or v_sub.via_link or v_sub.channel = 'pos' or p_same_person;
  update public.subscriptions s set status = 'active', paid_at = now(), starts_at = now(), link_ok = v_ok,
    ends_at = (public._kl_date(now()) + s.term_months * s.validity_days + time '23:59:59') at time zone 'Asia/Kuala_Lumpur'
  where s.id = p_sub returning * into v_sub;
  perform public._add_grant(v_sub, 1, p_staff);
  if v_ok then
    -- first plan: an email from an older, unpaid form is not proof of anything, so it is replaced
    update public.customers set name = v_sub.contact_name,
      email = case when v_first then v_sub.contact_email else coalesce(v_sub.contact_email, email) end,
      subscriber_since = coalesce(subscriber_since, now())
    where id = v_sub.customer_id;
  end if;
  perform public._enqueue('sub_activated', 'sub:' || p_sub, 'email', p_sub::text);
end $$;

create function public.submit_subscription_ref(p_token text, p_sub uuid, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ref text := upper(trim(coalesce(p_ref, '')));
  v_sub public.subscriptions;
begin
  select s.* into v_sub from public.subscriptions s where s.id = p_sub and (
    (s.via_link and s.customer_id = public._customer_by_token(p_token))
    or exists (select 1 from public.access_tokens t where t.subscription_id = s.id and t.kind = 'subscription'
               and t.token_hash = public._hash_token(coalesce(p_token, '')) and t.revoked_at is null))
  for update;
  if not found then perform public._fail('LINK_NOT_FOUND'); end if;
  if v_ref !~ '^[A-Z0-9 ./_-]{4,40}$' then perform public._fail('BAD_PAYMENT_REF'); end if;
  if v_sub.status <> 'pending_payment' then perform public._fail('BAD_STATUS', v_sub.status); end if;
  update public.subscriptions set payment_ref = v_ref, payment_ref_at = now() where id = v_sub.id;
  perform public._enqueue('sub_ref_submitted', 'staff_group', 'telegram', v_sub.id::text || ':' || md5(v_ref),
                          jsonb_build_object('sub_no', v_sub.sub_no));
  return jsonb_build_object('ok', true);
end $$;

-- p_same_person: staff checked that the new email belongs to the customer who has this phone number.
create function public.pos_confirm_subscription(p_sub uuid, p_same_person boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_sub   public.subscriptions;
begin
  select * into v_sub from public.subscriptions where id = p_sub for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  if v_sub.status <> 'pending_payment' then perform public._fail('BAD_STATUS', v_sub.status); end if;
  perform public._activate_subscription(p_sub, v_staff, coalesce(p_same_person, false));
  perform public._audit('subscription.confirm_payment', 'subscription', p_sub::text,
                        jsonb_build_object('payment_ref', v_sub.payment_ref, 'total_sen', v_sub.total_sen, 'same_person', p_same_person));
  return jsonb_build_object('ok', true, 'customer_id', v_sub.customer_id);
end $$;

-- Sale of a plan at the counter: paid now, active now. The limit of places also applies here.
create function public.pos_sell_subscription(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_key   text := nullif(p->>'idempotency_key', '');
  v_sub   public.subscriptions;
  v_cust  uuid;
begin
  if v_key is null or length(v_key) < 16 then perform public._fail('BAD_IDEMPOTENCY_KEY'); end if;
  if coalesce(p->>'payment_method', '') not in ('cash', 'duitnow') then perform public._fail('BAD_PAYMENT_METHOD'); end if;
  perform pg_advisory_xact_lock(hashtextextended('subscribe', 0));
  select * into v_sub from public.subscriptions where idempotency_key = v_key;
  if not found then
    select id into v_cust from public.customers where phone = p->>'phone';
    if not public._subscription_has_place(v_cust) then perform public._fail('SUBSCRIPTION_FULL'); end if;
    v_sub := public._new_subscription(p, 'pos', p->>'payment_method', v_staff);
    perform public._activate_subscription(v_sub.id, v_staff, true);
    -- the customer is here: a block ends. The old links stay dead; the new link below works.
    if (select link_blocked_at is not null from public.customers where id = v_sub.customer_id) then
      perform public._revoke_customer_links(v_sub.customer_id, false);
    end if;
    perform public._audit('subscription.sell', 'subscription', v_sub.id::text,
      jsonb_build_object('total_sen', v_sub.total_sen, 'payment_method', v_sub.payment_method));
  elsif v_sub.plan_code is distinct from p->>'plan' or v_sub.term_months is distinct from (p->>'months')::integer
     or p->>'phone' is distinct from (select phone from public.customers where id = v_sub.customer_id) then
    perform public._fail('KEY_USED');     -- the first try was saved; this is a different sale
  end if;
  return jsonb_build_object('sub_no', v_sub.sub_no, 'total_sen', v_sub.total_sen, 'customer_id', v_sub.customer_id,
                            'token', public._issue_customer_token(v_sub.customer_id));
end $$;

-- ---------------------------------------------------------------- claims

-- First day that a customer can book. A day counts from claim_cutoff_hour (12 = noon):
-- with 24 hours of lead time, a booking before noon can be for the next day.
create function public.claim_first_date(p_now timestamptz default now()) returns date
language sql stable security definer set search_path = public as $$
  select x::date + case when x::time > make_time(public._setting_int('claim_cutoff_hour', 12), 0, 0) then 1 else 0 end
  from (select (p_now + make_interval(hours => public._setting_int('claim_lead_hours', 24)))
               at time zone 'Asia/Kuala_Lumpur' as x) t
$$;

-- Checks the items of a claim. Returns the number of bags and the top-up.
create function public._check_claim_items(p_items jsonb, p_lock boolean, out bags integer, out top_up_sen integer)
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  perform public._check_lines(p_items, p_lock);     -- stock lock, valid SKU, has a price, grind
  bags := 0; top_up_sen := 0;
  for r in select i.*, p.subscribable from public._price_items(p_items, false) i join public.products p on p.sku = i.sku loop
    if not r.subscribable then perform public._fail('NOT_IN_PLAN', r.sku); end if;
    bags := bags + r.qty;
    top_up_sen := top_up_sen + r.qty * greatest(r.unit_price_sen - public._setting_int('included_price_cap_sen', 7000), 0);
  end loop;
end $$;

-- ONE transaction: allowance ledger + stock movement + claim.
-- p: { idempotency_key, items[{sku, qty, grind}], method, requested_for, address, delivery_fee_sen, payment_method }
create function public._make_claim(p_customer uuid, p jsonb, p_source text, p_staff uuid)
returns public.claims language plpgsql security definer set search_path = public as $$
declare
  v_key   text := nullif(p->>'idempotency_key', '');
  v_now   boolean := p_source = 'pos';              -- the customer takes the bags now
  v_date  date;
  v_chk   record;
  v_fee   integer := 0;
  v_claim public.claims;
  v_ok    integer;
  v_all   integer;
  v_left  integer;
  v_take  integer;
  v_first uuid;
  r record;
  g record;
begin
  if v_key is null or length(v_key) < 16 then perform public._fail('BAD_IDEMPOTENCY_KEY'); end if;
  perform public._lock_customer(p_customer);
  select * into v_claim from public.claims where idempotency_key = v_key;
  if found then
    if v_claim.customer_id <> p_customer then perform public._fail('BAD_IDEMPOTENCY_KEY'); end if;
    -- a repeat must be the same claim. If the bags changed, the caller must first look at what is saved.
    if (select jsonb_agg(jsonb_build_array(i.sku, i.grind, i.qty) order by i.sku, i.grind) from public.claim_items i where i.claim_id = v_claim.id)
       is distinct from
       (select jsonb_agg(jsonb_build_array(i.sku, i.grind, i.qty) order by i.sku, i.grind) from public._price_items(p->'items', false) i)
       or v_claim.method is distinct from p->>'method'
       or (not v_now and v_claim.requested_for::text is distinct from p->>'requested_for')
       or (v_claim.method = 'delivery' and v_claim.address is distinct from p->'address') then
      perform public._fail('KEY_USED');
    end if;
    return v_claim;
  end if;

  if coalesce(p->>'method', '') not in ('pickup', 'delivery') then perform public._fail('BAD_FULFILMENT'); end if;
  begin v_date := case when v_now then public.kl_today() else (p->>'requested_for')::date end;
  exception when others then perform public._fail('BAD_CLAIM_DATE'); end;
  if v_date is null then perform public._fail('BAD_CLAIM_DATE'); end if;
  if not v_now and v_date < public.claim_first_date() then
    perform public._fail('DATE_TOO_EARLY', public.claim_first_date()::text);
  end if;
  if p->>'method' = 'delivery' then
    if coalesce(trim(p#>>'{address,line1}'), '') = '' or coalesce(p#>>'{address,postcode}', '') !~ '^[0-9]{5}$' then
      perform public._fail('BAD_ADDRESS');
    end if;
    v_fee := (p->>'delivery_fee_sen')::integer;
    if v_fee is null or v_fee < 0 then perform public._fail('NO_DELIVERY'); end if;
  end if;

  select * into v_chk from public._check_claim_items(p->'items', true);

  select coalesce(sum(b) filter (where public._kl_date(expires_at) >= v_date), 0), coalesce(sum(b), 0),
         (array_agg(subscription_id order by expires_at, granted_at) filter (where b > 0 and public._kl_date(expires_at) >= v_date))[1]
    into v_ok, v_all, v_first
  from (select gr.*, public._grant_balance(gr.id) as b
        from public.allowance_grants gr join public.subscriptions s on s.id = gr.subscription_id
        where gr.customer_id = p_customer and s.status = 'active'
          and gr.granted_at <= now() and gr.expires_at > now()) x;
  if v_ok < v_chk.bags then
    perform public._fail(case when v_all >= v_chk.bags then 'DATE_AFTER_EXPIRY' else 'NOT_ENOUGH_BAGS' end);
  end if;
  if v_now and v_chk.top_up_sen + v_fee > 0 and coalesce(p->>'payment_method', '') not in ('cash', 'duitnow') then
    perform public._fail('BAD_PAYMENT_METHOD');
  end if;

  insert into public.claims (customer_id, subscription_id, method, requested_for, address, top_up_sen,
      delivery_fee_sen, due_sen, payment_status, payment_method, paid_at, status, source, idempotency_key, staff_id, closed_at)
  values (p_customer, v_first, p->>'method', v_date, case when p->>'method' = 'delivery' then p->'address' end,
      v_chk.top_up_sen, v_fee, v_chk.top_up_sen + v_fee,
      case when v_chk.top_up_sen + v_fee = 0 then 'none' when v_now then 'paid' else 'due' end,
      case when v_now and v_chk.top_up_sen + v_fee > 0 then p->>'payment_method' end,
      case when v_now and v_chk.top_up_sen + v_fee > 0 then now() end,
      case when v_now then 'collected' else 'booked' end, p_source, v_key, p_staff,
      case when v_now then now() end)
  returning * into v_claim;

  for r in select * from public._price_items(p->'items', false) loop
    insert into public.claim_items (claim_id, sku, name, qty, grind, top_up_each_sen)
    values (v_claim.id, r.sku, r.name, r.qty, r.grind,
            greatest(r.unit_price_sen - public._setting_int('included_price_cap_sen', 7000), 0));
  end loop;

  for r in select ci.sku, sum(ci.qty)::integer as qty from public.claim_items ci
           where ci.claim_id = v_claim.id group by ci.sku order by ci.sku loop
    -- the grant that expires first is used first
    v_left := r.qty;
    for g in select gr.id from public.allowance_grants gr join public.subscriptions s on s.id = gr.subscription_id
             where gr.customer_id = p_customer and s.status = 'active' and gr.granted_at <= now()
               and gr.expires_at > now() and public._kl_date(gr.expires_at) >= v_date
             order by gr.expires_at, gr.granted_at loop
      v_take := least(v_left, public._grant_balance(g.id));
      if v_take > 0 then
        perform public._allowance_move(g.id, -v_take, 'claimed', r.sku, v_claim.id, null, p_staff);
        v_left := v_left - v_take;
      end if;
      exit when v_left = 0;
    end loop;
    if v_left > 0 then perform public._fail('NOT_ENOUGH_BAGS'); end if;
    perform public._stock_move(r.sku, -r.qty, case when v_now then 'claim' else 'reserve' end,
                               'claim', v_claim.id::text, null, p_staff);
  end loop;
  return v_claim;
end $$;

-- Locks the products of some claims in SKU order. Call it after the customer lock and before any change:
-- an order, a sale and a claim lock products in the same order, so they cannot block each other forever.
create function public._lock_claim_products(p_claims uuid[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.products p
  where p.sku in (select i.sku from public.claim_items i where i.claim_id = any(p_claims))
  order by p.sku for update;
end $$;

-- Gives the bags back to the allowance and to the shelf. The caller holds the customer lock.
-- The message says how many bags the customer can still use: a grant can be past its last day.
create function public._cancel_claim(p_claim uuid, p_reason text, p_notify boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_claim  public.claims;
  v_usable integer := 0;
  r record;
begin
  select * into v_claim from public.claims where id = p_claim for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  if v_claim.status not in ('booked', 'ready') then perform public._fail('BAD_STATUS', v_claim.status); end if;
  perform public._lock_claim_products(array[p_claim]);
  for r in select l.grant_id, l.sku, -sum(l.qty)::integer as qty, g.expires_at > now() as usable
           from public.allowance_ledger l join public.allowance_grants g on g.id = l.grant_id
           where l.claim_id = p_claim group by l.grant_id, l.sku, g.expires_at having sum(l.qty) < 0 order by l.sku loop
    perform public._allowance_move(r.grant_id, r.qty, 'returned', r.sku, p_claim, p_reason, auth.uid());
    if r.usable then v_usable := v_usable + r.qty; end if;
  end loop;
  for r in select sku, sum(qty)::integer as qty from public.claim_items where claim_id = p_claim group by sku order by sku loop
    perform public._stock_move(r.sku, r.qty, 'release', 'claim', p_claim::text, p_reason, auth.uid());
  end loop;
  update public.claims set status = 'cancelled', closed_at = now(), cancel_reason = p_reason where id = p_claim;
  if p_notify then
    perform public._enqueue('claim_cancelled', 'customer:' || v_claim.customer_id, c, p_claim::text,
                            jsonb_build_object('reason', p_reason, 'returned', v_usable))
    from unnest(array['email', 'telegram']) c;
  end if;
end $$;

-- The bags leave the shop: the reservation becomes a claim.
create function public._hand_over_claim(p_claim uuid, p_staff uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select sku, sum(qty)::integer as qty from public.claim_items where claim_id = p_claim group by sku order by sku loop
    perform public._stock_move(r.sku, r.qty, 'release', 'claim', p_claim::text, null, p_staff);
    perform public._stock_move(r.sku, -r.qty, 'claim', 'claim', p_claim::text, null, p_staff);
  end loop;
end $$;

-- ---------------------------------------------------------------- customer page (server only, by link)

create function public._claim_json(p_claim uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'claim_no', c.claim_no, 'status', c.status, 'method', c.method,
    'requested_for', c.requested_for, 'address', c.address, 'top_up_sen', c.top_up_sen,
    'delivery_fee_sen', c.delivery_fee_sen, 'due_sen', c.due_sen, 'payment_status', c.payment_status,
    'payment_ref_submitted', c.payment_ref is not null, 'tracking_no', c.tracking_no, 'created_at', c.created_at,
    'items', (select jsonb_agg(jsonb_build_object('sku', i.sku, 'name', i.name, 'qty', i.qty, 'grind', i.grind) order by i.id)
              from public.claim_items i where i.claim_id = c.id))
  from public.claims c where c.id = p_claim
$$;

create function public._subscription_json(p_sub uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', s.id, 'sub_no', s.sub_no, 'status', s.status,
    'plan', s.plan_code, 'plan_name', s.plan_name, 'bags_per_month', s.bags_per_month, 'months', s.term_months,
    'total_sen', s.total_sen, 'validity_days', s.validity_days, 'contact_name', s.contact_name,
    'payment_ref_submitted', s.payment_ref is not null,
    'pay_by', s.created_at + make_interval(hours => public._setting_int('unpaid_order_release_hours', 24)),
    'starts_at', s.starts_at, 'ends_at', s.ends_at, 'link_ok', s.link_ok,
    'cancel_reason', case when s.cancel_reason not in ('unpaid_timeout', 'replaced') then s.cancel_reason end,
    'next_grant_on', case when s.status = 'active' and g.n < s.term_months
                     then public._kl_date(s.starts_at) + g.n * s.validity_days end,
    'grants', coalesce(g.list, '[]'::jsonb))
  from public.subscriptions s
  cross join lateral (
    select count(*)::integer as n, jsonb_agg(jsonb_build_object('month_no', gr.month_no, 'bags', gr.bags,
             'left', public._grant_balance(gr.id), 'expires_at', gr.expires_at,
             'days_left', public._kl_date(gr.expires_at) - public.kl_today(),
             'open', gr.expires_at > now()) order by gr.month_no) as list
    from public.allowance_grants gr where gr.subscription_id = s.id) g
  where s.id = p_sub
$$;

create function public._customer_view(p_customer uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'name', c.name, 'phone', c.phone, 'email', c.email, 'telegram', c.telegram_chat_id is not null,
    'bags_left', coalesce((select sum(public._grant_balance(g.id)) from public.allowance_grants g
                           join public.subscriptions s on s.id = g.subscription_id
                           where g.customer_id = c.id and s.status = 'active' and g.expires_at > now()), 0),
    'subscriptions', coalesce((select jsonb_agg(public._subscription_json(s.id) order by s.created_at desc)
                               from public.subscriptions s where s.customer_id = c.id and s.status in ('active', 'ended')), '[]'::jsonb),
    'claims', coalesce((select jsonb_agg(public._claim_json(x.id) order by x.created_at desc)
                        from (select id, created_at from public.claims where customer_id = c.id
                              order by created_at desc limit 50) x), '[]'::jsonb))
  from public.customers c where c.id = p_customer
$$;

create function public._plan_coffees() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('sku', p.sku, 'name', p.name, 'size_g', p.size_g, 'type', p.type,
           'available', least(greatest(public._stock_available(p.sku), 0), public._setting_int('max_bags_per_order', 12)),
           'top_up_sen', greatest(p.price_sen - public._setting_int('included_price_cap_sen', 7000), 0))
         order by p.sort, p.name), '[]'::jsonb)
  from public.products p where p.active and p.subscribable and p.price_sen is not null
$$;

-- A wrong or revoked link returns null: the page shows nothing.
create function public.my_page(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tok  public.access_tokens;
  v_cust uuid := public._customer_by_token(p_token);
begin
  select * into v_tok from public.access_tokens
  where token_hash = public._hash_token(coalesce(p_token, '')) and revoked_at is null
    and kind in ('customer', 'subscription');
  if not found then return null; end if;
  return jsonb_build_object(
    -- the plan of this link, if the link does not open the customer page: no name, no history.
    -- On the customer page: only the plans that the customer bought from this page.
    'pending', coalesce((select jsonb_agg(public._subscription_json(s.id) - 'contact_name' order by s.created_at desc)
                         from public.subscriptions s
                         where (s.id = v_tok.subscription_id and (v_cust is null or s.status in ('pending_payment', 'cancelled')))
                            or (s.customer_id = v_cust and s.via_link and s.status = 'pending_payment')), '[]'::jsonb),
    'customer', case when v_cust is not null then public._customer_view(v_cust) end,
    'coffees', case when v_cust is not null then public._plan_coffees() end,
    'config', jsonb_build_object(
      'grind_options', coalesce(public._setting('grind_options'), '[]'::jsonb),
      'first_date', public.claim_first_date(),
      'claim_lead_hours', public._setting_int('claim_lead_hours', 24),
      'delivery_available', exists (select 1 from public.delivery_zones where fee_sen is not null),
      'telegram_available', public._setting_bool('notify_telegram_enabled', false)
                            and coalesce(public._setting('telegram_bot_username') #>> '{}', '') <> ''));
end $$;

create function public.my_quote_claim(p_token text, p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_cust uuid := public._require_customer(p_token);
  v_chk  record;
  v_fee  integer := coalesce((p->>'delivery_fee_sen')::integer, 0);
begin
  select * into v_chk from public._check_claim_items(p->'items', false);
  return jsonb_build_object('bags', v_chk.bags, 'top_up_sen', v_chk.top_up_sen, 'delivery_fee_sen', v_fee,
                            'due_sen', v_chk.top_up_sen + v_fee);
end $$;

create function public.my_book_claim(p_token text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cust  uuid := public._require_customer(p_token);
  v_claim public.claims;
begin
  v_claim := public._make_claim(v_cust, p, 'web', null);
  perform public._enqueue('claim_booked', 'customer:' || v_cust, 'email', v_claim.id::text);
  perform public._enqueue('claim_booked', 'staff_group', 'telegram', v_claim.id::text,
    jsonb_build_object('claim_no', v_claim.claim_no, 'date', v_claim.requested_for, 'method', v_claim.method));
  return public._claim_json(v_claim.id);
end $$;

-- The customer can cancel until the day before, if there is no payment to give back.
create function public.my_cancel_claim(p_token text, p_claim uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cust  uuid := public._require_customer(p_token);
  v_claim public.claims;
begin
  perform public._lock_customer(v_cust);
  select * into v_claim from public.claims where id = p_claim and customer_id = v_cust for update;
  if not found then perform public._fail('LINK_NOT_FOUND'); end if;
  if v_claim.status <> 'booked' or v_claim.requested_for <= public.kl_today()
     or v_claim.payment_status = 'paid' or v_claim.payment_ref is not null then
    perform public._fail('CLAIM_LOCKED');
  end if;
  perform public._cancel_claim(p_claim, 'customer', false);
  perform public._enqueue('claim_cancelled', 'staff_group', 'telegram', p_claim::text,
                          jsonb_build_object('claim_no', v_claim.claim_no));
  return jsonb_build_object('ok', true);
end $$;

create function public.my_claim_ref(p_token text, p_claim uuid, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cust  uuid := public._require_customer(p_token);
  v_ref   text := upper(trim(coalesce(p_ref, '')));
  v_claim public.claims;
begin
  select * into v_claim from public.claims where id = p_claim and customer_id = v_cust for update;
  if not found then perform public._fail('LINK_NOT_FOUND'); end if;
  if v_ref !~ '^[A-Z0-9 ./_-]{4,40}$' then perform public._fail('BAD_PAYMENT_REF'); end if;
  if v_claim.status not in ('booked', 'ready') or v_claim.payment_status <> 'due' then
    perform public._fail('BAD_STATUS', v_claim.status);
  end if;
  update public.claims set payment_ref = v_ref, payment_ref_at = now(), payment_method = 'duitnow' where id = p_claim;
  perform public._enqueue('claim_ref_submitted', 'staff_group', 'telegram', p_claim::text || ':' || md5(v_ref),
                          jsonb_build_object('claim_no', v_claim.claim_no));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- Telegram opt-in for customers

create function public.create_telegram_code(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cust uuid := public._require_customer(p_token);
  v_bot  text := public._setting('telegram_bot_username') #>> '{}';
  v_code text := replace(gen_random_uuid()::text, '-', '');
begin
  if coalesce(v_bot, '') = '' then perform public._fail('TELEGRAM_OFF'); end if;
  delete from public.telegram_codes where customer_id = v_cust and used_at is null;
  insert into public.telegram_codes (code_hash, customer_id, expires_at)
  values (public._hash_token(v_code), v_cust, now() + interval '1 hour');
  return jsonb_build_object('url', 'https://t.me/' || v_bot || '?start=' || v_code);
end $$;

-- True = linked. A used, old or unknown code changes nothing.
create function public.telegram_link(p_code text, p_chat_id bigint) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_cust uuid;
begin
  update public.telegram_codes set used_at = now()
  where code_hash = public._hash_token(coalesce(p_code, '')) and used_at is null and expires_at > now()
  returning customer_id into v_cust;
  if v_cust is null or p_chat_id is null then return false; end if;
  update public.customers set telegram_chat_id = p_chat_id where id = v_cust;
  return true;
end $$;

create function public.telegram_unlink(p_chat_id bigint) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update public.customers set telegram_chat_id = null where telegram_chat_id = p_chat_id;
  return found;
end $$;

-- ---------------------------------------------------------------- waitlist

create function public.join_waitlist(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_key text := nullif(p->>'idempotency_key', '');
        v_id  uuid;
begin
  if v_key is null or length(v_key) < 16 then perform public._fail('BAD_IDEMPOTENCY_KEY'); end if;
  perform public._check_contact(p || '{"fulfilment":"pickup"}'::jsonb);
  if coalesce((p->>'consent')::boolean, false) is not true then perform public._fail('NO_CONSENT'); end if;
  insert into public.leads (type, source, payload, consent_at, idempotency_key)
  select 'waitlist', 'web', jsonb_build_object('name', trim(p->>'name'), 'phone', p->>'phone', 'email', p->>'email',
         'plan', left(p->>'plan', 20)), now(), v_key
  where not exists (select 1 from public.leads l where l.type = 'waitlist' and l.status = 'new'
                    and l.payload->>'phone' = p->>'phone')
  on conflict (idempotency_key) do nothing returning id into v_id;
  if v_id is not null then
    perform public._enqueue('waitlist_joined', 'staff_group', 'telegram', v_id::text);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- POS: claims and customers

create function public.pos_claim_now(p_customer uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_claim public.claims;
begin
  v_claim := public._make_claim(p_customer, p || '{"method":"pickup"}'::jsonb, 'pos', v_staff);
  perform public._audit('claim.now', 'claim', v_claim.id::text, jsonb_build_object('items', p->'items', 'due_sen', v_claim.due_sen));
  return public._claim_json(v_claim.id);
end $$;

create function public.pos_claim_ready(p_claim uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_claim public.claims;
begin
  select * into v_claim from public.claims where id = p_claim for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  if v_claim.status <> 'booked' or v_claim.method <> 'pickup' then perform public._fail('BAD_STATUS', v_claim.status); end if;
  update public.claims set status = 'ready', ready_at = now() where id = p_claim;
  perform public._audit('claim.ready', 'claim', p_claim::text);
  perform public._enqueue('claim_ready', 'customer:' || v_claim.customer_id, c, p_claim::text)
  from unnest(array['email', 'telegram']) c;
  return jsonb_build_object('ok', true);
end $$;

create function public.pos_claim_confirm_payment(p_claim uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_claim public.claims;
begin
  select * into v_claim from public.claims where id = p_claim for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  if v_claim.payment_status <> 'due' or v_claim.status = 'cancelled' then perform public._fail('BAD_STATUS', v_claim.payment_status); end if;
  update public.claims set payment_status = 'paid', payment_method = 'duitnow', paid_at = now() where id = p_claim;
  perform public._audit('claim.confirm_payment', 'claim', p_claim::text,
                        jsonb_build_object('payment_ref', v_claim.payment_ref, 'due_sen', v_claim.due_sen));
  return jsonb_build_object('ok', true);
end $$;

-- p_payment_method: needed only if the customer still owes a top-up. It is paid at the counter.
create function public.pos_claim_collect(p_claim uuid, p_payment_method text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_claim public.claims;
begin
  perform public._lock_customer((select customer_id from public.claims where id = p_claim));
  select * into v_claim from public.claims where id = p_claim for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  if v_claim.method <> 'pickup' or v_claim.status not in ('booked', 'ready') then perform public._fail('BAD_STATUS', v_claim.status); end if;
  if v_claim.payment_status = 'due' and coalesce(p_payment_method, '') not in ('cash', 'duitnow') then
    perform public._fail('BAD_PAYMENT_METHOD');
  end if;
  perform public._hand_over_claim(p_claim, v_staff);
  update public.claims set status = 'collected', closed_at = now(),
    payment_method = case when payment_status = 'due' then p_payment_method else payment_method end,
    paid_at = case when payment_status = 'due' then now() else paid_at end,
    payment_status = case when payment_status = 'due' then 'paid' else payment_status end
  where id = p_claim;
  perform public._audit('claim.collect', 'claim', p_claim::text, jsonb_build_object('payment_method', p_payment_method));
  return jsonb_build_object('ok', true);
end $$;

create function public.pos_claim_ship(p_claim uuid, p_tracking_no text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_claim public.claims;
begin
  perform public._lock_customer((select customer_id from public.claims where id = p_claim));
  select * into v_claim from public.claims where id = p_claim for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  if v_claim.method <> 'delivery' or v_claim.status not in ('booked', 'ready') then perform public._fail('BAD_STATUS', v_claim.status); end if;
  if v_claim.payment_status = 'due' then perform public._fail('NOT_PAID'); end if;
  perform public._hand_over_claim(p_claim, v_staff);
  update public.claims set status = 'shipped', closed_at = now(), tracking_no = nullif(trim(p_tracking_no), '') where id = p_claim;
  perform public._audit('claim.ship', 'claim', p_claim::text, jsonb_build_object('tracking_no', p_tracking_no));
  perform public._enqueue('claim_shipped', 'customer:' || v_claim.customer_id, c, p_claim::text)
  from unnest(array['email', 'telegram']) c;
  return jsonb_build_object('ok', true);
end $$;

-- After the last day of a grant its bags cannot go back to the plan. The customer did book in time,
-- so staff must accept this loss with p_accept_loss, or hand the bags over and not cancel.
create function public.pos_cancel_claim(p_claim uuid, p_reason text, p_accept_loss boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  r record;
begin
  if coalesce(trim(p_reason), '') = '' then perform public._fail('REASON_REQUIRED'); end if;
  perform public._lock_customer((select customer_id from public.claims where id = p_claim));
  if not coalesce(p_accept_loss, false) and exists (
    select 1 from public.claims c join public.allowance_ledger l on l.claim_id = c.id join public.allowance_grants g on g.id = l.grant_id
    where c.id = p_claim and c.status in ('booked', 'ready') and g.expires_at <= now()) then
    perform public._fail('GRANT_EXPIRED');
  end if;
  perform public._cancel_claim(p_claim, trim(p_reason), true);
  for r in select distinct g.id from public.allowance_ledger l join public.allowance_grants g on g.id = l.grant_id
           where l.claim_id = p_claim and g.expires_at <= now() loop
    if public._grant_balance(r.id) > 0 then
      perform public._allowance_move(r.id, -public._grant_balance(r.id), 'expired', null, null, trim(p_reason), v_staff);
    end if;
  end loop;
  perform public._audit('claim.cancel', 'claim', p_claim::text, jsonb_build_object('reason', p_reason, 'accept_loss', p_accept_loss));
  return jsonb_build_object('ok', true);
end $$;

-- p_q: the text of the customer's QR code (the private link), a phone number or a name.
create function public.pos_find_customer(p_q text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_staff  uuid := public._require_staff();
  v_q      text := trim(coalesce(p_q, ''));
  v_digits text := regexp_replace(regexp_replace(v_q, '[^0-9]', '', 'g'), '^(60|0)', '');
  v_token  text := substring(v_q from '([a-f0-9]{64})');
begin
  if v_token is not null then
    return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone))
                     from public.customers c where c.id = public._customer_by_token(v_token)), '[]'::jsonb);
  end if;
  if length(v_q) < 3 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'phone', x.phone) order by x.name)
    from (select c.* from public.customers c
          where exists (select 1 from public.subscriptions s where s.customer_id = c.id and s.paid_at is not null)
            and case when v_q ~ '[A-Za-z]' then position(lower(v_q) in lower(c.name)) > 0
                     else length(v_digits) >= 4 and position(v_digits in c.phone) > 0 end
          order by c.name limit 20) x), '[]'::jsonb);
end $$;

create function public.pos_customer_view(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_staff();
  return public._customer_view(p_customer) || jsonb_build_object('id', p_customer, 'coffees', public._plan_coffees(),
    'link_blocked', (select link_blocked_at is not null from public.customers where id = p_customer),
    'claims', coalesce((select jsonb_agg(public._claim_json(x.id) || jsonb_build_object('payment_ref', x.payment_ref, 'cancel_reason', x.cancel_reason)
                                         order by x.created_at desc)
                        from (select * from public.claims where customer_id = p_customer order by created_at desc limit 50) x), '[]'::jsonb));
end $$;

-- Ends every way in: links, the Telegram chat and unused Telegram codes.
create function public._revoke_customer_links(p_customer uuid, p_block boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.customers set telegram_chat_id = null, link_blocked_at = case when p_block then now() end where id = p_customer;
  if not found then perform public._fail('NOT_FOUND'); end if;
  update public.access_tokens set revoked_at = now()
  where customer_id = p_customer and kind in ('customer', 'subscription') and revoked_at is null;
  delete from public.telegram_codes where customer_id = p_customer and used_at is null;
  -- a renewal that waits for payment could come from the person who had the old link
  update public.subscriptions s set contact_name = c.name, contact_email = c.email
  from public.customers c
  where c.id = p_customer and s.customer_id = c.id and s.status = 'pending_payment' and s.via_link;
end $$;

create function public.pos_reissue_customer_link(p_customer uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_staff uuid := public._require_staff();
begin
  perform public._revoke_customer_links(p_customer, false);
  perform public._audit('customer.reissue_link', 'customer', p_customer::text);
  return jsonb_build_object('token', public._issue_customer_token(p_customer));
end $$;

create function public.pos_revoke_customer_link(p_customer uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_staff uuid := public._require_staff();
begin
  perform public._revoke_customer_links(p_customer, true);
  perform public._audit('customer.revoke_link', 'customer', p_customer::text);
  return jsonb_build_object('ok', true);
end $$;

-- A wrong email may already have a link, so the old links end and staff get a new one. Empty = no email.
create function public.pos_set_customer_email(p_customer uuid, p_email text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_email text := nullif(trim(p_email), '');
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 200 then perform public._fail('BAD_EMAIL'); end if;
  update public.customers set email = v_email where id = p_customer;
  perform public._audit('customer.set_email', 'customer', p_customer::text);
  return public.pos_reissue_customer_link(p_customer);
end $$;

-- Waiting for payment: any staff. Active plan: owner only. It cancels the open bookings,
-- removes the bags that are left and stops the next months. A refund is made by hand.
-- p_status: the status that staff saw on the screen. If it changed, nothing is cancelled.
create function public.pos_cancel_subscription(p_sub uuid, p_reason text, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_sub   public.subscriptions;
  r record;
begin
  if coalesce(trim(p_reason), '') = '' then perform public._fail('REASON_REQUIRED'); end if;
  select * into v_sub from public.subscriptions where id = p_sub;
  if not found then perform public._fail('NOT_FOUND'); end if;
  perform public._lock_customer(v_sub.customer_id);
  select * into v_sub from public.subscriptions where id = p_sub for update;
  if v_sub.status is distinct from p_status then perform public._fail('BAD_STATUS', v_sub.status); end if;
  if v_sub.status = 'active' then
    perform public._require_owner();
    perform public._lock_claim_products(array(
      select c.id from public.claims c join public.allowance_ledger l on l.claim_id = c.id
      join public.allowance_grants g on g.id = l.grant_id
      where g.subscription_id = p_sub and c.status in ('booked', 'ready')));
    for r in select distinct c.id from public.claims c join public.allowance_ledger l on l.claim_id = c.id
             join public.allowance_grants g on g.id = l.grant_id
             where g.subscription_id = p_sub and c.status in ('booked', 'ready') loop
      perform public._cancel_claim(r.id, trim(p_reason), false);
    end loop;
    for r in select id, public._grant_balance(id) as b from public.allowance_grants where subscription_id = p_sub loop
      if r.b > 0 then perform public._allowance_move(r.id, -r.b, 'cancelled', null, null, trim(p_reason), v_staff); end if;
      update public.allowance_grants set closed_at = now() where id = r.id and closed_at is null;
    end loop;
  elsif v_sub.status <> 'pending_payment' then
    perform public._fail('BAD_STATUS', v_sub.status);
  end if;
  update public.subscriptions set status = 'cancelled', cancelled_at = now(), cancel_reason = trim(p_reason) where id = p_sub;
  perform public._audit('subscription.cancel', 'subscription', p_sub::text,
                        jsonb_build_object('reason', p_reason, 'old_status', v_sub.status));
  perform public._enqueue('sub_cancelled', 'sub:' || p_sub, 'email', p_sub::text, jsonb_build_object('reason', p_reason));
  return jsonb_build_object('ok', true);
end $$;

create function public.pos_set_plan(p_code text, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid := public._require_owner();
  v_old   public.plans;
begin
  select * into v_old from public.plans where code = p_code for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  if coalesce((p_patch->>'bags_per_month')::integer, 1) < 1
     or coalesce((p_patch->>'discount_pct')::numeric, 0) not between 0 and 99 then perform public._fail('BAD_VALUE'); end if;
  update public.plans set
    bags_per_month = coalesce((p_patch->>'bags_per_month')::integer, bags_per_month),
    discount_pct   = coalesce((p_patch->>'discount_pct')::numeric, discount_pct),
    active         = coalesce((p_patch->>'active')::boolean, active)
  where code = p_code;
  perform public._audit('plan.update', 'plan', p_code, jsonb_build_object('patch', p_patch, 'old', to_jsonb(v_old)));
  return jsonb_build_object('ok', true);
end $$;

create function public.pos_update_lead(p_lead uuid, p_status text, p_notes text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_staff uuid := public._require_staff();
begin
  if p_status not in ('new', 'contacted', 'sampled', 'won', 'lost') then perform public._fail('BAD_VALUE'); end if;
  update public.leads set status = p_status, notes = coalesce(p_notes, notes),
         owner_staff_id = coalesce(owner_staff_id, v_staff) where id = p_lead;
  if not found then perform public._fail('NOT_FOUND'); end if;
  perform public._audit('lead.update', 'lead', p_lead::text, jsonb_build_object('status', p_status));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- POS: dashboard

create function public.pos_dashboard() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_staff();
  return jsonb_build_object(
    'subscribers', (select count(distinct customer_id) from public.subscriptions where status = 'active'),
    'max_subscribers', public._setting_int('max_active_subscribers', 30),
    'to_confirm', (select count(*) from public.subscriptions where status = 'pending_payment'),
    'bags_unclaimed', (select coalesce(sum(public._grant_balance(g.id)), 0) from public.allowance_grants g
                       join public.subscriptions s on s.id = g.subscription_id
                       where s.status = 'active' and g.expires_at > now()),
    'bags_booked', (select coalesce(sum(i.qty), 0) from public.claim_items i join public.claims c on c.id = i.claim_id
                    where c.status in ('booked', 'ready')),
    'bags_future', (select coalesce(sum((s.term_months - (select count(*) from public.allowance_grants g where g.subscription_id = s.id))
                                        * s.bags_per_month), 0) from public.subscriptions s where s.status = 'active'),
    'plan_stock', (select coalesce(sum(greatest(public._stock_available(p.sku), 0)), 0) from public.products p
                   where p.active and p.subscribable and p.price_sen is not null),
    'expiring', coalesce((select jsonb_agg(to_jsonb(x) order by x.expires_at, x.name) from (
        select c.id as customer_id, c.name, c.phone, public._grant_balance(g.id) as bags, g.expires_at,
               public._kl_date(g.expires_at) - public.kl_today() as days_left
        from public.allowance_grants g join public.subscriptions s on s.id = g.subscription_id
        join public.customers c on c.id = g.customer_id
        where s.status = 'active' and g.expires_at > now() and public._kl_date(g.expires_at) <= public.kl_today() + 7
          and public._grant_balance(g.id) > 0) x), '[]'::jsonb),
    'to_roast', coalesce((select jsonb_agg(to_jsonb(x) order by x.date, x.name, x.grind) from (
        select c.requested_for as date, i.name, i.grind, sum(i.qty)::integer as bags
        from public.claims c join public.claim_items i on i.claim_id = c.id
        where c.status = 'booked' group by 1, 2, 3) x), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- scheduled work (p_now = for tests)

create function public.release_unpaid_subscriptions(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare v_count integer := 0; r record;
begin
  for r in select id from public.subscriptions
           where status = 'pending_payment' and channel = 'web' and payment_ref is null
             and created_at < p_now - make_interval(hours => public._setting_int('unpaid_order_release_hours', 24))
           for update skip locked loop
    update public.subscriptions set status = 'cancelled', cancelled_at = now(), cancel_reason = 'unpaid_timeout' where id = r.id;
    perform public._enqueue('sub_cancelled', 'sub:' || r.id, 'email', r.id::text, '{"reason":"unpaid_timeout"}'::jsonb);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- Every hour. Safe to run many times: (1) add the grants that are due, (2) close the grants that are
-- past their last day, (3) end the plans that have no open grant.
-- A PAID delivery booking (or one with a payment reference) is not cancelled at the expiry:
-- the customer did everything in time, so we still owe these bags.
create function public.subscription_tick(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_today   date := public._kl_date(p_now);
  v_granted integer := 0;
  v_expired integer := 0;
  v_ended   integer := 0;
  v_sub     public.subscriptions;
  v_claim   public.claims;
  v_id      uuid;
  v_n       integer;
  v_bal     integer;
  r record;
  k record;
begin
  -- lock all customers, then all products, always in the same order; read the data after the locks
  for r in select customer_id as id from public.subscriptions where status = 'active'
           union select g.customer_id from public.allowance_grants g
                 where g.expires_at < p_now and (g.closed_at is null or public._grant_balance(g.id) > 0)
           order by 1 loop
    perform public._lock_customer(r.id);
  end loop;
  perform public._lock_claim_products(array(
    select c.id from public.claims c join public.allowance_ledger l on l.claim_id = c.id
    join public.allowance_grants g on g.id = l.grant_id
    where g.expires_at < p_now and c.status in ('booked', 'ready')));

  for v_sub in select * from public.subscriptions where status = 'active' order by created_at loop
    for v_n in 2 .. v_sub.term_months loop
      exit when public._kl_date(v_sub.starts_at) + (v_n - 1) * v_sub.validity_days > v_today;
      v_id := public._add_grant(v_sub, v_n);
      if v_id is not null then
        v_granted := v_granted + 1;
        perform public._enqueue('grant_added', 'customer:' || v_sub.customer_id, c, v_id::text,
                                jsonb_build_object('bags', v_sub.bags_per_month))
        from unnest(array['email', 'telegram']) c;
      end if;
    end loop;
  end loop;

  for r in select g.id, g.customer_id from public.allowance_grants g
           where g.expires_at < p_now and (g.closed_at is null or public._grant_balance(g.id) > 0)
           order by g.expires_at loop
    for k in select distinct c.id from public.claims c join public.allowance_ledger l on l.claim_id = c.id
             where l.grant_id = r.id and c.status in ('booked', 'ready') loop
      select * into v_claim from public.claims where id = k.id for update;   -- a payment can arrive in this moment
      continue when v_claim.status not in ('booked', 'ready')
        or (v_claim.method = 'delivery' and (v_claim.payment_status <> 'due' or v_claim.payment_ref is not null));
      -- a pickup with a paid top-up: the customer and the staff must know that money was taken
      perform public._cancel_claim(k.id, 'plan_expired', v_claim.payment_status = 'paid' or v_claim.payment_ref is not null);
      if v_claim.payment_status = 'paid' or v_claim.payment_ref is not null then
        perform public._enqueue('claim_paid_expired', 'staff_group', 'telegram', k.id::text,
                                jsonb_build_object('claim_no', v_claim.claim_no, 'due_sen', v_claim.due_sen, 'confirmed', v_claim.payment_status = 'paid'));
      end if;
    end loop;
    v_bal := public._grant_balance(r.id);
    if v_bal > 0 then
      perform public._allowance_move(r.id, -v_bal, 'expired');
      v_expired := v_expired + v_bal;
      perform public._enqueue('grant_expired', 'customer:' || r.customer_id, c, r.id::text, jsonb_build_object('bags', v_bal))
      from unnest(array['email', 'telegram']) c;
    end if;
    update public.allowance_grants set closed_at = coalesce(closed_at, p_now) where id = r.id;
  end loop;

  update public.subscriptions s set status = 'ended'
  where s.status = 'active'
    and (select count(*) from public.allowance_grants g where g.subscription_id = s.id and g.closed_at is not null) = s.term_months;
  get diagnostics v_ended = row_count;
  return jsonb_build_object('granted', v_granted, 'expired_bags', v_expired, 'ended', v_ended);
end $$;

-- Every morning. Finds the reminder step for the days that are left (for example 7 or 2).
-- If one run is missed, the next run sends the reminder. The log stops a second send.
create function public.send_expiry_reminders(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer := 0;
  v_step  integer;
  r record;
begin
  for r in select g.id, g.customer_id, g.expires_at, public._grant_balance(g.id) as bags,
                  public._kl_date(g.expires_at) - public._kl_date(p_now) as days_left
           from public.allowance_grants g join public.subscriptions s on s.id = g.subscription_id
           where s.status = 'active' and g.expires_at > p_now and g.granted_at <= p_now loop
    continue when r.bags <= 0;
    select min(d::integer) into v_step
    from jsonb_array_elements_text(coalesce(public._setting('reminder_days'), '[]'::jsonb)) d
    where d::integer >= r.days_left;
    continue when v_step is null;
    continue when exists (select 1 from public.notifications_log where event = 'grant_reminder'
                          and ref = r.id::text || ':' || v_step);
    perform public._enqueue('grant_reminder', 'customer:' || r.customer_id, c, r.id::text || ':' || v_step,
      jsonb_build_object('bags', r.bags, 'days_left', r.days_left, 'expires_on', public._kl_date(r.expires_at),
                         'can_book', public._kl_date(r.expires_at) >= public.claim_first_date(p_now)))
    from unnest(array['email', 'telegram']) c;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- ---------------------------------------------------------------- notifications: new recipients
--   sub:<id>       the person who fills in the form (email of the form)
--   customer:<id>  the customer (email and Telegram)

create or replace function public.notification_context(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  n       public.notifications_log;
  v_order uuid;
  v_sub   uuid;
  v_cust  public.customers;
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
  elsif n.recipient like 'sub:%' or (n.event = 'new_subscription' and n.recipient = 'shop') then
    v_sub := case when n.recipient like 'sub:%' then substr(n.recipient, 5)::uuid else n.ref::uuid end;
    v_out := v_out || jsonb_build_object('subscription', public._subscription_json(v_sub));
    if n.recipient like 'sub:%' then
      v_out := v_out || jsonb_build_object('to', (select contact_email from public.subscriptions where id = v_sub));
      -- a link goes out while the plan waits for payment, or if it may open the customer page
      if (select s.status = 'pending_payment' or (s.status = 'active' and s.link_ok and c.link_blocked_at is null)
          from public.subscriptions s join public.customers c on c.id = s.customer_id where s.id = v_sub) then
        v_out := v_out || jsonb_build_object('token', public._issue_subscription_token(v_sub));
      else
        -- a renewal without the private link, but with the email of the subscriber: this mailbox gets the link
        select c.* into v_cust from public.subscriptions s join public.customers c on c.id = s.customer_id
        where s.id = v_sub and s.status = 'active' and c.link_blocked_at is null and lower(s.contact_email) = lower(c.email);
        if found then v_out := v_out || jsonb_build_object('token', public._issue_customer_token(v_cust.id)); end if;
      end if;
    end if;
  elsif n.recipient like 'customer:%' then
    select * into v_cust from public.customers where id = substr(n.recipient, 10)::uuid;
    v_out := v_out || jsonb_build_object('customer_name', v_cust.name, 'to', v_cust.email, 'chat_id', v_cust.telegram_chat_id,
      'claim', case when n.event like 'claim\_%' then public._claim_json(n.ref::uuid) end);
    -- a blocked link stays blocked: the message goes out without a link
    if v_cust.link_blocked_at is null and ((n.channel = 'email' and v_cust.email is not null) or (n.channel = 'telegram' and v_cust.telegram_chat_id is not null)) then
      v_out := v_out || jsonb_build_object('token', public._issue_customer_token(v_cust.id));
    end if;
  end if;
  return v_out;
end $$;

create or replace function public.enqueue_daily_summary() returns void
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
      'subs_waiting', (select count(*) from public.subscriptions where status = 'pending_payment' and payment_ref is null),
      'subs_to_confirm', (select count(*) from public.subscriptions where status = 'pending_payment' and payment_ref is not null),
      'claims_today', (select count(*) from public.claims where status in ('booked', 'ready') and requested_for <= public.kl_today()),
      'low_stock', coalesce((select jsonb_agg(jsonb_build_object('sku', s.sku, 'available', s.available))
                    from (select p.sku, public._stock_available(p.sku) as available
                          from public.products p where p.active and p.price_sen is not null) s
                    where s.available <= public._setting_int('low_stock_bags', 5)), '[]'::jsonb)));
end $$;

-- ---------------------------------------------------------------- access

create or replace function public._lock_down() returns void
language plpgsql security definer set search_path = public as $$
declare
  f record;
begin
  revoke all on all tables in schema public from public, anon, authenticated;
  revoke all on all sequences in schema public from public, anon, authenticated;
  for f in select p.oid::regprocedure as sig from pg_proc p
           where p.pronamespace = 'public'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;

  -- public (anon key): active products, the catalogue and the plan prices. Nothing else.
  grant select on public.products to anon;
  grant execute on function public.shop_catalog(), public.subscription_catalog() to anon, authenticated;

  -- staff (authenticated + a row in staff): read through RLS, write through pos_* functions only.
  grant select on public.products, public.roast_batches, public.stock_movements, public.customers,
                  public.orders, public.order_items, public.settings, public.delivery_zones,
                  public.delivery_zone_ranges, public.notifications_log, public.audit_log, public.staff,
                  public.plans, public.subscriptions, public.allowance_grants, public.allowance_ledger,
                  public.claims, public.claim_items, public.leads
        to authenticated;
  grant execute on function public.is_staff() to anon;   -- used by the products policy
  grant execute on function public.is_staff(), public.is_owner(), public.pos_whoami() to authenticated;
  for f in select p.oid::regprocedure as sig from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname like 'pos\_%' loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;

  -- server (Edge Functions, service_role key)
  grant all on all tables in schema public to service_role;
  grant all on all sequences in schema public to service_role;
  grant execute on all functions in schema public to service_role;
end $$;

-- ---------------------------------------------------------------- settings and plans

insert into public.plans (code, name, bags_per_month, discount_pct, is_default, sort) values
  ('STARTER', 'Starter', 2, 5,  false, 10),
  ('REGULAR', 'Regular', 4, 10, true,  20),
  ('HEAVY',   'Heavy',   8, 15, false, 30)
on conflict (code) do nothing;

insert into public.settings (key, value, description) values
  ('subscription_enabled',  'false',    'Subscription: true = the /subscribe page is open. Counter sales work also when it is false.'),
  ('subscription_unit_sku', '"BH-200"', 'Subscription: the price of this product is the price of one bag before the discount.'),
  ('subscription_terms',    '[{"months": 1, "discount_pct": 0}, {"months": 3, "discount_pct": 2}]', 'Subscription: terms on sale and the extra discount.'),
  ('claim_cutoff_hour',     '12',       'Subscription: with 24 lead hours, a booking before this hour can be for the next day.'),
  ('telegram_bot_username', '""',       'Telegram bot name without @. Empty = customers do not see the Telegram button.')
on conflict (key) do nothing;

select public._lock_down();
