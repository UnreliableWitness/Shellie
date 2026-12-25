# One list of what needs you: the model

Step 3, part 1 of `docs/superpowers/plans/2026-12-25-one-story.md`. Design:
`docs/superpowers/specs/2026-12-25-one-needs-you-list-design.md` (parts 2 and 3 wait for the owner's look).

## What changed

Nothing a person sees. Home's "Needs you" shows the same rows in the same order.

- A row of the list (`NeedRow`, `src/renderer/home/needsYou.ts`) now says whose work it is about (`from`: a
  person's, a bot's, the brain's, a dream's, Shellie's own), which project and which brain it belongs to, and what
  stands still until it is answered (`holds`). Rows that hold work up sort first.
- `useNeeds` (`src/renderer/home/useNeeds.ts`) gathers the list; `NeedsYouCard` only shows it and acts on it.
- `needsOfProject`, `needsOfBrain` and `needsFrom` give a place its part of the list.

## Why

So the nav, a brain's Home, Bots and Dreams can show the same list filtered instead of each building its own, and so
the list can say what stops unattended work: the desk a person works at in a dark factory.

## Verified

`npm run typecheck`, `npm run lint`, the Home tests. New tests in `src/renderer/home/needsYou.test.ts`.

## Known gaps

- Only a refused token has a `holds` text so far, and no screen shows it yet.
- The other places still build their own lists (parts 2 and 3).
