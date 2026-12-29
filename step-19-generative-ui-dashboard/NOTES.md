Live server: https://learn-mcp-step-19.sheikhhamza.workers.dev/mcp

# Step 19 notes: Intent-driven sales dashboard

Route: on my own

Hours: 2

## Plan

1. Copy Step 18 into an independent Step 19 Worker with its own Cloudflare and Neon resources.
2. Let the model select one of ten approved dashboard views from a plain-language request. Fill one composed MCP App card with company-scoped live data.
3. Check the dashboard in Claude and ChatGPT with two prompts per intent, then record the observed tool, view, sections and data state.
4. Test the server-side schemas, forecast baseline, empty states, tenant checks and text fallback before submitting.

## Done When

- [x] Step 19 has its own Worker name and live `/mcp` URL.
- [x] `show_sales_dashboard` offers ten views in one composed MCP App resource: `ui://stockroom/sales-dashboard-v1.html`.
- [x] The local manual evaluation report records 20 PASS results for Claude and 20 for ChatGPT; see [the case-by-case record](evals/dashboard-manual-pass.md).
- [x] Focused dashboard and widget tests pass (12/12), and `npm run typecheck` passes.
- [ ] Confirm the client identity and model-selected view for every manual case from the original conversations. Some Claude-attributed captures show a ChatGPT composer; 19 ChatGPT observations used evaluator-supplied views.
- [ ] Add a client-verified `claude.png` alongside `chatgpt.png`, showing the required distinct intents and widgets. The current Step 19 folder has other Claude-named captures, but no file named `claude.png`.
- [x] Complete the personal Reflection below.
- [ ] Review, commit, tag and push in GitHub Desktop, then submit the fork.

## IN MY WORDS

I built Step 19 so I can ask Stockroom a sales question in ordinary language and get one dashboard with the parts that answer it. The model chooses a view, while the server checks that choice and fills the card with data from my selected company. I tried the 20 prompts in the evaluation set and checked the tool, view and visible sections. The first overview question exposed a real mistake: it opened a forecast. After I clarified the view guidance and deployed the fix, the overview card showed the sales KPIs, monthly chart and next-step note I expected. I also learned that a direct connector call is useful for checking server output, but it does not show whether the model would choose the right view on its own.

## Build and decisions

- The model chooses a validated dashboard `view`; the server resolves the selected company and builds the approved sections. Tool inputs do not accept a tenant ID. The same figures are available as text when the MCP App cannot render.
- The ten views are `overview`, `compare`, `forecast`, `products`, `customers`, `cities`, `orders`, `draft`, `imports` and `reports`. Their expected section combinations and two prompts each are in [dashboard-intents.json](evals/dashboard-intents.json).
- The shared widget library provides KPI, chart, table, form and report components with consistent black and blue styling. Desktop and tablet panels use the available width; the narrow card remains readable in chat.
- The forecast is a simple next-quarter baseline: average revenue from the latest three completed UTC months, repeated for the three months of the next UTC quarter. It withholds a number when fewer than three complete months are available.
- Order drilldown is paginated. The draft view reads the user's current draft; a write still requires the existing review and confirmation flow. Import and report views show only records visible to the caller, with a clear empty state when none exists.

## Tests and client evidence

- Current local check: `npm run typecheck` passed.
- Current focused Workers check: `node node_modules/vitest/vitest.mjs run --config vitest.config.ts test/dashboard.test.ts test/widget-surface.test.ts` passed, 2 files and 12 tests.
- Current `npm run eval:dashboard -- report`: Claude 20 PASS, ChatGPT manual 20 PASS and ChatGPT connector 20 PASS. The [manual report](evals/dashboard-manual-pass.md) explains the evidence behind those counts. Direct connector calls verify tool output with a supplied view; they do not prove the model chose that view or that every section rendered visibly.
- The user reported a deployed correction to the first overview prompt after it initially selected a forecast. Preserve the original failed observation and the retest evidence when reviewing the final manual record.
- The current screenshots include [ChatGPT](chatgpt.png), [Claude drilldown](claude-drill.png) and [Claude forecast](claude-forecast.png). Confirm which client produced each capture before using it as submission evidence.
- Draft, import and report prompts returned note-only empty states for the tested user, so populated form, progress and report sections still need a user who owns those records.

## Generative UI versus a fixed screen

The composed card worked well for requests that need different combinations of the same approved parts: overview KPIs and chart, rankings with chart and table, paginated order rows, and an explainable forecast. A fixed screen could be simpler for a repeated single-purpose task such as checking one known import, but it would make users navigate away from the question when they need a different sales breakdown. The ten-view schema keeps the variation bounded and reviewable.

## Local setup

From this folder, use `npm ci`, `npm run typecheck` and the relevant Workers tests. Use `npm run eval:dashboard -- next claude` or `next chatgpt` to get each prompt, `record <client> <case-id>` to save what actually happened, and `report` to review the totals. Keep passwords, tokens and database URLs out of this file and committed screenshots.

## Practice

Practice: pending learner answers before opening the answer key.

## Reflection

- **What I learned:** A useful generative dashboard needs both model choice and server control. I can let the model choose among ten views, then use schemas and tenant-scoped queries to decide what data and sections actually appear. I also learned to check the rendered card, because a passing tool response alone does not prove the UI worked.
- **What was hard, and how I got past it:** The overview prompt initially selected the forecast view, so the result looked polished but answered the wrong question. I compared the prompt with the recorded tool call, tightened the skill's view guidance, deployed the change and retested the same prompt. I also had to separate empty draft, import and report states from real failures in the evaluation record.
- **What I will learn next on my own:** I want to test the draft, import and report views with records owned by the test user, and check how the same dashboard behaves in narrow Claude and ChatGPT panels. I will also practise reviewing screenshots against the actual tool calls so my manual results show model selection as well as server output.
