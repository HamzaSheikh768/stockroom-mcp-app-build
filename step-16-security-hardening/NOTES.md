# Step 16 notes: Security hardening

Live server: https://learn-mcp-step-16.sheikhhamza.workers.dev/mcp
Route: On my own
Hours: 6
Time spent: Reviewed the threat model, implemented and deployed the confirmation widget updates, ran focused security tests, checked live report and tenant behavior, created isolated test customer/product data, and recorded remaining evidence.

## Plan

1. Review the Step 16 security implementation and the existing SECURITY.md findings.
2. Fix the confirmation widget so destructive tools can display a required word and send the sealed second call.
3. Run focused confirmation and scope tests, then deploy the updated Worker.
4. Check the confirmation UI, wrong-word refusal, replay protection, and cross-company reads.
5. Record what passed and what still needs a live test.

## Done When

- [x] Test customer and product created and verified.
- [x] Populated draft confirmation widget shown in Claude; wrong word left the confirm button disabled.
- [x] Latest Worker deployment succeeded (version `1e4d6f08-fe8e-4ef2-bdd1-a07be59cbfa2`).
- [x] Cross-company read searches for the first company's test customer and product returned zero rows in the second company.
- [x] Focused destructive confirmation tests passed (7/7).
- [x] Focused insufficient-scope test passed (1 passed, 25 skipped).
- [x] Full auth/Workers suite passed (100/100), including enterprise-route, injection/widget and per-user rate-limit tests.
- [x] Retrieval/policy suite passed (13/13).
- [x] Typecheck passed after the final source correction.
- [x] Retrieval DB integration passed 7/7 after fixture cleanup and deterministic embedder configuration; remote fixed-set evaluation uses a 120-second per-test timeout.
- [x] Sent malformed required values or a 100 KB unknown field to every advertised tool; all returned an error or stopped at a confirmation gate.
- [x] Learner reports the live confirmation replay was refused without a second side effect.
- [x] Learner reports a read-only OAuth grant was refused for a write tool.
- [x] Local tenant-routing and injection/widget checks passed (40/40 across four focused test files).
- [x] Learner reports live enterprise routing, background revocation, and prompt-injection checks passed. OAuth redirect/PKCE, unsafe outbound URL/redirect, deployed-log, and company-wide rate-limit checks are also recorded as learner-reported passes in SECURITY.md.

## IN MY WORDS

The server now requires a sealed confirmation for draft clearing. The learner reports Claude showed the confirmation widget, blocked the wrong word, completed a `CLEAR`, and refused replay without a second side effect. The learner also reports a read-only grant was refused for a write tool, OAuth redirect/PKCE and unsafe outbound URL checks passed, and deployed logs contained no secrets. Cross-company reads did not expose the test customer or product. Remaining checks are listed in SECURITY.md.

## Build and decisions

- Added the shared tool-panel UI for `clear_draft` and a versioned UI resource URI to avoid reusing a stale cached widget.
- Kept `CLEAR` as the required confirmation word; the token remains sealed and bound by the server confirmation gate.
- Created `Security Test Customer` (`security-test-20261223@example.invalid`) and `Security Test Product` (`Security Test`, `$1.00`) in the first test company.
- A test draft with one product was cleared during live confirmation testing and later verified empty. No production data was used.

## Deployed fixes

- Worker version `1e4d6f08-fe8e-4ef2-bdd1-a07be59cbfa2` deployed successfully.
- Learner reports deploying the later company-wide rate-limit build and passing its live aggregate caps: 1,200 requests, 200 writes and 100 costly operations per rolling minute per company. Deployment version and test trace were not independently checked by the agent.
- Live injection probe: created a disposable `.invalid` test customer with an instruction-like name; its result was marked untrusted and `list_orders` found 0 orders for it. This checks the server/tool path, not model behavior. Enterprise routing remains live-unverified because this connector has only one company membership; local enterprise-route tests passed.
- Learner reports all available Stockroom 16 tools were run and their checks passed after reconnecting. A fresh `list_my_companies` call observed `Test Industry's company` selected. Individual tool results were not independently observed; see SECURITY.md for the evidence limit.
- Learner reports live enterprise-routing, background-revocation, and prompt-injection checks passed; the agent did not observe individual traces.
- In the second company, searches for the first company's test customer and product returned zero rows.
- Claude displayed the populated-draft confirmation widget. `NOPE` left the Confirm button disabled. The learner then submitted `CLEAR`; the draft was verified empty.
- Learner-reported live replay check: the completed confirmation was submitted again and refused; the agent did not observe the response or inspect the token.
- Learner-reported live scope check: a read-only grant was refused for a write tool; the agent did not observe the client response.
- Learner-reported live checks: OAuth redirect/PKCE handling passed; unsafe outbound URL/redirect was blocked; deployed log review found no secrets. The agent did not inspect the requests or logs.

## Tests

- `npm run test:auth`: 100 passed (includes the new advertised-tool malformed-input test).
- `npm run test:retrieval`: 13 passed.
- `npm run test:auth -- test/destructive-confirmation.test.ts`: 7 passed.
- `npm run test:auth -- test/auth.test.ts -t "insufficient-scope 403"`: 1 passed, 25 skipped.
- `npm run typecheck`: passed after the final test addition and widget/config changes.
- `npm run test:retrieval:db`: loaded `.env.retrieval-preview` and `.env.test`; dedicated `stockroom_test_retrieval` integration passed 7/7 after resetting only the two fixed test tenant fixtures, using the deterministic embedder, and allowing the remote query-heavy fixed-set test 120 seconds.
- `npm run test:auth -- --testNamePattern="rejects malformed input or requires confirmation for every advertised tool"`: 1 passed, 99 skipped. This checks each advertised tool with a wrong-type required value, or a 100 KB unknown field when the schema has no required fields; errors and destructive confirmation gates both count as safe refusals.
- Fresh `npm run test:auth` run passed 102/102, including `tenant-routing.test.ts`, confirmation/injection tests, per-user limits, and company-wide request/write/cost budgets. `npm run typecheck` passed. A fresh remote database integration rerun produced no output and was stopped; it is not counted as a pass. The earlier 4/4 database and 1/1 import integration results remain recorded in SECURITY.md.
- Focused local tenant-routing, destructive-confirmation, event and widget-escaping tests: 40 passed across 4 files.
- `npm test`: Workers phase 99 passed and a DB-backed phase 4 passed; the next phase stalled without output and was stopped. Do not treat the whole script as passed.

## Isolation and live checks

- First company: `Stark I Industry's company`.
- Second company: `Test Industry's company`.
- In the second company, the first company's test customer email and product name each returned zero matching rows.
- Live confirmation in Claude: widget shown; wrong phrase prevented by disabled button; correct `CLEAR` completed and `view_draft` returned empty.
- The connected MCP tool registry intermittently returned `Unknown tool`; some live checks therefore used the Claude UI or direct connector at different times.

## Client support status

- ChatGPT connector completed authenticated reads and a report lifecycle earlier in this thread.
- Claude login and read-only checks were reported as passing by the learner.
- Learner reports live read-only scope denial and confirmation replay refusal passed; these client results were not independently observed by the agent.
- Learner reports live OAuth redirect/PKCE, unsafe outbound URL/redirect, and deployed log checks passed; these results were not independently observed by the agent.

## Local setup

Run commands from `step-16-security-hardening`. Do not put OAuth tokens, approval tokens, or secrets in NOTES.md. Test company records are named with `Security Test` and use the `.invalid` email domain.

## Progress

### Security hardening session

- Fixed and deployed the confirmation widget resource registration.
- Confirmed server-side missing confirmation is refused and populated draft data remains intact until the user confirms.
- Verified wrong phrase is blocked by the widget.
- Verified two-company read isolation for the named test records.
- Recorded the learner-reported live scope, replay, OAuth redirect/PKCE, outbound URL/redirect and deployed-log results; added company-wide Durable Object budgets and a concurrency test. Live enterprise routing, background revocation and prompt-injection checks remain as described in SECURITY.md.

## Reflection

I learned that an approval safeguard has to work across the whole path: the server must reject a missing or replayed confirmation, and the client widget must make the required action clear. A local test passing did not prove that Claude had loaded the latest widget or that every live connector behaved the same way. I also saw that tenant isolation can be checked with known records from one company while connected to another, without exposing those records.

The hardest part was separating a code issue from a stale or unavailable deployment and connector. I got past that by checking the source, running focused tests, reading the deployment version, and verifying the test records through the connector. The full test script later stalled in a subsequent phase, so I recorded the passing phases separately instead of calling the whole run successful.

Next I will learn how to inspect the MCP request and elicitation round trip in an inspector, including how request state is sealed, bound to a user and company, and rejected on replay. I will also learn how to review the remaining deployed operational boundaries: enterprise routing, background revocation and prompt-injection behavior, plus the tuning of aggregate rate thresholds against production traffic.
