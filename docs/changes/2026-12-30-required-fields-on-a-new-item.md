# A new work item asks for the fields the project requires

2026-12-30. The owner could not make a bug of a finding: their Azure DevOps project requires a field of its own on every bug, and
the form had no place for it. This was a known gap of `2026-12-29-security-auditor-work-item.md`.

## What changed

- **Make work item** asks for every field the chosen type always needs and has no value for by itself, with the project's own
  choices in a list. The buttons wait until they are filled in.
- A field that is only needed in some cases shows once Azure DevOps refuses the item because of it.
- Another type asks its own fields; what was filled in is kept on the way back.

## How it works

- `items.fields(place, type)` of a tracker; Azure DevOps answers from the type's fields with `$expand=all` (`alwaysRequired`,
  `defaultValue`, `allowedValues`). GitHub has none.
- Fields Azure DevOps fills in itself (state, area, sprint) are never asked nor sent.
- When the project does not answer what it asks for, the item can still be made.

## Known gaps

- Every field is one line of text or a list. A date, a person or a yes/no is sent as it was typed.
- A project that requires another area or sprint than its default still refuses. "Copy as text" is the way round.
- What was filled in is not remembered for the next finding.

## Verified

Unit tests, and the shape of the answer against the Azure DevOps test project (reading only). That project requires no field of
its own, so a real refused and then accepted item was not tried.
