-- Kool Guys Coffee Roastery - Stage 1 core schema
-- Money: integer sen. Time: Asia/Kuala_Lumpur. Ledgers: append-only.

do $$ begin
  execute format('alter database %I set timezone to %L', current_database(), 'Asia/Kuala_Lumpur');
end $$;
set timezone to 'Asia/Kuala_Lumpur';

-- ---------------------------------------------------------------- tables

create table public.staff (
  user_id    uuid primary key references auth.users(id) on delete restrict,
  name       text not null,
  role       text not null check (role in ('owner', 'partner')),
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.products (
  sku          text primary key,
  name         text not null,
  type         text not null check (type in ('beans', 'drip', 'other')),
  size_g       integer,
  price_sen    integer check (price_sen is null or price_sen >= 0), -- null = "Coming soon"
  active       boolean not null default true,
  subscribable boolean not null default false,
  sort         integer not null default 0,
  details      jsonb not null default '{}'::jsonb,                  -- public text only. No costs.
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table public.roast_batches (
  id          uuid primary key default gen_random_uuid(),
  sku         text not null references public.products(sku),
  roast_date  date not null,
  roasted_kg  numeric(7,2),
  bags_packed integer not null check (bags_packed > 0),
  green_lot   text,           -- for green bean stock later
  note        text,
  staff_id    uuid,
  created_at  timestamptz not null default now()
);

-- APPEND-ONLY. Available stock of a SKU = sum(qty).
create table public.stock_movements (
  id         bigint generated always as identity primary key,
  sku        text not null references public.products(sku),
  qty        integer not null check (qty <> 0),
  reason     text not null check (reason in
               ('packed', 'sale_web', 'sale_pos', 'claim', 'reserve', 'release', 'adjust')),
  ref_type   text,
  ref_id     text,
  note       text,
  staff_id   uuid,
  created_at timestamptz not null default now()
);
create index stock_movements_sku_idx on public.stock_movements (sku);
create index stock_movements_ref_idx on public.stock_movements (ref_type, ref_id);

create table public.customers (
  id               uuid primary key default gen_random_uuid(),
  name             text not null,
  phone            text not null unique check (phone ~ '^\+60[1-9][0-9]{7,9}$'),
  email            text,
  telegram_chat_id bigint,
  consent_at       timestamptz,
  created_at       timestamptz not null default now()
);

create sequence public.order_no_seq start 1001;

create table public.orders (
  id               uuid primary key default gen_random_uuid(),
  order_no         bigint not null unique default nextval('public.order_no_seq'),
  channel          text not null check (channel in ('web', 'pos')),
  customer_id      uuid references public.customers(id),
  contact_name     text,
  contact_phone    text,
  contact_email    text,
  fulfilment       text not null check (fulfilment in ('pickup', 'delivery')),
  address          jsonb,
  subtotal_sen     integer not null check (subtotal_sen >= 0),
  delivery_fee_sen integer not null default 0 check (delivery_fee_sen >= 0),
  total_sen        integer not null check (total_sen >= 0),
  payment_method   text not null check (payment_method in ('duitnow', 'cash')),
  payment_ref      text,
  payment_ref_at   timestamptz,
  status           text not null check (status in
                     ('pending_payment', 'paid', 'ready', 'completed', 'cancelled')),
  idempotency_key  text unique,
  tracking_no      text,
  note             text,
  cancel_reason    text,
  staff_id         uuid,
  created_at       timestamptz not null default now(),
  paid_at          timestamptz,
  ready_at         timestamptz,
  completed_at     timestamptz,
  cancelled_at     timestamptz
);
create index orders_status_idx on public.orders (status, created_at);
create index orders_phone_idx on public.orders (contact_phone);

create table public.order_items (
  id             bigint generated always as identity primary key,
  order_id       uuid not null references public.orders(id) on delete restrict,
  sku            text not null references public.products(sku),
  name           text not null,
  qty            integer not null check (qty > 0),
  unit_price_sen integer not null check (unit_price_sen >= 0),
  grind          text,
  line_total_sen integer not null
);
create index order_items_order_idx on public.order_items (order_id);

-- Private links. Only the SHA-256 hash of a token is stored.
create table public.access_tokens (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('order', 'customer')),
  order_id    uuid references public.orders(id),
  customer_id uuid references public.customers(id),
  token_hash  text not null unique,
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz
);
create index access_tokens_order_idx on public.access_tokens (order_id);

create table public.settings (
  key         text primary key,
  value       jsonb not null,
  description text,
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);

create table public.delivery_zones (
  code    text primary key,
  name    text not null,
  fee_sen integer check (fee_sen is null or fee_sen >= 0), -- null = delivery not available yet
  sort    integer not null default 0
);

create table public.delivery_zone_ranges (
  id            bigint generated always as identity primary key,
  zone_code     text not null references public.delivery_zones(code),
  postcode_from integer not null,
  postcode_to   integer not null,
  check (postcode_from <= postcode_to)
);

create table public.notifications_log (
  id         bigint generated always as identity primary key,
  event      text not null,
  recipient  text not null,   -- 'order:<uuid>' | 'shop' | 'staff_group'. No phone or address here.
  channel    text not null check (channel in ('email', 'telegram', 'whatsapp')),
  ref        text not null,
  payload    jsonb not null default '{}'::jsonb,
  status     text not null default 'queued'
               check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  attempts   integer not null default 0,
  error      text,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at    timestamptz,
  unique (event, recipient, channel, ref)      -- the same event is never sent twice
);
create index notifications_status_idx on public.notifications_log (status, id);

create table public.audit_log (
  id         bigint generated always as identity primary key,
  staff_id   uuid,
  action     text not null,
  entity     text,
  entity_id  text,
  data       jsonb,
  created_at timestamptz not null default now()
);

create table public.rate_limits (
  key          text not null,
  window_start timestamptz not null,
  count        integer not null default 0,
  primary key (key, window_start)
);

-- ---------------------------------------------------------------- append-only guards

create function public._forbid_change() returns trigger
language plpgsql as $$
begin
  raise exception 'KG:APPEND_ONLY' using detail = tg_table_name;
end $$;

create trigger stock_movements_append_only before update or delete on public.stock_movements
  for each row execute function public._forbid_change();
create trigger stock_movements_no_truncate before truncate on public.stock_movements
  for each statement execute function public._forbid_change();
create trigger audit_log_append_only before update or delete on public.audit_log
  for each row execute function public._forbid_change();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function public._forbid_change();

-- ---------------------------------------------------------------- row level security

alter table public.staff                enable row level security;
alter table public.products             enable row level security;
alter table public.roast_batches        enable row level security;
alter table public.stock_movements      enable row level security;
alter table public.customers            enable row level security;
alter table public.orders               enable row level security;
alter table public.order_items          enable row level security;
alter table public.access_tokens        enable row level security;
alter table public.settings             enable row level security;
alter table public.delivery_zones       enable row level security;
alter table public.delivery_zone_ranges enable row level security;
alter table public.notifications_log    enable row level security;
alter table public.audit_log            enable row level security;
alter table public.rate_limits          enable row level security;
