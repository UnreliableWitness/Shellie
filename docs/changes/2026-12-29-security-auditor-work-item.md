# A finding of the Security auditor becomes a work item, and the Implementer can start on it

Release 2 of `docs/superpowers/specs/2026-12-28-security-auditor-design.md`. The owner, 2026-12-29, on the first real findings:
"It should be possible to turn this into a bug or start the implementer on it".

## What a person sees

- Each open finding has **Make work item…** (**Make issue…** on GitHub). They see the title, the text and the type first and can
  change all of it. The type is Bug where the project has it, else Issue or Task.
- Two buttons: **Make work item**, and **Make it and start Implementer** when the project has that bot.
- Before it is made it says who can read it. Where everyone on the internet can, they have to tick that this is all right.
- The finding then has a link to the item, and what the Implementer or the task does with it, or a button to start it.
- It stays in the list until a look no longer sees it, but no longer waits in Needs you. It does again when it is opened again.

## How it works

- Trackers can make items now: `items.create` and `items.newIn` (the repositories an issue can be in).
  - Azure DevOps: the text goes to Repro Steps when the type has that field, as its form shows that and not the description. The item
    is on no sprint and given to nobody.
  - GitHub: Bug is the label `bug`; other types are the organization's issue types. It is put on the board when there is one; a board that
    refuses it does not undo the issue.
- `bot:auditItemForm` and `bot:auditItem` (`auditHandlers.ts`), only on the computer that runs the auditor. A text that seems to hold
  a secret is refused. One press at a time for a finding, and a second item only when that is asked.
- The finding keeps `item` and its state stays `open`, so an older Shellie still reads the file.
- The Implementer starts as it does from Sprint (`bot:start`). Its own rules hold: it says why it cannot, for example on a public
  repository, and the item is there all the same.

## Verified

- For real on 2026-12-29: one item made, read back and closed on both test projects (`src/main/trackers/realCreate.test.ts`).
- The page with made-up findings in a browser, dark only.

## Known gaps

- Not run for real: the Implementer on an item made this way, and a type with Repro Steps (the Azure DevOps test project has none).
- A project that asks for more fields on a new item refuses it. The person reads why; "Copy as text" is the way round.
- The bot does not notice an item that was closed without a fix. The finding stays in the list, but not in Needs you.
- What is typed in the dialog is gone when the person goes to another tab of the page.
- When the tracker makes the item but its answer is lost, Shellie shows an error and a second press makes a second one.
- The text of a finding is then also where a work item's text goes: in the task's brief and, when the Implementer is started, its title
  in `bots.json`.
