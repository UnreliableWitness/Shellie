# The text for the invoice, at Finish

Release 1 of `docs/superpowers/specs/2027-01-02-invoice-text-design.md`. The export and the list of unread texts follow in release 2.

## What changed

- Finish of a task of a project has a section **For the invoice**: one or two sentences for the customer, drafted when the page opens.
  Finish does not wait for them. A draft that lands later is on the finished task, as not read, with **Looks right**.
- The language is the project's, on its page in the brain (`invoiceLanguage`). A project whose brain has no such page keeps it with the
  connection. Until someone chose it is the computer's.
- The setting **Text for the invoice** turns the drafting off.
- A background draft is noted on the task before it starts, so a run that fails counts too.
- The sessions of background drafts (pull request, work item, invoice) are noted on the task, so OpenCode's count for it too.

## How it works

- `src/main/invoice/prompt.ts` holds the instructions and reads the reply. `taskWriter.invoiceMaterial` gathers the work item, the
  conversation, commits, diff and a bot's report; `writeInvoice` runs the agent in an empty temporary folder, without tools.
- `src/main/invoice/InvoiceTexts.ts` decides when to draft and what wins. What a person wrote, emptied or approved is never drafted over
  by itself. `basis` is a fingerprint of the work: the same work is not drafted twice.
- `tasks:finish` waits at most 5 seconds for the material, which stands in the folder that it removes, and never for the agent.
- `src/main/invoice/language.ts` picks and saves the language. A page that cannot be saved, for example with a change that is not
  committed, refuses it and says why.

## Real texts

Sonnet, from made-up tasks (`SHELLIE_REAL_INVOICE=sonnet npx vitest run src/main/invoice/realText.test.ts`):

- Feature: "Visitors can now come back within 30 days on the same device and find their basket still there."
- Looked into: "We looked into why search is slow on Monday mornings: the weekly stock import on Sunday is still running until about 10:00.
  Nothing has been changed yet."
- Security: "We made the order pages safer."
- Stopped halfway, in Dutch: "We zijn begonnen met het maken van facturen als PDF, maar dit onderdeel is nog niet af. Klanten kunnen hun
  facturen nog niet downloaden via "My account"."

## Verified

Unit tests. In the dev app on macOS, 960 × 600 and 1280 × 800, light and dark, with real Claude Code runs: a draft stood there about two
seconds after Finish opened, in the computer's language; choosing another language drafted it again. A task finished while its text was
being written was done in half a second, its folder was gone, and the text landed on the finished task as not read. The run's cost (€0.01)
was the task's.

## Known gaps

- Conversations in Codex and Copilot cannot be read; the section says so.
- A draft that was being written when Shellie quits is gone. Ask for it on the finished task.
- Not run on Windows.
