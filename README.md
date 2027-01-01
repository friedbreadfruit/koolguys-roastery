# Kool Guys Coffee Roastery - technical core

One Supabase database, one web app: public shop, bean subscription, staff POS at `/pos`.
Stage 1 (shop, stock, POS) and Stage 2 (subscription) are built. The subscription is closed until `subscription_enabled` = `true`. Stage 3 (enquiry pages `/wholesale` and `/events`, leads list in `/pos`) is built.

**Private repo.** `docs/*.pdf` is ignored by git because the plan contains costs and margins.

## How it fits together

| Part | Where | What it does |
|---|---|---|
| Web pages | `src/` (Astro, static) on Cloudflare Workers (static assets) | Shop, cart, order page, subscription, enquiry pages, POS screens |
| Page text | `src/content/site.ts` | ALL text of the web pages |
| Message text | `supabase/functions/api/lib/content.ts` | Emails, Telegram, API error text |
| Public API | `supabase/functions/api/` (one Edge Function) | Validation, rate limit, then one database function |
| Database | `supabase/migrations/` | Tables, stock ledger, all money and stock rules |
| Tests | `tests/` | 87 database tests (one is a full backup and restore) + 3 browser tests |

Rules built into the database:
- Each stock change is ONE Postgres function. Stock cannot go below zero. `stock_movements`, `allowance_ledger` and `audit_log` are append-only.
- The browser never sends a price. `place_order` and `pos_sale` read prices from `products`.
- Row Level Security is on for every table. The public key reads active products, `shop_catalog()`, `subscription_catalog()` and `enquiry_catalog()` only.
- Customers have no password. Private links: `SITE_URL/order/<token>` (one order) and `SITE_URL/my/<token>` (subscription). Only the token hash is stored.

## Run and test on a computer

```bash
npm install
cp .env.example .env      # put in the Supabase URL and publishable key
npm run dev
```

```bash
npm test                  # needs a local Postgres where your user is a superuser
```

Browser test of the subscription. It uses a LOCAL copy (Postgres, PostgREST, Deno) and no live data. Run it before each deploy of the function: only this test checks the Telegram webhook secret and the pages.

```bash
KG_POSTGREST=/path/to/postgrest KG_DENO=/path/to/deno node tests/e2e/stage2.e2e.mjs
KG_POSTGREST=/path/to/postgrest KG_DENO=/path/to/deno node tests/e2e/stage3.e2e.mjs   # enquiry pages and leads
```

Browser test of the shop. It writes to the LIVE project. Use it only before launch, then run `supabase/prelaunch_reset.sql`:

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

Live address: https://koolguysroastery.com.my (domain at Exabytes, DNS at Cloudflare, free plan). The old address https://koolguys-roastery.ariffhelmy98.workers.dev stays on for links that were sent before.

1. Cloudflare > Workers & Pages > project `koolguys-roastery` is connected to this repo, branch `main`.
   Each push to `main` builds (`npm run build`) and deploys (`npx wrangler deploy`, config in `wrangler.jsonc`).
2. No build variables are needed: the public Supabase address and publishable key are defaults in `src/lib/client.ts`.
   Build variables `PUBLIC_SUPABASE_URL` / `PUBLIC_SUPABASE_KEY` override them.
3. Project > Domains: `workers.dev` must be on.
4. `site_url` in `/pos` > Settings must be the live address (it is in all customer links).

`public/_redirects` sends `/order/<token>` and `/my/<token>` to their pages.

## Email (Gmail for now)

1. In the Google account of the shop: turn on 2-Step Verification, then create an App password.
2. Supabase > Edge Functions > Secrets: `GMAIL_USER` (the Gmail address) and `GMAIL_APP_PASSWORD`.
3. `/pos` > Settings > `notify_email_enabled` = `true`.
4. Test: run this in the Supabase SQL editor. The shop mailbox gets one email in about 1 minute. Use a new `ref` for each test.

```sql
insert into notifications_log (event, recipient, channel, ref) values ('email_test', 'shop', 'email', 'test-2');
select status, error from notifications_log where event = 'email_test';
```

If you change the Google password, Google deletes the App password. Create a new one, save it in the secrets and test again.

Gmail limit: about 500 emails a day. To change provider (for example Resend): replace the body of `sendEmail()` in `supabase/functions/api/lib/adapters.ts`. Nothing else changes.

## Telegram (staff alerts and customer reminders)

1. In Telegram, talk to @BotFather: `/newbot`. Keep the token.
2. Supabase secret: `TELEGRAM_BOT_TOKEN`.
3. SQL Editor: `select public._call_api('telegram_setup');`. It connects the webhook (its secret is in Supabase Vault) and saves the bot name in `telegram_bot_username`.
4. Add the bot to the staff group and send `/id` in the group. The bot answers with the chat ID (a negative number). Supabase secret: `TELEGRAM_STAFF_CHAT_ID`.
5. `/pos` > Settings > `notify_telegram_enabled` = `true`.

Staff alerts: new order, new subscription, payment reference, booked claim, waitlist, low stock, daily summary at 09:00. They contain a number and a POS link, never a phone number or address.
Customers: the button "Get reminders on Telegram" on the private page opens the bot with a one-time code (valid 1 hour). `/stop` turns the messages off.

## Bean subscription

Before you open it:
1. Partners decide the Bad Habit price (`/pos` > Settings). The price of a plan = this price x bags x months, minus the discounts.
2. Partners decide the two terms marked `[TO CONFIRM]`: the refund of a 3-month plan, and a paid coffee difference that is not collected. They are in `src/content/site.ts`. A lawyer checks the terms.
3. Email works (the customer needs reminders and the private link).
4. `/pos` > Settings > `subscription_enabled` = `true`. The page `/subscribe`, the card on the shop page and the terms section appear at once.

How it works:
- `/subscribe` > private page `/my/<token>` with the payment step > staff press "Mark paid" in `/pos` > Subscriptions > the same link shows the bags.
- Month 1 starts at the payment. The next months start every `validity_days` days. The bags are valid to 23:59 on the last day.
- A booking takes stock from the same shelf as the shop. If the shelf is empty, subscribers cannot book: watch `/pos` > Overview.
- At the expiry, an open pickup is cancelled and its bags expire. A delivery that is paid, or that has a payment reference, stays open: we owe it.
- A plan always goes to the customer with that phone number. If the form had another email than the customer, that person does NOT get the page of the customer, unless staff say it is the same person.
- After a block, messages still go out, but without a link.
- A change of a plan or a setting applies to new plans only.
- "Bags we owe" is money for coffee that you must still supply. Do not spend it as profit.

## Enquiry pages (wholesale and events)

`/wholesale` and `/events` save the answers in the `leads` table, then open WhatsApp with the answers filled in.

- NO prices on these pages, in `enquiry_catalog()` or in `src/content/site.ts`. Staff send the wholesale plan and the event quotation on WhatsApp.
- One form = one lead (`type` wholesale or event, `source` web, `status` new). The statuses are: new, contacted, sampled, won, lost.
- Alerts for a new lead: Telegram staff group (type and `/pos/leads` link only) and an email to the shop mailbox (no phone number, no name of a person). The phone number is only in `/pos` > Leads.
- Limits: 5 enquiries for each internet address in one hour. After 3 enquiries from one phone number in 24 hours, more enquiries from that number are not saved (the customer still goes to WhatsApp).
- The event packages are in the table `event_packages`. The owner changes them in `/pos` > Settings.
- The first worker on a lead becomes its owner. Change the owner in the lead card.

## Connect the domain

Done on 1 January 2027 for `koolguysroastery.com.my` and `www`.

1. The domain uses the Cloudflare nameservers. `wrangler.jsonc` > `routes` connects it at each deploy.
2. `/pos` > Settings > `site_url` = `"https://koolguysroastery.com.my"`. All customer links use this one value.
3. Email DNS (SPF, DKIM, DMARC) is needed only when you move from Gmail to a provider that sends from the domain. The provider shows the exact records.

## Google Search (later: after the owner approves the site and the domain is connected)

Not done yet. Do it on the final domain, not on the `workers.dev` address.

1. Site: put the product names and prices in the page HTML (now the browser loads them), and add a description, a canonical link, sharing tags and product data to each public page.
2. Site: add `sitemap.xml` with the public pages only, and its address in `robots.txt`. Private pages (`/pos/`, `/order/`, `/my/`, `/cart/`) stay out of Google.
3. Google Search Console (free, shop Gmail account): add the domain, put the TXT record in Cloudflare DNS, submit the sitemap.
4. After 1 to 2 weeks: read the "Pages" report. It shows which pages Google did not index, and why. Correct them.
5. Google Business Profile for the roastery address in Kajang.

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
| Confirm a plan payment, sell a plan, waitlist | `/pos` > Subscriptions |
| Give bags to a subscriber | `/pos` > Claim: scan the QR code, or search by phone |
| Booked claims: ready, collected, shipped | `/pos` > Bookings |
| Bags that we owe, WhatsApp reminders | `/pos` > Overview |
| Reissue or block a subscriber link | `/pos` > Claim > customer > New customer link / Block link |
| Correct the email of a subscriber | `/pos` > Claim > customer > Change email (old links stop) |
| Plans, discounts | `/pos` > Settings > Subscription plans |
| Wholesale and event enquiries: status, owner, notes | `/pos` > Leads |
| Event packages (name, text, hide) | `/pos` > Settings > Event packages. No prices there |
| WhatsApp number of the enquiry pages | `/pos` > Settings > `enquiry_whatsapp` (digits, with 60 in front) |
| Earliest event date | `/pos` > Settings > `event_min_days` |
| DuitNow QR | Replace `public/duitnow-qr.png`, commit, push |
| New product | SQL: `insert into products (sku, name, type, size_g, price_sen, subscribable, sort) values (...)`. `subscribable` = `true`: subscribers can take it. Change it later in Settings > "In the subscription" |

An unpaid web order is cancelled after `unpaid_order_release_hours` and its stock is released. An order with a payment reference is NOT cancelled automatically: staff must confirm or cancel it.

## Scheduled jobs (pg_cron, UTC)

| Job | Time (Malaysia) | Action |
|---|---|---|
| `kg-release-unpaid` | each hour | cancel unpaid orders, release stock |
| `kg-release-unpaid-subs` | each hour | cancel unpaid plans, free the place |
| `kg-subscription-tick` | each hour (00:12 closes the day) | start new months, expire bags, end plans |
| `kg-expiry-reminders` | 09:05 | reminders at `reminder_days` before the expiry |
| `kg-dispatch` | each minute | send queued notifications |
| `kg-daily-summary` | 09:00 | Telegram summary |
| `kg-daily-export` | 02:30 | all tables to CSV, bucket `backups`, 14 days |
| `kg-housekeeping` | 03:15 | remove old rate-limit rows |

## Restore from the CSV export

1. Supabase > Storage > `backups` > choose a date > download all CSV files into one folder.
2. New project: run the files in `supabase/migrations/` and then `supabase/seed.sql` (see "Set up Supabase"). Do not deploy the function yet.
3. Make the staff logins with their OLD user IDs (they are in `staff.csv`). For each person:

```bash
curl -X POST "https://<new-ref>.supabase.co/auth/v1/admin/users" -H "apikey: $SERVICE_KEY" -H "Authorization: Bearer $SERVICE_KEY" -H "Content-Type: application/json" -d '{"id":"<user_id from staff.csv>","email":"...","password":"...","email_confirm":true}'
```

4. Import everything. It works completely or it changes nothing:

```bash
DATABASE_URL="<connection string from Supabase > Connect>" node scripts/restore.mjs path/to/folder
```

5. The jobs and all messages are now OFF. Set `api_url` in `/pos` > Settings to the new project, change the address and key in `src/lib/client.ts`, deploy the function, set the secrets. Check one customer page.
6. Start the jobs: `select cron.alter_job(jobid, active := true) from cron.job where jobname like 'kg-%';`. Then set `notify_email_enabled` and `notify_telegram_enabled` to `true`.

`npm test` makes a backup and restores it into an empty database. Step 3 was not tested on a real Supabase project.

The free plan has no automatic backup. This export is the only one. Download a copy each week.

## Extension points

| Later feature | What to change |
|---|---|
| Payment gateway | `supabase/functions/api/lib/payment.ts`: add a provider with the same interface; add a webhook action that calls a function like `pos_confirm_payment` |
| EasyParcel rates | Body of `getDeliveryFee()` in `lib/delivery.ts` |
| WhatsApp notifications | `sendWhatsapp()` in `lib/adapters.ts`, then `notify_whatsapp_enabled` |
| 6-month terms | `/pos` > Settings > `subscription_terms`: add `{"months": 6, "discount_pct": 4}`. No code change |
| A salesperson types in a wholesale lead | The same `leads` table: insert with `source` = `staff` (a new `pos_add_lead` function and a form in `/pos/leads`). `pos_update_lead` and the list already work for these rows |
| Green bean stock | `roast_batches.green_lot` exists; add a `green_lots` table and a ledger |

After every migration that adds a table or function, run `select public._lock_down();`. It removes the default access that Supabase gives to public roles.
