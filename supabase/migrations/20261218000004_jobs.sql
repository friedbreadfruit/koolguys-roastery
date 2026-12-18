-- remote-only: needs pg_cron, pg_net, Supabase Vault and Storage. The local tests skip this file.
-- Scheduled jobs. pg_cron uses UTC. Malaysia = UTC+8.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- A random secret that only the database knows. pg_cron sends it to the API; the API asks
-- the database to check it. It is never in the code, in git or in a chat.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'cron_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      'cron_secret', 'Kool Guys: pg_cron to Edge Function');
  end if;
end $$;

create or replace function public.verify_cron_secret(p_secret text) returns boolean
language sql stable security definer set search_path = public as $$
  select length(coalesce(p_secret, '')) >= 32 and exists (
    select 1 from vault.decrypted_secrets where name = 'cron_secret' and decrypted_secret = p_secret)
$$;

-- settings.api_url = https://<project-ref>.supabase.co/functions/v1/api
create or replace function public._call_api(p_job text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_url    text := public._setting('api_url') #>> '{}';
  v_secret text;
begin
  if v_url is null then return; end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cron_secret';
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := jsonb_build_object('action', 'job', 'job', p_job),
    timeout_milliseconds := 30000);
end $$;

create or replace function public._dispatch_if_queued() returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.notifications_log
             where status = 'queued' or (status = 'sending' and claimed_at < now() - interval '10 minutes')) then
    perform public._call_api('dispatch');
  end if;
end $$;

create or replace function public._housekeeping() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.cleanup_rate_limits();
  delete from cron.job_run_details where end_time < now() - interval '7 days';
end $$;

insert into storage.buckets (id, name, public) values ('backups', 'backups', false)
on conflict (id) do nothing;

select cron.schedule('kg-release-unpaid', '7 * * * *',  $$select public.release_unpaid_orders()$$);
select cron.schedule('kg-dispatch',       '* * * * *',  $$select public._dispatch_if_queued()$$);
select cron.schedule('kg-daily-summary',  '0 1 * * *',  $$select public.enqueue_daily_summary()$$);   -- 09:00 MYT
select cron.schedule('kg-daily-export',   '30 18 * * *', $$select public._call_api('export')$$);      -- 02:30 MYT
select cron.schedule('kg-housekeeping',   '15 19 * * *', $$select public._housekeeping()$$);          -- 03:15 MYT

select public._lock_down();
