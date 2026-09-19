# Save / move GiftGavel data

GiftGavel uses Supabase for durable cloud persistence. Render's local filesystem is temporary, so production should always have Supabase enabled.

## Supabase

1. Create/open the Supabase project.
2. Run `SUPABASE_SETUP.sql`.
3. Run `SUPABASE_LICENSE_KEYS.sql`.
4. In Render add `SUPABASE_URL` and the private `SUPABASE_SERVICE_ROLE_KEY`.
5. Also set `SESSION_SECRET`, `ACCESS_CODE`, `LICENSE_KEY_PEPPER`, and the licensing variables from `PAID_LICENSE_SETUP.md`.
6. Redeploy.

When the server prints `Supabase persistence: ON`, account settings/history are being mirrored to Supabase. License keys, activations and payments use dedicated Supabase tables.

## Account export

While signed in, open `/api/account-export` to download that account's GiftGavel data. V39 removes `passwordHash` and `passwordSalt` from the export.

Keep exports private because they can still contain TikTok history, settings and account metadata.

Never put the Supabase service-role key, Stripe secret key, session secret, admin key, or license pepper in GitHub/browser JavaScript.
