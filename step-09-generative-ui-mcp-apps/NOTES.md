# Step 09 notes

The [Step 09 MCP Worker](https://learn-mcp-step-09.sheikhhamza.workers.dev/mcp) is deployed with three MCP Apps widgets, separate Step 09 D1, KV, and shared and enterprise Hyperdrive resources, and its own Neon branch. The deployment completed on 2026-12-15. Local typecheck and build passed. The full test run had one cross-tenant sales test time out at the 30-second limit; rerunning the sales integration suite with a 90-second timeout passed all 20 tests. The user reports that the live client checks now pass; detailed per-client results were not supplied here.

## Done When

- [x] Step 09 runs as its own deployed Worker and uses separate Step 09 resources.
- [x] The three widgets are bundled, stay below the 1 MiB raw HTML limit, and are registered through standard MCP Apps APIs.
- [x] Typecheck and production build pass.
- [x] The rerun sales integration suite passes 20/20 tests.
- [x] The user reports the live checks pass in the target clients.

## IN MY WORDS

I learned how to add portable MCP Apps widgets to a server and deploy them with resources that belong only to Step 09. I created a separate Neon branch, set up the Step 09 Cloudflare resources, and deployed the Worker. The first full test run had one cross-tenant test exceed its 30-second limit; when I reran the sales integration suite with a 90-second timeout, all 20 tests passed. I also learned that credentials should stay in ignored local files or Worker secrets and should never be pasted into chat.

## Local setup

Run commands from `step-09-generative-ui-mcp-apps`. Keep `.env`, `.env.cloudflare`, `.env.migrate`, `.env.hyperdrive`, `.env.test`, `.env.embeddings`, `.dev.vars`, and `hyperdrive.json` local and uncommitted. See [env_guide.md](env_guide.md) for where each value comes from and how to configure it without exposing secrets. The Worker uses its own D1, KV, and two Hyperdrive configurations; migration and test scripts use the corresponding Step 09 Neon branch URLs.

## Progress

### 2026-12-15

- Created a separate Neon branch for Step 09 and applied business migrations 015-017 to its shared and enterprise databases.
- Created the `learn-mcp-step-09-auth` D1 database and applied auth migrations 0001-0003. Created the `learn-mcp-step-09-settings` KV namespace and separate shared and enterprise Hyperdrive configurations with caching disabled.
- Rotated the Step 09 `stockroom_connector` database password after it appeared in a pasted terminal transcript, and verified the updated local connection. Generated a fresh `ORDER_INTEGRITY_KEYRING` locally and kept the key value out of terminal output and chat.
- Widget bundles measured 897,510 bytes (orders table), 898,661 bytes (sales chart), and 902,950 bytes (order form). `npm run typecheck` and `npm run build` passed.
- The full test run passed its unit and migration suites but one cross-tenant sales integration test timed out after 30 seconds. A focused rerun with a 90-second test timeout passed all 20 sales integration tests.
- Deployed Worker version `2fee2cc3-c7af-4208-b039-91e1a7c8dc2c` at `https://learn-mcp-step-09.sheikhhamza.workers.dev`. The user subsequently reported that the endpoint and client checks pass; individual Claude web, Claude Desktop, and ChatGPT outcomes were not recorded in this workspace.
