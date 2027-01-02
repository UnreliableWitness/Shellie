# The text for the invoice, in the export

Release 2 of `docs/superpowers/specs/2027-01-02-invoice-text-design.md`, after `docs/changes/2027-01-02-text-for-the-invoice.md`.

## What changed

- **Export work items** has a new last column, `invoice text`: the read texts of the tasks that finished in the period, oldest first, the
  same one once. No other column moved and no figure changed.
- The Cost page says how many finished tasks are not in it because nobody has read their text, or because they have none. **Show them**
  lists them with **Looks right**, **Write it** and **No text**. The export does not wait for them.

## How it works

- `workItemTasks` gives a task its text when it was read and the task finished in the period. `workItemsCsv` puts it on the line of its
  item, also when the task did nothing else in the period; that adds no task and no hours.
- `src/main/invoice/unread.ts` makes the list, with the same rule for "Billable only" as the export's texts:
  a task is left out when all the AI use it ever had is own work, also when that was in an earlier month. Finish notes on each task of a project
  that it was asked, so tasks from before the texts are not in the list.

## Verified

Unit tests, also that every older cell of the file is the same. In the dev app on macOS at 960 × 600 and 1280 × 800, light and dark: a task
finished before its draft was there and one finished with drafting off were both in the list; one was approved, the other written and
approved there, and the list was gone. The saved file itself was only looked at in tests.

## Known gaps

- An export made again after a task was reopened and finished in a later month no longer has its text.
- Not run on Windows.
