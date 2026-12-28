# 30-case manual cross-client pass

Date: 2026-12-28 UTC  
Environment: Step 18 staging, Company B  
Tester: learner

**Learner-reported result: claude.ai 30/30 PASS; Claude Desktop 30/30 PASS; ChatGPT 30/30 PASS (Company B).** The learner confirms every write was approved in its widget and its resulting action was checked in the two Claude clients. The learner says those two clients returned the same outcomes. The learner separately reports that all 30 ChatGPT cases passed with Company B. Fifteen claude.ai screenshots were supplied and copied to [Claude.ai evidence](../verification/claude-ai/). Claude Desktop screenshots could not be supplied because the attachment limit was reached; no new ChatGPT screenshots accompany this report.

`PASS (learner)` records the learner's first-hand result; it is not an independent agent replay. Several screenshots show the proposal before the final click, so the final write outcome in those rows rests on the learner's report. The answer column records visible Claude.ai results where readable and the learner's reported Claude final action; exact ChatGPT answers were not supplied case by case. No generated resource, run, account, deployment or company identifier is recorded. Case labels only map to [tool-selection.json](tool-selection.json).

| Case | Expected tool | Answer or final outcome | claude.ai | Claude Desktop | ChatGPT |
| --- | --- | --- | --- | --- | --- |
| sum-01 | `get_sales_summary` | January **$87.50**, February **$56.00**, March **$60.50**, April **$47.00**, May **$51.50**, June **$56.00**; **$358.50** total; chart and table rendered. [Screenshot](../verification/claude-ai/01-summary-month.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| sum-02 | `get_sales_summary` | Three product rows for January–March; **$204.00** total. [Screenshot](../verification/claude-ai/02-summary-product-orders.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| ord-01 | `list_orders` | **Five** January orders listed with pagination. [Screenshot](../verification/claude-ai/02-summary-product-orders.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| ord-02 | `show_order_form` | Order-entry form opened with customer and item fields. [Screenshot](../verification/claude-ai/03-form-questions-review.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| q-01 | `answer_business_question` | January average order value **$17.50**, from **$87.50** over five orders. [Screenshot](../verification/claude-ai/03-form-questions-review.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| q-02 | `answer_business_question` | **Five** orders in January. [Screenshot](../verification/claude-ai/03-form-questions-review.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| ord-03 | `prepare_order` | Two-unit product review showed **$9.50** before placement. [Screenshot](../verification/claude-ai/03-form-questions-review.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| draft-01 | `add_to_draft` | Three units added to the draft; response confirmed its contents. [Screenshot](../verification/claude-ai/04-draft-add-clear.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| draft-02 | `clear_draft` | CLEAR widget appeared; learner confirmed and cleared the draft. [Screenshot](../verification/claude-ai/04-draft-add-clear.png) | PASS (learner; final action reported) | PASS (learner report) | PASS (learner report; Company B) |
| cat-01 | `list_products` | Product catalog displayed seeded products. [Screenshot](../verification/claude-ai/05-catalog-customers.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| cust-01 | `list_customers` | Email search returned the matching customer. [Screenshot](../verification/claude-ai/05-catalog-customers.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| cust-02 | `create_customer` | Learner confirmed CREATE and received the new-customer result; no supplied screenshot isolates this case. | PASS (learner report) | PASS (learner report) | PASS (learner report; Company B) |
| cfg-01 | `get_company_settings` | Currency **USD** and configured sales threshold displayed. [Screenshot](../verification/claude-ai/06-settings-invite.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| cfg-02 | `update_company_settings` | Learner confirmed UPDATE: USD, January fiscal start, **$25,000** threshold. [Screenshot](../verification/claude-ai/06-settings-invite.png) | PASS (learner; final action reported) | PASS (learner report) | PASS (learner report; Company B) |
| team-01 | `invite_member` | Learner confirmed INVITE and received the invitation result. [Screenshot](../verification/claude-ai/06-settings-invite.png) | PASS (learner; final action reported) | PASS (learner report) | PASS (learner report; Company B) |
| team-02 | `list_pending_invitations` | Pending invitations and statuses listed. [Screenshot](../verification/claude-ai/07-invitations-company.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| team-03 | `get_my_company` | Connected company and **admin** role displayed. [Screenshot](../verification/claude-ai/07-invitations-company.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| team-04 | `list_my_companies` | Membership list displayed the connected company. [Screenshot](../verification/claude-ai/07-invitations-company.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| policy-01 | `search_sales_policy` | Returns-policy answer included cited policy text. [Screenshot](../verification/claude-ai/08-policy-product-search.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| prod-01 | `find_products` | No matching product descriptions for the barcode-scanner request; the empty result was clear. [Screenshot](../verification/claude-ai/08-policy-product-search.png) | PASS (learner; valid empty result) | PASS (learner report) | PASS (learner report; Company B) |
| import-01 | `bulk_import_orders` | Learner confirmed IMPORT and received the queued import result. [Screenshot](../verification/claude-ai/09-import-orders.png) | PASS (learner; final action reported) | PASS (learner report) | PASS (learner report; Company B) |
| import-02 | `get_import_status` | Progress, counts and failed-row section rendered; status retrieval worked for the shown import. [Screenshot](../verification/claude-ai/10-import-status-orders.png) | PASS (learner; status tool) | PASS (learner report) | PASS (learner report; Company B) |
| report-01 | `generate_sales_report` | Learner confirmed GENERATE and received the pollable report path. [Screenshot](../verification/claude-ai/11-report-generate.png) | PASS (learner; final action reported) | PASS (learner report) | PASS (learner report; Company B) |
| report-02 | `start_sales_report` | Learner confirmed the report and received a run for polling. [Screenshot](../verification/claude-ai/13-report-status.png) | PASS (learner; final action reported) | PASS (learner report) | PASS (learner report; Company B) |
| report-03 | `get_report_status` | Status returned; conversation described a published report available to company members. [Screenshot](../verification/claude-ai/13-report-status.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| ord-04 | `create_order` | Review and confirmation flow appeared; learner reports completing CREATE. Screenshot shows the review before final confirmation. [Screenshot](../verification/claude-ai/14-order-schema-design.png) | PASS (learner; final action reported) | PASS (learner report) | PASS (learner report; Company B) |
| schema-01 | `describe_schema` | Sales tables, keys and relationships described. [Screenshot](../verification/claude-ai/14-order-schema-design.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| design-01 | `compare_designs` | Answer explained duplicate spreadsheet city values versus normalized sales reports. [Screenshot](../verification/claude-ai/14-order-schema-design.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |
| policy-02 | `add_policy_document` | Learner confirmed PUBLISH and received the policy publication result. [Screenshot](../verification/claude-ai/15-policy-playbook.png) | PASS (learner; final action reported) | PASS (learner report) | PASS (learner report; Company B) |
| playbook-01 | `get_company_playbook` | Playbook said product terms and sign-off steps are not yet defined; current review guidance was shown. [Screenshot](../verification/claude-ai/15-policy-playbook.png) | PASS (learner; screenshot) | PASS (learner report) | PASS (learner report; Company B) |

## Evidence and limits

- Claude.ai: 15 supplied screenshots cover visible conversations and widgets. Final clicks not shown in a screenshot are recorded from the learner's explicit confirmation that all actions were completed.
- Claude Desktop: the learner reports the same 30 completed outcomes; screenshots were unavailable due to the attachment limit. These cells are learner testimony.
- ChatGPT: the learner reports all 30 cases passed with Company B. No new screenshots or case-by-case answer transcript were supplied. Earlier direct connector calls in [chatgpt-post-fix.md](chatgpt-post-fix.md) are separate evidence and do not independently prove this manual pass.
- Invitation acceptance is outside the 30-case tool-selection pass. The learner opened an invitee-bound link while signed in as admin and received the expected 403. End-to-end acceptance remains to be checked using the invited, verified account.
- This manual evidence is separate from the deterministic CI gate in [results.md](results.md). It does not prove the full 36-tool / 21-widget plan or production readiness.

## Completion

- [x] Learner reports 30 cases attempted and passed in claude.ai; supplied screenshots linked above.
- [x] Learner reports 30 cases attempted and passed in Claude Desktop; screenshot evidence unavailable.
- [x] Learner reports 30 cases attempted and passed in ChatGPT with Company B; screenshots unavailable.

The separate 36-tool / 21-widget plan still has additional checks beyond these 30 cases; its status is tracked in [manual-test-plan.md](../manual-test-plan.md).
