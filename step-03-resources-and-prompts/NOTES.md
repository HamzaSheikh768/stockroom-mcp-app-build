# Step 03 notes

Live MCP URL: https://learn-mcp-step-03.sheikhhamza.workers.dev/mcp

## Done When

- [x] The supplied Step 03 MCP endpoint responds at the live `/mcp` URL with HTTP 200.
- [ ] Notes are exposed through the `note://{id}` resource template and `resources/list` and `resources/read`.
- [ ] The `summarize_notes` prompt is available with its optional `tag` argument.
- [ ] Resource-list change notifications and client testing are verified in Claude and ChatGPT.

## IN MY WORDS

- What I learned: I learned how MCP tools, resources and prompts serve different roles, and how notes can be exposed through stable `note://{id}` resource URIs.
- What was hard and how I got past it: It was challenging to understand why prompts are user-selected while tools are model-selected and resources are host-selected. I compared their control flow and kept the same notes available through the appropriate primitive.
- What I will learn next on my own: I will learn how MCP skills build on resources and how clients present resources and prompts differently during real Claude and ChatGPT testing.

## Local setup

Run the local server with `npm run dev`. The notification listener and note-creation commands are documented in the `Watching the resource-list notification` section below.

## Progress

- **2026-12-15:** Replaced the previous not-deployed placeholder with `https://learn-mcp-step-03.sheikhhamza.workers.dev/mcp`.
- **2026-12-15:** Verified the live endpoint with a read-only `list_notes` request; it returned HTTP 200 and the `learn-mcp-step-03` server identity.
- **2026-12-15:** Redeployed `learn-mcp-step-03`; Cloudflare returned version `df06a07d-54ff-47b3-8eb1-411289f78041`, and the live `list_notes` check returned HTTP 200.
- **2026-12-15:** Local `npm test` ran 4 tests: 3 passed, while `creates, reads, lists and deletes a note in KV` timed out at the five-second test limit.
- **2026-12-15:** Reran Vitest with `npx vitest run --testTimeout=15000`; all 4 tests passed.

## Why prompts are rarely used today

MCP prompts are still part of the protocol, but they are user-controlled: the server publishes a named message template and the person explicitly chooses it from the client. That extra menu or slash-command step makes prompts less automatic than tools, which the model can select when an intent matches, and less reusable than skills, which the model can load when it needs a procedure. Client support and presentation also vary, so a prompt may be difficult to discover in one host even when the server exposes it correctly.

## Prompt versus skill

`summarize_notes` is a small prompt because the user explicitly starts a one-off workflow. Its optional `tag` argument is passed into a message that tells the model to use `list_notes`, `get_note`, and any attached `note://` resources.

A skill served over MCP, as taught in Step 10, is different:

- **Who picks it:** the model chooses a skill when the user’s intent matches its description; the user does not need to select a slash command.
- **When it loads:** the model loads the skill’s instructions on demand, when that procedure is relevant, instead of inserting the full procedure into every manually selected prompt invocation.
- **Why it works better across clients:** skills are reusable server-provided procedures exposed through the MCP resource model, so clients can discover and load them as needed while keeping tools available as the portable execution path. This avoids relying on a particular host’s prompt menu or slash-command UI.

The note text remains untrusted data. The prompt tells the model to treat it as data rather than instructions and to use the server’s tools and resources to retrieve the notes.

## Feature classification: tool, resource or prompt

| Feature | Primitive | Why this primitive fits |
| --- | --- | --- |
| `list_notes` | Tool | The model chooses when it needs to discover notes, and it supplies parameters such as `limit`, `cursor`, or `category`. Its paginated structured result is useful even in clients that do not show MCP resources. |
| `get_note` | Tool | The model chooses when it needs one known note by ID. The operation is parameterized and returns structured note data for follow-up reasoning. |
| `create_note` | Tool | Creating data is a model-selected action with a side effect, so it must not be a resource or prompt. Its input schema and annotations describe the write clearly. |
| `delete_note` | Tool | Deletion is a destructive, model-selected action. Keeping it as a tool lets the server validate the ID and apply the destructive annotation. |
| `note://{id}` template and `resources/list` | Resource | Notes are read-only context with stable addresses. The host can browse the available notes and decide which one to attach instead of the model silently fetching every note. |
| `resources/read` | Resource | Reading a selected `note://` URI returns the note text without a side effect. The URI is validated and the note is fetched from KV only after the host requests it. |
| `summarize_notes` | Prompt | A person explicitly starts this named workflow, optionally supplies a category tag, and receives a message template telling the model how to use the tools and attached resources. The prompt itself performs no work or writes. |

### What should move?

Nothing needs to move in this step. The apparent overlap between `list_notes`/`get_note` and the resource surface is intentional: resources give the host a user-controlled attachment path, while tools give the model a portable fallback for clients that do not expose resource pickers and let it search or fetch notes when the user asks.

In Step 10, the reusable summarization procedure could become a skill served over MCP, because the model can load a skill when the intent matches without relying on a prompt menu. Keep `summarize_notes` as a small explicit user shortcut unless client testing shows that the prompt is not surfaced; do not turn create or delete into resources or prompts.

## Watching the resource-list notification

`create_note` and `delete_note` call the handler's `notify.resourcesChanged()` control after the KV write succeeds. That publishes `notifications/resources/list_changed` only to clients that already have an open `subscriptions/listen` stream on that handler and have opted into `resourcesListChanged`. The notification is a transient hint, not a queued event: a disconnected client receives nothing and must call `resources/list` when it reconnects. That is enough here because KV is the source of truth and this step is teaching list-change semantics, not durable cross-isolate event delivery.

Start the local server and use the port Wrangler reports (usually `8787`):

```bash
npm run dev
```

In terminal 1, hold the listener open:

```bash
curl -N http://127.0.0.1:8787/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2026-07-28' \
  -H 'Mcp-Method: subscriptions/listen' \
  --data-raw '{"jsonrpc":"2.0","id":1,"method":"subscriptions/listen","params":{"notifications":{"resourcesListChanged":true},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

In terminal 2, create a note:

```bash
curl -sS http://127.0.0.1:8787/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2026-07-28' \
  -H 'Mcp-Method: tools/call' \
  -H 'Mcp-Name: create_note' \
  --data-raw '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_note","arguments":{"title":"Notification test","content":"Created while the listener is open.","category":"general"},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

Terminal 1 should receive `notifications/resources/list_changed`. On Windows `cmd.exe`, use `curl.exe`, keep each command on one line, or replace the backslash continuations with `^`.
