-- Stage 3: enquiry pages (/wholesale, /events) and the leads list in /pos.
-- No prices here: wholesale prices and event prices are never public. Staff give them on WhatsApp.

-- ---------------------------------------------------------------- tables

create table public.event_packages (
  code        text primary key check (code ~ '^[A-Z0-9_]{2,30}$'),
  name        text not null check (length(name) between 2 and 80),
  description text not null default '' check (length(description) <= 600),   -- public text. No prices.
  active      boolean not null default true,
  sort        integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.event_packages enable row level security;
create policy staff_read on public.event_packages for select to authenticated using (public.is_staff());

-- The same leads table holds web enquiries (source web) and, later, leads that a salesperson
-- types in after a WhatsApp conversation (source staff). No second table.
alter table public.leads add column updated_at timestamptz not null default now();
create index leads_created_idx on public.leads (created_at desc);
create index leads_phone_idx on public.leads ((payload->>'phone'), created_at);

insert into public.event_packages (code, name, description, sort) values
  ('FILTER_BAR',   'Filter brew bar', 'Hand-brewed filter coffee for your guests, made at your event by our brewers.', 10),
  ('ESPRESSO_BAR', 'Espresso bar',    'Espresso and milk coffee for your guests, made at your event by our baristas.', 20),
  ('CUPPING',      'Cupping session', 'A guided tasting: your group tastes several coffees side by side.', 30),
  ('WORKSHOP',     'Brew workshop',   'A hands-on class: your group learns to brew filter coffee.', 40)
on conflict (code) do nothing;

insert into public.settings (key, value, description) values
  ('enquiry_whatsapp', '"60127811730"', 'Enquiries: the WhatsApp number that /wholesale and /events open. Digits only, with 60 in front.'),
  ('event_min_days',   '7',             'Events: the event date must be at least this many days ahead.')
on conflict (key) do nothing;

-- ---------------------------------------------------------------- public: catalogue

-- The owner types this setting by hand. A value such as 7.5 or -1 must not break the forms.
create function public._event_min_days() returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select least(greatest(floor((s.value #>> '{}')::numeric), 0), 365)::integer
                   from public.settings s
                   where s.key = 'event_min_days' and jsonb_typeof(s.value) = 'number'), 7)
$$;

-- What the enquiry pages need. No prices, no internal fields.
create function public.enquiry_catalog() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'whatsapp', regexp_replace(coalesce(public._setting('enquiry_whatsapp') #>> '{}', ''), '[^0-9]', '', 'g'),
    'event_min_days', public._event_min_days(),
    'event_first_date', (public.kl_today() + public._event_min_days())::text,
    'packages', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'name', name, 'description', description)
                                           order by sort, name)
                          from public.event_packages where active), '[]'::jsonb))
$$;

-- ---------------------------------------------------------------- public: submit (Edge Function only)

-- One line of text: no line breaks, no double spaces.
create function public._one_line(p_text text) returns text
language sql immutable set search_path = public as $$
  select trim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'))
$$;

create function public.submit_lead(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_type    text := p->>'type';
  v_key     text := nullif(p->>'idempotency_key', '');
  v_phone   text := coalesce(p->>'phone', '');
  v_payload jsonb;
  v_summary jsonb;     -- goes to the shop mailbox. No phone number and no person's name.
  v_id      uuid;
  v_a       text;
  v_b       text;
  v_kg      numeric;
  v_guests  integer;
  v_date    date;
  v_min     integer;
  v_pkg     public.event_packages;
begin
  if v_type is null or v_type not in ('wholesale', 'event') then perform public._fail('BAD_REQUEST'); end if;
  if v_key is null or length(v_key) < 16 or length(v_key) > 80 then perform public._fail('BAD_IDEMPOTENCY_KEY'); end if;
  if v_phone !~ '^\+60[1-9][0-9]{7,9}$' then perform public._fail('BAD_PHONE'); end if;
  if coalesce((p->>'consent')::boolean, false) is not true then perform public._fail('NO_CONSENT'); end if;

  -- one at a time for each phone number, so that the limit below counts correctly
  perform pg_advisory_xact_lock(hashtextextended('lead:' || v_phone, 0));

  -- a second try with the same key (double tap, network failure): nothing new
  if exists (select 1 from public.leads where idempotency_key = v_key) then
    return jsonb_build_object('ok', true);
  end if;

  if v_type = 'wholesale' then
    v_a := public._one_line(p->>'business');
    v_b := public._one_line(p->>'area');
    if length(v_a) < 2 or length(v_a) > 120 then perform public._fail('BAD_BUSINESS'); end if;
    if length(v_b) < 2 or length(v_b) > 120 then perform public._fail('BAD_AREA'); end if;
    if coalesce(p->>'kg_per_month', '') !~ '^[0-9]{1,5}(\.[0-9])?$' then perform public._fail('BAD_KG'); end if;
    v_kg := (p->>'kg_per_month')::numeric;
    if v_kg < 1 or v_kg > 20000 then perform public._fail('BAD_KG'); end if;
    v_payload := jsonb_build_object('business', v_a, 'area', v_b, 'phone', v_phone, 'kg_per_month', v_kg);
    v_summary := jsonb_build_object('type', v_type, 'business', v_a, 'area', v_b, 'kg_per_month', v_kg);
  else
    v_a := public._one_line(p->>'name');
    v_b := public._one_line(p->>'venue');
    if length(v_a) < 1 or length(v_a) > 120 then perform public._fail('BAD_NAME'); end if;
    select * into v_pkg from public.event_packages where code = p->>'package' and active;
    if not found then perform public._fail('BAD_PACKAGE'); end if;
    if coalesce(p->>'event_date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then perform public._fail('BAD_EVENT_DATE'); end if;
    begin
      v_date := (p->>'event_date')::date;
    exception when others then
      v_date := null;       -- for example 2027-02-30
    end;
    if v_date is null or v_date > public.kl_today() + 730 then perform public._fail('BAD_EVENT_DATE'); end if;
    v_min := public._event_min_days();
    if v_date < public.kl_today() + v_min then
      perform public._fail('EVENT_TOO_SOON', (public.kl_today() + v_min)::text);
    end if;
    if length(v_b) < 2 or length(v_b) > 200 then perform public._fail('BAD_VENUE'); end if;
    if coalesce(p->>'guests', '') !~ '^[0-9]{1,5}$' then perform public._fail('BAD_GUESTS'); end if;
    v_guests := (p->>'guests')::integer;
    if v_guests < 1 or v_guests > 20000 then perform public._fail('BAD_GUESTS'); end if;
    v_payload := jsonb_build_object('name', v_a, 'phone', v_phone, 'package', v_pkg.code, 'package_name', v_pkg.name,
      'event_date', v_date::text, 'venue', v_b, 'guests', v_guests, 'message', left(trim(coalesce(p->>'message', '')), 1000));
    v_summary := jsonb_build_object('type', v_type, 'package_name', v_pkg.name, 'event_date', v_date::text,
      'venue', v_b, 'guests', v_guests);
  end if;

  -- One phone number cannot fill the list: after 3 enquiries in 24 hours, nothing more is saved.
  -- The answer stays "ok". The number is not verified, so an error here would let a stranger
  -- block a real customer; this way the customer still goes to WhatsApp, and staff have 3 leads.
  if (select count(*) from public.leads l
      where l.type in ('wholesale', 'event') and l.source = 'web' and l.payload->>'phone' = v_phone
        and l.created_at > now() - interval '24 hours') >= 3 then
    return jsonb_build_object('ok', true);
  end if;

  insert into public.leads (type, source, payload, consent_at, idempotency_key)
  values (v_type, 'web', v_payload, now(), v_key)
  on conflict (idempotency_key) do nothing returning id into v_id;

  if v_id is not null then
    -- Telegram staff group: the type and a link to /pos only. Never a name, a phone number or an address.
    perform public._enqueue('lead_new', 'staff_group', 'telegram', v_id::text, jsonb_build_object('type', v_type));
    perform public._enqueue('lead_new', 'shop', 'email', v_id::text, v_summary);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- POS: leads

-- Status, owner and notes of a lead. null = do not change this value.
drop function public.pos_update_lead(uuid, text, text);
create function public.pos_update_lead(p_lead uuid, p_status text default null, p_notes text default null,
                                       p_owner uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_staff uuid := public._require_staff();
  v_old   public.leads;
begin
  select * into v_old from public.leads where id = p_lead for update;
  if not found then perform public._fail('NOT_FOUND'); end if;
  if p_status is not null and p_status not in ('new', 'contacted', 'sampled', 'won', 'lost') then
    perform public._fail('BAD_VALUE', 'status');
  end if;
  if p_notes is not null and length(p_notes) > 2000 then perform public._fail('BAD_VALUE', 'notes'); end if;
  -- a new owner must be active staff; the present owner stays valid after that person leaves
  if p_owner is not null and p_owner is distinct from v_old.owner_staff_id
     and not exists (select 1 from public.staff s where s.user_id = p_owner and s.active) then
    perform public._fail('BAD_VALUE', 'owner');
  end if;
  update public.leads
     set status = coalesce(p_status, status),
         notes = case when p_notes is null then notes else nullif(trim(p_notes), '') end,
         -- no owner yet: the person who works on the lead first becomes the owner
         owner_staff_id = coalesce(p_owner, owner_staff_id, v_staff),
         updated_at = now()
   where id = p_lead;
  perform public._audit('lead.update', 'lead', p_lead::text, jsonb_build_object(
    'status', coalesce(p_status, v_old.status), 'old_status', v_old.status,
    'owner', coalesce(p_owner, v_old.owner_staff_id, v_staff), 'notes_changed', p_notes is not null));
  return jsonb_build_object('ok', true);
end $$;

-- The owner changes the event packages in /pos > Settings. A new code makes a new package.
-- "new": true in the patch = this must be a new package (a code that exists is refused).
create function public.pos_set_event_package(p_code text, p_patch jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid := public._require_owner();
  v_old   public.event_packages;
  v_name  text;
  v_desc  text;
begin
  if coalesce(p_code, '') !~ '^[A-Z0-9_]{2,30}$' then perform public._fail('BAD_VALUE', 'code'); end if;
  select * into v_old from public.event_packages where code = p_code for update;
  if found and coalesce(p_patch->>'new', '') = 'true' then perform public._fail('CODE_EXISTS', p_code); end if;
  v_name := public._one_line(coalesce(p_patch->>'name', v_old.name));
  v_desc := public._one_line(coalesce(p_patch->>'description', v_old.description, ''));
  if length(v_name) < 2 or length(v_name) > 80 then perform public._fail('BAD_VALUE', 'name'); end if;
  if length(v_desc) > 600 then perform public._fail('BAD_VALUE', 'description'); end if;
  if p_patch ? 'sort' and coalesce(p_patch->>'sort', '') !~ '^-?[0-9]{1,6}$' then perform public._fail('BAD_VALUE', 'sort'); end if;
  if p_patch ? 'active' and jsonb_typeof(p_patch->'active') <> 'boolean' then perform public._fail('BAD_VALUE', 'active'); end if;
  insert into public.event_packages (code, name, description, active, sort)
  values (p_code, v_name, v_desc, coalesce((p_patch->>'active')::boolean, true), coalesce((p_patch->>'sort')::integer, 100))
  on conflict (code) do update
    set name = excluded.name, description = excluded.description,
        active = coalesce((p_patch->>'active')::boolean, public.event_packages.active),
        sort = coalesce((p_patch->>'sort')::integer, public.event_packages.sort),
        updated_at = now();
  perform public._audit('event_package.set', 'event_package', p_code, jsonb_build_object('patch', p_patch - 'new', 'old', to_jsonb(v_old)));
  return jsonb_build_object('ok', true);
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

  -- public (anon key): active products, the catalogue, the plan prices and the event packages. Nothing else.
  grant select on public.products to anon;
  grant execute on function public.shop_catalog(), public.subscription_catalog(), public.enquiry_catalog()
        to anon, authenticated;

  -- staff (authenticated + a row in staff): read through RLS, write through pos_* functions only.
  grant select on public.products, public.roast_batches, public.stock_movements, public.customers,
                  public.orders, public.order_items, public.settings, public.delivery_zones,
                  public.delivery_zone_ranges, public.notifications_log, public.audit_log, public.staff,
                  public.plans, public.subscriptions, public.allowance_grants, public.allowance_ledger,
                  public.claims, public.claim_items, public.leads, public.event_packages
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

select public._lock_down();
