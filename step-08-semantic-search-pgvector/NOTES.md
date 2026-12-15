# Step 08 notes

The [Step 08 MCP Worker](https://learn-mcp-step-08.sheikhhamza.workers.dev/mcp) is deployed. The two synthetic demo companies can use both semantic tools through their verified organization IDs. The general release cutoffs remain unset. Local development still has its separate preview settings. Step 07's `list_products` still provides catalog lookup.

## Done When

- [x] Step 08 runs as its own deployed Worker with shared and dedicated tenant routes.
- [x] The two synthetic demo companies have separately scoped policy passages and embedded products.
- [x] Software Tech's company has the reviewed eight-rule sample policy and three embedded demo products.
- [x] The user-supplied connected-client responses cited the discount and return rules, abstained on the unsupported exchange-rate question, and found product P2.

The independent holdout, general release cutoffs, GitHub CI run, and a second client's prompt results are still pending. These are recorded as pending work, not checked as complete.

## IN MY WORDS

I learned that a search result needs usable evidence in the tool's readable response, not only in structured data. The first client run found matches but showed only status messages, so it could not cite a rule or a product. After the response was fixed, I checked the connected-client answers against the sample policy: a first-time buyer's 15% discount needs manager approval before it is quoted, an unopened return after two weeks is within the 30-day window and needs the original invoice, and the policy does not specify a foreign-currency credit exchange rate. The product search found the padded mailer, P2.

The hard part was separating retrieval from evidence the client could actually see. My next check is the same prompts in the other client, followed by the independent holdout and release cutoff decision. I should not treat a passing sample-company demo as proof that the general release gates passed.

## Local setup

Run commands inside `step-08-semantic-search-pgvector`. The local retrieval tests use the deterministic embedder; real-model embedding uses Workers AI and the token in the ignored `.env.embeddings` file. The guarded migration and embedding scripts use owner connection strings from ignored local settings. The Worker uses Hyperdrive to reach the shared `step-08` / `neondb` and dedicated `step-08-enterprise` / `stockroom_enterprise` databases. Do not put connection strings or tokens in committed files.

## Progress

### Verified locally

- The Worker builds and type-checks. The retrieval unit suite passed 6 tests and the inherited auth and tenant suite passed 28 tests.
- A disposable embedded PostgreSQL/pgvector smoke run applied migration 011, retrieved the correct cited line for 10 of 10 answerable questions, and abstained on both unsupported questions with the deterministic embedder. It also checked connector write denial, cross-company row visibility, and transaction-local context reset. This did not exercise Neon, Hyperdrive, or the Workers AI model.
- The Step 08 CI workflow includes a separate socket-based PostgreSQL/pgvector integration suite. It has not run on GitHub yet, and the local run stopped at setup because the disposable PostgreSQL connection URLs are unset.

### Real-model retrieval evaluation

#### HNSW and passage storage

Migration 014 adds cosine HNSW indexes to policy passages and embedded product descriptions. The inner queries order by the cosine distance operator with a small limit so PostgreSQL can use the index. The outer sort resolves ties by document and line or product ID. Tenant predicates and forced RLS apply during candidate selection. Iterative scans are transaction-local, and Postgres still chooses the plan.

In a disposable synthetic policy corpus, `EXPLAIN (ANALYZE, BUFFERS)` chose a sequential scan at 8 passages. At 1,000 passages it used `policy_passages_embedding_hnsw` in 5.7 ms, versus 18.9 ms for the exact sequential control. At 5,000 passages the comparison was 4.5 ms versus 125.3 ms. These are single-run local measurements without Workers AI or network time. The crossover depends on corpus size, cache and tenant selectivity. Compare top-three recall with the exact scan on representative tenant data before relying on approximate retrieval at scale.

Live after migration 014 and demo ingestion, each RLS-scoped connector saw 8 policy passages and 3 embedded products. The policy queries used `Bitmap Index Scan using policy_passages_pkey` and a distance sort. They ran in 0.267 ms on the shared route and 0.296 ms on the dedicated route. Both product queries used `Seq Scan on products` and a distance sort, at 0.122 ms and 0.128 ms respectively. These figures are database execution times from one run, excluding network and model work.

One 1,024-dimensional vector needs 4,104 logical bytes, about 3.91 MiB per 1,000. Measured with 1,000 short synthetic passages, the policy passage table with TOAST used 5.51 MiB and HNSW used another 7.82 MiB. Primary and foreign-key-related storage, other tables, WAL and Neon history can increase total storage. [pgvector storage and indexes](https://github.com/pgvector/pgvector#reference)

At 50 input tokens per passage, 1,000 passages cost approximately US$0.00059 to embed once at the published bge-m3 rate of US$0.0118 per million input tokens. That batch uses about 54 neurons. Query embeddings, policy evidence verification, and Neon storage are separate. [bge-m3 rate](https://developers.cloudflare.com/workers-ai/models/bge-m3/) · [Workers AI billing](https://developers.cloudflare.com/workers-ai/platform/pricing/)

The twelve questions in `evals/retrieval.json` cover two synthetic companies. Workers AI `@cf/baai/bge-m3` and a disposable local pgvector database returned the expected citation in the top three for 10 of 10 questions and abstained on 2 of 2. Both the preview cutoff of 0.5 and the tuned demonstration cutoff of 0.436624 passed. The tuned cutoff is the midpoint between the highest off-topic similarity (0.282221) and the lowest expected citation similarity (0.591027).

At 0.436624, the broader development set returned 12 of 12 expected citations but abstained on 0 of 12 near-misses. The paraphrases returned 6 of 6 expected citations with 0 of 2 correct abstentions. The highest near-miss similarity (0.660537) exceeded the lowest expected citation similarity (0.591027), so no single cutoff passed that set. Keep the release policy cutoff unset.

Policy search now checks coverage after the tenant-scoped vector lookup. A Workers AI model sees only the question and up to three passages from that company. It selects rules with verbatim evidence for the requested facts and conditions. Empty or unsupported citations return an abstention. A verifier outage or malformed response returns a retryable error with no passages. Explicit follow-up questions each require evidence before the server returns any passages. The coverage fixture includes foreign-currency credit, late fees, and questions for which only part of the answer is in policy. The shared policy permits some returns but provides no refund terms, so the fixed set now asks about return eligibility. The original refund question is retained as an abstention check.

At the 0.5 preview cutoff, the final real-model coverage check returned 2 of 2 expected citations and abstained on all 5 unsupported questions. The preceding full run at that cutoff returned 9 of 10 fixed-set citations and 2 of 2 abstentions. It missed the shared company's opened-defective-item return citation. It also returned 11 of 12 development citations and 10 of 12 abstentions, with two verifier network errors, and passed all eight paraphrase checks. The release cutoff remains unset.

The initial rerun at 0.5 missed the shared defective-item return rule even though it ranked first at 0.76974 similarity. The evidence verifier returned two valid quotes from that passage, and the server rejected the second quote as a duplicate. The server now verifies each quote and deduplicates the passage in its output.

After the fix, the real-model run returned 10/10 fixed-set citations, 12/12 development citations, 6/6 paraphrase citations, and 2/2 additional coverage citations at the passing development cutoffs. All 21 unsupported cases abstained across those sets. The independent holdout remains pending, so the release cutoff stays unset.

The frozen policy cutoff of -0.2258633247 passed a new synthetic check with 6/6 expected citations and 6/6 abstentions. These questions were written after freezing the cutoff and without inspecting their scores. This run used disposable local pgvector with real Workers AI. It did not use an independently authored holdout or deployed Hyperdrive.

The original product calibration mixed semantic questions with exact-code questions. It found no passing cutoff. Exact codes already use `list_products`, and the separate keyword comparison found all three expected products first. On the description-only set, the cutoff of 0.609244 returned 10/10 useful products and abstained on 12/12 unsupported requests. A fresh synthetic check at that frozen cutoff returned 5/6 useful products and abstained on 6/6 unsupported requests. It missed the shared tenant's packing tape when the question described securing seams on corrugated boxes. The product release cutoff stays unset.

Migration 013 describes the sample packing tape in terms of both cartons and corrugated boxes, and clears any embedding for the superseded sample description. The loader uses the updated description for new demo products and refreshes the exact old sample text. The prior failure set then passed 6/6 matches and 6/6 abstentions. Recalibration passed 10/10 matches and 12/12 abstentions at 0.596525. The reserve scored 6/6 matches and 5/6 abstentions because the query for a shelf-label printer surfaced the shelf label. The product release cutoff stays unset.

For product codes P1, P2 and P3, keyword lookup ranked the correct product first 3 of 3 times, semantic ranking 1 of 3, and the exact-first hybrid trial 3 of 3. Keep the existing `list_products` keyword lookup for explicit codes.

`npm run eval:retrieval -- --cutoff 0.5` replays the twelve policy questions and the additional coverage checks. `npm run eval:retrieval -- --product-codes` compares product-code rankings. CI uses `npm run eval:retrieval -- --ci` with deterministic embeddings and fails if either fixed-set count drops.

### Before release

Both Step 08 Hyperdrive bindings have been created with caching disabled and their IDs are saved in the ignored Cloudflare settings. The shared route uses `step-08` / `neondb`. The dedicated route uses the schema-only branch `step-08-enterprise` / `stockroom_enterprise` in the same `stockroom-mcp` project. Both saved owner and connector URLs match their respective branches. Both databases have migration 014. The two demo IDs are saved in the ignored migration settings.

The deployed Worker uses its own D1, KV and both Hyperdrive bindings. Live OAuth and authenticated MCP checks passed four queries for each demo login: sealed-goods returns, unsupported foreign-currency credit, padded mailer P2 and the tenant-specific introductory discount. The two demo logins are in the ignored `.cloudflare/step08-demo-logins.json` file. The MCP smoke run with disposable embedded pgvector also passed isolation, admin replacement, replay refusal, abstention and product search. Native local CI test URLs still need a disposable PostgreSQL with pgvector.

1. Create the isolated Step 08 resources and set the deployment values in ignored environment files, using `.env.example` as the variable list. Set the shared and dedicated company IDs to their new D1 organization IDs. Use direct owner URLs only for the guarded migration and loader scripts. Keep both Hyperdrive caches off and keep the Workers AI token in `.env.embeddings`.
2. Apply `npm run db:migrate:tenants`, seed the demo catalogs for both companies, and run `npm run embed`. To update a synthetic policy, first review it for all-member visibility and update the manifest digest over its UTF-8 contents with LF line endings. The loader rejects changed or unapproved source before either route is written.
3. Run `npm run eval:retrieval -- --kind policy` and `npm run eval:retrieval -- --kind product`. Keep the published development cases separate from holdout. If a repair calls for more development cases, pass a separate JSON file with `--extra-calibration` and rerun the entire development suite. Have a peer retain separately authored 12-case holdouts or keep them outside the implementation workspace and record their hashes before tuning. With the cutoff frozen, score each holdout using `npm run eval:retrieval -- --kind policy --holdout <file> --cutoff <value>` (use `--kind product` for products). Leave the corresponding cutoff blank if a gate fails.
4. In the isolated deployment, exercise both Hyperdrive routes with the same document ID and different rules. Check cross-company reads and writes with the connector role and record whether backend reuse was observed within the 60-second or 50-transaction probe. Run the 15% approval, incomplete-evidence, untrusted passage, and mislabeled-language checks in Claude and ChatGPT.
5. Use `npm run profile:retrieval -- --kind policy --concurrency 5` for direct-connect diagnostics on Step 08 targets. It compares three 100-request batches and reports AI and Postgres alongside total elapsed time. For the release measurement, repeat against the Worker over both Hyperdrive routes and compare its exact query plan with cosine HNSW on disposable data. Rehearse re-embedding with synthetic data. Keep exact search unless an index shows a repeatable improvement without regression.

Record real-model cutoffs, calibration bounds, holdout counts, client results, live isolation, timings, and tool status here once measured.

The reviewed terminal loader remains available. The admin-only `add_policy_document` tool requires migration 012. It asks for confirmation before embedding and checks the document revision again in the replacement transaction. Only submit material approved for every active member of the company.

### 2026-12-15

- The connected Stockroom-8 account identified Software Tech's company with the admin role. The company was verified as a single shared-tier organization and added to the Step 08 preview allowlist without removing the two synthetic demo companies.
- After explicit approval of the exact sample text, the eight rules from `data/policies/shared.txt` were published for Software Tech's company as `step08-sample-policy`, revision 1. A company-scoped read confirmed eight passages. Three sample products were loaded and embedded; `list_products` returned P2 Mailer ($2.25), P1 Packing Tape ($4.75), and P3 Shelf Label ($1.00).
- Real Workers AI and company-scoped database checks found the return rule at line 7, the discount rule at line 3, an abstention for the unsupported foreign-currency credit exchange-rate question, and product P2 for a lightweight padded envelope: 4/4 targeted checks passed. This verified the retrieval path, not the connected-client display.
- The first admin policy publish request through the connector returned `invalid_confirmation` before providing a token. The generic tool now uses a portable two-call approval token. Its policy-tool tests passed 3/3, and a non-publishing connector probe returned `confirmation_required`. The Step 08 Worker was redeployed; no earlier Worker was redeployed.
- The first user-supplied client run reported that policy and product tools returned only status messages. The tool's readable text now includes policy document IDs, line numbers and rule text, and product IDs and descriptions alongside `structuredContent`. Retrieval unit tests passed 13/13, TypeScript typecheck passed, and Step 08 was redeployed. A subsequent user-supplied connected-client run cited discount lines 3-4, return lines 7 and 9, abstained on the exchange-rate question, and found P2 with its description: 4/4 prompts passed in the client shown. The other client remains unverified.
- The latest local retrieval-database integration attempt stopped before running tests because the configured URLs did not satisfy its disposable `stockroom_test_retrieval` database guard. The independent holdout, general release cutoffs, and GitHub CI run remain pending. Four one-time Software Tech setup files were removed after checking references; no credential or `.env` file was changed during that cleanup.
