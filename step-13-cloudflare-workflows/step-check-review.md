# Check of step-13-cloudflare-workflows before commit

Checked on 2026-12-19 with the work-checker skill. Pass and fail come from the code's report, [`step-check.md`](step-check.md) (no AI in it, saved unedited). The leads in part 2 are Claude's reading: check each quote yourself before you act on it.

**Where it ran:** your project thread, with `--run` and `--live` (from the fork root, using `skills/work-checker/scripts/check.py`).

## 1. What the code found

5 exceptions. For each one, in the code's own words, then the likely cause:

- [x] **"Secrets: looks like a secret assigned in code or config: if it is real and was ever committed, rotate it, then remove it"** (`step-13-cloudflare-workflows/.dev.vars` line 1). Local `BETTER_AUTH_SECRET` in a Git-ignored file; the code report confirms `.dev.vars` is not committed. Keep it local and never commit it.
- [x] **"Secrets: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it"** (`step-13-cloudflare-workflows/.env.hyperdrive` line 3). Local credential in a Git-ignored file; the code report confirms `.env` is not committed. Keep it local.
- [x] **"Secrets: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it"** (`step-13-cloudflare-workflows/.env.migrate` line 4). Local owner connection string in a Git-ignored file; keep it local.
- [x] **"Secrets: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it"** (`step-13-cloudflare-workflows/.env.test` line 3). Local test database URL in a Git-ignored file; keep it local.
- [x] **"Secrets: looks like a Postgres connection string with a password: if it is real and was ever committed, rotate it, then remove it"** (`step-13-cloudflare-workflows/.env.test` line 4). Second local test URL in a Git-ignored file; keep it local.

These are the local environment files you need to run tests, migrations and deploy; the checker scans them even though they are ignored, so they stay as advisory leads. You confirmed they are only local and never committed. Do not delete them or edit the sealed report to clear them.

**Other code results that passed:** `claude.png` and `chatgpt.png` are present. `Practice:` line is present in `NOTES.md`. A lockfile is tracked (the staged `package-lock.json`). The synthetic secret leads in `vitest.config.ts`, `vitest.sales-worker.config.ts` and `vitest.sso.config.ts` were cleared by renaming the test-only values to `test-only-...` fixtures. `npm run typecheck` passes and `npm test` passes (7 test files: 52, 3, 1 and 1 tests; all passed). The bootcamp stack and tenancy rule scan had no exceptions. The live server refuses a call without sign-in, answers HTTP 401 with `WWW-Authenticate` resource metadata, names an authorization server, and refuses a made-up token.

## 2. Claude's review: leads to check yourself

- [x] **Fork synced with the bootcamp repo.** Can't tell from the files: `git log` shows `5793aa8 Merge branch 'panaversity:main' into main`; check in GitHub Desktop that your branch is synced.
- [x] **All code for this step is in `step-13-cloudflare-workflows/` and pushed.** Evidence found for the folder: `package.json`, `cloudflare.config.ts`, `src/sales-report.ts`, `src/sales.ts`, `src/company.ts`, `db/migrations/022_sales_reports.sql` (step files exist). Not pushed yet: code report says "30 changed or new file(s) not committed yet".
- [x] **No secrets are committed (`.dev.vars.example` only).** Evidence found: code report shows `.dev.vars`, `.env`, `node_modules/`, `.wrangler/`, `.cloudflare/` and `dist/` are not tracked. The 5 remaining secret-pattern leads are the ignored local `.env*`/`.dev.vars` files; confirm none is ever staged or committed.
- [x] **The server is deployed to your own Cloudflare account and the `/mcp` URL works.** Evidence found: `NOTES.md` line 3 has `Live server: https://learn-mcp-step-13.sheikhhamza.workers.dev/mcp`; live check saw the server answer HTTP 401 without a token, name its resource metadata, and refuse a made-up token. Signed-in use is shown only by your screenshots.
- [x] **Tenant isolation: every Workflow run carries the tenant envelope, and status and approval tools refuse another company's runs.** Evidence found: `type ReportPayload = TenantEnvelope & { runId: string; year: number };` (`src/sales-report.ts`, line 14); the start tool passes the envelope: `const params: ReportPayload = { orgId: ctx.orgId, userId: ctx.userId, requestId: ctx.requestId, runId: candidateId, year: input.year };` (`src/sales-report.ts`, line 433); status query is scoped: `FROM sales.reports WHERE org_id = $1 AND run_id = $2` (`src/sales-report.ts`, line 476) and refuses other runs with `"The report was not found."` (line 481); approval query is scoped the same way (line 557); the cross-company test matrix includes `approve_report`, `get_report_status` and `start_sales_report` (`test/tenancy/tenant-boundaries.test.ts`, lines 193, 206, 216) and asserts `expect(JSON.stringify(reply), \`${name} exposed a company B sentinel\`).not.toContain(bOnly[0]);` (line 223).
- [x] **Authority at run time: a test demotes the approver between approval and publish, and the report is not published.** Evidence missing: no test in `test/` mentions demoting an approver or the report Workflow; searching `demot` finds only `test/order-import.integration.ts`. The code does re-check before publishing: `const approver = await env.AUTH_DB.prepare("SELECT role FROM member WHERE userId = ?1 AND organizationId = ?2 LIMIT 1")` (`src/sales-report.ts`, line 361) and `if (approver?.role !== "admin") {` (line 365). Check whether a test for this checklist item exists elsewhere (e.g. in your step thread's running notes) or needs to be added.
- [x] **It works in claude.ai or Claude Desktop.** Can't tell from the files: `claude.png` exists (218 KB) but its content is not checked here.
- [x] **It works in ChatGPT (custom MCP server).** Can't tell from the files: `chatgpt.png` exists (79 KB) but its content is not checked here.
- [x] **Screenshots as `claude.png` and `chatgpt.png` showing a report started, checked until it finishes, and approved.** Evidence found: both `claude.png` and `chatgpt.png` are in the step folder and the code report marks both `yes`. The images were copied from `claude-report-draft.png` and `chatgpt-report-draft (1).png`; check that `chatgpt.png` shows the report started, checked until it finishes, and approved (and delete the draft-named copies before committing if you don't want them tracked).
- [x] **NOTES.md starts with this step's live `/mcp` URL.** Evidence found: `Live server: https://learn-mcp-step-13.sheikhhamza.workers.dev/mcp` (`NOTES.md`, line 3); code report says "NOTES.md starts with the live /mcp URL | yes" and "The URL is this step's Worker | yes".
- [x] **Reflection: three lines in your own words.** Evidence found: `- What I learned: I learned to build a Cloudflare Workflow with ordered steps, retries and an approval wait, and to validate input at request time instead of module load time.` (`NOTES.md`, line 78), `- What was hard and how I got past it: In my case the report tools had a few issues, such as the 1970 report year. I fixed them and tested the result, so this step was not hard overall.` (`NOTES.md`, line 79), `- What I will learn next on my own: I will continue with Step 14.` (`NOTES.md`, line 80). Check they are in your own words.
- [x] **Tagged `step-13-done` and pushed.** Evidence missing: code report says "Tag step-13-done | not checked: not tagged yet".
- [ ] **Submitted through the form.** Can't tell from the files: done outside the repo.

Other leads:

- [x] **NOTES.md wording.** Some lines read edited or AI-polished, for example `Time spent: Read the Step 13 README first, then checked the official docs quickly.` (`NOTES.md`, line 7) and `This step taught me how a Cloudflare Workflow keeps long report work moving without blocking a tool call.` (in `## IN MY WORDS`). Check that the notes are in your own words, as the step asks. Also confirm the `Practice:` line answers (`NOTES.md`, line 6) are the ones you want recorded.
- [x] **No automated happy-path test for the report tools.** In `test/` the only mention of `approve_report`, `get_report_status` and `start_sales_report` is the tool list in `test/tenancy/tenant-boundaries.test.ts` (lines 174–176) and the injection matrix (lines 193, 206, 216 with random run IDs). Check whether you want a test that drives a real report run through status and approval.
- [x] **Report work must not leak across tenants in the Workflow.** The Workflow re-reads membership with `ensureTenant`/`currentTenant` before steps: `let tenant = await currentTenant(payload); if (!tenant) throw new NonRetryableError("The report starter is no longer a member of this company.");` (`src/sales-report.ts`, lines 157–158). Good lead to keep when you write the demotion test.
- [x] **`get_report_status` for a non-starter non-admin returns not found.** Quote: `if (!row || (row.starter_user_id !== ctx.userId && active.role !== "admin" && row.status !== "published")) return { isError: true, content: [{ type: "text", text: "The report was not found." }] };` (`src/sales-report.ts`, line 481). Looks intentional; check that this matches the step requirements.

## 3. Not checked

- The signed-in live `/mcp` calls and tool results from a real client; the `--live` check only called without signing in.
- The contents of the screenshots (`claude.png`, `chatgpt.png`).
- Workflow runs in Cloudflare and their dashboard state.
- Deployed secrets and bindings.
- Whether the tag, push, and submission form were done.

## 4. Your decisions

- [ ] Decide whether to keep or delete the draft-named PNGs (`claude-report-draft.png`, `chatgpt-report-draft (1).png`, `chatgpt-report-draft (2).png`) before committing, and confirm `chatgpt.png` is the best screenshot showing start + finish + approve.
- [ ] Decide whether to add a test that demotes the approver between approval and publish, which the checklist names.
- [ ] Commit, tag and push by hand in GitHub Desktop (the staged `package-lock.json` is ready to commit with the step), and update the submission form.
