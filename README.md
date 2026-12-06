# FrankMarket

Online shopping and business ordering platform. React + JavaScript + Supabase, mobile-first.

## Run it

```bash
npm install
cp .env.example .env     # then add your Supabase URL and anon key
npm run dev              # http://localhost:5173
```

## Set up Supabase

1. Create a project at https://supabase.com.
2. Open **SQL Editor** and run `supabase/setup_all.sql` once (it is `0001_init.sql` + `0002_backend.sql`).
3. Put the project URL and anon key in `.env` (locally) or in your host's environment variables (Vercel/Netlify): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`. Optional: `VITE_PLATFORM_WHATSAPP`.
4. Never use the `service_role` key in this app.
5. To become admin, sign up in the app, then run `supabase/make_admin.sql` (with your email) in the SQL Editor.

## Security model

- Row Level Security on every table. Customers see only their own cart, orders and profile; sellers see only their own products and orders; admin access is by `profiles.role = 'admin'`, which no signed-in user can set for themselves (database trigger).
- Orders are created and changed only by database functions (`place_order`, `update_order_status`, `cancel_my_order`, `set_order_payment`). Prices and totals are always read from the database, never from the browser.
- Product images live in the `product-images` bucket; sellers can only write inside a folder named after their own user id (5 MB, JPEG/PNG/WebP).
- The database was tested with an automated attack-and-behaviour suite (about 110 checks).

## What is not built yet

- Online card payments (payments are recorded manually by the seller; plan upgrades are approved by an admin after bank transfer).
- Email notifications to sellers for new orders (sellers see orders in the dashboard and customers send them on WhatsApp).

## Structure

```
src/
  components/layout/   Header, Footer, MainLayout
  pages/               one file per screen
  lib/                 config + Supabase client
  styles/              global.css
supabase/migrations/   database schema, security rules, seed data
```

## Build stages

| Stage | Content | Status |
|---|---|---|
| 1 | Project structure, homepage | done |
| 2 | Registration, login, roles, profiles, route protection | done |
| 3 | Seller dashboard, product upload with photos | done |
| 4 | Product browsing, categories, search | done |
| 5-6 | Cart, checkout, order creation | done |
| 7 | WhatsApp ordering | done |
| 8 | Order management (customer + seller) | done |
| 9 | Admin dashboard | done |
| 10 | Subscription plans, limits, upgrade requests | done (manual payment) |
| next | Deploy online, real-device testing, email notifications, card payments | |
