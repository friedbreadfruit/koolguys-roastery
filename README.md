# Kool Guys Coffee Roastery - technical core

One Supabase database, one web app: public shop + staff POS at `/pos`.
Stage 1 (shop, stock, POS) is built. Stage 2 (subscription) and Stage 3 (enquiry pages) are not built yet.

**Private repo.** `docs/*.pdf` is ignored by git because the plan contains costs and margins.

## How it fits together

| Part | Where | What it does |
|---|---|---|
| Web pages | `src/` (Astro, static) on Cloudflare Workers (static assets) | Shop, cart, order page, POS screens |
| Page text | `src/content/site.ts` | ALL text of the web pages |
| Message text | `supabase/functions/api/lib/content.ts` | Emails, Telegram, API error text |
| Public API | `supabase/functions/api/` (one Edge Function) | Validation, rate limit, then one database function |
| Database | `supabase/migrations/` | Tables, stock ledger, all money and stock rules |
| Tests | `tests/` | 25 database tests + 1 browser test |

Rules built into the database:
- Each stock change is ONE Postgres function. Stock cannot go below zero. `stock_movements` and `audit_log` are append-only.
- The browser never sends a price. `place_order` and `pos_sale` read prices from `products`.
- Row Level Security is on for every table. The public key reads active products and `shop_catalog()` only.
- Customers have no password. A private link `SITE_URL/order/<token>`; only the token hash is stored.

## Run and test on a computer

```bash
npm install
cp .env.example .env      # put in the Supabase URL and publishable key
npm run dev
```

```bash
npm test                  # needs a local Postgres where your user is a superuser
```

Browser test. It writes to the LIVE project. Use it only before launch, then run `supabase/prelaunch_reset.sql`:

```bash
npm run build && E2E_EMAIL=owner@example.com E2E_PASSWORD=... node tests/e2e/stage1.e2e.mjs
```

## Set up Supabase (new project)

1. Create a project (Singapore). Run the files in `supabase/migrations/` in order (SQL Editor or `supabase db push`).
2. Run `supabase/seed.sql`. Change `api_url` in the `settings` table to `https://<project-ref>.supabase.co/functions/v1/api`.
3. Deploy the function: `supabase functions deploy api --no-verify-jwt`.
4. Authentication > Sign In / Providers: turn OFF "Allow new users to sign up".

### Staff accounts

1. Supabase > Authentication > Users > Add user (email + password, "Auto confirm").
2. SQL Editor (role is `owner` or `partner`; only the owner can open Settings):

```sql
insert into public.staff (user_id, name, role)
select id, 'Name', 'partner' from auth.users where email = 'person@example.com';
```

To remove access: `update public.staff set active = false where ...`.

## Cloudflare hosting (Workers, static assets)

Live address: https://koolguys-roastery.ariffhelmy98.workers.dev (free plan).

1. Cloudflare > Workers & Pages > project `koolguys-roastery` is connected to this repo, branch `main`.
   Each push to `main` builds (`npm run build`) and deploys (`npx wrangler deploy`, config in `wrangler.jsonc`).
2. No build variables are needed: the public Supabase address and publishable key are defaults in `src/lib/client.ts`.
   Build variables `PUBLIC_SUPABASE_URL` / `PUBLIC_SUPABASE_KEY` override them.
3. Project > Domains: `workers.dev` must be on.
4. `site_url` in `/pos` > Settings must be the live address (it is in all customer links).

`public/_redirects` sends `/order/<token>` to the order page.

## Email (Gmail for now)

1. In the Google account of the shop: turn on 2-Step Verification, then create an App password.
2. Supabase > Edge Functions > Secrets: `GMAIL_USER` (the Gmail address) and `GMAIL_APP_PASSWORD`.
3. `/pos` > Settings > `notify_email_enabled` = `true`.

Gmail limit: about 500 emails a day. To change provider (for example Resend): replace the body of `sendEmail()` in `supabase/functions/api/lib/adapters.ts`. Nothing else changes.

## Telegram staff alerts

1. In Telegram, talk to @BotFather: `/newbot`. Keep the token.
2. Add the bot to the staff group. Send a message in the group. Open `https://api.telegram.org/bot<TOKEN>/getUpdates` and read `chat.id` (a negative number).
3. Supabase secrets: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_STAFF_CHAT_ID`.
4. `/pos` > Settings > `notify_telegram_enabled` = `true`.

Alerts: new web order, payment reference submitted, low stock, daily summary at 09:00. They contain the order number and a POS link, never a phone number or address.

## Connect the domain

1. Cloudflare > the Worker > Domains > Add Domain > `koolguysroastery.my`. The domain must use Cloudflare DNS (move the nameservers to Cloudflare first).
2. `/pos` > Settings > `site_url` = `"https://koolguysroastery.my"`. All customer links use this one value.
3. Email DNS (SPF, DKIM, DMARC) is needed only when you move from Gmail to a provider that sends from the domain. The provider shows the exact records.

## Daily work

| Task | Where |
|---|---|
| Add stock | `/pos` > Stock > Add a roast batch |
| Correct stock | `/pos` > Stock > Adjust (a reason is required) |
| Confirm a payment | `/pos` > Orders > Mark paid (check the bank first) |
| Walk-in sale | `/pos` > Walk-in sale |
| Change a price / hide a product | `/pos` > Settings > Products. Empty price = "Coming soon" |
| Delivery fees | `/pos` > Settings > Delivery fees. Empty = no delivery to that zone |
| Business rules | `/pos` > Settings > Business rules. No redeploy |
| Reissue a customer link | `/pos` > Orders > New customer link (the old link stops) |
| DuitNow QR | Replace `public/duitnow-qr.png`, commit, push |
| New product | SQL: `insert into products (sku, name, type, size_g, price_sen, sort) values (...)` |

An unpaid web order is cancelled after `unpaid_order_release_hours` and its stock is released. An order with a payment reference is NOT cancelled automatically: staff must confirm or cancel it.

## Scheduled jobs (pg_cron, UTC)

| Job | Time (Malaysia) | Action |
|---|---|---|
| `kg-release-unpaid` | each hour | cancel unpaid orders, release stock |
| `kg-dispatch` | each minute | send queued notifications |
| `kg-daily-summary` | 09:00 | Telegram summary |
| `kg-daily-export` | 02:30 | all tables to CSV, bucket `backups`, 14 days |
| `kg-housekeeping` | 03:15 | remove old rate-limit rows |

## Restore from the CSV export

1. Supabase > Storage > `backups` > choose a date > download the CSV files.
2. New project: run the migrations (not the seed).
3. Table Editor > Import data from CSV, in this order: `products`, `staff` (create the auth users first), `settings`, `delivery_zones`, `delivery_zone_ranges`, `customers`, `orders`, `order_items`, `roast_batches`, `stock_movements`, `access_tokens`, `audit_log`, `notifications_log`.
4. `select setval('order_no_seq', (select max(order_no) from orders));`

The free plan has no automatic backup. This export is the only one. Download a copy each week.

## Extension points

| Later feature | What to change |
|---|---|
| Payment gateway | `supabase/functions/api/lib/payment.ts`: add a provider with the same interface; add a webhook action that calls a function like `pos_confirm_payment` |
| EasyParcel rates | Body of `getDeliveryFee()` in `lib/delivery.ts` |
| WhatsApp notifications | `sendWhatsapp()` in `lib/adapters.ts`, then `notify_whatsapp_enabled` |
| Subscription (Stage 2) | New migration: `plans`, `subscriptions`, `allowance_grants`, `allowance_ledger`, `claims`. Reason `claim` exists in the stock ledger. Run `select _lock_down();` at the end |
| 6-month terms | Stage 2 design: a term is N monthly grants; allow `term_months = 6` |
| Green bean stock | `roast_batches.green_lot` exists; add a `green_lots` table and a ledger |

After every migration that adds a table or function, run `select public._lock_down();`. It removes the default access that Supabase gives to public roles.
