# GiftGavel V39 licensing

GiftGavel now enforces a paid license after account sign-in.

## Customer flow

1. Customer enters the existing private access code.
2. Customer creates/signs into their GiftGavel account.
3. If the account has no active license, GiftGavel sends them to `/license`.
4. They can either:
   - redeem a manual `GG-...` key, or
   - click **BUY GIFTGAVEL** and pay through Stripe Checkout.
5. The license is attached to the account ID, not the browser/device.
6. Future logins go straight to the dashboard while the license is active.

Roulette no longer uses the old `syphonisdabest` code. An active GiftGavel license unlocks Auction + Roulette + overlays.

## Security design

- Plaintext license keys are never stored in Supabase.
- The server stores an HMAC-SHA256 hash using `LICENSE_KEY_PEPPER`.
- One-seat keys can only have one active account activation.
- Dashboard routes, Socket.IO controls, Auction overlays and Roulette overlays all verify licensing server-side.
- Active browser/overlay sockets are rechecked every 5 minutes so revocation/refunds take effect without waiting for another login.
- Stripe webhook signatures are verified against the raw request body.
- Full Stripe refunds and disputes automatically revoke the matching paid license.

## Manual keys

Set `ADMIN_PANEL_KEY` in Render, then open:

`https://YOUR-SITE/admin`

The owner panel can:

- generate a key
- view active licenses
- reset a key's account activation
- revoke or re-enable a key

The generated plaintext key is shown only when it is created. Supabase stores only the hash/prefix.

CLI generation also still works:

`npm run license:create -- --plan=standard --seats=1`

Optional 30-day key:

`npm run license:create -- --plan=monthly --seats=1 --days=30`

## Stripe paid checkout

V39 uses Stripe-hosted Checkout for a one-time license purchase.

Create a one-time Price in Stripe, then set these Render variables:

- `STRIPE_SECRET_KEY`
- `STRIPE_PRICE_ID`
- `STRIPE_WEBHOOK_SECRET`
- `GIFTGAVEL_PRICE_LABEL` (example: `$29.99 LIFETIME`)
- `GIFTGAVEL_LICENSE_PLAN=standard`
- `PUBLIC_BASE_URL=https://YOUR-SITE`

Create a Stripe webhook endpoint pointing to:

`https://YOUR-SITE/api/stripe/webhook`

Subscribe it to:

- `checkout.session.completed`
- `charge.refunded`
- `charge.dispute.created`

The Checkout session includes the signed-in GiftGavel account ID. After payment, the webhook creates a unique license and attaches it to that account automatically.

## Required Render variables

- `ACCESS_CODE` — keep your existing private beta code
- `SESSION_SECRET` — long random secret
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `LICENSE_KEY_PEPPER` — long random secret; **never change this after keys are issued**
- `LICENSE_ENFORCEMENT=true`
- `ADMIN_PANEL_KEY` — separate long owner/admin password

Optional owner bypass while testing:

- `LICENSE_BYPASS_USERS=syphonzs`

Use a comma-separated list for more than one owner account. Remove the bypass whenever you want the owner account to require a normal license too.

## Supabase

Run both SQL files:

1. `SUPABASE_SETUP.sql`
2. `SUPABASE_LICENSE_KEYS.sql`

The V39 license SQL is migration-safe for the V36 tables and adds Stripe purchase/payment fields plus the paid-license fulfillment function.
