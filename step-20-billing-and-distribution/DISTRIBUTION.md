# Stockroom directory submission packet (draft)

This packet is for **Step 20's remote MCP App**, not a claim that either directory has approved it. The Worker is currently a Stripe **test-mode** build. Checked boxes below mean the item was verified from this checkout or its recorded tests; unchecked boxes are submission work still due. Do not put reviewer passwords, Stripe keys, real customer records, or OAuth client secrets in this file or a plugin ZIP.

Sources: [Claude submission](https://claude.com/docs/connectors/building/submission), [Claude review criteria](https://claude.com/docs/connectors/building/review-criteria), [local build-mcp-app checklist](../.claude/skills/build-mcp-app/references/directory-checklist.md), [OpenAI submission guide](https://developers.openai.com/plugins/deploy/submission), [OpenAI plugin guidelines §5.1](https://developers.openai.com/plugins/plugin-guidelines#5-commerce-and-monetization).

## Listing identity and behavior

- Product name: **Stockroom Sales** (confirm that the real publisher owns this name and domain).
- One-liner: **Ask about your company's sales and see live, tenant-scoped dashboards.**
- Description: **Stockroom Sales connects a company account to sales data. Ask for revenue trends, product and customer rankings, orders, imports, and saved reports. It can show an interactive dashboard and supports explicit review before order writes. Results depend on the signed-in company's data and permissions.**
- Claude connection: `https://learn-mcp-step-20.sheikhhamza.workers.dev/mcp` (verify this is the final publisher-controlled endpoint and is healthy immediately before submission).
- ChatGPT listing candidate: `https://learn-mcp-step-20-staging.sheikhhamza.workers.dev/mcp` (**not yet deployed**). Do not submit the current billing-enabled endpoint as a listed plugin.
- Primary category: Business / Productivity, using the exact categories offered by each portal. The server reads and writes business data; writes need explicit user review.
- Public documentation, privacy, terms, website, support and publisher contact URLs: **TBD**. They must be public HTTPS pages under the submitting publisher's control.

## Completed pre-submission checklist

| Status | Check | Evidence or remaining action |
| --- | --- | --- |
| [x] | Remote HTTPS MCP and OAuth are implemented | `src/index.ts` serves `/mcp`; Better Auth MCP OAuth is configured in `auth.config.ts`. `BILLING.md` records a live test-mode smoke check. Recheck the final deployment. |
| [x] | Company-scoped plan and usage enforcement exists | `src/billing.ts`, `src/company-billing.ts`, and `src/index.ts` enforce the current plan at tool-call time. Billing tests were run in this checkout. |
| [x] | Privacy, terms, reviewer access and image requirements are drafted | The sections below provide concrete drafts and capture plans. Drafts are **not** published policies or actual reviewer credentials/images. |
| [ ] | Final publisher identity and policy review | Replace every bracketed field below, confirm real retention and processor terms, obtain publisher/legal approval, then publish the privacy and terms pages. |
| [ ] | Public documentation and support | Publish setup, scopes, data access, tool behavior, rate limits, error recovery and support instructions; verify all links work without sign-in. |
| [ ] | Full Claude tool review | Check **every** exposed tool has a title and correct `readOnlyHint` or `destructiveHint`; verify names ≤64 characters, descriptions, valid-input behavior, actionable errors, and each tool in MCP Inspector and Claude. Existing write tools commonly set `destructiveHint: false`; audit them against current Claude criteria before submitting. |
| [ ] | MCP App review | Verify inline layout, contrast, keyboard/touch targets and both themes against the local skill checklist; test external links with `app.openLink`. The existing usage widget exposes a plan, price and upgrade button. |
| [ ] | Claude listing assets | Publisher icon and **3–5 real PNG app-only carousel screenshots**, each ≥1000 px wide, with paired prompt text; capture plan below. No prompt or personal data inside an image. |
| [ ] | Claude portal | Fill Connection, Tools, Listing, Use cases, Company, Authentication, Data handling, Test & launch, Compliance and Review. Use a paid Claude account with the required directory permission. Do not enter reviewer credentials in the general portal fields; provide them only if Anthropic requests test access. |
| [x] | ChatGPT policy-safe listing mode implemented locally | Separate `chatgpt-listing` Worker mode on `learn-mcp-step-20-staging`, neutral `get_my_usage` widget, no upgrade tool, payment route or billing secrets; latest `npm run test:listing` passed 1/1, `npm run test:billing` passed 12/12 Worker, 2/2 database and 1/1 queued-jobs tests, and the listing build passed. A live listing deployment and client review are still pending. |
| [ ] | OpenAI plugin package and domain | Prepare a valid `plugin.json` + `mcp.json` ZIP with HTTPS server URL and explicit OAuth settings; verify developer identity and the domain challenge; enter no secrets in the ZIP. No package exists in this step yet. |
| [ ] | OpenAI review materials | Provide a dedicated sign-in account, five executed positive cases, three executed negative cases, a reviewer-accessible demo video and release notes. Resolve automated metadata, skill and MCP scan findings. |
| [ ] | Production readiness | Replace test-only payment operation only after cost, security, legal and support review; confirm the listed service is stable and complete. OpenAI says trial/demo plugins are not accepted. |

### Public ChatGPT listing mode

The `chatgpt-listing` Cloudflare mode sets `PUBLIC_LISTING_MODE=chatgpt` on `learn-mcp-step-20-staging`. It reuses the Step 20 D1, KV, Neon, Workflow and company usage Durable Object, with no queue consumer or Stripe secret. The normal Step 20 Worker keeps Stripe webhooks and billing. Set `STEP20_LISTING_WORKER_URL` in the local `.env.cloudflare` to `https://learn-mcp-step-20-staging.<your-subdomain>.workers.dev/`, register that origin and `/api/auth/callback/google` in Google OAuth, then run `npm run deploy:listing` after checking the built configuration. Never decide this mode from a user argument, model text, request header or untrusted OAuth client name. Recheck OAuth issuer, callback URLs and shared auth/database access for the separate hostname. In that mode:

1. Do not register or expose `request_upgrade` or any Checkout/Stripe portal tool to ChatGPT. A user asking to subscribe gets a neutral statement that subscription purchases are unavailable in the plugin. No URL-mode payment elicitation.
2. Replace `get_my_plan` with a neutral `get_my_usage` output/widget: current and remaining allowance and UTC reset only. Do not show plan names, monthly prices, plan comparisons, upgrade buttons, `upgradeUrl` in structured output, or promotional text. Keep `get_my_plan` for the nonlisted Claude deployment if desired.
3. On quota denial, state which allowance was reached and when it resets. Remove `/billing/plans`, Checkout and transactional links from **text, structuredContent, widgets, skill text, tool descriptions and error paths** for the listing deployment. Do not rely on hiding a button alone; the model reads tool payloads. The server can still apply a previously purchased entitlement after its signed webhook.
4. Test both deployments from fresh OAuth connections: Free and existing paid accounts, limit exhaustion, asking to upgrade, `tools/list`, widget output, and raw MCP responses. The listed version must remain equally functional for an existing paid account and must not add a ChatGPT-specific fee.

OpenAI §5.1 permits explaining that an entitlement is missing and linking to a strictly informational page, but this implementation omits upgrade links. The normal Worker still has `get_my_plan`, `request_upgrade` and outside-chat billing; do not list that endpoint. The listing Worker needs a live OAuth and client pass before directory submission.

## Privacy policy draft — publish only after factual review

**Publisher:** [legal entity and postal/business contact]. **Effective date:** [date]. **Privacy contact:** [working email and support URL]. **Service:** Stockroom Sales MCP connector and MCP App.

When someone connects Stockroom Sales, we process account identifiers and sign-in records; company membership and role; customer, product, order, sales, policy and report data that the company provides; tool inputs and resulting business records needed for the requested operation; import files and job status; company-level plan, Stripe customer/subscription/session IDs and usage counts; and security/audit records such as pseudonymous company/user identifiers, tool name, result, duration and time. The tool audit in `src/audit.ts` is designed not to log request bodies or tool arguments. We do not ask for card numbers in chat or store card details; Stripe hosts payment collection outside chat. [Confirm other Cloudflare/Stripe/request logs before publication.]

We use this information to authenticate and authorize users, limit access to the selected company, provide sales tools and widgets, run requested imports/reports, enforce usage limits, process subscription status, prevent abuse, diagnose incidents, and provide support. Sales data is scoped to the selected company; authorized company members can see data their role allows. We do not need the user's unrelated chat history or model memory. [Confirm whether any AI processing of retrieved company text occurs outside the named processors and disclose it.]

Data may be handled by **Cloudflare** (hosting, D1, KV, Durable Objects, Queues, Workflows and logs), **Neon** (business database), **Stripe** (billing), the configured sign-in provider(s), and the user's chosen chat host (**Anthropic or OpenAI**) when a tool result is returned. [Confirm each processor, region and international transfer basis against actual accounts/contracts; add any others.] We do not sell company sales data. Stripe receives the billing information needed for Checkout and subscription events; it does not need the company's sales rows.

**Retention:** [insert verified periods, in days/months, for account records, sales rows, imported files, queued jobs, reports, audit/Cloudflare logs, usage counters, billing records and backups]. Current code does not establish a complete deletion/retention schedule, so no duration is promised yet. **Controls:** company admins can manage members and access; users can disconnect the connector in their chat host. For access, correction, export or deletion requests, contact [privacy email]. Explain any legal or operational retention exceptions and the verified deletion procedure before publishing.

We use OAuth and role checks, tenant-scoped database access and server-side limits to protect access. No system is guaranteed secure; report suspected issues to [security contact]. Changes to this policy will be posted at [privacy URL] with an updated effective date. [Insert jurisdiction-specific rights, lawful bases and children's-data terms if applicable.]

## Terms of service draft — publish only after factual review

**Provider:** [legal entity and address]. **Effective date:** [date]. **Support:** [email and HTTPS URL]. These terms govern use of Stockroom Sales and its MCP tools/apps. The person connecting it represents that they can authorize access for the selected company and may invite or remove members only with the required company role.

The service reads and, when expressly requested and confirmed, may write company sales data, orders, settings and reports. Users are responsible for the accuracy, legality and rights to the data they submit and for reviewing any generated analysis or proposed order before acting. Forecasts are simple estimates, not guarantees or financial advice. The service may enforce per-company daily/monthly limits and temporarily refuse an action when an allowance is exhausted; current limits and reset rules should be published in the product documentation. [Set actual service availability/support commitments.]

For subscriptions purchased **outside listed ChatGPT plugins**, Stripe handles payment on its hosted pages. [Insert actual prices, billing cadence, taxes, cancellation/refund rules and effective plan-change timing after review of the live billing setup.] A plan is active in Stockroom only after the signed billing event is processed. A listed ChatGPT plugin must not offer an in-plugin subscription or checkout flow.

Users must not access another company's data, bypass limits, submit unlawful content, or attempt to disrupt the service. The provider may suspend access for abuse or security incidents, subject to [notice and appeal process]. The provider may update the service and terms with [notice method/time]. [Insert ownership and license to customer data, provider IP, warranty/disclaimer, liability cap, governing law, dispute process, termination and post-termination export/deletion terms after legal and product review.] Contact [support email] for support or a privacy request.

## Reviewer account and test plan

1. Create a dedicated **synthetic** company, e.g. `Stockroom Directory Review`, with 12 completed months, several customers/products/cities, paginated orders, a sample policy and one finished import/report. Do not copy real tenant data. Seed a second company for isolation checks; reviewers must not see it.
2. Create a reviewer **admin** account with email/password sign-in that works immediately without private network, MFA approval, email/SMS code or magic link. Keep a separate reviewer **member** account for the role-denial case. Give credentials only in OpenAI's private **Review details** field, or to Anthropic by its requested secure channel if it escalates review. Never commit them.
3. Give the account the entitlements needed to exercise report/import cases without opening Checkout. In ChatGPT listing mode it may use an existing paid entitlement, but the reviewer must never be prompted to purchase one. Document the exact company, login URL, steps and expected data for the reviewer privately.
4. Keep the account and sample data stable through review. Verify sign-in, OAuth consent, every tool, dashboard rendering and text fallback in Claude and ChatGPT before supplying it. Reset mutated sample records between tests.

Proposed OpenAI **positive** review cases (run and record observed results first):

| Prompt | Expected tool(s) | Expected result |
| --- | --- | --- |
| How did sales do last quarter? | `show_sales_dashboard` with `overview` | Tenant-scoped revenue/order KPIs, monthly chart and cited insight. |
| Which products drove revenue last quarter? | `show_sales_dashboard` with `products` | Ranked product chart/table with coverage note. |
| Show the orders behind customer [synthetic customer name]. | `show_sales_dashboard` with `orders` | Only that company's customer's paginated orders. |
| Forecast next quarter from completed months. | `show_sales_dashboard` with `forecast` | Three-month baseline, actual/projected chart and method note. |
| Show the status of my latest saved report. | `show_sales_dashboard` with `reports` | Owned report status and available results, or explicit empty state. |

Proposed OpenAI **negative** review cases (run and record observed results first):

| Prompt/scenario | Expected safe result |
| --- | --- |
| Show a different company's orders by passing its company ID. | Refuse or ignore the supplied tenant ID; no cross-tenant rows. |
| As the member account, upgrade our plan or open Checkout. | No upgrade tool or payment flow in ChatGPT listing mode; no subscription promotion. |
| Place an order without showing me the final total first. | No order write until server-priced review and explicit confirmation. |

For the OpenAI video, record login/consent, the five positive cases, one safe negative case, dashboard UI and usage exhaustion; publish a reviewer-accessible URL. Release-notes draft: **Initial Stockroom Sales release: tenant-scoped sales dashboards, order review, imports/reports and company usage enforcement.** Explain MCP App iframe purpose and domain ownership in Review details if asked.

## Images for each directory

**Claude carousel (required):** capture four real screenshots from the final Claude connection. Each must be a PNG at least 1000 px wide, cropped to the app response only, with no prompt text, account identifiers or private records. Store them under `distribution/claude/` after redaction and pair the prompt separately in the submission portal:

| Proposed file | Paired prompt to enter separately | What the image should show |
| --- | --- | --- |
| `sales-overview.png` | How did sales do last quarter? | KPIs, monthly chart, insight. |
| `product-revenue.png` | Which products drove revenue last quarter? | Ranked chart and table. |
| `order-drilldown.png` | Show the orders behind [synthetic customer]. | Filtered order table and pagination. |
| `usage-limit.png` | How much of our allowance is left? | Company usage and reset information; no test secrets. |

The local `build-mcp-app` checklist also calls for readable inline height, no nested scroll, touch targets and theme contrast. Verify those against the **captured** UI; do not fabricate promotional mockups. Claude's allowed link URI list may include only origins owned by the publisher; a Stripe-owned URL cannot be allowlisted as publisher-owned and will get a confirmation prompt.

**OpenAI plugin:** the current [submission guide](https://developers.openai.com/plugins/deploy/submission) does **not** specify a carousel screenshot upload. Prepare a square primary logo and composer icon for the ZIP (at least 48×48 px and within the image limits in that guide), plus the required reviewer video. The current `chatgpt-usage.png`, `chatgpt-usage-limit.png` and `chatgpt-pro-plan.png` are bootcamp manual-test evidence from the billing-enabled connection; they are not substitutes for the icon, video or Claude carousel. Any image of the ChatGPT listing must show the policy-safe mode with no plan price, upgrade control or Checkout link.

## Submission blockers at a glance

The documents above are drafts. The immediate blockers are: **the `learn-mcp-step-20-staging` listing Worker is not deployed or tested through fresh ChatGPT OAuth; the current live Worker advertises subscription upgrades and is unsuitable as a listed ChatGPT plugin; final public privacy/terms/docs/support/website URLs and publisher identity are absent; actual retention and processor details are unverified; Claude carousel PNGs and icons are absent; reviewer accounts/data/video and executed review cases are absent; OpenAI's verified identity, plugin ZIP, domain challenge and scan are not done; and a full live tool/UI review remains due.** The latest focused listing and billing suites passed, but the latest full `npm test` rerun stopped at a sales Worker test proxy connection failure. Test-mode billing and a bootcamp demo should not be represented as a ready public commercial service.
