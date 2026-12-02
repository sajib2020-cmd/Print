# সজীব কম্পিউটার এন্ড টেলিকম | Sajib Computer & Telecom

QR upload for walk-in customers and an A4 print studio for the shop PC.

- `/upload`: customer page (phone)
- `/admin`: shopkeeper dashboard (PC), default PIN **1234**

React + Vite + TypeScript, Tailwind CSS, Lucide icons, Supabase (cloud) or browser-only demo mode.

---

## 1. Try it now (demo mode, no keys)

Install [Node.js](https://nodejs.org) 22 LTS or newer, then in this folder:

```bash
npm install
npm run dev
```

Open `http://localhost:5173/upload` in one tab and `http://localhost:5173/admin` in a second tab **of the same browser**.

Demo mode keeps the queue in LocalStorage and the photos in IndexedDB (photos are too large for LocalStorage).
**A phone cannot send to the PC in demo mode.** For that, set up Supabase below.

---

## 2. Create the Supabase project

1. Sign up at [supabase.com](https://supabase.com) and create a project. Choose a region near Bangladesh (Singapore or Mumbai).
2. Open **SQL Editor**, paste all of `supabase/schema.sql`, press **Run**.
   This creates the tables, security rules, the private `uploads` bucket and realtime updates.

## 3. Create the shopkeeper account

1. **Authentication → Users → Add user**. Enter your email and a strong password, and tick auto-confirm.
2. In the Authentication sign-in settings, turn **off** "Allow new users to sign up".

## 4. Register that account as admin

In **SQL Editor** (use your email):

```sql
insert into public.admins (user_id)
select id from auth.users where email = 'you@example.com';
```

It should report 1 row. Without this step the dashboard refuses the login.

## 5. Add your keys

Copy `.env.example` to `.env.local`:

```
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-or-publishable-key
VITE_ADMIN_PIN=choose-your-pin
```

Find both values under the project's API settings. **Never** use the `service_role` / secret key here.
Restart `npm run dev`. The yellow "DEMO MODE" bar disappears.

---

## 6. Deploy to Vercel

> **Plan note:** Vercel's free Hobby plan is for non-commercial personal use. A shop is commercial use,
> so use the Pro plan (paid), or another static host whose terms allow business use.
> Check the current terms at https://vercel.com/docs/limits/fair-use-guidelines

1. Put this folder in a **private** GitHub repository (`.env.local` is already ignored).
2. On Vercel: **Add New → Project**, import the repository. Framework preset: **Vite**
   (build command `npm run build`, output directory `dist`).
3. Under **Environment Variables** add the `VITE_...` values. Also set
   `VITE_PUBLIC_UPLOAD_URL=https://your-site.vercel.app/upload`.
4. Press **Deploy**. After changing any variable, redeploy.

Command-line alternative: `npx vercel --prod`.

On another static host: build with `npm run build`, publish `dist`, and send all paths to `index.html`.

## 7. Counter setup

1. On the shop PC open `https://your-site/admin`, enter the PIN, sign in once.
2. Click anywhere if the button says "Click to enable sound". Keep the tab open and the PC awake.
3. **Counter QR** → check the address → **Print poster** → laminate.
4. Scan the poster with your own phone (on mobile data) and send a test order.
5. Print it and **measure the card with a ruler: 85.6 × 54 mm**.
   In the print window use Paper **A4**, Scale **100%** (not "Fit to page"), Margins **None**,
   headers and footers **off**. Chrome or Edge is recommended.

---

## Daily use

1. A chime sounds; the order appears with its token.
2. Click it. Adjust brightness, contrast, sharpness, B&W, swap or re-crop if needed.
3. **Print**. Copies are already included as separate pages, so leave the dialog's copies at 1.
4. **Mark Done & Delete Files**.

PDF files are not placed on the A4 canvas: open them from the order and print from the browser's PDF viewer
(set copies and colour there).

---

## Privacy and security

ID cards are sensitive. How this app treats them:

- Files are in a **private** bucket. Customers can only add files; they cannot list or read any.
- Only the registered admin account can view or delete orders and files.
- "Mark Done" deletes the files, then the order. If deletion fails, the order stays so you can retry.
- Orders older than `VITE_RETENTION_HOURS` (default 24) are **deleted automatically** while the dashboard
  is open, printed or not. Abandoned uploads are removed after their day has passed.
- The PIN is only a **screen lock**; it is visible to anyone who inspects the website's code.
  The email and password are the real protection. Click **Sign out** on any PC that is not yours.
- The upload page is public, so someone with the link could send junk. The database allows at most
  900 orders a day and 15 MB per file, but there is no per-person rate limit or CAPTCHA, and files can be
  uploaded without creating an order. Watch storage usage in Supabase.
- Delete downloaded or printed-to-PDF copies on the PC yourself. The app cannot do that.

## Free-tier limits

Supabase Free (checked December 2026): 1 GB file storage, 5 GB egress, and the project is
**paused after 1 week of inactivity** (restore it from the Supabase dashboard). See https://supabase.com/pricing

---

## How cropping works

Features added: **Passport Size Photo** mode (40×50mm 4:5, auto face-crop + manual, auto/manual enhance incl. saturation, **AI background removal** `@imgly/background-removal`, studio backgrounds #2B7DE9/#FFFFFF/#7CC2F2/#D32F2F/custom, A4 passport grid 1-40 with 5-per-row), **multi-page paper** A4/A5/Legal with dynamic `@page`, **sequential serial tokens `#001`** via atomic Supabase `reset_tokens`, and **admin notice settings** (`shop_settings`). See `supabase/README.md`.

No OpenCV or jscanify download: `src/lib/imaging` does edge detection (gradient + Hough lines),
perspective correction and enhancement in the browser. The customer's compressed original
(max 1600 px wide, JPEG) is uploaded with the corner positions, so the shop PC can re-crop without loss
from an earlier crop.

Auto-detect works best with the card on a plain surface that contrasts with it, all corners visible,
without glare. Otherwise the customer drags the corners. A card photographed sideways may come out upside
down: tap **90°** twice.

## Project layout

```
src/pages/UploadPage.tsx     customer flow
src/pages/AdminPage.tsx      PIN, sign-in, queue, chime
src/admin/PrintStudio.tsx    A4 studio, sliders, print, delete
src/admin/Sheets.tsx         A4 layouts in millimetres
src/admin/QrPosterModal.tsx  counter poster
src/components/              corner editor, preview, camera/gallery
src/lib/imaging/             detect, warp, enhance, compress
src/lib/backend/             demo and Supabase back ends
src/index.css                Tailwind + @media print rules
supabase/schema.sql          database and storage security
```

## Troubleshooting

| Problem | Fix |
|---|---|
| Yellow demo bar on the live site | Environment variables missing; add them and redeploy |
| "Not registered as the shop admin" | Run step 4 with the exact email |
| Customer gets "Could not send" | Check that `schema.sql` ran without errors and the project is not paused |
| `/admin` shows 404 on the host | Route all paths to `index.html` (`vercel.json` does this on Vercel) |
| Cards print too small | Scale 100%, Margins None |
| No chime | Click the page once; check PC volume |
