# ChatGPT-connected Stockroom: 30 direct connector calls

Run at: 2026-12-28T10:52:41.723Z  
Selected staging company: Test Industry's company; connected role: admin  
Surface: ChatGPT's connected `stockroom18` plugin tools, called directly for the 30 cases in [tool-selection.json](tool-selection.json).

**Result:** 30/30 attempted; 7 direct calls returned without an error and 23 returned errors. This is a **failed connector execution pass**, not 30 passing manual model evals. Direct calls bypass ChatGPT's natural-language tool selection. Widget rendering and prompt-derived arguments were not observed. Keep those cells pending in [manual-pass.md](manual-pass.md).

| ID | Directly called tool | Connector result | Observation |
| --- | --- | --- | --- |
| sum-01 | `get_sales_summary` | FAIL | Sales data is temporarily unavailable. Retry in a moment or contact the operator. |
| sum-02 | `get_sales_summary` | FAIL | Sales data is temporarily unavailable. Retry in a moment or contact the operator. |
| ord-01 | `list_orders` | FAIL | Sales data is temporarily unavailable. Retry in a moment or contact the operator. |
| ord-02 | `show_order_form` | DIRECT CALL OK | Order form ready. Enter or confirm the customer and line items, then review the server-priced total before creating the order. |
| q-01 | `answer_business_question` | FAIL | Sales data is temporarily unavailable. Retry in a moment or contact the operator. |
| q-02 | `answer_business_question` | FAIL | Sales data is temporarily unavailable. Retry in a moment or contact the operator. |
| ord-03 | `prepare_order` | FAIL | Could not prepare the order review. Try again. |
| draft-01 | `add_to_draft` | DIRECT CALL OK | Draft item added (side effect). |
| draft-02 | `clear_draft` | DIRECT CALL OK | Draft cleared (side effect). |
| cat-01 | `list_products` | FAIL | Sales data is temporarily unavailable. Retry in a moment or contact the operator. |
| cust-01 | `list_customers` | FAIL | Sales data is temporarily unavailable. Retry in a moment or contact the operator. |
| cust-02 | `create_customer` | FAIL | Sales data is temporarily unavailable. Retry in a moment or contact the operator. |
| cfg-01 | `get_company_settings` | FAIL | Your account or project has exceeded the quota. Upgrade your plan to increase limits. |
| cfg-02 | `update_company_settings` | FAIL | McpServerError: Confirmation is missing, changed, expired, or belongs to another user or company. |
| team-01 | `invite_member` | DIRECT CALL OK | Test invitation created (side effect). |
| team-02 | `list_pending_invitations` | DIRECT CALL OK | The new test invitation was listed. |
| team-03 | `get_my_company` | DIRECT CALL OK | Selected company: Test Industry's company; role: admin. |
| team-04 | `list_my_companies` | DIRECT CALL OK | One company membership was listed. |
| policy-01 | `search_sales_policy` | FAIL | Company policy search unavailable. |
| prod-01 | `find_products` | FAIL | Company product search unavailable. |
| import-01 | `bulk_import_orders` | FAIL | Your account or project has exceeded the quota. Upgrade your plan to increase limits. |
| import-02 | `get_import_status` | FAIL | Your account or project has exceeded the quota. Upgrade your plan to increase limits. |
| report-01 | `generate_sales_report` | FAIL | This client does not declare the MCP Tasks extension. Use start_sales_report and get_report_status instead. |
| report-02 | `start_sales_report` | FAIL | Your account or project has exceeded the quota. Upgrade your plan to increase limits. |
| report-03 | `get_report_status` | FAIL | Report status is temporarily unavailable. Retry shortly. |
| ord-04 | `create_order` | FAIL | The review token is invalid. Call prepare_order again. |
| schema-01 | `describe_schema` | FAIL | Sales data is temporarily unavailable. Retry in a moment or contact the operator. |
| design-01 | `compare_designs` | FAIL | Sales data is temporarily unavailable. Retry in a moment or contact the operator. |
| policy-02 | `add_policy_document` | FAIL | Could not check the current document revision. Try again. |
| playbook-01 | `get_company_playbook` | FAIL | Your account or project has exceeded the quota. Upgrade your plan to increase limits. |

The server reported sales data temporarily unavailable on core sales/catalog calls and an account/project quota error on settings, import, report-start and playbook calls. `generate_sales_report` returned a Tasks-extension unsupported fallback. These outcomes block a clean cross-client release claim; no paid service was used.

**Observed side effects:** `draft-01` added a draft item and `draft-02` cleared that draft. `team-01` created one test invitation for `finance@example.test`; `team-02` listed it. No approval-token second calls, order placement, import submission, report generation or policy publication were made.

**Confirmation follow-up:** `clear_draft` and `invite_member` completed on a direct first call without an approval token, although the manual plan expects confirmation for these actions. Investigate the connector/server confirmation path before approving a release. `update_company_settings` instead returned `FORBIDDEN` for a missing confirmation rather than a usable confirmation prompt.

Next run: restore free-tier staging service availability, confirm the selected company and seeded baseline, then repeat the direct failures. Run the 30 prompts in the actual ChatGPT chat UI and record first/final tool selection, arguments, widget rendering or text fallback in `manual-pass.md`. Do not infer UI success from this file.

