# Run the 20 dashboard prompts

The cases in `dashboard-intents.json` have two prompts for each of ten intents. Every case expects `show_sales_dashboard` and the single composed MCP App resource `ui://stockroom/sales-dashboard-v1.html`. The expected `view` and section kinds differ. The `tools` array lists supporting data capabilities; it does **not** mean the model should open separate cards for them.

## Prepare

From `step-19-generative-ui-dashboard/` in PowerShell:

```powershell
npm run eval:dashboard -- check
npm run eval:dashboard -- prepare
```

`prepare` creates `evals/dashboard-observations.json` and `evals/dashboard-manual-pass.md`. It preserves any recorded results. No API key or model account is needed for these commands.

## Run in both clients

Use the same deployed Step 19 `/mcp` Worker and the same test company in Claude and ChatGPT. Connect the Worker through each client's MCP connection. For draft, import, and report cases, use a test user with those records if you want to verify the populated widgets. Otherwise mark `--data empty` and check the supported note-only state.

1. Run `npm run eval:dashboard -- next claude` and copy the printed prompt into a **new Claude chat**. A fresh chat per case keeps previous tool calls from biasing selection.
2. Inspect the tool call. Record the tool name and the `view` argument actually sent. Look for one composed dashboard card and its visible KPI/chart/table/form/progress/report/note sections. Do not infer a tool call from the final prose.
3. Run `npm run eval:dashboard -- record claude overview-1` with the printed case ID. The interactive recorder asks for the observed tool, view, whether the widget rendered, visible section kinds, data state, notes, and optional evidence link or screenshot path. Enter `yes` for the widget only if the composed card appeared; enter `no` if only text appeared.
4. Repeat `next` and `record` until Claude's 20 cases are done. Then repeat in ChatGPT using `next chatgpt` and `record chatgpt <id>`, again with a new chat per case.
5. Run `npm run eval:dashboard -- report` to regenerate the score table and inspect `evals/dashboard-manual-pass.md`. Keep `dashboard-observations.json` with it so each verdict can be reviewed.

You can also record without interactive questions, for example:

```powershell
npm run eval:dashboard -- record claude overview-1 --tool show_sales_dashboard --view overview --widget yes --sections kpi,chart,note --notes "One composed card rendered"
npm run eval:dashboard -- record chatgpt imports-1 --blocked "MCP connection unavailable"
```

If you need to correct an observation, rerun `record` with `--replace yes`. A missing record stays **PENDING**; a connection problem entered with `--blocked` stays **BLOCKED**. The script never marks either as a pass. A visible card with the wrong tool, view, widget, or sections is **FAIL**. For an empty draft, import, or report, enter `--data empty` (or answer `empty`) and record the visible `note` sections; those are accepted only for those three views.

The script cannot make Claude or ChatGPT choose tools for you. The existing `npm run evals` command is a separate, direct MCP contract check and needs `STEP19_EVAL_MCP_TOKEN`; it does not measure either client's model choice or rendering. Do not put tokens, passwords, or private customer data into notes or screenshots.

The [ChatGPT connector checks](dashboard-chatgpt-connector.md) record 20 direct, read-only calls against the connected live server. The manual report records those calls with their method stated in each note. They verify response views and section kinds, but do not measure automatic model selection because the evaluator supplied each `view`.

The [screenshot review](dashboard-screenshot-review.md) maps the user-reported Claude manual captures and later retests to the 20 cases. It records the earlier wrong view for `overview-1` and the corrected post-deploy result. Some images show “Ask ChatGPT” in the interface, so the client attribution is user-reported rather than independently verified.
