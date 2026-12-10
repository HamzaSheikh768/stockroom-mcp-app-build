# Step 04 Score

| Area | Score | Context |
|---|---:|---|
| Code | 7/10 | Score from the review before the three fixes below; not independently regraded. |
| Submission | 4/10 | Score from the review; missing learner evidence remains outstanding. |

## Code fixes made

- Added `jose` as a runtime dependency.
- Replaced the no-op resource notification hook with the MCP SDK's `sendResourceListChanged()` call after note creation and deletion.
- Made `list_notes` keep scanning the caller's KV prefix across pages until it fills the requested category-filtered page or reaches the end; added a regression test for category matches beyond the first KV page.

The submission score remains unchanged until the outstanding submission evidence is reviewed.
