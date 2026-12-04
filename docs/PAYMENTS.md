# PANS payments

Paystack is the implemented gateway. No provider account or credentials are configured as of 19 November 2026. Local mock tests do not establish that a real provider payment, settlement, refund, or webhook works. Keep real payments disabled until the provider acceptance checks below are completed.

## Account setup needed from PANS

1. Create an organization-owned account at [Paystack](https://paystack.com/). Use an address controlled by PANS, enable the dashboard's available account security controls, and restrict access to authorized finance administrators.
2. Use **test mode** first. Do not send keys, dashboard passwords, bank details, or identity documents in chat or commit them to Git.
3. Run `powershell -NoProfile -File scripts/configure-paystack.ps1` locally. It prompts with hidden input, accepts only a test secret key, and writes to the ignored `.env.local`. It leaves live payments disabled. Production credentials belong in the hosting provider's secret manager.
4. If the account's test mode has an active `whsec_` webhook signing secret, enter it in the helper. Otherwise leave it blank: the endpoint verifies `x-paystack-signature` with the API secret. Once a signing secret is configured, legacy signatures are rejected. See [Paystack webhook signing](https://paystack.com/docs/payments/webhooks/).
5. On a public HTTPS staging origin, set `NEXT_PUBLIC_SERVER_URL` to the site's origin (no path), and configure the test webhook as `https://YOUR-STAGING-ORIGIN/api/paystack/webhook`. The callback is `https://YOUR-STAGING-ORIGIN/payment/return`. Localhost cannot receive Paystack's webhooks without a secure public tunnel.
6. Configure the Paystack account so PANS bears processing fees. The app charges the displayed product total in integer kobo, without adding a gateway surcharge. Confirm that actual test checkout agrees with this setting.

`NEXT_PUBLIC_SERVER_URL` is included in the production build. Rebuild for the staging or production origin; do not deploy a build created for localhost and expect a runtime variable change to rewrite its callback origin.

## Payment flow and safeguards

- Basket contents are saved before checkout. The server prices the order from published products; if the displayed total differs, checkout requires the customer to review the basket again.
- New references include `PANS-test-` or `PANS-live-`. A mismatched environment cannot initialize, confirm, cancel, or refund the order. Earlier unlabelled references are treated as test orders. Use separate staging and production databases and storage.
- Checkout initialization and stock changes use database transactions and transaction-scoped advisory locks. Concurrent requests reuse an active order. There is a per-customer cap on unfinished active orders.
- Only `https://checkout.paystack.com` checkout URLs are accepted. The server does not follow provider API redirects or expose provider diagnostics or secret keys to the browser. Card and bank credentials are entered on Paystack.
- Returning from checkout never establishes payment success. Confirmation verifies the provider's environment, successful status, transaction ID, reference, amount, currency, and customer email before granting access. The callback automatically checks payment, with a bounded retry and a manual check option.
- Webhooks are verified against the exact raw bytes before parsing. Modern signatures have a five-minute timestamp window. Both signature variants use constant-time comparison. Request body limits count streamed bytes, regardless of Content-Length.
- Confirmation, notifications, access grants, stock allocation, and purchased basket removal are transactional and idempotent. Reopening an old order does not clear a new basket. A paid physical order remains awaiting collection; late payments without available stock are marked `needs-attention`.
- Order ownership, amounts, line items, references, and payment status cannot be changed through staff forms or the public REST API. Orders cannot be deleted through that API, including by administrators. Authorized administrators initiate refunds through the refund action.

## Refunds and uncertain outcomes

Refund intent and the initiating administrator are committed **before** the external request. A deterministic refund reference is reused for the lifetime of the order; never create a new reference after a timeout. Paystack documents that reusing a refund reference prevents creating a second refund: [refund references](https://paystack.com/docs/payments/refunds/).

`refund-pending` means PANS recorded the request; it does not mean the customer has received money. The admin action **Check or resume recorded refund** first looks up the reference. If there is no matching refund, it can submit that same reference again. A failed lookup does not trigger a new submission. Failed or `needs-attention` refunds need finance staff review in Paystack. The background worker only reconciles; it does not initiate new refunds.

Only provider-confirmed processed full refunds revoke purchase entitlements. Partial refunds keep access pending an agreed partial-refund policy. Never use a customer's screenshot or frontend success screen as financial evidence. Customer messages instruct people who were debited to check their existing order before paying again.

Run `npm run jobs` under a monitored long-running process. It sends queued notices and checks payment maintenance once per minute. Monitor errors and compare local order/refund records with the Paystack dashboard. Expiry cannot release inventory if the provider's status cannot be verified; staff must investigate uninitialized or unresolvable references. Signed webhooks and manual verification can reconcile late successful payments.

## Acceptance checks before live activation

- [ ] Organization-owned Paystack test account and credentials are configured securely.
- [ ] Public HTTPS staging deployment, isolated database/private storage, transactional email, and monitored job worker are operational.
- [ ] A real sandbox checkout matches the displayed total and fee-bearing setting.
- [ ] Successful, failed, abandoned, pending, delayed, and duplicate transactions behave correctly for every enabled payment channel.
- [ ] Real signed webhook delivery, replay/resend, provider outages, and recovery without the customer's browser are verified.
- [ ] Paid digital downloads and course access unlock once; another account cannot access them.
- [ ] Simultaneous last-item purchases, reservation expiry, and late successful payment do not create negative stock or false collection confirmations.
- [ ] Test full refunds, repeated clicks, provider timeout recovery, processed refund webhooks, and access revocation agree with provider records.
- [ ] PANS approves refund/collection policies, finance support ownership, chargeback/dispute handling, and settlement reconciliation. No automatic dispute acceptance or refund is implemented; finance staff must monitor and handle disputes through Paystack.
- [ ] Paystack's live onboarding and settlement details are approved, and production has separate credentials/data, monitoring, backups, and HTTPS.

After those checks and explicit launch authorization, configure `PAYSTACK_MODE=live`, the live API/signing secrets, and `PAYSTACK_LIVE_ENABLED=1` in production. Live mode also requires a production runtime, PostgreSQL, and a public HTTPS origin. A live key alone cannot enable payment. Do not repurpose the test database or silently convert test purchases into live purchases.

## Automated checks

Run `npm test` for the regression suite. Its database fixtures use a temporary local PostgreSQL database, with cloud storage, payment credentials, and external email delivery isolated from production.

After `npm run build` with the default `http://localhost:3000` app origin, run `npm run test:payments:browser`. This starts its own production preview on a free port using temporary local data and simulated gateway responses. Browser request interception preserves the compiled canonical origin while forwarding only to that isolated instance; it does not reuse or stop another preview. The mobile screenshot is saved to `.data/qa/payment-return-mobile.png`. These browser checks do not replace the real provider acceptance checks.

## Implementation limits

This is a one-time purchase flow, with campus collection for physical products. It does not implement subscriptions, shipping charges, contributor payouts, a customer wallet, or automatic chargeback decisions. Financial state changes use a shared commerce lock; provider initialization can hold it for the bounded API timeout. Load-test the expected launch traffic before scaling checkout. Webhooks return success only after durable processing; provider retries recover failures. Verify that the hosting timeout accommodates provider verification and database work.
