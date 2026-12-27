# Release Review Rules: Stockroom MCP Server (Step 18)

**Status: APPROVED - in force from 2026-12-26.**

This file defines the rules every production release of the Step 18 server is reviewed against before the learner approves production. It is written for a reviewer (Claude) and the learner. It was approved by the learner on 2026-12-26; the review record for the first release is below the template.

Approval of these review rules is not approval to deploy production. Production always needs its own approval on the protected GitHub `production` environment.

## Required sources

- [plan.md](plan.md) - the approved production plan (and any approved revised plan)
- [ARCHITECTURE.md](ARCHITECTURE.md) - architecture boundaries and rules
- [RELEASE.md](RELEASE.md) - release checklist, release gate from [agentic-app-verification.md](../docs/agentic-app-verification.md), rollback and post-release watch
- [manual-test-plan.md](manual-test-plan.md) - cross-client manual test plan
- `VERIFICATION.md` and `verification/` - the release evidence package for the exact commit being released
- The full release diff, CI results, staging eval results, and production configuration/workflow

## Severity definitions

Every finding is marked with one severity:

- **Blocking** - must be fixed (or, where a fact is wrong, corrected with evidence and re-checked) before production approval. While any blocking finding or required check is unresolved, production must not be deployed.
- **Important** - a real issue that should be fixed before release. If the learner chooses not to fix it, they must explicitly accept it in writing in the review record before approval; otherwise it is treated as blocking. Unresolved important findings cannot be silently dropped.
- **Minor** - polish, clarity or low-risk follow-up. Record it; it does not block production unless the learner decides otherwise.

Required checks are cumulative: a failed or missing required check is always blocking until re-run and passed on the exact release commit.

## Review criteria

### A. Does it do what the approved plan says, with no change outside it?

- [ ] The review pins the exact release commit and tag, and compares the diff against the previously deployed production release, not just the latest working tree.
- [ ] Every changed file and behavior maps to a section of the approved [plan.md](plan.md). Produce the mapping for the review record.
- [ ] No unapproved changes to tools, widgets, schemas, confirmation flows, auth/roles, dependencies, architecture boundaries, secrets handling, CI workflow, deployment modes, resource names, domains, queues, Workflows, Durable Objects or database migrations.
- [ ] The production mapping matches the approved plan as revised on 2026-12-27: new `learn-mcp-step-18-production` Worker, production-only D1/KV/Hyperdrive/Neon branch/queues/DLQ/Workflow/Durable Objects, the production `workers.dev` origin in `STEP18_PRODUCTION_WORKER_URL` (no custom domain in `worker.domains`, per the approved plan revision section 10), staging keeps its own resources and URL.
- [ ] Secrets handling matches the plan: only secret bindings in `cloudflare.config.ts`, per-environment values in Worker secrets/CI secrets/local untracked env files, eval-only values kept out of Worker bindings, production fail-closed checks intact.
- [ ] Workflow behavior matches the plan: tests on every push, staging deploy on `main` from a single build and `--prebuilt` deploy, staging eval pass-rate gate before production, manual approval on protected `production` environment, build once/mode consistency.
- [ ] Bootcamp-owned files (especially `README.md`) are unchanged by the learner/agent; only step working files (`plan.md`, `REVIEW.md`, `RELEASE.md`, `manual-test-plan.md`, `VERIFICATION.md`, `NOTES.md`) and code/config change as planned.
- [ ] **Departure rule:** if the work must depart from the approved plan, the reason is explained, the revised plan is written and explicitly approved by the learner, and the implementation matches the revised plan. An unapproved departure is blocking. Do not review it as passing just because it works.

### B. Tenant isolation, permissions and secrets

- [ ] Company, user, role and tier come only from the verified token / tenant module. No tool, resource or prompt takes `orgId`, `userId` or `companyId` as input, and there is no switch-company tool. Membership and role are re-checked against the database on every request where required.
- [ ] Every business row carries `org_id`; row-level security is forced (`USING` and `WITH CHECK` on `app.tenant_id`, set per transaction through one helper, connector role without `BYPASSRLS`). No query bypasses `forTenant`/`tenantQuery` or omits the tenant predicate; raw SQL and dynamic identifiers are reviewed by hand.
- [ ] KV keys, Durable Object names, cache keys and log fields are built with tenant helpers (`org:<orgId>:...`, `tenantKey`, `getUserState`, `getCompanyEvents`, company events name). No company can read or overwrite another company's settings, drafts, tasks, imports, events, policies, products or customers.
- [ ] Caller-dependent list/read/cache results use `cacheScope: "private"` where applicable; per-company skills and playbooks only list/serve that company's data.
- [ ] Background work (queues, Workflow steps, tasks, events, scheduled recovery) carries the tenant envelope and re-checks current membership and role in the database before every consequential write, send, payment, approval or action. Removed/demoted users stop with a clear reason; service-identity cron work uses least scope and logs that identity.
- [ ] Permissions are enforced in server code, not only in prompts: admin-only tools (settings, playbook, invitations, members, removal, product creation, import, policy publish, report approval) reject members with a clear error and change nothing. Rate/write limits, self-removal refusal, report visibility (starter/admin for drafts, active members for published reports) and per-user draft isolation hold.
- [ ] Confirmations are real gates: destructive/monetary/sensitive writes require the sealed confirmation token or plain fallback exact word; `requestState` is HMAC-sealed and bound to company, user, tool, arguments and expiry; tokens are single-use/replay-protected; wrong/expired/other-user confirmations are refused; nothing is written before confirmation; orders require server-reviewed total/integrity token/idempotency key.
- [ ] Secrets: no secrets, tokens, connection strings, `.dev.vars` contents, passwords, private keys or personal data are committed, logged, traced, returned in errors, pasted in screenshots/chat/docs or present in `.dev.vars.example` (placeholders only). Production and staging have separate values and resources; production does not read staging IDs or secrets; production config fails closed on missing or reused identifiers; Worker runtime uses no direct production connection string.
- [ ] Cross-tenant suites and security/confirmation/role tests pass on the release commit; errors and audit logs reveal no SQL, stack details, other-company data, raw emails or raw identifiers; audit logs use pseudonymous company/user IDs.
- [ ] Any leak, missing tenant predicate, missing role/membership check, unconfirmed consequential write or secret exposure is **blocking** and stops production immediately.

### C. Rules in `ARCHITECTURE.md`

- [ ] `bash scripts/check-architecture.sh` exits 0 on the release commit. Record the output summary in the review record.
- [ ] Review every rule R1-R10 manually for what the source checker cannot prove: accidental runtime `pg` imports through aliases/re-exports/dynamic imports; transaction/tenant-context control only in `src/postgres.ts`; tenant keys and Durable Object names only from `src/tenant.ts`; KV access limited to `src/company.ts` and the fixed `order-import-recovery-cursor`; secret reads restricted to `src/auth.ts` and `src/index.ts` as allowed; widget/page import boundaries; tool input schemas omitting tenant/user IDs even through composed schemas; strict Zod objects and structured content plus short text summary; background membership/role re-checks; every business row tenant-scoped with forced RLS.
- [ ] No rule in `ARCHITECTURE.md` and the code it governs changed in the same commit. Rule changes are proposed and approved in a separate commit from the code change.
- [ ] Any deliberate violation proof (for testing the checker) was reverted and not committed.
- [ ] Architecture check gaps that affect this release are covered by tests/manual review and noted; do not treat checker exit 0 as proof of runtime isolation.

### D. Tool schemas, descriptions and annotations

- [ ] Every tool input uses Zod 4 (strict objects where used here) with required fields, enums, length/range limits and refinements; no tenant/user/company IDs as input; output schemas return structured content alongside a short text summary; errors are clear and recoverable without opaque throws or leaked internals.
- [ ] Tool names and descriptions are written as prompts for the model: accurate, specific, unambiguous about when to use and not use them; no stale names or claims (for example, invitation tools must not claim an email was sent), no overlap that causes wrong tool selection without a recorded decision. Read `evals/results.md` across all cases to spot confusions, not only the pass/fail count.
- [ ] Tool annotations are correct: `readOnlyHint: true` only for tools that write nothing; `destructiveHint` set for destructive/consequential writes; `idempotentHint` matches whether retries are safe; `openWorldHint` accurate. Read-only tools do not consume write limits or require confirmation needlessly; write tools are gated as specified.
- [ ] Widget metadata matches actual resources: every declared `_meta.ui.resourceUri` / tool-panel widget URI (`ui://stockroom/...`) exists and is tested by `test/widget-surface.test.ts`; versioned URIs (v2 where used) match; no tool declares a missing widget and no stale widget expectations remain. Known current mismatch (`add_to_draft` expected widget in `evals/tool-selection.json` vs no `add_to_draft` widget config) must be resolved or explicitly accepted and recorded before production.
- [ ] Confirmation behaviors match tool descriptions and client flows: exact confirmation words/policies (`UPDATE`, `CREATE`, `CLEAR`, `SUBMIT`, `INVITE`, `REMOVE`, `IMPORT`, `APPROVE`, `GENERATE`, `PUBLISH`), form/plain fallback, no write before confirmation, idempotency and one-time tokens honored; staff vs admin denials are accurate.
- [ ] Automated eval expectations in `evals/tool-selection.json` match the current tool definitions and declared widgets; staging eval pass rate meets `STEP18_EVAL_MIN_PASS_RATE` (default 100%) on this commit; `evals/results.md` is for this commit. All tools absent from the 30 automated cases are covered by manual tests and results.
- [ ] Manual cross-client results for claude.ai, Claude Desktop and ChatGPT exist for the release's tool/widget changes, including documented support status and working text fallbacks where Tasks, Events, Skills or widgets are unsupported. Unsupported-extension status is not silently counted as pass.
- [ ] Breaking contract changes (tool names, fields, schema shapes, widget URIs, confirmation rules, auth audience/domain) are versioned, in the changelog, and have a client reconnect/transition plan. A change that breaks saved client prompts without notice is at least **important**, and **blocking** if it removes confirmation or security behavior.

### E. `VERIFICATION.md` matches the commit being released

- [ ] `VERIFICATION.md` exists in this step folder and its header names the exact commit hash (and tag/date) being released. Evidence from a different commit or a staging Worker built from another commit is stale and **blocking**.
- [ ] The required release gate from `docs/agentic-app-verification.md` was rerun **on staging for this commit** before production approval: the browser check (level 3) and the oracle comparison (level 4) were rerun, and `VERIFICATION.md` was updated with those results. A gate not run, missing, or run only against an older commit is **blocking**.
- [ ] Level 1 evidence: typecheck and architecture check results match the release commit.
- [ ] Level 2 evidence: automated test results (including cross-tenant and confirmation tests) and eval pass rate match the commit; CI run/provider and `evals/results.md` are linked or identified.
- [ ] Level 3 evidence: a real browser/agent check on staging using a test user in a test company; the learner signed in and the agent never typed passwords/secrets; evidence records what was seen (tools, widgets, data, screenshots, console/network issues) and covers all changed tool/widget surfaces; no private data or secrets appear in screenshots.
- [ ] Level 4 evidence: oracle answers were derived independently from server code and output (own SQL on seed data or a spreadsheet), the match rule was decided before running, and both the MCP structured result and the browser/widget result match. Required cases cover at least one exact money total, a ranking/top-N, a date edge, an empty result and a cross-tenant request.
- [ ] `VERIFICATION.md` records failures honestly, what changed after failures, and "What this does not prove" (honest limits, for example ChatGPT support gaps or data volumes). No fabricated results, no stale copy from Step 17, no claim that staging evidence proves production.
- [ ] Evidence files cited by `VERIFICATION.md` exist at those paths; links are valid; screenshots/evidence names are specific; the review record ties the evidence to the release commit.
- [ ] Production smoke evidence is added after deploy without replacing the staging gate evidence. It cannot repair a missing staging gate.

### F. Release mechanics and rollback readiness

- [ ] The [RELEASE.md](RELEASE.md) release record is complete for this release: version/tag, changelog entry, exact commit, previous known-good production Worker version/deployment ID as rollback target, migration state, eval pass rate, release gate evidence, rollout path, watch baselines/thresholds and named decision owner.
- [ ] Production config and resources pass fail-closed validation and reuse no staging resources; required production secrets/vars are present; protected `production` GitHub environment has required reviewers.
- [ ] Database changes use backward-compatible expand/contract migrations; migration order is safe for rollback; no destructive change in the release; queues/DLQ handling and idempotency are safe under retry.
- [ ] The practice rollback on staging (after review fixes) was completed and recorded in `NOTES.md`; the production rollback procedure in `RELEASE.md` is understood and executable, with no untested production-only assumption.
- [ ] No production deploy occurs while any blocking finding or required check is unresolved. No Claude-initiated commit, push, approval or deploy.

## Review procedure

1. Confirm this file has been approved (approval block below). If not, stop and ask the learner; do not review a release against an unapproved draft.
2. Pin the exact release commit and tag. Record it in the review record.
3. Read the approved plan, `ARCHITECTURE.md`, the release diff, workflow/config, `VERIFICATION.md`, release record and evidence files. Run or confirm the required local checks on that commit. Do not deploy.
4. Check sections A-F in order. For every weakness, record a finding with a severity (`blocking`, `important`, `minor`), evidence (file:line, command output, missing artifact) and required fix. Do not soften a blocking issue to move the release forward.
5. Fill the review record and give one verdict:
   - **BLOCKED** - at least one blocking finding is open or a required check/evidence is missing or failed. Production must not be deployed.
   - **READY FOR APPROVAL** - zero open blocking findings, all required checks pass on this exact commit, all important findings fixed or explicitly accepted in writing by the learner, minor findings recorded. The learner still separately approves the protected `production` environment.
6. If the fix changes the release commit, re-run the affected checks, re-run the release gate if the change can affect tools/widgets/schema/security/verification results, and update `VERIFICATION.md` and the release record. A fixed finding is closed only after the affected checks are rerun and the evidence is updated. Never carry forward old evidence as if it covered the new commit.
7. If a needed change departs from the approved plan, stop, explain why, update the plan and wait for explicit approval of the revised plan before continuing the review or deploy.
8. Only after `READY FOR APPROVAL` and the learner's production approval may the release proceed to deploy and the post-release watch in [RELEASE.md](RELEASE.md). If practice rollback was not yet done, complete it on staging before the production approval.

## Review record template

Copy this section into the review when reviewing a release (or add a dated instance below).

```markdown
## Review record - vX.Y.Z at <full commit SHA>

- Reviewer:
- Date (UTC):
- Release tag/commit:
- Approved plan revision:
- Diff reviewed against (previous production commit/tag):
- Required checks run / confirmed:
  - [ ] `npm run typecheck`
  - [ ] `bash scripts/check-architecture.sh`
  - [ ] CI tests incl. cross-tenant suites on this commit
  - [ ] Staging eval pass-rate gate on this commit
  - [ ] Manual cross-client plan rows for changed surfaces
  - [ ] Staging release gate rerun (browser check + oracle comparison)
  - [ ] `VERIFICATION.md` matches this commit
  - [ ] `REVIEW.md` approved; `RELEASE.md` record complete; practice rollback recorded

### Findings

| ID | Severity (blocking / important / minor) | Area (A-F) | Finding and evidence | Required fix | Status (open / fixed / verified) | Re-test evidence |
| --- | --- | --- | --- | --- | --- | --- |
| REL-001 | | | | | | |

### Verdict

- Blocking open: __ / resolved: __
- Important open: __ / accepted in writing: __
- Minor: __
- **Verdict: BLOCKED / READY FOR APPROVAL**
- Learner acceptance of unresolved important findings (if any):
- Production approval (learner, GitHub protected environment) date:
```

## Approval of these review rules

This draft is not in force until the learner approves it. Approval records agreement with the rules above only, not with any release.

- Approved by (learner): learner (approved in chat)
- Date: 2026-12-26
- Changes after approval require explicit re-approval.

## Review record - unreleased Step 18 at no release commit (working tree at 64b47ae)

- Reviewer: Claude (AI agent), against these approved review rules
- Date (UTC): 2026-12-26
- Release tag/commit: **none** - no release commit or release tag exists. Repository HEAD is `64b47aeedb31e983f784e3999c9db3a9922fdddf` (`step-complete`, tag `step-done-17`); all Step 18 files and `.github/workflows/step-18-deploy.yml` are untracked working-tree files. This review can pin only the working tree, not a release commit.
- Approved plan revision: **approved by the learner in chat on 2026-12-26** and recorded in [plan.md](plan.md) section 9 (mapping, staging `workers.dev`, separate `step-18-production`/`step-18-dev` Neon branches, staging auto-deploy + protected production approval). The learner reports production resources/environment variables are provisioned in their own environment files, which the agent does not read.
- Diff reviewed against (previous production commit/tag): no previous Step 18 production release exists. Reviewed the Step 18 working tree against Step 17 tracked files (commit `64b47ae`, tag `step-done-17`) and against [plan.md](plan.md). Bootcamp-owned `step-18-deploy-and-test/README.md` is unchanged (`git diff --quiet -- step-18-deploy-and-test/README.md` exit 0). Changed files map to plan sections 2-7 (environment descriptor/config, scripts, SSO config/provisioning, queue routing, workflow, release/review docs, tests); the plan approval itself is missing (REL-002).

Required checks run / confirmed (ticks below are working-tree only and cannot satisfy commit-pinned gates):
- [x] `npm run typecheck` - passed on working tree (exit 0; 2026-12-26). Not tied to a commit.
- [x] `bash scripts/check-architecture.sh` - passed on working tree: `Architecture check passed (14 rule checks).`
- [ ] CI tests incl. cross-tenant suites on this commit - no commit or CI run exists. Local full `npm test` on the post-fix working tree completed `FULL_TEST_EXIT=0` on 2026-12-26: base phase 17 files / 134 tests, then 4 / 1 / 1 / 20 / 1 / 2 / 3 tests across the database, Worker and cross-tenant phases, all passing. A first full re-run hit one 30s timeout in `test/tenant.test.ts` (`consumes an approval nonce only once even when retries race`); that file passed 9/9 alone and the second full run passed. Miniflare still logged 13 uncaught Workflow-engine exceptions during the tasks phase (`Engine was never started`, `instance.not_found`, `instance.cannot_terminate`) even though the phase reported passing and the run exited 0. Still untied to a release commit/CI (REL-012).
- [ ] Staging eval pass-rate gate on this commit - not run; `evals/results.md` is missing (REL-007). The `draft-01` widget expectation mismatch was corrected locally in the working tree (REL-004), but the gate cannot be verified until a release commit is deployed to staging.
- [ ] Manual cross-client plan rows for changed surfaces - `manual-test-plan.md` has 235 unchecked boxes and 1 checked box; no claude.ai, Claude Desktop or ChatGPT results for this step (REL-009).
- [ ] Staging release gate rerun (browser check + oracle comparison) - not run; no `VERIFICATION.md` or `verification/` (REL-008).
- [ ] `VERIFICATION.md` matches this commit - file does not exist.
- [ ] `REVIEW.md` approved [x]; `RELEASE.md` record complete [ ]; practice rollback recorded [ ] (`NOTES.md` absent; REL-010, REL-011).

### Findings

| ID | Severity (blocking / important / minor) | Area (A-F) | Finding and evidence | Required fix | Status (open / fixed / verified) | Re-test evidence |
| --- | --- | --- | --- | --- | --- | --- |
| REL-001 | blocking | A | No release commit or release tag exists. `git status --short` shows all Step 18 files and `.github/workflows/step-18-deploy.yml` untracked (`??`); HEAD is Step 17's `64b47ae`. Review criteria A require pinning the exact release commit/tag and comparing the release diff; without a commit no check or evidence can be tied to a release. | Learner reviews and commits Step 18 in GitHub Desktop (Claude must not commit), then provides the release commit SHA and records the release tag. Re-run the review against that commit. | open | - |
| REL-002 | blocking | A | **Original finding:** The plan was not approved. `plan.md` said "Implemented in code", section 2 said "Proposed mapping (needs your confirmation)", and section 9 listed five open questions, so implementing the proposed mapping without a recorded approval was an unapproved departure under the departure rule. | Learner confirms or revises the plan (environment mapping, hostname/zone, staging hostname choice, `step-18-production`/`step-18-dev` Neon branches, GitHub environment setup and approval flow) and records explicit plan approval in `plan.md`; then verify the implementation against the approved revision. | fixed | 2026-12-26: learner approved the proposed plan in chat; `plan.md` status, section 2 mapping and section 9 approval record updated with all five answers. Implementation matches the approved mapping/CI design as reviewed above. |
| REL-003 | blocking | A, F | Production environment inputs and resources are absent/unverified: no production hostname or zone, no `learn-mcp-step-18-production` D1/KV/Hyperdrive/queues/Workflow/Durable Object namespaces or `step-18-production` Neon branch, no `.env.production`, no production Worker secrets or GitHub environment vars/secrets, and no confirmed required reviewers on the protected `production` GitHub environment. `cloudflare.config.ts` correctly fails closed without these values. | Learner supplies the exact production hostname and confirms its zone, creates the separate production resources and Neon branches, sets production values/secrets in their own terminal and in the protected GitHub `production` environment with required reviewers, and confirms `STEP18_PRODUCTION_*` values validate and differ from staging. | open | 2026-12-26: learner reports production resources, environment variables and secrets are created/set in their own environment files; agent does not read those files. Still needs CI/learner evidence that fail-closed production config validates, resources differ from staging, production D1/Neon migrations are applied, and protected `production` reviewers are configured. |
| REL-004 | blocking | D, E | **Original finding:** `evals/tool-selection.json` case `draft-01` expected widget `ui://stockroom/tool-panel/add_to_draft-confirm-v1.html`, but `add_to_draft` is registered in `src/sales.ts:1191-1207` with no widget `_meta`, `src/tool-ui-config.ts` has no `add_to_draft` entry, and `test/widget-surface.test.ts` serves only 4 app widgets plus 17 tool-panel widgets (21 resources). The choice-only eval scores `widgetMatch` false, so `draft-01` fails and the default 100% staging eval gate cannot pass. | Resolve with an approved choice: either add a real `add_to_draft` tool-panel widget (config, bundle, tool registration, tests, resource counts, manual plan) or correct `evals/tool-selection.json` to expect no widget (`null`) and update the manual plan/docs. Rerun tests and evals and update the review record. | fixed (local) | 2026-12-26 working tree: `draft-01` `expectedWidget` corrected to `null`; `manual-test-plan.md` row O6 and `evals/README.md` aligned to no widget; `npm run test:workers -- test/widget-surface.test.ts` passes 3/3. Not commit-pinned or staging-eval-verified yet (REL-007, REL-012). |
| REL-005 | important | D | **Original finding:** The `create_product` tool-panel form config in `src/tool-ui-config.ts:24-26` declared fields `productId`, `name`, `categoryId`, `catalogPrice`, while the strict input schema in `src/sales.ts:109-113` requires `{name, category, catalogPrice}` and assigns the product ID server-side. Submitting the form sends mismatched keys (missing required `category`, extra `productId`/`categoryId`), so the form path fails validation; manual-test-plan rows B2/P11 only note ignoring the extra Product ID field. | Align the form fields to the tool schema (`name`, `category`, `catalogPrice`) and update `manual-test-plan.md` rows and widget tests, or have the learner explicitly accept the finding in writing before approval (otherwise it is treated as blocking). Rerun affected tests and browser check. | fixed (local) | 2026-12-26 working tree: `src/tool-ui-config.ts` `create_product` fields aligned to `name`/`category`/`catalogPrice`; `manual-test-plan.md` rows B2/P11 updated; `test/widget-surface.test.ts` cross-checks form keys against the strict schema and requires string price fields; widget tests pass 3/3; typecheck and architecture pass. Browser re-test still pending on staging (REL-008, REL-009). |
| REL-006 | important | D, E | **Original finding:** Stale Step 17 eval artifacts and inaccurate eval documentation remained in the Step 18 folder: `evals/Result/result.md` was headed "Step 17 eval results" with manual 30/30 scores and "automated eval was skipped"; `evals/Result/manual-pass.md` named `learn-mcp-step-17.sheikhhamza.workers.dev`; `evals/README.md` claimed coverage of every advertised tool and "15 tool-panel widgets", referred to `manual-pass.md`/`results.md` paths that did not match this folder, while the actual surface is 36 tools and 21 widgets (17 tool-panel) and the 30 cases cover only 28 unique tools (8 tools absent: `list_company_members`, `list_recent_events`, `view_draft`, `submit_draft`, `create_product`, `approve_report`, `update_company_playbook`, `remove_member`). | Remove or clearly archive the Step 17 artifacts from Step 18 so they cannot be mistaken for Step 18 evidence; generate genuine Step 18 evidence; correct `evals/README.md` counts, coverage statement and file paths to match the actual 36 tools / 21 resources / 30 cases (plus `manual-test-plan.md`). | fixed (local stale artifacts and docs) | 2026-12-26 working tree: removed `evals/Result`; also removed a stale byte-identical copy of Step 17's `verification/` folder from Step 18 so it cannot be mistaken for Step 18 gate evidence; `evals/README.md` now states 30 cases / 28 of 36 tools / 21 resources (4 app + 17 tool-panel), lists the 8 uncovered tools and correct paths; `scripts/evals.ts` footer points to `../manual-test-plan.md`; stale-key grep clean. Genuine Step 18 results/evidence remain blocked on REL-007, REL-008 and REL-009. |
| REL-007 | blocking | D, E | `evals/results.md` does not exist. No staging eval pass-rate gate run exists for any Step 18 commit, and the CI workflow's staging job is designed to gate production on it. The only eval results present are stale Step 17 manual files (REL-006). | After the release commit exists and is deployed to staging, run the staging eval gate (`node scripts/evals.ts --environment staging`, threshold default 100%) on that commit with a staging-only test user/token, keep `evals/results.md`, confirm pass rate meets threshold, and link the CI run and results in `VERIFICATION.md`. | open | - |
| REL-008 | blocking | E | `VERIFICATION.md` and `verification/` are absent. The required release gate from `docs/agentic-app-verification.md` was not rerun on staging for a release commit: no browser check (level 3), no oracle comparison (level 4), and no commit-pinned level 1/2 evidence. `VERIFICATION.md` cannot be written for an unpinned working tree. | After the release commit and fixes, deploy that commit to staging, run the browser check with the learner signing in as a test user (agent never types passwords) covering changed surfaces, and rerun the oracle comparison with independently derived answers (own SQL/spreadsheet) covering at least an exact money total, ranking/top-N, date edge, empty result and cross-tenant request; write `VERIFICATION.md` naming the exact commit/tag/date with all four levels, failures/changes, and limits. | open | - |
| REL-009 | blocking | D, E | The cross-client manual test plan has not been run. `manual-test-plan.md` contains 235 unchecked boxes (1 checked) covering all 36 tools and 21 widget resources across claude.ai, Claude Desktop and ChatGPT; no Step 18 manual results exist. The Step 17 manual pass cannot count. | Run the manual plan on staging in claude.ai, Claude Desktop and ChatGPT after fixes, using test users/companies only; record pass/fallback/unsupported status per row, update the plan checkboxes and record results in `NOTES.md` or `VERIFICATION.md`. | open | - |
| REL-010 | blocking | F | Release mechanics are incomplete: `CHANGELOG.md` and `NOTES.md` are absent; the `RELEASE.md` "Release record" table is an unfilled template with no version/tag, commit SHA, previous known-good production Worker version/deployment ID, staging/production URLs, release date/approver, migration state, eval pass rate, gate evidence, rollout path, watch thresholds/decision owner or rollback target. Production custom-domain/origin change also affects OAuth/token audience and needs a client reconnect note in the changelog. | Complete the `RELEASE.md` release record for the pinned release commit, create `CHANGELOG.md` with version, changes, breaking/reconnect notes, migration order, gate summary and limits, and record release/rollback notes in `NOTES.md`. Use a semantic release tag separate from `step-18-done`. | open | - |
| REL-011 | blocking | F | The practice rollback on staging required after review fixes has not been performed or recorded in `NOTES.md` (`NOTES.md` is absent). The production rollback procedure in `RELEASE.md` is therefore untested in action, and the rules require practice rollback before production approval. | After blockers are fixed and staging is deployed, perform the practice rollback on staging only (using Cloudflare versioned deployments as described in `RELEASE.md`), then restore the intended staging version; record versions/deployment IDs, commands/outcomes and any difficulties in `NOTES.md`. Do not touch production. | open | - |
| REL-012 | blocking | B, C | **Original finding:** The release test results were not tied to a release commit and no CI run existed. Local full `npm test` on the initial working tree completed exit 0 on 2026-12-26 (base phase 17 files / 132 tests plus all database, Worker and cross-tenant phases passed), and the diff shows tenant/role/confirmation logic preserved from Step 17. However Miniflare logged uncaught Workflow-engine exceptions during one phase while the phase still passed, and the rules require checks to pass on the exact release commit (including CI). | After the release commit exists (after fixes), rerun `npm test` and obtain a green CI run including `scripts/check-architecture.sh`, typecheck, unit/integration and cross-tenant/security/confirmation/role suites; investigate/record the Workflow-engine uncaught exceptions; record results in this review record and `VERIFICATION.md`. | open | 2026-12-26 post-fix working tree: full `npm test` exited 0 on the second run (base 17 files / 134 tests, then 4 / 1 / 1 / 20 / 1 / 2 / 3 tests, all passed). First run hit a transient 30s timeout in `tenant.test.ts` approval-nonce race; isolated file passed 9/9. 13 uncaught Miniflare Workflow-engine exceptions still logged during the passing tasks phase (`Engine was never started`, `instance.not_found`, `instance.cannot_terminate`); root cause not yet investigated. Not commit-pinned / no CI run. |
| REL-013 | minor | D | **Original finding:** Stale count comments: `src/tool-ui-config.ts:2` said "these 15 tools" while 17 configs exist; `src/tool-widgets.ts:14-15` said "31 tools" while the server exposes 36 tools. | Update comments to reflect the actual counts when touching these files (after REL-004/REL-005 decisions). | fixed (local) | 2026-12-26: comments updated in `src/tool-ui-config.ts` (17), `src/tool-widgets.ts` and `scripts/build-widgets.ts` (17 tool-panel tools); grep for stale 15/31 counts clean; typecheck passes. |
| REL-014 | minor | D | **Original finding:** `test/widget-surface.test.ts` only checked that configured tool-panel URIs exist and are served; it did not cross-check registered tools' `_meta.ui.resourceUri` against existing resources nor validate `evals/tool-selection.json` `expectedWidget` values. This gap is why REL-004 was not caught by tests. | Add a test that every declared tool widget URI exists and that every eval `expectedWidget` exists on the listed tool's metadata or is `null`; also check configured tool-panel form field keys against tool input schemas. | fixed (local) | 2026-12-26: `test/widget-surface.test.ts` now checks `create_product`/`create_order` form keys and string price kinds against schemas, verifies every configured tool-panel URI is served, and checks every non-null eval `expectedWidget` exists and matches config URIs for panel tools; the test failed on the pre-fix mismatch, then passed 3/3 after REL-004/REL-005 fixes. Typecheck and architecture check pass. |

### Section notes

- **A (plan and scope):** Changed source/config files map to plan sections 2-7 (descriptor/config/scripts, SSO, queue routing/suffix classifiers, workflow, tests, release/review docs). Bootcamp `README.md` is untouched. The plan was approved by the learner in chat on 2026-12-26 and recorded in `plan.md` (REL-002 fixed). Remaining blocking gaps are procedural/production-verification gaps: no release commit (REL-001), production provisioning reported by learner but not yet verifiable/verified in CI (REL-003), and commit-pinned staging/release evidence.
- **B and C (tenant isolation, permissions, secrets, architecture):** Diffs against Step 17 show tenant/role/confirmation logic unchanged apart from Step 18 key/queue-name routing and service identity strings; no tenant/user ID inputs, confirmation bypass or secret exposure found in the reviewed diff. `scripts/check-architecture.sh` passed 14 rule checks and `ARCHITECTURE.md`/checker changed only the Step number, not rules. Test/CI evidence on a commit is still required (REL-012).
- **Secrets scan:** No real secret values found in the working tree; matches are placeholders/tests only. `.dev.vars.example` contains placeholders only.
- **Post-review working-tree fixes (2026-12-26):** REL-004/005/006/013/014 were addressed locally as detailed in their re-test evidence. The stale `verification/` folder found in Step 18 was byte-identical to `step-17-testing-and-observability/verification` and was removed; no Step 18 gate evidence exists yet. `npm run typecheck`, `scripts/check-architecture.sh` and `test/widget-surface.test.ts` (3/3) pass; the full local `npm test` passed on the second post-fix run (exit 0, 17 base files/134 tests plus 4/1/1/20/1/2/3 phase tests) with 13 uncaught Miniflare Workflow-engine exceptions still logged in the passing tasks phase (REL-012).

### Verdict

- **Verdict: BLOCKED**
- Post-review local fixes (2026-12-26, **uncommitted working tree only, not release-commit evidence**): REL-004 `draft-01` aligned to no widget (`null`); REL-005 `create_product` form fields aligned to schema; REL-006 stale Step 17 `evals/Result` and stale copied `verification/` removed and `evals/README.md`/`scripts/evals.ts` corrected; REL-013/REL-014 count comments and widget/eval/schema tests fixed. `npm run typecheck`, `scripts/check-architecture.sh` and `test/widget-surface.test.ts` (3/3) pass. REL-004's staging eval-gate re-run and REL-005's browser re-test are still required and covered by open blocking findings REL-007/REL-008/REL-009; REL-012 full re-test/CI still required.
- Blocking open: 9 / resolved: 1 (REL-002 fixed via recorded plan approval; REL-004 fixed in working tree but counted open until commit-pinned staging eval)
- Important open: 0 / accepted in writing: 0 (REL-005, REL-006 fixed in working tree; re-test evidence is commit/staging work in REL-007/REL-008/REL-009)
- Minor: 0 open (REL-013, REL-014 fixed in working tree)
- Notes (2026-12-26): learner also reports production resources, environment variables and secrets are provisioned in their own environment files. Agent cannot access those files; this does not close REL-003 until CI/learner evidence confirms fail-closed production config, staging/production separation, migrations and protected reviewers.
- Learner acceptance of unresolved important findings (if any): none needed for REL-005/REL-006 if the local fixes remain unchanged in the release commit; verifier must confirm on the release commit.
- Production approval (learner, GitHub protected environment) date: not requested - production must not be deployed while blocking findings and required checks are open.

## Progress update - 2026-12-27 (still BLOCKED)

Recorded by the agent from direct commands/API responses; this is an interim update, not a final release review or release approval.

- Release candidate commit exists: `34ce06deb2a8de92a8a137506f534e6cb9c21351` on `main` with submission tag `step-done-18`; bootcamp `README.md` unchanged. No semantic release tag (`vX.Y.Z`) or `CHANGELOG.md` yet (REL-001 / REL-010 still open in part).
- Working tree local checks on this clean commit (2026-12-27 PKT): `npm run typecheck` exit 0; `bash scripts/check-architecture.sh` -> `Architecture check passed (14 rule checks).` exit 0. Full local `npm test` and commit-pinned CI remain unverified (REL-012).
- CI run `51977572464` on `step-18-deploy.yml` is still failed (`test` green, `staging` failed after 12s, `production` skipped) and has not been re-run; no CI staging deploy/eval gate has passed (REL-007, REL-012).
- Staging was manually deployed from `34ce06d` prebuilt build (deployment `490b49ad-a5ba-4d3c-a0a6-2b385c12a11c`, version `ad3e583a-0ac2-4e5b-90fe-bbb798039aff`); later secret updates created versions #2/#3, current version #3 `86790e31-75ce-4edf-9394-7e59cfa6c341`. Smoke: `/sign-in` 200, unauthenticated `/mcp` 401. Staging eval gate, browser check, oracle comparison and `VERIFICATION.md` remain absent/not run (REL-007, REL-008, REL-009).
- REL-011 practice rollback: **done on staging 2026-12-26 UTC** and recorded in `NOTES.md`. Attempting version #1 from version #3 first failed HTTP 400 `[10220] A secret has changed since this version was active`; retry with `--bypass-deployment-checks` succeeded (deployment `f690afa2-3b91-4635-9942-3800b12eafbd`, version #1, `/sign-in` 200 / `/mcp` 401), then restored version #3 (deployment `b204a590-55af-4994-a712-267094c13b82`, `/sign-in` 200 / `/mcp` 401). The bypass requirement must be documented in the production rollback runbook; no production traffic was touched.
- Production provisioning verified/partly advanced: KV title corrected to `learn-mcp-step-18-production-settings` (ID unchanged); new D1 `learn-mcp-step-18-production-auth` created (`b48a51bd-2aff-402e-939f-d99d964a87ac`), auth migrations 0001-0003 applied, local `.env.cloudflare` updated (GitHub `PRODUCTION_AUTH_D1_ID` still needs learner update); six production queues created; old malformed D1 `earn-mcp-step-18-production-auth` remains unused.
- REL-003 remains **open**: `learn-mcp-step-18-production` Worker not deployed/exist; `PRODUCTION_HYPERDRIVE_ID` blank and production Hyperdrive missing (needs clean `step-18-production` Neon branch and learner-run `cf hyperdrive create`); `cf zones list` shows no zones. **Plan revised and approved 2026-12-27:** production now uses its own `workers.dev` origin `https://learn-mcp-step-18-production.sheikhhamza.workers.dev/` (no custom domain); `src/deployment-environment.ts`, `cloudflare.config.ts`, tests, `.github/workflows/step-18-deploy.yml`, `plan.md` and `RELEASE.md` were updated to match. The learner reports the `step-18-production` Neon branch exists and will supply the production Hyperdrive ID. Production secrets/GitHub vars/protected environment reviewers still not verified; GitHub variable `PRODUCTION_WORKER_URL` and new `PRODUCTION_AUTH_D1_ID` must be saved by the learner.
- Plan revision verification (working tree, not commit-pinned): `npm run typecheck` and `bash scripts/check-architecture.sh` exit 0; targeted deployment-environment tests pass (5/5). Full tests/CI on a commit still pending.
- Production provisioning advanced 2026-12-27: Hyperdrive `learn-mcp-step-18-production` created (ID `a81fb661472547efb5888e6caf070b64`) and query caching disabled (`caching.disabled: true` verified). Production Neon branch `step-18-production` has all 26 migrations applied; ledger checksums for `025_events.sql` and `026_event_outbox_sequence_grant.sql` were comment-only mismatches from a Step 15 baseline and were repaired after hash verification. Local production descriptor resolves with distinct production resources and `npm run build:production` passed (exit 0; local build only, not a production deploy). Production Worker still not deployed; production secrets/GitHub vars/protected environment reviewers still need verification (REL-003 remains open).

Verdict remains **BLOCKED** with the same blocking findings open except REL-011 now verified complete; production must not be deployed.
