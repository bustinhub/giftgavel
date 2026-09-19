# GiftGavel V39 deployment checklist

Do these in order.

## 1. Upload V39

Overwrite the GiftGavel GitHub repo with the full V39 package.

Render:

- Runtime: Node 22
- Build Command: `npm install`
- Start Command: `npm start`
- Root Directory: blank

## 2. Supabase

In Supabase SQL Editor run:

1. `SUPABASE_SETUP.sql`
2. `SUPABASE_LICENSE_KEYS.sql`

## 3. Render secrets

Add:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `SESSION_SECRET` = long random secret
- `ACCESS_CODE` = your current private access code
- `LICENSE_KEY_PEPPER` = different long random secret
- `LICENSE_ENFORCEMENT=true`
- `ADMIN_PANEL_KEY` = long private owner password
- `PUBLIC_BASE_URL` = your public site URL (example `https://giftgavel.onrender.com`)

Optional while you are testing:

- `LICENSE_BYPASS_USERS=syphonzs`

## 4. Test manual licensing first

Redeploy, then:

1. Open `/admin`.
2. Enter `ADMIN_PANEL_KEY`.
3. Generate one Standard / 1-seat key.
4. Sign into a normal GiftGavel account without a license.
5. Confirm it lands on `/license`.
6. Redeem the key.
7. Confirm Auction, Roulette and both overlays now work.
8. In `/admin`, reset/revoke it and confirm access is blocked.

## 5. Connect Stripe

Create a one-time GiftGavel product + Price in Stripe.

Set on Render:

- `STRIPE_SECRET_KEY`
- `STRIPE_PRICE_ID`
- `STRIPE_WEBHOOK_SECRET`
- `GIFTGAVEL_PRICE_LABEL` (example `$29.99 LIFETIME`)
- `GIFTGAVEL_LICENSE_PLAN=standard`

Add Stripe webhook:

`https://YOUR-SITE/api/stripe/webhook`

Events:

- `checkout.session.completed`
- `charge.refunded`
- `charge.dispute.created`

Redeploy once more. The **BUY GIFTGAVEL** button appears automatically only when all required Stripe variables are present.

## 6. Test Stripe in test mode

Use Stripe test mode first. Create a throwaway GiftGavel account, purchase through Checkout, and verify the account is automatically activated after Stripe redirects back.

Do not switch Stripe to live mode until the test purchase, refund, admin revoke/reset, Auction Board, Roulette Board and both LIVE Studio source links have all been tested.

## V39 owner/security settings

Set `ADMIN_USERS` to the comma-separated GiftGavel usernames allowed to even see `/admin`. These users still need `ADMIN_PANEL_KEY`. Existing `LICENSE_BYPASS_USERS` is used as the fallback owner list if `ADMIN_USERS` is omitted, but setting `ADMIN_USERS` explicitly is clearer.

V39 changed the signed session format as a security upgrade. Existing browser sessions may be asked to sign in once after the deploy.

From `/profile`, **ROTATE LIVE STUDIO LINKS** invalidates both old Auction and Roulette browser-source URLs and disconnects old overlay sockets. Use it if a source URL is ever exposed.
