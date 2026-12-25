# The Implementer is tested on finished items

Release B, last part, of `docs/superpowers/specs/2026-12-25-factory-line-design.md`.

## What it does

The Implementer's page has a card "Test on finished items". A person starts it. For the last five items people finished,
the bot writes only its approach, and a second agent holds that beside what was merged. The card then says "3 of 5 would
have worked", with the reason per item. Nothing is built and nothing is written on the items.

## How it works

- `src/main/bots/implement/past/pick.ts`: closed items, newest first, with exactly one merged pull request whose
  repository is on this computer and changed at most 40 files. Items the bot built, or began, are left out. One pull
  request that closed several items counts once.
- `brainThen.ts`: a copy of the brain as it was when the item was made, for a later page may hold the answer. Today's
  ways of working are laid over it, without those seen in this work alone.
- `past.ts`: the code from just before the merge, the item without its comments, and two calls that only read. The first
  gives the cause, the plan and the files; the second says `same`, `other`, `part` or `no`. A question to the team counts
  as not done. No answer is not counted.
- Each item is a turn of its own, so the bots' other work goes on in between. The tokens count for the limits of the day.
- "Test the same items again" takes the items of the last test, and the card then shows both numbers.
- Kept in `past.json` in the project's bots folder on this computer, five tests at most. Telemetry: `bot.past`.

## Verified

- Tests with real git of the pick, the brain and code as they were, the verdicts, a limit, Stop and the same items again;
  tests of the card and its calls.
- A real test with Claude Code (Haiku) on two closed issues of this repository (`realPast.test.ts`, #659 and #650): 160
  seconds, 746,000 tokens, €0.19. Both approaches were judged the same change as the merged one. They named 9 of 13 and 5
  of 8 changed files. The brain was empty in this run.
- The card looked at with made-up data, light and dark.

## Known gaps

- The judge is the same model as the bot, and may be mild: it found nothing missing in either item of the real test. Read the verdicts on items you know.
- An item somebody rewrote after it was done can give the answer away.
- Items with several pull requests are left out, so larger work is not tested.
- The first test on a real brain, before and after training, is still to be done.
