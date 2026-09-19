# Deploy GiftGavel V39

Upload/overwrite the full V39 package in the GiftGavel GitHub repo.

Render settings:

- Node 22
- Build Command: `npm install`
- Start Command: `npm start`
- Root Directory: blank

Then run `SUPABASE_SETUP.sql` and `SUPABASE_LICENSE_KEYS.sql`, configure the Render secrets listed in `PAID_LICENSE_SETUP.md`, and redeploy with **Clear build cache & deploy**.

V39 keeps the current private access-code screen, then uses individual GiftGavel accounts + paid account-bound licenses.

Read `PAID_LICENSE_SETUP.md` before turning Stripe live.
