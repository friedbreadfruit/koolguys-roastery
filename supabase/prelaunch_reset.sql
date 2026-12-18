-- DANGER. Deletes ALL orders, customers, stock rows, logs. Keeps products, settings, staff.
-- Use ONE time, after testing and BEFORE the launch. Never after the first real order:
-- the stock ledger and the audit log are append-only records and this is the only way around them.
-- Run in Supabase > SQL Editor.
begin;
alter table public.stock_movements disable trigger user;
alter table public.audit_log disable trigger user;
truncate public.order_items, public.access_tokens, public.orders, public.customers,
         public.roast_batches, public.stock_movements, public.notifications_log,
         public.audit_log, public.rate_limits restart identity cascade;
alter sequence public.order_no_seq restart with 1001;
alter table public.stock_movements enable trigger user;
alter table public.audit_log enable trigger user;
commit;
