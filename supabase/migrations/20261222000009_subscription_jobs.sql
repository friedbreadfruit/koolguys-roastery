-- remote-only: scheduled jobs and the webhook secret of Stage 2. pg_cron uses UTC. Malaysia = UTC+8.

do $$ begin
  if not exists (select 1 from vault.secrets where name = 'telegram_webhook_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
      'telegram_webhook_secret', 'Kool Guys: Telegram to Edge Function');
  end if;
end $$;

-- Server only. The Edge Function gives this value to Telegram and checks it on each webhook call.
create or replace function public.telegram_webhook_secret() returns text
language sql stable security definer set search_path = public as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'telegram_webhook_secret'
$$;

select cron.schedule('kg-release-unpaid-subs', '9 * * * *',  $$select public.release_unpaid_subscriptions()$$);
select cron.schedule('kg-subscription-tick',   '12 * * * *', $$select public.subscription_tick()$$);        -- 00:12 MYT closes yesterday
select cron.schedule('kg-expiry-reminders',    '5 1 * * *',  $$select public.send_expiry_reminders()$$);    -- 09:05 MYT

select public._lock_down();
