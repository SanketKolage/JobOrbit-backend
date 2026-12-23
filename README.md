# Job Orbit API

Express and MongoDB API for the Job Orbit job-search and application-preparation product.

## Local setup

1. Copy `.env.example` to `.env` and set MongoDB, distinct JWT secrets, the frontend origin, AI provider credentials, and RapidAPI JSearch credentials.
2. Install packages with `npm ci`.
3. Start the API with `npm run dev` (port 5000 by default).
4. In the frontend, set `VITE_API_URL` only when the API is not reverse-proxied under `/api`.

The health endpoint is `GET /api/health`; it returns HTTP 503 until MongoDB is connected.

## Job discovery and applications

Manual search uses the JSearch RapidAPI adapter and needs `RAPIDAPI_KEY`. Scheduled discovery checks profiles due after six hours while the server is awake for Premium and Pro users who enable alerts in their profile. Set `ENABLE_JOB_SCHEDULER=true` on a long-running backend process; the scheduler uses MongoDB atomic claims so replicas avoid processing the same profile in parallel. Use one scheduler-capable service for predictable API-provider usage.

Job Orbit prepares and tracks applications. It does not claim that it submitted an employer application. Users open the employer's application page and submit or confirm there. CAPTCHA, OTP, account login, and employer-specific application steps are not bypassed.

## Billing setup

Create monthly Premium (INR 149) and Pro (INR 249) plans in Razorpay, then configure `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_PLAN_ID_PREMIUM` and `RAZORPAY_PLAN_ID_PRO`, and `RAZORPAY_WEBHOOK_SECRET`. Set `PREMIUM_PLAN_PRICE_PAISE=14900` and `PRO_PLAN_PRICE_PAISE=24900`. Configure a webhook at `/api/subscription/webhook` and subscribe to `subscription.activated`, `subscription.charged`, `subscription.authenticated`, `subscription.pending`, `subscription.halted`, `subscription.cancelled`, `subscription.completed`, `subscription.expired`, `subscription.paused`, and `subscription.resumed`.

Use Razorpay Test credentials until the checkout and webhook flow has been verified. The backend grants paid access only after a signed subscription.charged webhook and payment verification. For live billing, use a separate webhook secret, live plan IDs and live API key pair with `PAYMENT_MODE=live`. Sandbox access does not transfer. Do not put credentials in Git or frontend variables. Use HTTPS and the production client origin when deploying.

## Prepaid access and delivery checks

The checkout request requires the current policyVersion, acceptedTerms set to true, a plan and a numeric months field. Use 1 or 2 for a single payment at the monthly price multiplied by the number of months. Only 0 starts recurring billing. One-time checkout uses Razorpay Standard Payment Links with a one-hour expiry. Add payment_link.paid, payment_link.cancelled and payment_link.expired to the webhook. Job Orbit independently checks pending payment links on the billing page and every five minutes while the service is running. A successful redirect alone grants no access.

Use OPENROUTER_API_KEY for the free router. Leave ALLOW_PAID_AI disabled. Local extraction can recover basic contact information and known skills if an AI provider is unavailable. Review extracted data before applying.

Set BREVO_API_KEY and BREVO_SENDER_EMAIL for HTTPS delivery. The sender must be verified with Brevo. Keep ORBIT_CHECK off unless performing a one-time deployment check. In test mode an owner email in ORBIT_CHECK enables one sample message with an innocuous attachment, guarded by a unique MongoDB claim. Check the inbox separately from provider acceptance. Disable the switch after the check. Users can download unsent EML drafts in test mode. Live delivery requires explicit user action. Review unconfirmed deliveries with the provider before permitting another send.

Run npm test for the backend and node --test tests/billing.test.cjs from the frontend directory for the billing component tests.

## Deployment requirements

Production startup fails when MongoDB URI, both JWT secrets, or `CLIENT_URL` are missing. Use a persistent MongoDB service, HTTPS, an object store for uploaded resumes, a mail provider, monitoring, backups, and a deployment with a continuously running Node process. New uploads are stored as private MongoDB attachments. Monitor storage usage.

Before rollout to a database that already contains application records, deduplicate rows by `(userId, resumeId, jobId)` before MongoDB builds the new unique index. Keep the newest record and reconcile statuses/notes into it; do not run a deletion migration without reviewing its dry-run output first.

## Live billing alerts

Set BILLING_ALERT_EMAIL to the owner's inbox in Render. The live service sends one confirmation per database. It checks billing at startup and hourly while running. Brevo sends at most one notice per category per six hours for configuration, provider checks, webhook settings and signed-event processing failures. Repeated failures within that window remain visible in service logs. The backup cannot report a sleeping or unreachable service. Set Alert Email on the existing live Razorpay webhook separately to cover delivery failures. Keep the webhook secret and selected events unchanged when editing the email.
