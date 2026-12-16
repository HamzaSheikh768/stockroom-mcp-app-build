# Step 10 notes

The [Step 10 MCP Worker](https://learn-mcp-step-10.sheikhhamza.workers.dev/mcp) is deployed. The user reports that the tests passed and that they are checking the MCP connection and company playbook in their clients. The repository contains screenshots of playbook and sales-review conversations under `evidence/`.

## Done When

- [x] The Step 10 Worker is deployed at its own `/mcp` endpoint.
- [x] The shared monthly sales review and caller-specific company playbook are exposed through Skills over MCP.
- [x] The user reports that the tests passed.
- [x] Playbook changes and monthly sales review were exercised in a connected client, with screenshots saved under `evidence/`.

## IN MY WORDS

I learned how an MCP server can provide shared and company-specific skills, and why company settings must be returned privately to the right tenant. I tested the playbook and sales review through a connected client and saw that changing a playbook setting affects the review and requires the skill to be approved again. The tests passed, and I saved screenshots of the client conversations as evidence.

## Local setup

Run commands from `step-10-skills-over-mcp`. Keep `.dev.vars` and local environment files out of Git. The Worker uses its own Step 10 Cloudflare resources and Neon branch. Its deployed MCP endpoint is `https://learn-mcp-step-10.sheikhhamza.workers.dev/mcp`.

## Progress

### 2026-12-16

- The user reported that the tests passed.
- The user reported that Step 10 had been deployed; the deployed `/mcp` endpoint is recorded above.
- Checked the company playbook and sales-review flow through the connected MCP client. Conversation screenshots are in `evidence/`.
