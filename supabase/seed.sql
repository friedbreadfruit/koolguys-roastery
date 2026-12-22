-- Kool Guys - seed data. Safe to run again: it never overwrites a value that exists.
-- A null price shows "Coming soon" and cannot be ordered.

insert into public.products (sku, name, type, size_g, price_sen, subscribable, sort, details) values
  ('BH-200',   'Bad Habit Blend',                              'beans', 200, null, true,  10, '{}'),
  ('ETH-LAL',  'Ethiopia Lalesa Anaerobic',                    'beans', 200, 6500, true,  20, '{}'),
  ('GUA-AGU',  'Guatemala Los Aguacatones',                    'beans', 200, 7500, true,  30, '{}'),
  ('COL-PB',   'Colombia Granja El Paraiso Pink Bourbon',      'beans', 200, 7500, true,  40, '{}'),
  ('BRA-PG',   'Brazil Pedro Gabarra Anaerobic Natural',       'beans', 200, 6500, true,  50, '{}'),
  ('DRIP-5',   'Drip Box (5 pcs)',                             'drip',  null, null, false, 60, '{}'),
  ('DRIP-10',  'Drip Box (10 pcs)',                            'drip',  null, null, false, 70, '{}')
on conflict (sku) do nothing;

insert into public.settings (key, value, description) values
  ('site_url',                         '"https://koolguys-roastery.ariffhelmy98.workers.dev"', 'Base of all links sent to customers. Change this one value when the domain is live.'),
  ('api_url',                          '"https://svandmhmbvdibpxaxtrj.supabase.co/functions/v1/api"', 'Edge Function address. pg_cron calls it. Change it if the project moves.'),
  ('shop_email',                       '"koolguyscoffeeroastery@gmail.com"',    'New-order emails go here.'),
  ('shop_phone',                       'null',                                  'Phone / WhatsApp in +60 format.'),
  ('unpaid_order_release_hours',       '24',                                    'An unpaid web order is cancelled after this time and its stock is released.'),
  ('low_stock_bags',                   '5',                                     'Staff alert at or below this number of bags.'),
  ('max_bags_per_order',               '12',                                    'Largest web or POS order, all items together.'),
  ('max_open_unpaid_orders_per_phone', '2',                                     'Stops one person from holding all stock without payment.'),
  ('grind_options',                    '["Whole bean", "Filter", "Espresso"]',  'Grind choices for beans.'),
  ('duitnow_qr_url',                   '"/duitnow-qr.png"',                     'DuitNow QR image shown on the payment page. Empty text = no QR, show the account only.'),
  ('duitnow_account_name',             '"Kool Guys Coffee Industries"',         'Account name (and bank, account number) shown on the payment page.'),
  ('notify_email_enabled',             'false',                                 'Email channel on/off.'),
  ('notify_telegram_enabled',          'false',                                 'Telegram staff alerts on/off.'),
  ('notify_whatsapp_enabled',          'false',                                 'Not built yet. Keep off.'),
  -- Stage 2 (subscription). Not used by Stage 1.
  ('validity_days',                    '30',                                    'Subscription: days that a monthly grant is valid.'),
  ('carry_over',                       '"none"',                                'Subscription: unclaimed bags do not carry over.'),
  ('reminder_days',                    '[7, 2]',                                'Subscription: reminders before expiry.'),
  ('claim_lead_hours',                 '24',                                    'Subscription: earliest booking time.'),
  ('max_active_subscribers',           '30',                                    'Subscription: cap at launch.'),
  ('included_price_cap_sen',           '7000',                                  'Subscription: a dearer coffee = pay the difference.'),
  ('event_lead_days',                  '7',                                     'Events: earliest event date.')
on conflict (key) do nothing;

-- Delivery fees: null = delivery is not offered yet. Set them in /pos > Settings.
insert into public.delivery_zones (code, name, fee_sen, sort) values
  ('KV',   'Klang Valley',          null, 1),
  ('PEN',  'Rest of Peninsular',    null, 2),
  ('EAST', 'Sabah / Sarawak / Labuan', null, 3)
on conflict (code) do nothing;

insert into public.delivery_zone_ranges (zone_code, postcode_from, postcode_to)
select v.zone_code, v.pc_from, v.pc_to
from (values
  ('KV',   40000, 48999),   -- Selangor
  ('KV',   50000, 60999),   -- Kuala Lumpur
  ('KV',   62000, 62999),   -- Putrajaya
  ('KV',   63000, 68999),   -- Selangor (Cyberjaya, Ampang, Batu Caves ...)
  ('PEN',   1000, 86999),   -- all of Peninsular; the narrower KV ranges win
  ('EAST', 87000, 91999),   -- Labuan, Sabah
  ('EAST', 93000, 98999)    -- Sarawak
) as v(zone_code, pc_from, pc_to)
where not exists (select 1 from public.delivery_zone_ranges);
