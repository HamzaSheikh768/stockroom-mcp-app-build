# Step 18 eval evidence

Two checks serve different purposes:

| Check | Command or file | Evidence |
| --- | --- | --- |
| Deterministic staging MCP gate | `npm run evals` → `results.md` | Live `tools/list` and `resources/list` declarations, all 30 case metadata mappings, five direct read-only calls |
| Manual model and client pass | `manual-pass.md` | First and final tool choice, key arguments and widget or text fallback for each of 30 prompts in claude.ai, Claude Desktop and ChatGPT |

The CI gate uses no model API and no paid service. It cannot establish that a model selects the right tool from a prompt or that a client renders a widget. Never report the 30 manual cases as automated eval results.

## Run the staging gate

Deploy staging and set `STEP18_EVAL_MCP_TOKEN` to a staging test user's OAuth access token with the seeded company selected. Store it in git-ignored `.dev.vars` locally and as `STAGING_EVAL_MCP_TOKEN` in GitHub Actions secrets. If needed, run `npm run eval:token` and sign in yourself. The helper saves the token without printing it. Rotate an expired token.

Run `npm run evals` from this step folder. CI runs the same script after the staging deploy. Any missing tool, resource, widget mapping, read-only annotation, expected argument property, or failed direct read-only call exits nonzero and blocks the protected production job. The script writes `results.md` only after all checks pass. This is contract and execution evidence, not a pass rate for model behavior.

The checked-in `tool-selection.json` supplies the 30 manual prompts and expected tool, argument subset and widget URI. Its `connectorSafe` flag marks cases whose expected tool is read-only. It does not authorize writes in CI. Read-only calls use the exact arguments for `sum-01`, `ord-01`, `q-01`, `q-02` and `ord-02`. The gate checks that January's `list_orders` first page, total count and cursor agree, then compares that total with `answer_business_question` for the same UTC dates. This allows new staging orders without silently replacing the independent business oracle. The 48-order seed answers in `../verification/oracle.md` apply only to a freshly seeded company and require a separate live comparison when company data changes.

## Run the manual pass

Copy `manual-pass.md` for each release commit. Connect a staging test user separately in claude.ai, Claude Desktop and ChatGPT. For each prompt in `tool-selection.json`, record the first tool selected, key arguments, and the widget rendered or the supported text fallback. Mark a failure even if a later retry succeeds, then record the final outcome and any change made. Use `../manual-test-plan.md` for the full 36-tool, 21-widget and role/isolation checks. A production release still needs the level 3 browser check and level 4 business oracle in `../VERIFICATION.md`.

Review confusable tools across all 30 rows and propose description or schema changes in `NOTES.md`. Re-run the deterministic gate after changing the server and repeat affected manual cases. A clean gate cannot substitute for the manual cross-client run.
