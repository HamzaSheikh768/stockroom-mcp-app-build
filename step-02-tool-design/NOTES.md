# Step 02 progress notes

Live MCP URL: https://learn-mcp-step-02.sheikhhamza.workers.dev/mcp

## Prompts used

1. Copied Step 01 into Step 02 as a separate Worker named `learn-mcp-step-02`, with its own resources and without changing the Step 02 bootcamp README.
2. Reviewed the existing demo tools and compared them with the `build-mcp-server` tool-design guidance.
3. Replaced the demo tools with `list_notes`, `get_note`, `create_note` and `delete_note`, backed by the `NOTES` Workers KV binding.
4. Added structured output, short human-readable summaries and safety annotations.
5. Reviewed error handling for missing notes and invalid input.
6. Added a deliberately bad tool example and a comparison document under `examples/`.
7. Deployed the Worker and tested the live connector with a read-only `list_notes` call.

## Progress

- [x] Step 01 code copied into `step-02-tool-design/`.
- [x] Worker, package and MCP server names changed to `learn-mcp-step-02`.
- [x] Dedicated KV namespace created and bound as `NOTES`.
- [x] Notes stored in KV rather than Worker memory.
- [x] Tight schemas added for UUIDs, titles, content, categories, limits and cursors.
- [x] Read tools marked `readOnlyHint: true`.
- [x] `delete_note` marked `destructiveHint: true`.
- [x] Missing-note and invalid-input regression tests added.
- [x] Deliberately bad tool and good-versus-bad comparison added in `examples/`.
- [x] `npm run typecheck` passed.
- [x] `npm test` passed: 2 tests.
- [x] Worker deployed successfully.
- [x] Worker redeployed at `https://learn-mcp-step-02.sheikhhamza.workers.dev/mcp` and verified with a live read-only call.
- [x] Live `list_notes` check returned HTTP 200 with the saved Karachi Foods note.

## Done when

- [x] The deployed Stockroom MCP exposes `list_notes`, `get_note`, `create_note` and `delete_note`.
- [x] Notes persist in the dedicated `NOTES` KV namespace and are not kept in Worker memory.
- [x] Inputs are constrained, successful results include structured content and text summaries, and errors are recoverable.
- [x] Read-only and destructive annotations are set correctly.
- [x] Type-checking, automated tests, live MCP testing, and Claude/ChatGPT prompt checks are complete.

## Outcome work

- **Self-directed learner:** Reviewed the tool-design guidance, worked through the build prompts, investigated deployment errors, and recorded the decisions and reflection in this file.
- **Confident AI-native professional:** Designed model-facing tool names, descriptions, schemas and annotations, then tested the deployed MCP endpoint with a realistic Stockroom notes workflow.
- **Builder who contributes:** Built and deployed a reusable notes toolset for Stockroom with KV persistence, structured output, recoverable errors and a comparison example for future learners.
- **Responsible steward of AI:** Kept state out of Worker memory, constrained and validated inputs, marked destructive operations, treated note content as data, and returned safe recovery guidance instead of opaque failures.

## Manual next steps

- [x] Try the five notes prompts in Claude and ChatGPT using the live URL.
- [x] Capture `claude.png` and `chatgpt.png` after testing tool selection.
- [x] Review the complete diff, then commit, tag `step-02-done`, and push through GitHub Desktop.

## Reflection

- What I learned: I learned how to create an MCP tool, save data, and check logs in my Cloudflare account.
- What was hard and how I got past it: I had a small issue with `npm run deploy`, but I resolved it through troubleshooting.
- What I will learn next on my own: I will learn how to test the connector in Claude and ChatGPT, improve tool selection, and build MCP resources and prompts in the next step.
