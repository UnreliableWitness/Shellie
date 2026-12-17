# Brain keeper, step 3: the screens

Design: `docs/superpowers/specs/2026-12-06-bots-brain-keeper-design.md`. Plan K3. Steps 1 and 2
(`2026-12-06-keeper-azure-devops.md`, `2026-12-06-keeper-engine.md`) made the keeper run; this step lets a team add
one and answer what it proposes.

## What you see

- **The crew** on the Bots page offers every kind the project does not have yet as a dashed card ("Not in the
  crew", what it does, "Add Brain keeper to the crew"). Adding writes `bots/<kind>.md` to the brain, for every
  colleague; each ticks before it runs on their computer. The keeper's own page says when it starts, what it may
  read and write, and that it cannot change the brain itself.
- **Waiting for you** shows each open proposal as a card: the page and section, the item it came from and whose
  computer ran it, the reason, what would change (what goes struck through, what comes underlined, word by word but
  joined into readable stretches, `wordDiff.ts`), what it rests on, and **Accept**, **Edit first**, **Decline** (with
  an optional reason). A proposal the page has moved away from says so and can only be declined. A question has
  **Answer** and **Not a question for us**.
- Proposals show for every colleague of the project, also on a computer that runs no bots, and put the waiting
  mark on Bots in the left bar. The first answer counts; a second one is told "A colleague answered it first."
- The keeper's card and page count its week on this computer (closed items checked, proposed, asked, already in the
  brain) and the team's answers so far (accepted, declined). Its runs say what they came to ("Proposed a change to
  the brain", "The brain already has it", "Asked a question", "Nothing left to read", "Already proposed").
- With more than Triage in the crew the quiet line reads "Nothing new for the bots."

## How it works

- `bot:get` gains `proposals`, `questions` (open ones, with the page's title, the item's address and whether the
  change still fits), `addable`, `keeperUnreadable`, a keeper's numbers on its card and `keeper` on a run row.
- `bot:add` takes a kind (Triage when left out); one bot per kind, its id the kind's name.
- `bot:proposal` and `bot:question` answer through `answerProposal` / `answerQuestion` in `keeper/store.ts`, in the
  colleague's name; an accepted change is an ordinary brain commit and travels with the next sync.
- The bots view reloads when the brain changes, so what a sync brings shows without a restart.

## Verified

- Handler tests on a real git brain: adding a kind once, the view, accept (the page, the commit's author and
  subject, the sync asked for), accept as edited, stale, decline with a reason, a question answered once, a newer
  Shellie's file said and not answered, the keeper's numbers.
- Screen tests: the card and its three answers, stale and "answered first", a new page, a question, a computer
  without bots, the add card, the keeper's card, rows and own page.
- The real screens rendered with sample data in a browser, dark and light: the Bots page with two proposals (one
  that no longer fits) and a question, the keeper's page, and the add card.

## Known gaps

- Not seen in the running app, and never against a real brain shared by two computers.
- An answer to a question is kept with the question; nothing feeds it into a brain page yet.
- No "Check again" for an item the keeper has checked, and no try on an item for a keeper.
- Evidence is shown as words; a pull request or a file is not a link.
- Proposals are not on Home or on the brain's own pages, only on the Bots page and the keeper's page.
