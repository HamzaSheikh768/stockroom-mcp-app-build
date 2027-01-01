# Deterministic staging MCP gate

Run: 2027-01-01T12:05:49.966Z  
Endpoint: https://learn-mcp-step-18.sheikhhamza.workers.dev/mcp  
Result: PASS — 36 tools, 21 widget resources, 30 case metadata checks, 5 read-only calls.

Read-only calls: sum-01, ord-01, q-01, q-02, ord-02.
January order count: 54 (list_orders first-page contract and answer_business_question agree).

This gate checks MCP declarations, direct tool execution and live cross-tool count consistency. It does not prove an independent business oracle, model tool selection, argument choice from natural language, widget rendering, or client support. Record those 30 cases separately in `manual-pass.md` for claude.ai, Claude Desktop and ChatGPT.
