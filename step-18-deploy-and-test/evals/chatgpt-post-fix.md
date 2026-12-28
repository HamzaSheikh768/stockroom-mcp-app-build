# ChatGPT connector direct run after widget confirmation fix

Date: 2026-12-28 UTC. Staging Worker version: `[redacted-id]`. Connected company: Company B, admin. Source: the 30 cases in `tool-selection.json`, with required `language: "en"` for semantic search and a seeded customer email for `cust-01`.

**Scope:** 30 direct calls through the connected ChatGPT plugin. This checks server responses, not ChatGPT's natural-language tool choice or rendered widget interactions. There were 28 non-error first responses and 2 expected not-found errors for synthetic IDs. Nine responses were confirmation proposals, not completed writes. Do not count the 30 cases as a completed manual prompt pass or claim all 30 workflows succeeded.

| ID | Observed first response | Result |
| --- | --- | --- |
| sum-01 | 6 monthly summary rows | Direct read OK |
| sum-02 | 3 product summary rows | Direct read OK |
| ord-01 | 5 January orders in Company B after earlier test import | Direct read OK; old four-order oracle no longer applies to Company B |
| ord-02 | Order form `ready` | Direct read OK; widget rendering unverified |
| q-01 | Average order value result | Direct read OK |
| q-02 | Order count result | Direct read OK; Company B count includes earlier import |
| ord-03 | Server-priced review returned | Preparation OK; no order placed |
| draft-01 | P2 added to the user's draft | Test write completed |
| draft-02 | `confirmation_required`, word `CLEAR` | Proposal OK; no clear on first call |
| cat-01 | 3 catalog products | Direct read OK |
| cust-01 | Seeded customer search returned 1 match | Direct read OK after fixture correction |
| cust-02 | `confirmation_required`, word `CREATE` | Proposal OK; no customer created |
| cfg-01 | Company settings returned | Direct read OK |
| cfg-02 | `confirmation_required`, word `UPDATE` | Proposal OK; no settings change |
| team-01 | `confirmation_required`, word `INVITE` | Proposal OK; no invitation created |
| team-02 | Pending invitations returned | Direct read OK |
| team-03 | Company B and admin role returned | Identity OK |
| team-04 | Company membership list returned | Direct read OK |
| policy-01 | Cited policy evidence returned | Direct read OK |
| prod-01 | No matching product descriptions | Valid empty result; retrieval fixture still incomplete |
| import-01 | `confirmation_required`, word `IMPORT` | Proposal OK; no new import on first call |
| import-02 | Synthetic import ID not found | Expected negative result; use a real ID for success-path test |
| report-01 | `confirmation_required`, word `GENERATE` | Proposal only; Tasks capability after approval remains untested |
| report-02 | `confirmation_required`, word `GENERATE` | Proposal only; no report started |
| report-03 | Synthetic report run ID not found | Expected negative result; no real run to poll |
| ord-04 | `confirmation_required`, word `CREATE` | Proposal only; simulated review token was not submitted |
| schema-01 | Sales schema description returned | Direct read OK |
| design-01 | Normalization comparison returned | Direct read OK |
| policy-02 | `confirmation_required`, `PUBLISH` in proposal text | Proposal OK; no replacement published |
| playbook-01 | Company playbook returned | Direct read OK |

## Confirmation verification

- Staging `clear_draft`: first call returned sealed `CLEAR` proposal; wrong word was rejected; a fresh proposal followed by the correct word cleared the draft. `view_draft` then returned `draft: null`.
- Staging `update_company_settings` with proposed threshold 12345 returned `UPDATE` proposal; follow-up read still showed 10000.
- Staging `create_customer` with a new test address returned `CREATE` proposal; follow-up search found 0 matching customers.
- Staging `add_policy_document` with a new test ID returned `PUBLISH` proposal; direct Neon query found 0 matching documents.
- Unit tests cover all widget-linked destructive tools with form-capable clients: the first response is a two-call `confirmation_required` proposal and the sealed word/token is required before dispatch. The policy widget's PUBLISH path is tested separately.

The deployed bundle contains confirm-labelled buttons and the shared write panels require their approval checkbox. **Actual widget rendering and clicks in ChatGPT remain unobserved** because the connected plugin returns tool results without an inspectable widget UI here. Claude.ai and Claude Desktop columns in `manual-pass.md` remain pending their own observed runs; copying these ChatGPT results into those columns would misstate the evidence.
