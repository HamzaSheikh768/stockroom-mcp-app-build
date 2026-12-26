# Evals

This folder holds two kinds of evals. They are separate and run by separate commands.

| Eval | Files | Command | What it proves |
| --- | --- | --- | --- |
| Retrieval evals | `retrieval.json`, `policy-*.json`, `product-*.json` | `npm run eval:retrieval`, `npm run eval:retrieval -- --ci` | Policy and product search find the right passage or product and abstain below the cutoff |
| Tool-selection evals | `tool-selection.json`, `results.md` (generated), `../manual-test-plan.md` | `npm run evals` | A real Claude model picks the right tool, key arguments and declared widget for 30 realistic Stockroom prompts |

## The tool-selection set

`tool-selection.json` has 30 prompts from a sales manager, sales staff and a company admin. Each case records:

- `persona` and `prompt` — what the user says
- `expectedTool` — the tool the model should choose
- `expectedArgs` — the key arguments it should send (a subset: extra optional arguments are allowed)
- `expectedWidget` — the `ui://` resource the tool advertises, or `null` for no widget
- `connectorSafe` — whether the case may run through the MCP connector as a read-only call

The 30 cases cover 28 of the 36 tools the staging server advertises. The eight tools without an automated case are `list_company_members`, `list_recent_events`, `view_draft`, `submit_draft`, `create_product`, `approve_report`, `update_company_playbook` and `remove_member`; they, and all 21 widget resources (4 dedicated app widgets and 17 tool-panel widgets), are covered by `../manual-test-plan.md`. The set deliberately includes date-edged prompts (exclusive end dates), write tools that require confirmation, a task prompt, and questions that should abstain or ask for confirmation. Every non-null `expectedWidget` in the file is one of the widgets the server actually declares and serves.

## Run it

1. Deploy the step 18 Worker to your staging URL (the URL in `.env.cloudflare` as `STEP18_WORKER_URL`).
2. Put the eval settings in your local, git-ignored `.dev.vars` (never commit real values):

   ```text
   ANTHROPIC_API_KEY=...
   STEP18_EVAL_MCP_TOKEN=...
   STEP18_EVAL_MODEL=claude-sonnet-5-6
   ```

   If you do not have `STEP18_EVAL_MCP_TOKEN` yet, deploy step 18 and run `npm run eval:token`. The helper registers a local OAuth test client in staging D1, opens the browser for a staging test user (sign in yourself, or create a staging-only test account), and saves the token to `.dev.vars` without printing it. `STEP18_EVAL_MCP_TOKEN` is an OAuth access token for a staging test user whose selected company is seeded. It is needed to read `tools/list` and for the connector's `authorization_token`. Use a staging-only test account and rerun the helper if the token expires. `STEP18_EVAL_MODEL` is optional; choose a model your Anthropic account can use.

3. Run:

   ```bash
   npm run evals                       # choice-only (30 cases) plus 8 read-only connector cases
   npm run evals -- --mode choice      # choice-only
   npm run evals -- --mode connector   # connector run only
   npm run evals -- --connector-limit 0 # all connector-safe cases
   ```

The script loads `.env.evals`, `.dev.vars` and `.env.cloudflare` if present. It reads the real tool definitions from the staging server's `tools/list`; it does not use a checked-in copy. Each run overwrites `evals/results.md` and exits non-zero if any case fails.

### Part 1: choice-only

The script sends each prompt to the Claude Messages API with the staging server's tool definitions and `tool_choice: { type: "auto" }`. Nothing is executed on the server. It reads the `tool_use` blocks in the response and compares the single chosen tool, its key arguments and the tool's declared `_meta.ui.resourceUri` with the case. This catches a description change that makes the model pick the wrong tool or arguments.

### Part 2: read-only connector run

For the first `--connector-limit` cases marked `connectorSafe` (default 8), the script attaches the staging server through the Claude API MCP connector (`mcp_servers` + `mcp_toolset`). Only tools whose `tools/list` annotation has `readOnlyHint: true` are enabled; write tools and destructive tools are disabled by a default-deny toolset. The connector really executes the read-only tool. The script reads `mcp_tool_use` blocks and records any `mcp_tool_result` with `is_error: true`. It cannot see widgets, so widget rendering is checked in the manual pass.

The connector requires an HTTPS server URL and the `mcp-client-2026-11-21` beta header. The API uses standard data retention for connector requests; do not send production data.

### Manual pass

Automated evals cannot show what each app renders or how it handles confirmations. After a passing automated run, fill in `../manual-test-plan.md` in claude.ai, Claude Desktop and ChatGPT. Use only your test users and test company; sign in yourself. Record a proposed description change for every failure, and re-run the automated set after changing a description.

## Review the whole tool set from the results

Do not stop at one red case. After a run, read `results.md` across all cases and look for tools that overlap or that the model confuses. Write the review in `NOTES.md` (or in the results discussion) using this shape:

| Observation | Tools involved | Proposed change | Decision |
| --- | --- | --- | --- |
| Example: two tools can answer the same question | `answer_business_question`, `get_sales_summary` | Merge or narrow one description | Merge |

Check at least: pairs that answer similar "what happened" questions, list tools that differ only by write vs read, and whether any tool was chosen for a prompt that should have asked for confirmation first. Propose merging, renaming or removing only when the overlap is real; let the learner decide each change before editing any description or schema.
