# Ways by moment

Approved by the owner on 2026-12-26, after a simulation and a small measurement.

## Why

A task gets the ways that fit the words of its item. "The invoice shows no VAT rate" matches no way about tests, so the
Implementer writes its test without the team's pattern, though the brain has it. It works out what the team knows.

## What

- A way can say **at which moment of the work it helps**: finding the cause, calling another system, writing the code,
  writing the tests, before the review. A short fixed list. Without a moment it is given as before: when it fits the item.
- `task.md` keeps the ways that fit the item and gets **one line per moment**, which points to a small file
  (`.shellie/ways/<moment>.md`). The agent opens it when it comes to that moment and skips those its work does not have.
- A file has every rule in full, the closest others in full up to three ways, and at most five more by name. What `task.md` has in
  full is not repeated. A moment without ways has no line.
- Ways stay ideas an agent may beat; a pinned one is a rule.
- Plain code picks the ways: no AI call, and no more files read than before.

## Where the moment comes from

- The look back that learns a way says its moment in the same answer.
- The weekly look says the moment of ways that have none. A person says yes to all of those in one proposal.
- A person picks or changes it in the way's form. Changing only the moment is no change of the way's words: its record stays.

## Fair records

A way in a file counts as given only when a session opened that file. Else a way nobody read would look ignored.

## Approaches

- **Files by moment (chosen).** The brief stays short however many ways a brain has.
- Everything in `task.md`: simple, but read again on every turn and longer with every way learned.
- Search by the agent: it has to know that there is something to look for, which is what goes wrong today.
- Free categories: every brain gets other ones, and no agent knows when to look.

## After this, each its own change

1. Learn from what Shellie's own reviewer sends back.
2. Learn a bot's own route that reaches another system.
3. A way that points to a good example in the repository.
