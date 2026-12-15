https://learn-mcp-step-04.sheikhhamza.workers.dev/mcp

# Step 04 notes

## Done When

- [x] The latest Worker deployment and version are recorded below.
- [x] Claude and ChatGPT client connection checks are recorded below.
- [x] Company selection, role checks and tenant-scoped note checks are recorded below.
- [ ] The project defence link, cropped screenshots and final fork submission work are added.

## IN MY WORDS

- What I learned: I learned how OAuth lets Claude and ChatGPT sign in to a remote MCP server, and how verified identity, company membership and role checks protect each user's notes.
- What was hard and how I got past it: Authorization was difficult because client registration and browser connection failed at different points. I checked the Worker logs, corrected the allowed OAuth scopes, and tested again until both clients connected.
- What I will learn next on my own: I will learn how to manage company members safely, test admin-only access, and verify that users cannot read one another's notes.

## Local setup

The existing local setup and testing commands remain in the Step 04 README and project scripts.

## Progress

- **2026-12-15:** Updated the live MCP URL to `https://learn-mcp-step-04.sheikhhamza.workers.dev/mcp`.

## Deployment and client checks

- Deployment: successful; latest Worker version `f8c0c27e-1bd1-4afd-8c05-9a0eb5017189`.
- Claude: connected and signed in; listed tools, created and listed notes, and fetched the full Mango stock note content with `get_note`.
- ChatGPT: connected and signed in; listed notes and fetched the full Mango stock note content with `get_note`.
- Selected company: `Hamza@123's company`; current role: `admin` (confirmed with `get_my_company`).
- `list_company_members`: admin call succeeded and reported one member. The live member-denial flow was not manually exercised; automated tests cover a `member` call returning a 403-style error.
- Tenant check: notes created in one connected client were visible from the other client under the same user and selected company. Cross-user denial is covered by the automated test, not by these screenshots.

## Remaining submission work

- Record the up-to-five-minute project defence and add its link here.
- Save cropped, non-private Claude and ChatGPT screenshots as `claude.png` and `chatgpt.png` in this step folder.
- Complete the Reflection below in my own words.
- Finish the submission checklist in `README.md`, then tag and submit the step through my fork.

## Reflection

- What I learned: I learned how OAuth lets Claude and ChatGPT sign in to a remote MCP server, and how verified identity, company membership and role checks protect each user's notes. I tested creating, listing and reading notes in both clients.
- What was hard and how I got past it: Getting authorization to work was difficult because client registration and the browser connection failed at different points. I checked the Worker logs, corrected the allowed OAuth scopes, and tested again until both clients connected. I also changed `get_note` to return the saved content in its text response so Claude could display it.
- What I will learn next on my own: I will learn how to add and manage company members safely, then test that a member is denied access to admin-only tools and that users cannot read one another's notes.
