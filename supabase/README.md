# Supabase backend — Sajib Computer & Telecom

This app (React + Vite, **not** Next.js) uses Supabase as its entire backend:
PostgreSQL + Row Level Security, Supabase Storage (private `uploads` bucket),
Supabase Auth (shopkeeper), and Realtime (`postgres_changes`) with a **4-second
polling fallback**. There is no separate server; `src/lib/backend/supabase.ts`
talks to Supabase directly with the **anon/publishable key**.

---

## 1. Create / pick a Supabase project

- supabase.com → New project. Region near Bangladesh (**Singapore / Mumbai**).
- Project must be on a tier whose Terms allow commercial use.
- Keep the project **not paused** (Free pauses after 1 week idle).

## 2. Apply the schema (idempotent)

Project → **SQL Editor** → paste **all** of `supabase/schema.sql` → **Run**.
Safe to re-run. It creates/updates:

**Tables**
- `public.admins (user_id uuid pk references auth.users on delete cascade)`
- `public.orders (id uuid pk, token integer not null, created_at timestamptz default now(),
  customer_name text default '', phone_last4 text default '', job_type text check (in
  ('id_card','document','passport_photo')), paper_size text default 'A4' check (in ('A4','A5','Legal')),
  copies integer check (1..50), color_mode text check (in ('color','bw')), pages jsonb not null)`
- `public.token_counters (day text pk, last_token integer not null)` — `day='all'` for a
  strict global sequence, or `'YYYY-MM-DD'` (Asia/Dhaka) when `daily_token_reset` is on.
- `public.shop_settings (id boolean pk default true check(id), notice text default '',
  notice_active boolean default false, daily_token_reset boolean default false)` — single row `id=true`.

**Functions (RPC)** — all `security definer`, `set search_path = ''`
- `public.is_shop_admin() returns boolean`
- `public.safe_num(text,numeric)`, `public.sanitize_edit(jsonb)` — clamp/whitelist customer crop JSONB
- `public.create_order(uuid,text,text,text,integer,text,jsonb,text default 'A4') returns integer`
  (anon + authenticated; validates job_type/color/paper/copies/pages; verifies each file exists in
  Storage; **atomic sequential token** starting at `1` → `#001`,`#002`,…; idempotent retry;
  sanitised `role/mime/name/edit`; `passport_photo` + `paper_size`; `png/jpg/pdf`; 900 orders/day cap)
- `public.update_order_pages(uuid,jsonb)` (admin only; only `edit` may change; `path` preserved; PDF→null)
- `public.update_paper_size(uuid,text)` (admin only)
- `public.reset_tokens(boolean default false)` (admin only; `true`=clear today's key, `false`=clear all → `#001`)
- `public.update_paper_size`, `public.reset_tokens` …

**Storage** — private bucket `uploads`, 15 MB/file, `image/jpeg`,`image/png`,`application/pdf`.
- `customers upload` (INSERT to anon+authenticated): `name ~ '^YYYY-MM-DD/<uuid>/<n>-(front|back|page).(jpg|png|pdf)$'`; no list/read/overwrite/delete.
- `admin reads files` / `admin reads orders` … only `is_shop_admin()`.
- `admin deletes files`, `admin deletes orders`, `admin updates orders`, `admin updates settings`.
- `public reads settings` (notice public; no secrets in `shop_settings`).

**Realtime** — `orders` + `shop_settings` added to `supabase_realtime`.

## 3. Create the shopkeeper account

- Authentication → **Users → Add user** (email + strong password, **auto-confirm**).
- Authentication → **Sign-ups: disable** new user signups.
- Run once (your email):
```sql
insert into public.admins (user_id)
select id from auth.users where email = 'you@example.com';
```
- Confirm `select public.is_shop_admin();` returns `true` while signed in.

## 4. `.env.local` (Vite names — NOT `NEXT_PUBLIC_*`)

```
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR-ANON-OR-PUBLISHABLE-KEY
VITE_ADMIN_PIN=1234                 # screen-lock only, NOT real security
VITE_PUBLIC_UPLOAD_URL=https://your-site/upload
VITE_RETENTION_HOURS=24
VITE_SHOP_PHONE=
```
- `VITE_SUPABASE_URL` = Project Settings → **API → Project URL**.
- `VITE_SUPABASE_ANON_KEY` = **anon / publishable key**. **Never** the `service_role`/secret key in the browser.
- `CLOUD_ENABLED` is true when both Supabase values are non-empty; otherwise the app runs in browser-only **Demo** mode.
- Restart `npm run dev`. For `npm install`, `@imgly/background-removal` downloads its model at runtime in the browser.

## 5. Realtime checklist

- Database → **Realtime** on; `orders` + `shop_settings` in publication `supabase_realtime`.
- `/admin` uses `subscribe` (`postgres_changes`, `event:*`) **+ `setInterval(...,4000)` polling fallback**,
  re-fetch on `online` + `visibilitychange`, idempotent `create_order`, and "Mark Done" deletes files **then** the order.
- Customer `/upload` re-reads `shop_settings` + subscribes to it for the live notice.

---

## Feature map

- **Mobile→PC + realtime** (#1): `submit` uploads to Storage then `create_order`; admin `subscribe` + 4s poll. Mobile compress `maxWidth 1600`, JPEG `0.85` (+PNG for transparent passport), explicit storage-error surfacing; `path` saved; admin `getFile`. Stored `path`, not reliance on `localStorage`. **localStorage/demo is only used when Supabase keys are absent.**
- **Passport size photo** (#2): `job_type='passport_photo'`, 40×50mm 4:5 auto-crop (centered headroom; manual drag/zoom corner editor), auto + manual enhance (Brightness/Contrast/**Saturation**/Sharpness + B&W), **AI background removal** (`@imgly/background-removal`, canvas fallback) + solid backgrounds **#2B7DE9 / #FFFFFF / #7CC2F2 / #D32F2F / custom**, `edit.background` persisted (sanitised server-side), **A4 passport grid 1–40, presets 4/5/8/10/15/20, 5-per-row, cut borders, gap**.
- **Paper sizes** (#3): `paper_size` `A4 (210×297) / A5 (148×210) / Legal (216×356)`, customer + admin, dynamic `@page { size: Wmm Hmm }`, `.sheet` sized in mm, `update_paper_size`.
- **Sequential serial token `#001`** (#4): atomic `token_counters` + advisory lock, `1,2,3…`, `formatToken`, **daily reset flag** + **`reset_tokens`** admin button.
- **Admin notice** (#5): `shop_settings.notice` + `notice_active`, admin **Settings** panel, shown under customer header, realtime.
- **Setup** (#6): above + `.env.example`.
