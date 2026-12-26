# Ways of working go in by themselves

Spec: `docs/superpowers/specs/2026-12-26-ways-by-themselves-design.md`.

The owner went through about 70 proposals and left 3 out. Most ways now go into the brain without that click.

- **Goes in:** a new way, one seen again, its moment, sharper words, and joining ways that say the same.
- **Still asked:** a change of a way that is a rule or has a person's words, and a way with a step that reaches another
  system. Making a way a rule stays a person's. Lessons and rules for a repository wait for a yes as before.
- **Take back:** the Dreams tab says what Shellie did in the last 7 days; each can be taken back and is not proposed again. A
  change that is taken back makes the old words the person's, so the next change of that way is asked.
- **Joining:** after five new ways went in, the weekly look runs right away; at most six times a day, and within the brain's
  daily limit. Not while the training runs. On a shared brain only the keeper's computer does it.
- **Shared brain:** a new way waits on this computer until its work was accepted without a change asked, or a second task
  shows it. "Look at them now" shows them all the same.
- **The switch:** "Accept ways by itself" in the brain's What runs by itself, on at first, per computer.

## How it works

`src/main/brain/ways/byItself.ts` says per proposal: in, wait or ask. `settle` in `training.ts` then uses the same `accept` as
the button. It runs when something was found, after the hourly look at how work ended, and when the Dreams tab opens. What
could not go in is asked. What was done, with the words from before, is in `ways.json` (`byItself`).

## Known gaps

- On a shared brain, work that was given no ways keeps no end, so its new way waits for a second task.
- A look proposes at most five changes, so a large pile is joined over several looks.
- What was put in can be taken back in the window for 7 days; after that it can be removed on the Ways of working tab.
- Two computers that learn the same way at the same time each add a page; the next look joins them.
