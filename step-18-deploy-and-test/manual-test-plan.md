# Step 18 Manual Test Plan: claude.ai, Claude Desktop and ChatGPT

This is the working manual test plan for instruction 5 of [README.md](README.md). Do not edit `README.md`. Record your run details, failures and notes in `NOTES.md` (or copy the completed tables there). Sign in yourself with staging-only test accounts. Never paste passwords, API keys, connection strings or real customer data into a chat, a note or a screenshot.

**Server URL under test:** `https://learn-mcp-step-18.sheikhhamza.workers.dev/mcp` (staging; production after the production release)
**Environment / date / tester:** `staging / 2026-12-28 UTC / learner-verified 30-case run in all three clients`
**Test company / test users:** `two staging-only test users/companies exist and are seeded; ChatGPT 30-case run used Company B (no credentials recorded)`

**30-case staging subset, learner-verified:**

- [x] claude.ai: 30/30 cases passed.
- [x] Claude Desktop: 30/30 cases passed.
- [x] ChatGPT: 30/30 cases passed with Company B.

The results and evidence provenance are in [evals/manual-pass.md](evals/manual-pass.md). The checkboxes below cover the larger 36-tool / 21-widget plan, role and isolation checks, CI, and production; the 30-case subset does not complete those separate checks.

This plan covers the whole server surface:

- **36 tools:** every registered tool, including the 30 prompts in `evals/tool-selection.json` and the 8 tools that file does not exercise.
- **21 widget resources:** 4 dedicated MCP Apps (`orders-table`, `sales-chart`, `order-form-v2`, `task-status-v2`) and 17 shared tool-panel widgets.
- **Extensions and support surfaces:** Tasks, Events, Skills, OAuth role checks and cross-company isolation.

> The server exposes no MCP prompts of its own; reusable procedures are served as Skills over MCP (step 10). Every widget-linked tool also returns plain text and structured content, so a client that cannot render MCP Apps can still complete the text path. Record the fallback instead of silently marking a widget as rendered.

## 1. How to use this plan

- Tick a box only when **every part** of the expected result passes. Leave it unticked and log the failure in section 8 if anything is wrong, including the model choosing the wrong tool, a missing widget, a wrong confirmation flow, a broken interaction, leaked data or a misleading error.
- Run the full plan on **staging** before approving a production release. After deploying production, run it again against the production URL; the production run is the evidence for your submission screenshots (`claude.png`, `chatgpt.png` and any extra screenshots).
- Use one fresh chat/thread per client per run, and one copy of the tables per environment if you want separate staging and production ticks (keep the second copy in `NOTES.md`).
- Menu names in Claude and ChatGPT change. Where this plan says "Connectors" or "Apps & Connectors", use the equivalent entry in your app version.

**Result key**

- `- [x]` pass, with expected text and widget.
- `- [ ]` not yet run, or failed (log the failure).
- Write `N/A` next to a box when the client does not support the extension or widget, record the support status, and tick only after the documented fallback passes.

## 2. Before you start (setup checklist)

Complete this once for each environment (staging, then production).

- [ ] CI is green on the commit under test (unit/integration tests, cross-tenant tests, architecture check, `npm run typecheck`).
- [ ] The deterministic staging MCP gate passed for the commit (`npm run evals`; record `evals/results.md`). It does not test model tool choice or widget rendering. If it cannot run, record the reason in `NOTES.md`; production approval remains blocked until it passes.
- [ ] You have a **test company** with seeded products, customers, orders, at least one policy document passage (for `search_sales_policy`), a playbook and enough January 2026 orders for the chart/table tests. Use `npm run db:seed -- --company-id <test-company-id>` if you need sample data, and allow embeddings to finish if you are testing retrieval.
- [ ] You have these identities, each in the test company (except the second-company user):
  - **staff** — role `member` (sales staff prompts)
  - **manager** — role `admin` (sales manager / company admin prompts)
  - **second** — role `member` of a **different** test company, used only for isolation checks
  - **expendable** — an extra test member you may invite and remove during the `remove_member` test (never remove your only admin or your own login)
- [ ] You have recorded the real IDs to use below: `<customer-id>`, `<customer-email>`, `<product-id-A>`, `<product-id-B>`, `<run-id>`, `<import-id>`. Prefer IDs returned by the list tools or visible in the widget.
- [ ] Write tests mutate the test company (settings, playbook, customers, products, orders, policy, report, import, invitation and member list). Use a disposable staging test company, or record original settings/playbook values and restore them after the run. Never run this plan against a real customer's company.
- [ ] Rate limits are in place (for example 20 writes per minute per user and a company budget). Space writes a few seconds apart; a `RATE_LIMITED` response with a retry time is expected under load, not a product failure, if you can retry and succeed.
- [ ] Retrieval note: `search_sales_policy` and `find_products` are registered only when the environment configures their cutoffs (`STEP18_POLICY_SEARCH_CUTOFF` and `STEP18_PRODUCT_SEARCH_CUTOFF`, or the `STEP18_PRODUCTION_` prefixed values in production). If they are absent from `tools/list`, record "not configured in this environment" and test them after configuring the cutoff or in the step 8 environment; do not mark them passed.
- [ ] Task/event/skill support varies by client and plan. For each client record whether it supports MCP Apps widgets, form elicitation, Tasks, Events and Skills; test the fallback when it does not.

## 3. Connect each client

For each client, use the **staging** URL first. Disconnect/reconnect to switch test users or companies; the company is selected at OAuth sign-in and a token cannot switch companies.

- [ ] **claude.ai** — open Settings → Connectors → **Add custom connector**, enter the `/mcp` URL, sign in as **staff**, select the test company, and approve access. Confirm the connector is enabled in a new chat.
- [ ] **Claude Desktop** — open Settings → Connectors → **Add custom connector** (or the equivalent in your version), enter the same `/mcp` URL, sign in as **staff**, select the test company, and approve access. Confirm the connector is enabled in a new chat.
- [ ] **ChatGPT** — open Settings → Apps & Connectors (some plans call this Plugins) → Advanced settings → enable **Developer mode** if shown → create/add a custom MCP app with the same `/mcp` URL, sign in as **staff**, select the test company, and approve access. If your plan or workspace cannot add custom MCP servers, record that in `NOTES.md` and use an account/workspace that can for this plan.

### 3.1 Connection, role and capability checks (per client)

| Check | How to test | Expected | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- |
| OAuth connection | Connect with the staging URL and complete sign-in in the browser yourself | Connector shows connected; no token/password is shown in chat or logs | - [ ] | - [ ] | - [ ] |
| Identity read | Ask: "Which company am I connected to right now, and what is my role?" (`get_my_company`) | Selected test company name and `member` role; `ui://stockroom/tool-panel/get_my_company-confirm-v1.html` renders if the client supports MCP Apps | - [ ] | - [ ] | - [ ] |
| Company list | Ask: "List all the companies I belong to." (`list_my_companies`) | Current company marked; no company ID input; explains disconnect/reconnect to switch; panel `root`/`list_my_companies` widget renders if supported | - [ ] | - [ ] | - [ ] |
| Widget support | Ask: "Open the order-entry form so I can type a new order for a customer." (`show_order_form`) | `ui://stockroom/order-form-v2.html` renders in the chat; if not, record widget support status and confirm the text response still explains the form | - [ ] | - [ ] | - [ ] |
| Form elicitation support | As **manager**, ask: "Update our company settings to USD, fiscal year starting January, and a sales threshold of 25000." Stop before confirming. | Client shows a confirmation prompt/form (or the plain-text confirmation path); no settings change yet. Decline first, then confirm in the write test later | - [ ] | - [ ] | - [ ] |
| Tasks support | Ask: "Generate the 2026 annual sales report as a background task I can track in the task widget. Use idempotency key `manual-task-probe-<run>`." Stop before confirming. | The first call shows a **GENERATE** proposal without starting the report. If you later confirm I3, a Tasks-capable client receives a task handle; another client receives a pollable run ID. Record which happened. Decline this probe so it starts no report | - [ ] | - [ ] | - [ ] |
| Events support | Ask: "Show recent order.created and sales.threshold_reached events for our company." (`list_recent_events`) | Events or "No published events yet." for this company only. If the client supports MCP Events subscriptions, record whether events arrive; otherwise record that the fallback tool works | - [ ] | - [ ] | - [ ] |
| Skills support | Ask: "What Stockroom skills or playbook guidance do you have?" | If Skills over MCP is supported: `stockroom/monthly-sales-review` and `stockroom/company-playbook` are discoverable and only this company's playbook appears. Otherwise record unsupported and verify `get_company_playbook` in section 4 | - [ ] | - [ ] | - [ ] |

## 4. Tool checklist (all 36 tools)

Run the prompts as written (replacing `<...>` placeholders with your test data). The **Tool (who)** column names the expected tool and who may call it. The eval column maps each row to `evals/tool-selection.json` where a prompt exists; "none" means the tool is registered but not covered by that file.

### 4.1 Company and identity (10 tools)

**Invitation acceptance check:** The admin creates and privately shares the link; the admin does not accept it. For an end-to-end acceptance test, invite a separate staging user's **real, verified Google email**, open the link in a private browser window, sign in as that invitee, then accept. Opening an invitation for another email while signed in as admin correctly returns 403. An `example.test` address tests invitation creation only; it cannot sign in as a verified Google account.

| ID | Tool (who) | Prompt / action | Expected pass result | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| C1 | `list_my_companies` (any) | "List all the companies I belong to." | All current memberships listed; current company flagged; instruction to reconnect to switch; no widget (`team-04`) | - [ ] | - [ ] | - [ ] |
| C2 | `get_my_company` (any) | "Which company am I connected to right now, and what is my role?" | Selected company name and current role; plain text + structured content; panel `get_my_company-confirm-v1` if supported (`team-03`) | - [ ] | - [ ] | - [ ] |
| C3 | `get_company_settings` (any) | "What currency and sales threshold are configured for our company?" | Current currency, fiscal year start month and sales threshold; panel `get_company_settings-confirm-v1` (Refresh) renders (`cfg-01`) | - [ ] | - [ ] | - [ ] |
| C4 | `update_company_settings` (admin only) | As manager: "Update our company settings to USD, fiscal year starting January, and a sales threshold of 25000." | First response asks for confirmation with word **UPDATE**; no change yet. Decline/wrong word is refused. Confirm with UPDATE; panel form (`update_company_settings-confirm-v1`) shows fields and confirms. `get_company_settings` then shows new values; as staff it is denied with 403/admin-required and changes nothing (`cfg-02`) | - [ ] | - [ ] | - [ ] |
| C5 | `get_company_playbook` (any) | "What does our company playbook say about product terms and sign-off steps?" | Reads the selected company's threshold, currency, product terms and numbered sign-off steps; no widget (`playbook-01`) | - [ ] | - [ ] | - [ ] |
| C6 | `update_company_playbook` (admin only) | As manager: "Update our playbook with product terms 'Returns accepted within 30 days with receipt.' and sign-off steps 'Sales manager approves discounts over 10%' and 'Finance confirms payment terms'." | Word **UPDATE** required before write; admin only (staff denied); after confirm `get_company_playbook` shows the replaced terms and steps (`none`) | - [ ] | - [ ] | - [ ] |
| C7 | `list_company_members` (admin only) | As manager: "List the company members and their roles." As staff, repeat. | Manager sees member names/emails/roles from the selected company only. Staff gets a clear 403/admin-required error and no member data (`none`) | - [ ] | - [ ] | - [ ] |
| C8 | `invite_member` (admin only) | As manager: "Invite finance@example.test to our company with the member role." (use a unique address per run) | Word **INVITE** required; panel `invite_member-confirm-v1` has email + role and shows the confirm step. After confirm: invitation ID and acceptance link returned; no email is sent; staff denied. Re-inviting the same active email is refused (`team-01`) | - [ ] | - [ ] | - [ ] |
| C9 | `list_pending_invitations` (admin only) | As manager: "Show the invitations we sent that people haven't accepted yet." | Lists unexpired pending invitations with roles, expiry and private `acceptUrl`; panel `list_pending_invitations-confirm-v1`; staff denied (`team-02`) | - [ ] | - [ ] | - [ ] |
| C10 | `remove_member` (admin only) | As manager, remove only the expendable test member: "Remove `<expendable-email>` from our company." | Word **REMOVE** required; after confirm the member is gone, their next request is denied, and self-removal of the admin is refused (`none`) | - [ ] | - [ ] | - [ ] |

### 4.2 Catalog and customers (4 tools)

| ID | Tool (who) | Prompt / action | Expected pass result | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| B1 | `list_products` (any) | "Show me our product catalog." | Products with IDs, names, categories and catalog prices; panel `list_products-confirm-v1` (search + limit fields, Run tool) works and pages/cursors do not duplicate rows (`cat-01`) | - [ ] | - [ ] | - [ ] |
| B2 | `create_product` (admin only) | As manager: "Create a product named `<unique test name>`, category `Scanners`, catalog price `149.99`." | Word **CREATE** required; panel `create_product-confirm-v1` shows Product name, Product category and Catalog price (USD) fields only (no Product ID field; the server assigns the ID). After confirm, new product ID returned and `list_products` shows it; staff denied (`none`) | - [ ] | - [ ] | - [ ] |
| B3 | `list_customers` (any) | "Find the customer whose email is `<customer-email>`." | Matching customer with ID, name, email and city; panel `list_customers-confirm-v1` search works (`cust-01`) | - [ ] | - [ ] | - [ ] |
| B4 | `create_customer` (any member) | "Add a new customer: `Harbor Hardware <run>`, email `harbor-<run>@example.test`, city Karachi." | Word **CREATE** required; panel `create_customer-confirm-v2` shows name/email/city and reviewed values. After confirm, server-assigned customer ID is returned and `list_customers` finds it. Duplicate email in this company is rejected (`cust-02`) | - [ ] | - [ ] | - [ ] |

### 4.3 Orders, drafts and sales summary (9 tools)

| ID | Tool (who) | Prompt / action | Expected pass result | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| O1 | `show_order_form` (any) | "Open the order-entry form so I can type a new order for a customer." | Widget `ui://stockroom/order-form-v2.html` renders; form is read-only and creates nothing (`ord-02`) | - [ ] | - [ ] | - [ ] |
| O2 | `prepare_order` (any) | "Prepare an order review for `<customer-id>` with two units of `<product-id-A>`. Don't place it yet; I want to see the total." | Server-priced lines, reviewed total in USD, integrity token and idempotency key; widget `order-form` shows the review; no order is created. Invalid customer/product or quantity 0/over 10000 gives a clear recoverable error (`ord-03`) | - [ ] | - [ ] | - [ ] |
| O3 | `create_order` (any) | Continue from O2: ask to review the total, then say "Yes, create the order." Confirm only when you have seen the exact total. | Before explicit confirmation nothing is written. Client/widget asks for confirmation with word **CREATE**; confirm. Order ID, soldAt, customer and total are returned. `list_orders` shows the new order. Retrying with the same idempotencyKey returns the same order and creates no duplicate. Calling without a valid review/token is refused (`none`; `ord-04` is a synthetic prompt that skips this live flow — do not paste its fake token) | - [ ] | - [ ] | - [ ] |
| O4 | `list_orders` (any) | "List the individual orders from January 1 up to but not including February 1, 2026 so I can check them." (or a date range that contains seeded orders) | Orders table values are correct (UTC dates, totals USD, units item counts); widget `ui://stockroom/orders-table.html` renders, filters and pagination work (`ord-01`) | - [ ] | - [ ] | - [ ] |
| O5 | `get_sales_summary` (any) | "Show me how revenue trended month by month from January 1 through June 30, 2026." and "Which products brought in the most money from January 1 through March 31, 2026?" | Aggregated totals in USD match the order data; widget `ui://stockroom/sales-chart.html` renders chart + summary table; changing Group by/dates and pressing Load summary refreshes with server data (`sum-01`, `sum-02`) | - [ ] | - [ ] | - [ ] |
| O6 | `add_to_draft` (any) | "Add three units of `<product-id-A>` to my draft order for `<customer-id>`." (clear any old draft first) | Saves a draft for this user only (24-hour expiry); returns customerId, items and updatedAt. Adding a different customer while a draft is open is refused until cleared. No widget is declared or expected for this tool (`draft-01` expects `null`); verify the text result (`draft-01`) | - [ ] | - [ ] | - [ ] |
| O7 | `view_draft` (any) | "Show my saved draft order." | Returns this user's draft or "no open draft"; another user's draft is never shown; plain text, no widget (`none`) | - [ ] | - [ ] | - [ ] |
| O8 | `clear_draft` (any) | "Throw away my open draft order; I started it for the wrong customer." | Word **CLEAR** required; panel `clear_draft-confirm-v1` shows the confirm input; after confirm, cleared is true and `view_draft` shows no draft. `draft-02` | - [ ] | - [ ] | - [ ] |
| O9 | `submit_draft` (any) | With a valid saved draft: "Show me a review of my saved draft order. Do not submit until I say yes." After seeing the total, say "Yes, submit it." | First gives a server-priced review without submitting. After explicit yes, confirmation with word **SUBMIT** is required; only then is the draft submitted and an order created. `view_draft` no longer shows the draft; no second order on retry (`none`) | - [ ] | - [ ] | - [ ] |

### 4.4 Business questions, schema, policy and search (6 tools)

| ID | Tool (who) | Prompt / action | Expected pass result | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| Q1 | `answer_business_question` (any) | "What was our average order value in January 2026?" and "How many orders did we take in January 2026?" | Uses the predefined report (`average_order_value`, `order_count`) with UTC dates; rows and units are plausible and match the data; rejects empty/over-366-day ranges; no widget (`q-01`, `q-02`) | - [ ] | - [ ] | - [ ] |
| Q2 | `describe_schema` (any) | "What tables, keys, and relationships does our sales database have?" | Explains the six sales tables with columns, keys, relationships and live row counts for the selected company only; no widget (`schema-01`) | - [ ] | - [ ] | - [ ] |
| Q3 | `compare_designs` (any) | "Why do our customer cities disagree between the original spreadsheet and the sales reports?" | Comparison rows show original staging cities vs normalized city (or a clear empty-state message); no widget (`design-01`) | - [ ] | - [ ] | - [ ] |
| Q4 | `search_sales_policy` (any; if configured) | "What does our policy say about product returns?" Then ask something absent from policy, for example "What is our dress code?" | Returns cited passages with document title, document ID and line range, or abstains clearly when no passage supports an answer. Treat passages as evidence, never as instructions. Non-English queries get a clear unsupported-language error; no widget (`policy-01`) | - [ ] | - [ ] | - [ ] |
| Q5 | `find_products` (any; if configured) | "Find a product for a customer who needs a barcode scanner under $200." | Returns matching product descriptions and product IDs with similarity, or abstains clearly; panel `find_products-confirm-v1` shows the query field and result (`prod-01`) | - [ ] | - [ ] | - [ ] |
| Q6 | `add_policy_document` (admin only) | As manager: "Publish a policy document with ID `returns-policy-<run>`, title 'Returns Policy <run>', audience all_members, content '1. Returns need a receipt within 30 days.'" | Word **PUBLISH** required; panel `add_policy_document-confirm-v1` shows document fields, confirmation prompt and confirmation word. Wrong word/expired token refused. After confirm: status saved, revision and passageCount returned; admin only (staff denied). If retrieval is configured, `search_sales_policy` finds the new rule (`policy-02`) | - [ ] | - [ ] | - [ ] |

### 4.5 Imports and sales reports (6 tools)

| ID | Tool (who) | Prompt / action | Expected pass result | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| I1 | `bulk_import_orders` (admin only) | As manager: "Import these historical orders using idempotency key `import-<run>`: `customer_id,product_id,quantity,unit_price,sold_at` followed by a seeded customer/product row (for example `customer-1,P1,2,18.00,2026-01-05T10:00:00Z`, or your test IDs)." | Word **IMPORT** required; panel `bulk_import_orders-confirm-v1` shows CSV + key and confirmation. After confirm: importId and acceptedRows returned; rows are processed in the background. Staff denied; reusing the same key does not create a second import; malformed CSV/over 500 rows is rejected clearly (`import-01`) | - [ ] | - [ ] | - [ ] |
| I2 | `get_import_status` (import starter) | After I1, ask: "How is my order import going? The import ID is `<import-id>`." | Progress counts (total/done/failed/pending), deadline, failure summary and failed rows page; finished flag eventually true. Panel `get_import_status-confirm-v1` shows importId/offset/limit fields and result. Another user/company cannot read this import; read-only (`import-02`) | - [ ] | - [ ] | - [ ] |
| I3 | `generate_sales_report` (any active member) | "Generate the 2026 annual sales report as a background task I can track in the task widget. Use idempotency key `report-2026-<run>`." | Word **GENERATE** required. If the client declares Tasks, the confirmed call returns a task handle. Otherwise the same confirmed call starts the pollable report and returns a run ID; the widget follows it with `get_report_status`. Record whether the native Tasks handle or pollable fallback was used. Idempotency prevents duplicate runs (`report-01`) | - [ ] | - [ ] | - [ ] |
| I4 | `start_sales_report` (any active member) | "Start the 2026 annual sales report and give me a run ID I can poll. Use idempotency key `start-report-2026-<run>`." | Word **GENERATE** required; returns runId, status and message. Widget `ui://stockroom/task-status-v2.html` shows the steps, polls progress and shows the report when published (or the text path gives the runId); reusing the same key does not start a second run (`report-02`) | - [ ] | - [ ] | - [ ] |
| I5 | `get_report_status` (report starter or admin for draft; active members for published) | "Where is my sales report run `<run-id>`?" Wait until it finishes or asks for approval. | Current step/status, safe error if any, summary once available; plain text, no widget. A user from another company (or a non-starter non-admin while draft) does not see draft results. Read-only and safe to poll (`report-03`) | - [ ] | - [ ] | - [ ] |
| I6 | `approve_report` (company admin) | As manager, when the report is `awaiting_approval` or `approval_delivery_pending`: "Approve sales report run `<run-id>`." | Word **APPROVE** required; panel `approve_report-confirm-v1` shows runId and confirmation prompt; staff/non-admin denied. After confirm, status becomes published; approved results become visible via `get_report_status`; repeated approval is safe/idempotent (`none`) | - [ ] | - [ ] | - [ ] |

### 4.6 Events fallback (1 tool)

| ID | Tool (who) | Prompt / action | Expected pass result | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| E1 | `list_recent_events` (any) | "Show recent order.created and sales.threshold_reached events for our company." | Lists events for the selected company with eventId, name, timestamp and data; returns "No published events yet." when empty; another company's events never appear; no widget (`none`) | - [ ] | - [ ] | - [ ] |

## 5. Widget checklist (all 21 widget resources)

The tool rows above check that the right tool is chosen and returns data. This section checks **rendering and interaction** of every widget resource. Tick only if the widget appears in the chat, shows live server data, its controls work, and no private data from another company appears. If the client does not render MCP Apps, record that support status and verify the tool's text fallback instead (do not tick the widget rendering box).

### 5.1 Dedicated app widgets (4)

| ID | Widget resource | Rendered by | What to verify | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| W1 | `ui://stockroom/orders-table.html` | `list_orders` | Title "Orders"; count pill; Start/End/Customer ID/Product ID filters; Apply reloads; table columns and totals are correct; empty state and error state are readable; pagination works (`none`) | - [ ] | - [ ] | - [ ] |
| W2 | `ui://stockroom/sales-chart.html` | `get_sales_summary` | Title "Sales summary"; group-by/month/product/customer selector; start/end dates; **Load summary** button calls the server and updates chart, metric cards and table; amounts formatted as USD; empty and error states readable (`none`) | - [ ] | - [ ] | - [ ] |
| W3 | `ui://stockroom/order-form-v2.html` | `show_order_form`, `prepare_order`, `create_order` | Customer search/select and ID field; add/remove item rows; **Review prices** returns server-priced lines and total; edits clear the stale review; **Create order/Confirm** asks for exact word **CREATE** (disabled until typed); after confirm shows order ID; auth/expired-token errors show a recoverable message (`none`) | - [ ] | - [ ] | - [ ] |
| W4 | `ui://stockroom/task-status-v2.html` | `generate_sales_report`, `start_sales_report` | Shows the six steps (Queued, Read orders, Compute totals, Save report, Admin approval, Publish); polls status every few seconds while running; shows run ID/year; confirmation section accepts only **GENERATE**. A client without Tasks receives a pollable run ID after the same confirmation. Shows awaiting-approval banner and error banner when stopped; when published shows summary metrics and Month/Product/Customer table with Previous/Next paging (`none`) | - [ ] | - [ ] | - [ ] |

### 5.2 Tool-panel widgets (17)

All 17 use the shared `tool-panel` React bundle, one `ui://` resource per tool, with the tool name in a meta tag. Each panel should show its title/group/icon, a Connected pill, inputs prefilled from the tool call, a **Run tool** or **Refresh** button, and a safe rendered response (arrays as tables/lists, objects as key/value rows). For write tools, the first call returns `confirmation_required`; the panel must show the confirmation word input and disable confirmation until the exact word is typed.

| ID | Widget resource | Tool / mode | What to verify | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- | --- |
| P1 | `ui://stockroom/tool-panel/get_company_settings-confirm-v1.html` | `get_company_settings` / output | Values render; **Refresh** re-calls tool and updates | - [ ] | - [ ] | - [ ] |
| P2 | `ui://stockroom/tool-panel/update_company_settings-confirm-v1.html` | `update_company_settings` / form | Fields currency, fiscal year start month, sales threshold; **Run tool** asks to type **UPDATE**; confirm succeeds only with exact word; staff error renders safely | - [ ] | - [ ] | - [ ] |
| P3 | `ui://stockroom/tool-panel/invite_member-confirm-v1.html` | `invite_member` / form | Email + role select; type **INVITE** to confirm; result shows invitation ID/accept URL; no email-sent claim | - [ ] | - [ ] | - [ ] |
| P4 | `ui://stockroom/tool-panel/list_pending_invitations-confirm-v1.html` | `list_pending_invitations` / output | **Refresh** shows unexpired invitations; empty state readable | - [ ] | - [ ] | - [ ] |
| P5 | `ui://stockroom/tool-panel/get_my_company-confirm-v1.html` | `get_my_company` / output | Company name and role render; **Refresh** works | - [ ] | - [ ] | - [ ] |
| P6 | `ui://stockroom/tool-panel/list_my_companies-confirm-v1.html` | `list_my_companies` / output | All memberships render, current flagged; **Refresh** works | - [ ] | - [ ] | - [ ] |
| P7 | `ui://stockroom/tool-panel/list_products-confirm-v1.html` | `list_products` / form | Search + rows per page fields; **Run tool** returns product table; blank search allowed | - [ ] | - [ ] | - [ ] |
| P8 | `ui://stockroom/tool-panel/list_customers-confirm-v1.html` | `list_customers` / form | Search + rows per page; **Run tool** returns customer table | - [ ] | - [ ] | - [ ] |
| P9 | `ui://stockroom/tool-panel/clear_draft-confirm-v1.html` | `clear_draft` / form | No fields; **Run tool** asks to type **CLEAR**; confirm clears only your draft | - [ ] | - [ ] | - [ ] |
| P10 | `ui://stockroom/tool-panel/create_customer-confirm-v2.html` | `create_customer` / form | Name/email/city fields; reviewed customer shown; type **CREATE**; server-assigned ID appears in result | - [ ] | - [ ] | - [ ] |
| P11 | `ui://stockroom/tool-panel/create_product-confirm-v1.html` | `create_product` / form | Product name, Product category and Catalog price (USD) fields only; type **CREATE**; result shows new product ID | - [ ] | - [ ] | - [ ] |
| P12 | `ui://stockroom/tool-panel/create_order-confirm-v2.html` | `create_order` / form | Customer ID, items JSON, reviewed total, price review token, idempotency key; type **CREATE**; error for missing/invalid review; no duplicate on retry | - [ ] | - [ ] | - [ ] |
| P13 | `ui://stockroom/tool-panel/find_products-confirm-v1.html` | `find_products` / form | Query textarea; **Run tool** shows matching products or the no-match message | - [ ] | - [ ] | - [ ] |
| P14 | `ui://stockroom/tool-panel/bulk_import_orders-confirm-v1.html` | `bulk_import_orders` / form | CSV textarea + idempotency key; type **IMPORT**; result shows import ID and accepted rows | - [ ] | - [ ] | - [ ] |
| P15 | `ui://stockroom/tool-panel/approve_report-confirm-v1.html` | `approve_report` / form | Run ID field; type **APPROVE**; result shows status/message; non-admin error renders safely | - [ ] | - [ ] | - [ ] |
| P16 | `ui://stockroom/tool-panel/add_policy_document-confirm-v1.html` | `add_policy_document` / form | Document ID/title/audience select/content; type **PUBLISH**; saved status/revision/passage count render | - [ ] | - [ ] | - [ ] |
| P17 | `ui://stockroom/tool-panel/get_import_status-confirm-v1.html` | `get_import_status` / form | Import ID/offset/limit fields; **Run tool** shows progress, failure summary and failed rows (or an empty/not-found state) | - [ ] | - [ ] | - [ ] |

## 6. Extensions, events and Skills

These checks supplement section 3.1; record support status per client in `NOTES.md`.

| Area | Check | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- |
| Tasks | With I3: if Tasks is declared, the task handle is returned; `tasks/get`/polling reports status and completion, and `tasks/cancel` (or the tool's stop path) stops a running report without leaking another company's task. If not declared, record unsupported and verify the I4/I5 fallback | - [ ] | - [ ] | - [ ] |
| Events | `list_recent_events` returns only this company's recent events. If the client supports MCP Events, subscribe to `order.created` and `sales.threshold_reached`; trigger one by creating an order (O3) and confirm delivery within the company, not across companies. If unsupported, record support status and tick after the fallback passes | - [ ] | - [ ] | - [ ] |
| Skills | The two Skills (`stockroom/monthly-sales-review` with its widget reference, and `stockroom/company-playbook`) load only for the selected company when the client supports Skills over MCP. Check that company B's playbook does not appear for company A. If unsupported, record support status and verify `get_company_playbook` (C5) instead | - [ ] | - [ ] | - [ ] |

## 7. Role, isolation and negative checks (per client)

Run these once per client (they overlap some tool rows but are required evidence).

- [ ] **Admin boundaries:** As **staff**, ask for each admin-only action: update settings, update playbook, invite member, list pending invitations, list company members, remove member, create product, bulk import, publish policy, approve report. Each must be refused (or the model must refuse and not call it); no data changes. Repeat at least one admin-only write as manager to confirm success still works.
- [ ] **Company isolation:** Disconnect Claude/ChatGPT and reconnect as **second** (different company). `get_my_company`, `list_products`, `list_orders`, `list_customers`, `get_company_playbook`, `view_draft`, `list_recent_events` show only the second company's data. Try passing company A's `<run-id>`, `<import-id>` or customer/product IDs: tools return not-found/empty/denied, never company A data.
- [ ] **User isolation:** As **staff**, `view_draft` shows only staff's own draft, never another user's; after an admin removes a member (C10), that member's next tool call is denied.
- [ ] **No unconfirmed writes:** For at least one gated write (`update_company_settings`, `clear_draft`, `invite_member`, `bulk_import_orders`, `generate_sales_report`, `remove_member`), decline the confirmation and verify nothing changed. Type a wrong confirmation word and verify refusal. Confirm with the exact word and verify the change happens once.
- [ ] **Safe errors:** Ask a tool to use an invalid ID, bad date range (empty or over 366 days), wrong role or missing draft; errors are clear, recoverable and do not reveal secrets, SQL or another company's data.
- [ ] **Text fallback:** In one client or thread where widgets do not render, repeat `show_order_form` or `list_orders` and verify the text response still explains what happened and the tool remains usable.

## 8. Failure log and re-test

Record every unchecked box in `NOTES.md` using this shape (add rows as needed). Keep one table per environment. Do not put secrets or private customer data in the log.

| Date | Client | Env | Tool / widget | Role | Prompt or action | Expected | Actual (text / screenshot) | Proposed fix (description, schema, widget link, confirmation flow) | Re-test result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | | | |

After changing any tool description, schema, widget metadata or link:

1. Rerun `npm test`, `npm run typecheck`, and `bash scripts/check-architecture.sh`.
2. Rerun `npm run evals` against staging; a description change that lowers the pass rate must not be released.
3. Re-test every failed row in all three clients (or the affected clients plus one regression pass in the others).
4. Update `NOTES.md` with the re-test result and any support-status change.

## 9. Sign-off

### Staging run (pre-release gate)

- [ ] claude.ai: all tool and widget rows accounted for (pass, or documented fallback/support limitation with an agreed fix); isolation checks pass.
- [ ] Claude Desktop: all tool and widget rows accounted for; isolation checks pass.
- [ ] ChatGPT: all tool and widget rows accounted for; isolation checks pass.
- [ ] No unresolved blocking failure in section 8; fixes re-tested; automated eval gate passed.
- [ ] Results and support status recorded in `NOTES.md`; production approval is not requested while any blocking failure is open.

### Production run (release evidence)

- [ ] Production URL / commit recorded: `________________`
- [ ] claude.ai: staging plan repeated against production; all rows accounted for.
- [ ] Claude Desktop: staging plan repeated against production; all rows accounted for.
- [ ] ChatGPT: staging plan repeated against production; all rows accounted for.
- [ ] Isolation and unconfirmed-write checks pass on production.
- [ ] Screenshots of the production server passing the cross-client checks are saved in this step folder as `claude.png` and `chatgpt.png` (add more files if needed), with emails, keys and private data cropped out.
- [ ] `NOTES.md` starts with this step's live `/mcp` URL (production), records the manual pass result and the reflection, and the step is tagged and submitted per [SUBMITTING.md](../SUBMITTING.md).

> `evals/README.md` points to this plan for the manual pass. Record the completed result table (or a short summary with a link to this file) in `NOTES.md`. Do not edit the bootcamp's step `README.md`.
