-- Kool Guys - access rules.
-- Supabase gives anon and authenticated full default privileges in schema public.
-- This file takes everything away, then gives back only what each role needs.
-- Run it again (it is safe) after every migration that adds tables or functions.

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

  -- public (anon key): active products and the catalogue. Nothing else.
  grant select on public.products to anon;
  grant execute on function public.shop_catalog() to anon, authenticated;

  -- staff (authenticated + a row in staff): read through RLS, write through pos_* functions only.
  grant select on public.products, public.roast_batches, public.stock_movements, public.customers,
                  public.orders, public.order_items, public.settings, public.delivery_zones,
                  public.delivery_zone_ranges, public.notifications_log, public.audit_log, public.staff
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

-- ---------------------------------------------------------------- policies

create policy products_public_read on public.products
  for select to anon, authenticated using (active or public.is_staff());

create policy staff_read on public.staff                for select to authenticated using (public.is_staff());
create policy staff_read on public.roast_batches        for select to authenticated using (public.is_staff());
create policy staff_read on public.stock_movements      for select to authenticated using (public.is_staff());
create policy staff_read on public.customers            for select to authenticated using (public.is_staff());
create policy staff_read on public.orders               for select to authenticated using (public.is_staff());
create policy staff_read on public.order_items          for select to authenticated using (public.is_staff());
create policy staff_read on public.settings             for select to authenticated using (public.is_staff());
create policy staff_read on public.delivery_zones       for select to authenticated using (public.is_staff());
create policy staff_read on public.delivery_zone_ranges for select to authenticated using (public.is_staff());
create policy staff_read on public.notifications_log    for select to authenticated using (public.is_staff());
create policy staff_read on public.audit_log            for select to authenticated using (public.is_staff());
-- access_tokens and rate_limits: no policy. Only the server can read them.
