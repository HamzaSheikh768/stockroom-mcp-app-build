# Tool-design comparison

`bad-tool.ts` is deliberately **not** part of the Worker. It is an example of a tool that is difficult for a model to select and call correctly.

| Design choice | Deliberately bad `manage` tool | Good notes tools |
| --- | --- | --- |
| Name | `manage` gives no clue whether it lists, reads, creates or deletes | `list_notes`, `get_note`, `create_note` and `delete_note` name one action each |
| Description | None, so the model has no contract or disambiguating guidance | Each description says what the tool does, when to use it and which sibling tool fits another task |
| Input schema | A single `data: unknown` field accepts almost anything | Required fields, UUID validation, length limits, defaults and category enums prevent bad calls |
| Safety annotations | Missing, so the host must assume the worst | Read tools are marked `readOnlyHint`; `delete_note` is marked `destructiveHint` |
| Output | An unstructured “Done” message does not provide a stable result shape or useful ID | Every successful tool has an output schema, structured content and a short text summary |
| Errors | No defined recovery path | Missing notes and invalid inputs explain the problem and point the model toward `list_notes` or a valid UUID |

The good version is called correctly more often because the model can match the user’s intent to an explicit action name and description, validate arguments before execution, and distinguish safe reads from mutations. The separate schemas and annotations also let Claude or ChatGPT present the right confirmation behavior instead of treating every operation as an indistinguishable command.
