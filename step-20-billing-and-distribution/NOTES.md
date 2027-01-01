Live server: https://learn-mcp-step-20.sheikhhamza.workers.dev/mcp (Production)
Staging listing server (not yet deployed): https://learn-mcp-step-20-staging.sheikhhamza.workers.dev/mcp

# Step 20 notes: Billing and distribution

Route: On my own
Hours: 3.50

## What I built and how to run it

I copied my Step 19 sales server into Step 20 with its own Worker and resources. I added Free, Pro and Team plans, company-level usage counters, Stripe test-mode Checkout, and a webhook that updates the company plan after Stripe confirms the subscription. The server checks the plan when a tool is called. `get_my_plan` shows the selected company's plan and usage in a widget. The public plans page shows the three plans as cards. Card payment happens on Stripe outside the chat.

From this folder I can run `npm ci`, `npm run typecheck`, `npm run test:billing` and `npm run build`. The deployed MCP endpoint is the URL at the top of this file. I keep `.dev.vars`, database URLs and Stripe keys out of Git.

## My decisions

- The company comes from the signed-in connection, not a tool argument. Free allows 100 calls per UTC month and 10 per UTC day. Pro allows 3,000 and 150; Team allows 15,000 and 750.
- I used one Durable Object per company to count usage, including calls from Claude and ChatGPT. `get_my_plan` and `request_upgrade` remain usable when the call limit is reached.
- An owner or admin requests an upgrade in chat; Stripe Checkout handles the test payment outside chat. The server records the Checkout session against the company and waits for a signed webhook before changing the plan.
- I kept the billing page as a simple outside-chat page. The Pro card has an animated blue border, and the animation stops when reduced motion is requested.

## Tests and client evidence

- `npm run typecheck` passed after the plans-page change. `npm run build` passed and the updated Worker deployed. The live `/billing/plans` page answered HTTP 200 with three plan cards.
- The focused plans-page regression test passed. On this checkout's latest focused rerun, `npm run test:listing` passed 1/1 and `npm run test:billing` passed all three acceptance suites: 12/12 Worker tests, 2/2 database tests and 1/1 queued-jobs test. `npm run typecheck` passed, and the Git Bash architecture check passed 14/14 rules.
- A prior broader `npm test` run passed all 196 tests. I wired the disposable `.env.test` connector into the Workers test config, corrected the Step 20 migration and RLS expectations, and gave the import fixture an active Pro plan. Direct Neon connections can be slow, so the direct connection timeout is 30 seconds; the deployed Hyperdrive timeout remains 10 seconds. The latest full rerun after the listing changes reached the sales Worker phase, where the test proxy lost connectivity (`proxy request failed`); that run did not pass. Its Workers 166/166, database 4/4, import 1/1 and TCP probe 1/1 phases passed before the proxy failure. Sales 20/20, tenant boundaries 2/2 and tasks 4/4 had passed in earlier or targeted runs.
- I moved the billing Durable Object name into the tenant helper and the narrow Stripe company lookup into the Postgres helper. The Git Bash architecture check now passes all 14 rules. I added a separate ChatGPT listing Worker mode named `learn-mcp-step-20-staging`, with a neutral usage widget and no billing tool or Checkout route. `npm run test:listing` and `npm run test:billing` pass; the listing build passes. The staging listing Worker has not been deployed or tested through a fresh ChatGPT OAuth connection yet.
- In Claude, `claude-usage-&-limit.png` shows Free at 10/10 calls today and 10/100 this month. `claude-pro-plan.png` shows Pro at $49/month with 10/150 daily and 10/3,000 monthly calls.
- In ChatGPT, `chatgpt-usage.png` shows Free at 10/10 daily calls. `chatgpt-usage-limit.png` shows the daily-limit response. `chatgpt-pro-plan.png` shows `get_my_plan` after the test-mode upgrade: Pro at $49/month and the higher limits.
- These captures show the visible client results. They do not by themselves show the Stripe event ID, webhook signature, or cross-company isolation; those need the billing tests and server-side evidence.

## Distribution

`DISTRIBUTION.md` has the Claude and ChatGPT directory checklist, privacy and terms drafts, reviewer account plan, and screenshot plan. This Step 20 endpoint is a custom MCP connection in ChatGPT. The separate public-listing mode described there is still pending, so this endpoint is not ready for a public ChatGPT directory submission.

## Reflection

- **What I learned:** I learned that the plan has to be checked on the server for each tool call. The usage widget helped me see that Free had reached 10/10 calls, and after the test upgrade it showed the Pro limits in both clients.
- **What was hard, and how I got past it:** The plans link first opened a page-not-found URL with two slashes, and Google sign-in sent a quoted client ID. I checked the URLs, fixed those paths and credentials, deployed again, and tested the live redirects. I then used the clients' screenshots to check the limit and plan display.
- **What I will learn next on my own:** I want to trace a Stripe test webhook from Checkout to the company plan row, and test the public-listing setting before submitting this app to a directory.
