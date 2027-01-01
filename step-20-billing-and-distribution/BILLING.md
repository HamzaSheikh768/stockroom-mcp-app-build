# Step 20 billing implementation

Stripe is in **test mode**. The server never accepts card details in chat. A company admin calls `request_upgrade` with `plan: "pro"` or `plan: "team"`; each choice creates its own company-bound Stripe Checkout link on the server. The user pays on Stripe's page. Existing paid customers use Stripe's Billing Portal for plan changes. The plan changes only after a signed Stripe event is processed.

| Plan | Monthly price | Tool calls / UTC month | Calls / UTC day | AI searches / month | Import starts / month | Report starts / month | Stored orders |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Free | $0 | 100 | 10 | 10 | 0 | 0 | 2,000 |
| Pro | $49 | 3,000 | 150 | 250 | 10 | 5 | 25,000 |
| Team | $149 | 15,000 | 750 | 1,500 | 50 | 25 | 100,000 |

Every metered tool call uses one call and one daily slot. AI search, import start and report start calls also use one slot in their own bucket. Retries with the same company, user and import/report idempotency key use one start slot while the current plan still permits that action; a downgrade blocks paid-job retries. An invalid request may use a slot because the guard runs before the tool. Limit errors identify the exhausted allowance and UTC reset, and include an external plans link. `get_my_plan` and `request_upgrade` remain available after a company quota is exhausted. The account-wide limit defaults to 100,000 metered calls per UTC month and can be lowered with `STEP20_PLATFORM_MONTHLY_CALLS`.

The three plan rows and each company's current Stripe-backed plan are in Neon. Checkout session ownership is recorded in shared Neon, including for an enterprise company. The webhook ignores client and Stripe metadata for company selection: a narrow database lookup returns only the company ID for a recorded session (or subscription), then tenant RLS protects the remaining read and plan update. The server records each Stripe event ID once and ignores events older than the last applied plan change. A company Durable Object serializes its usage counters. Import rows and report Workflow steps recheck the current paid plan when they run.

The prices and limits are initial protective caps, not a guarantee of margin. Before using live payments, compare the full monthly Cloudflare and Neon invoices plus payment fees with the maximum observed cost per plan, then lower limits or change prices as needed. Keep the Stripe test key until this review is complete.

## Local verification

From this step folder:

```powershell
npm run typecheck
npm run test:billing
node node_modules/vitest/vitest.mjs run --config vitest.config.ts test/billing.test.ts test/destructive-confirmation.test.ts test/order-import.test.ts test/tenant.test.ts test/widget-surface.test.ts
node --use-system-ca --env-file-if-exists=.env.test node_modules/vitest/vitest.mjs run --config vitest.database.config.ts test/billing-db.integration.ts
npm run build
node --use-system-ca --env-file-if-exists=.dev.vars --experimental-strip-types scripts/smoke-billing.ts
```

The database test requires a disposable `stockroom_test_<name>` Neon database. The git-ignored `.env.test` in this checkout points to `stockroom_test_step20_billing`.

Latest focused verification in this checkout: `npm run test:billing` passed 12/12 Worker, 2/2 database and 1/1 queued-jobs tests. `npm run test:listing` passed 1/1. `npm run typecheck` and the 14-rule Git Bash architecture check also passed. These focused results do not replace a clean end-to-end `npm test` run; the most recent full rerun stopped at a sales Worker test proxy connection failure.

## Live test-mode check

Step 20 has been deployed as `learn-mcp-step-20`. The live smoke script passed: plans `200`, unauthenticated MCP `401`, invalid webhook signature `400`, and a correctly signed but unrecorded Checkout `403`. No test purchase was made by the script.

1. Connect the deployed Step 20 `/mcp` endpoint in Claude and ChatGPT. As a company admin, call `get_my_plan`, then `request_upgrade` for Pro.
2. Complete Checkout with a Stripe test card on Stripe's page. Check `get_my_plan` again after the webhook arrives. The plan must remain Free until the webhook arrives.
3. Confirm a member cannot call `request_upgrade`, a Free company cannot start an import/report, and a canceled subscription blocks queued paid work at its next run-time check.

A year-long report uses one monthly report start. Where the client supports form elicitation, the sealed confirmation shows that cost as a count and percentage of the current plan's limit plus starts already used. An upgrade uses URL-mode elicitation; clients without it receive the Stripe Checkout link in text. The plan stays unchanged until a verified Stripe webhook applies it.

The two Stripe price IDs are stored in the git-ignored `.env.cloudflare`. The test API key and webhook signing secret are in the git-ignored `.dev.vars` and the Worker secrets. Never add those files to Git.

To set or rotate the test keys yourself, run these from the Step 20 folder and paste each value only at the CLI's hidden prompt:

```powershell
node --use-system-ca .\node_modules\cf\bin\cf workers secrets update STRIPE_SECRET_KEY --worker learn-mcp-step-20 --type secret_text --mode production
node --use-system-ca .\node_modules\cf\bin\cf workers secrets update STRIPE_WEBHOOK_SECRET --worker learn-mcp-step-20 --type secret_text --mode production
```

`STRIPE_SECRET_KEY` is the `sk_test_` key. `STRIPE_WEBHOOK_SECRET` is the `whsec_` signing secret for the Step 20 webhook endpoint. The Pro and Team `price_` IDs are non-secret Worker variables. Do not paste any key into chat.
