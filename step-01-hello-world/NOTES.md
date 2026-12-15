https://learn-mcp-step-01.sheikhhamza.workers.dev/mcp

## Deployment status

- Current endpoint: `https://learn-mcp-step-01.sheikhhamza.workers.dev/mcp`
- Live verification: HTTP 200; `greet` returned a structured response for `Stockroom`.

## Done when

- [x] The deployed Worker exposes the `greet` and `get_time` tools at `/mcp`.
- [x] The new `sheikhhamza.workers.dev` endpoint responds successfully.
- [x] The concurrency test and TypeScript type-check pass.
- [x] The endpoint is ready to test in Claude and ChatGPT.

Run commands from `step-01-hello-world/`:

- `npm install` — install the pinned dependencies.
- `npm run dev` — serve locally at `http://127.0.0.1:8787/mcp`. Connect the MCP Inspector using Streamable HTTP, list the tools, then call `greet` and `get_time`.
- `npm test` — run the 20-request concurrency test in the Workers runtime.
- `npm run typecheck` — regenerate Worker types and check TypeScript without emitting JavaScript.
- `npx wrangler login` — authorize Wrangler in the browser if needed.
- `npm run deploy` — publish `learn-mcp-step-01`; use the `/mcp` URL printed above in Claude and ChatGPT.

The server has no authentication. `greet` requires a name; `get_time` accepts an IANA timezone and defaults to UTC.

What I learned: I learned how to build and deploy an MCP server.
What was hard and how I got past it: My MCP server was not connecting at first, but it worked after I reloaded the Worker page and tried again.
What I will learn next on my own: I will learn how to design tool names, descriptions, and input schemas so Claude and ChatGPT choose the right tool.
