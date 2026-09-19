# GiftGavel V40

> **V39.1 Render hotfix:** fixed same-origin validation behind Render reverse proxies so legitimate Access/Login/License/Admin form posts are accepted while cross-site requests remain blocked.

GiftGavel is a multi-account TikTok LIVE Auction + Roulette control panel with per-account analytics and unique LIVE Studio overlay URLs.

## V40 visual cleanup

- Restores the classic Auction LIVE board while keeping V39.1 licensing/admin security.
- Vouches, No Minimum and Snipe Delay are equal-width, equal-height rectangular status bars.
- Keeps the newer Roulette layout but returns it to the dark GiftGavel board palette.
- Fixes Roulette Setup field overflow/fit and aligns the Next Spin readout.


## V39

### Unified Auction / Roulette UI

- Auction and Roulette now use the same panel spacing, icon language, button fitment and Live Board organization.
- Section icons are real matching SVG/TikTok marks instead of mixed text/emoji glyphs.
- Auction Setup includes the cleaner Snipe Delay treatment, No Minimum toggle, Vouches and Auto Tie in one setup panel.
- Auction Run uses Start / Pause-Resume / End / Reset with aligned SVG icons.
- Roulette is less crowded: Setup is Entry Price + Join Window, while the live Next Spin countdown stays in Run Roulette.
- Roulette keeps Start / Spin Now / Pause-Resume / End / Reset, Manual Entry and Force Win.
- The old separate Roulette unlock code is removed. Licensing now controls access to the whole product.
- LIVE Board previews and overlays keep the white/gray game-board style while the dashboard keeps the purple GiftGavel accent.
- The existing animated line/dot background and pixel hammer branding remain.

### Accounts + paid licensing

- The existing private access-code screen stays, but is simplified.
- GiftGavel accounts now support username + email + password.
- Existing username-only accounts continue to log in; they can add an email from Account.
- Unlicensed accounts are routed to `/license` instead of the dashboard.
- Manual `GG-...` keys bind to the account ID, not a browser/device.
- Server-side license checks protect dashboard access, Socket.IO controls, Auction overlay and Roulette overlay.
- `/admin` is now owner-account gated **and** admin-key gated, with expiring admin sessions + CSRF protection.
- License Manager supports bulk manual/SellAuth batches, search/filtering, CSV export, activation reset, revoke and re-enable controls.
- License plaintext is shown only when generated; the database stores only the HMAC hash/prefix.
- Account Security can rotate Auction + Roulette browser-source URLs instantly if an overlay link leaks.
- Optional Stripe Checkout automatically creates and attaches a paid license after verified payment.
- Full Stripe refunds/disputes revoke the matching paid license.
- Account export no longer includes password salt/hash.

## Setup

Read:

1. `PAID_LICENSE_SETUP.md`
2. `LICENSE_KEYS.md`

Run both Supabase SQL files before enabling licensing.

## Important secrets

Never commit these to GitHub:

- `SUPABASE_SERVICE_ROLE_KEY`
- `SESSION_SECRET`
- `LICENSE_KEY_PEPPER`
- `ADMIN_PANEL_KEY`
- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`

For Stripe redirects, also set `PUBLIC_BASE_URL` to the exact public GiftGavel URL.

`LICENSE_KEY_PEPPER` must stay unchanged after you begin issuing keys.

## Private beta access

`ACCESS_CODE` has **no built-in fallback** in V39. Keep it set in Render while you want the private front gate. The access-code screen is only the first gate; account sessions and paid licenses are enforced separately on the server.

For the owner console, set `ADMIN_USERS` to your GiftGavel owner username (for example `syphonzs`). `/admin` returns Not Found for other signed-in accounts, then requires `ADMIN_PANEL_KEY` for the second gate.
