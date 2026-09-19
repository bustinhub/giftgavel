# SellAuth + GiftGavel V39

The easiest reliable setup is **GiftGavel owns the license keys; SellAuth only sells/delivers them**.

1. In `/admin`, generate a batch of keys.
2. Click **SELLAUTH TXT**. The downloaded file is one plaintext key per line.
3. In SellAuth, create your GiftGavel software/license product and import those keys as its stock/license keys.
4. Put your SellAuth product/store URL in Render as `SELLAUTH_STORE_URL`.
5. Customers buy on SellAuth, receive one `GG-...` key, create/sign into their GiftGavel account, and redeem it.

This keeps the license database authoritative inside GiftGavel. Plaintext keys are not stored by GiftGavel after creation.

Refunds/chargebacks are manual with this stock-based setup: find the key/account in `/admin` and click **REVOKE**. A later webhook integration can automate revocation once you choose the exact SellAuth product/payment flow.

## Recommended first launch

Use SellAuth's stock/license-key delivery first instead of giving SellAuth direct database credentials. GiftGavel remains the authority for activation and revocation. Never put `SUPABASE_SERVICE_ROLE_KEY`, `LICENSE_KEY_PEPPER`, or `ADMIN_PANEL_KEY` in SellAuth storefront code.

When you are ready for automatic refund/chargeback revocation, add a **server-side** SellAuth webhook/API integration. Do not handle SellAuth API secrets in browser JavaScript.
