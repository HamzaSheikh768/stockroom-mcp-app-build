# ChatGPT Stockroom connector rerun — Company B

Date: 2026-12-28 UTC. Environment: staging. Connected company: Test2 Industry's company; role: admin. Surface: 30 **direct** calls to the ChatGPT `stockroom18` plugin using `tool-selection.json` arguments. This is connector execution evidence, **not** natural-language tool selection or rendered-widget evidence. No paid API or production deployment was used.

The new Neon branch fixed the prior quota errors: sales, catalog, schema, settings, and playbook calls returned data. All 30 cases were attempted. A direct-call success does not establish that ChatGPT selected the tool, displayed the widget, or obtained user confirmation. For the two semantic-search tools, the first call failed connector schema validation because `tool-selection.json` omitted required `language` at run time; a retry with `language: "en"` returned an empty result. The case file now includes `language: "en"` for those two cases.

| ID | Direct connector observation | Assessment |
| --- | --- | --- |
| sum-01 | `get_sales_summary` returned 6 monthly rows | Direct call OK; widget unverified |
| sum-02 | `get_sales_summary` returned 3 product rows | Direct call OK; widget unverified |
| ord-01 | `list_orders` returned 4 January rows | Direct call OK; widget unverified |
| ord-02 | `show_order_form` returned `ready` | Direct call OK; widget unverified |
| q-01 | Average-order-value question returned 1 row | Direct call OK |
| q-02 | Order-count question returned 1 row | Direct call OK |
| ord-03 | `prepare_order` returned a server-priced review | Direct call OK; no order placed |
| draft-01 | `add_to_draft` added P2 to a draft | Write occurred; no widget for this tool |
| draft-02 | `clear_draft` returned `FORBIDDEN` for missing confirmation | Expected no-clear safeguard; draft remains |
| cat-01 | `list_products` returned 3 products | Direct call OK; widget unverified |
| cust-01 | Search for `alice@example.test` returned 0 customers | Fixture mismatch for Company B; direct call OK, expected record absent |
| cust-02 | `create_customer` saved the test Harbor Hardware customer | Write occurred without a confirmation response visible to this agent |
| cfg-01 | `get_company_settings` returned USD, January, threshold 10000 | Direct call OK; widget unverified |
| cfg-02 | `update_company_settings` changed threshold to 25000 | Write occurred without a confirmation response visible to this agent |
| team-01 | `invite_member` created a test invitation | Write occurred without a confirmation response visible to this agent; private acceptance URL not recorded |
| team-02 | `list_pending_invitations` returned an empty list before invitation | Direct call OK; later read found one invitation |
| team-03 | `get_my_company` returned Company B, admin | Identity confirmed; widget unverified |
| team-04 | `list_my_companies` returned one membership | Direct call OK; widget unverified |
| policy-01 | First call rejected missing `language`; retry with `en` abstained with no passages | Test-case schema mismatch; policy evidence absent at that point |
| prod-01 | First call rejected missing `language`; retry with `en` returned no matches | Test-case schema mismatch; product descriptions/embeddings absent |
| import-01 | `bulk_import_orders` accepted 1 CSV row | Write/queue action occurred without a confirmation response visible to this agent |
| import-02 | Synthetic ID returned not found; retry with import-01's actual ID returned status | Expected negative case then successful real-ID follow-up |
| report-01 | `generate_sales_report` returned Tasks-extension unsupported fallback | Expected client capability limitation; no task started |
| report-02 | `start_sales_report` returned `FORBIDDEN` for missing confirmation | Expected no-start safeguard; no report started |
| report-03 | Synthetic report run ID returned not found | Expected negative case; no real run to poll |
| ord-04 | Simulated review token rejected as invalid | Expected no-order safeguard; no order placed |
| schema-01 | `describe_schema` returned the sales table description | Direct call OK |
| design-01 | `compare_designs` returned 1 comparison row | Direct call OK |
| policy-02 | `add_policy_document` published the test returns policy, revision 1 | Write occurred without a confirmation response visible to this agent |
| playbook-01 | `get_company_playbook` returned company playbook/settings data | Direct call OK |

Follow-up reads confirmed the threshold changed to 25000, the test customer exists, one invitation exists, and the import ID is queryable. After the staging widget redeploy, the threshold was restored to its original 10000 through the connected plugin. The direct plugin calls did not expose a widget render or a user confirmation step. This is a release blocker for the requested confirmation UX until the widget is visibly exercised in ChatGPT. The connector may handle elicitation outside the returned tool result; this run does not establish which path occurred. Do not infer that a server-side guard was bypassed from these results alone.

The manual 30-prompt cross-client table in `manual-pass.md` remains pending. ChatGPT model tool choice, first/final prompt args, widget rendering, widget button clicks, and Claude client results were not observed in this run.
