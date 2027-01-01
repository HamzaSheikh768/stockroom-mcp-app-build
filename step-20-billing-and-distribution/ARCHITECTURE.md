# Step 20 runtime boundaries

The verified OAuth token selects the company once per request in `src/tenant.ts`. That module builds every company Durable Object name, including the billing counter. Both the normal Worker and the public ChatGPT listing Worker bind to the **same** Step 20 billing Durable Object, so their calls share one allowance.

`src/postgres.ts` owns database connections and transactions. Stripe webhooks are unauthenticated, so the only pre-tenant queries call the restricted `sales.lookup_checkout_company` or `sales.lookup_subscription_company` SQL function and return one company ID. `src/stripe-webhook.ts` then sets that tenant through `forTenant` before reading or writing billing rows. Checkout metadata never selects a company.

`src/widgets` receives structured tool output only. The sales dashboard imports its server contract as a TypeScript-only type; it does not import server bindings or run business queries. The architecture checker permits that one type-only import.

The normal Worker is `learn-mcp-step-20`. Public listing mode builds `learn-mcp-step-20-staging` with `PUBLIC_LISTING_MODE=chatgpt` as a deployment binding. Its OAuth origin differs, while D1, KV, Neon, queues as producers, report Workflow and Durable Objects point to Step 20 resources. Only the normal Worker consumes queues, runs recovery and receives Stripe webhooks. Listing mode registers `get_my_usage` instead of `get_my_plan` and omits `request_upgrade`; it serves a neutral usage widget and quota errors with no payment link. The mode comes from Cloudflare configuration, not MCP arguments or headers.

Latest local verification: `npm run typecheck` passed; the Git Bash architecture checker passed all 14 rules; `npm run test:listing` passed 1/1 and `npm run test:billing` passed 12/12 Worker, 2/2 database and 1/1 queued-jobs tests. The staging listing Worker has not been deployed or checked through a fresh ChatGPT connection.
