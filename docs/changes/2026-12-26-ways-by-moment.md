# A way of working can say at which moment it helps

Spec: `docs/superpowers/specs/2026-12-26-ways-by-moment-design.md`.

A task got the ways that fit the words of its item. An item about an invoice so got none about tests, and the Implementer
wrote its test without the team's pattern. Now a way can have a moment: finding the cause, calling another system, writing
the code, writing the tests, before the review.

- **The brief** (`task.md`) has one line per moment, which points to `.shellie/ways/<moment>.md`. The agent opens the file
  when it comes to that moment. A person's own task gets them too (`momentFiles.ts`, `waysByMoment` in `offer.ts`).
- **A file** has every rule in full, then the ideas closest to the work, three ways in full or more when there are more rules, and at most five by
  name. The Implementer gets one way to try per moment, and none for the review, which it does as its own step.
- **On a way's page** the moment is `at:`, as `at: review` was already.
- **Who says it:** the look back that learns a way (skills 29), the weekly look for ways without one, as one proposal for
  all of them, or a person in the way's form. A moment alone does not change whose words they are, nor the way's record.
- **Records:** a way in a file counts as given only when a session opened that file (`givenSeen`).
- The Implementer's report names such a way by its page. Telemetry: `moments` on `brain.ways.given`.

## What was measured

Four real builds (Haiku) of one small item in a made-up project whose brain has 43 ways, which say nothing the item says.
As before, 0 of 2 wrote the dev test and the stub test the team wants. With moments, 1 of 2 did; the other read the
rule and said in its report why it left it out. Cost and time were about the same ($0.012-0.014 and 35-41 s before,
$0.014-0.015 and 41-49 s with moments). Two runs each show the direction, not a rate.

The skill, run for real on made-up ways: twice the same right moment for 6 of 8 ways, none for the 2 that are about one
subject; and twice `tests` for a way learned from a session about a test.

## Known gaps

- An Implementer can still judge that a rule does not apply. Its report then says so.
- Not tried: OpenCode, Windows, a brain of real ways.

- Bots that only read, and the Implementer's check of an item, get the ways that fit the item only.
- An agent may open all files at the start; they stay short for that reason.
- A brain has to be on skills 29 before moments are proposed. A person can pick them before that.
