# Brain: Shellie tidies small findings by itself; Health in plain words

Asked for: on the Add page of a shared brain Health listed 21 findings (`frontmatter wiki/component-….md no
frontmatter`), each with "Resolve in terminal". The owner did not know what to do with them, the terminal did not
help, and it took over the window. Rework it, simple, automated as much as possible. The owner chose: fully
automatic.

Spec: `docs/superpowers/specs/2026-12-10-brain-tidy-design.md`. Plan: `docs/superpowers/plans/2026-12-10-brain-tidy.md`.

## What it does now

- **A tidy.** A new job kind `tidy` (skill `/tidy`, skills v11) hands an agent the findings Shellie's own check
  can verify afterwards: a page without its header or with header fields missing (`frontmatter`), a link to a page
  that is not there (`broken-link`), a page older than its source (`stale`). At most 25 per job. Orphans,
  contradictions, sources not read yet and pictures are not a tidy's work.
- **By itself.** On a local brain and on the keeper's computer of a shared one, the brain scheduler starts a tidy
  when there is something to fix (15-minute tick, not at launch). "Tidy by itself" in What runs by itself turns it
  off (default on). A member of a shared brain sees "{keeper}'s Shellie does this by itself" and a Tidy now button.
  A brain on skills from before v11 gets one button, "Update skills and tidy".
- **Twice, then left alone.** `brain/tidy.json` (committed alone as `Brain: tidy record`, merged per finding on
  sync) counts the tidies that left a finding standing. After two, the finding is set aside: Health says "Shellie
  left n things as they are" with one Try again. A tidy that failed before it got its input counts nothing;
  no automatic tidy runs for six hours after a failed one (in memory).
- **Take back.** Health shows the last tidy of the past day that changed a page, with What changed (History) and
  Take back; History has Take back on each tidy. It is a new commit, `Brain: tidy taken back`, that puts the wiki
  pages back as they were (not the log), refused with the reason when a page changed since. What was taken back is
  set aside, so the next tidy does not redo it.
- **Health.** No finding sends anyone to a terminal and none is shown as `kind page detail`. Sections: Tidying,
  Needs you · n (conflicts with Settle, sources with Capture, pictures as before), the folded list of what was left,
  or "Nothing to do". "Last lint" reads "Last check". Words in `findingWords.ts`.
- **The terminal panel** on the brain page is never taller than half the page (`max-height: 50%`), and its bar
  with Close does not shrink. In a 911×512 window (1366×768 at 150%) it was 360 px and left the page 70 px; now
  223 px and 207 px. Unchanged in a large window.
- A source list that is empty (`sources: []`) is no longer a finding; a missing one still is.

## From the review

- A finding whose page name or detail holds a backtick or an `@` is never handed to the agent; it is left as it is.
  OpenCode's `--command` runs a backtick snippet in its argument and attaches an `@path`, and a tidy starts with
  no click, on text that comes from pages.
- Take back puts a renamed page back under its old name (`--no-renames`); before, it deleted the page.
- A tidy that fails or times out after its agent started leaves nothing behind (as a stopped job does), so half a
  tidy is not committed later as a hand edit that cannot be taken back.
- `Brain: tidy taken back` is not a person's edit: a clash on sync makes no note source of it.

## Verified

- Unit tests for each part (`tidy`, `tidyHooks`, `takeBack`, `health`, `brainHandlers`, `scheduler`, `templates`,
  `merge`, `activity`, `BrainHealth`, `findingWords`, `BrainHistory`).
- Dev app on a fresh data folder with a stand-in `claude` that repairs what it is handed: nine seeded findings,
  eight fixed by the first tidy, the stubborn one set aside after the second, Take back restored the eight pages,
  History told both. That run found that a later tidy which fixed nothing hid the first one's Take back; fixed
  (`lastTidy` only sees tidies that changed a page).
- The terminal panel measured over CDP at 911×512, 911×400 and 1440×900.

## Known gaps

- No real agent has run `/tidy`: how well Claude Code or OpenCode repairs a page is unseen, as is the scheduler's
  own start (the check called `brain:tidy`).
- Not run on Windows, and not on a shared brain: the keeper line, the merge of `brain/tidy.json` and a tidy that
  clashes on sync (re-run like any job) are covered by unit tests only.
- The terminal problem was reproduced as "the page shrinks to a sliver"; whether that is all the owner saw on
  their computer is not confirmed.
- History still offers Take back on a tidy that was already taken back; it is refused with the reason.
- "Edited outside the brain" in Health still lists file paths.
- A page is named by its file name, not its title.
- Left from the review: an agent that changes a finding's detail without fixing it starts a new count; an unreadable
  wiki empties the record; a tidy can start between a take back and its record; Stop is followed by one more tidy
  at the next tick; Health shows the agent's raw error, and an old one until the next tidy by hand; the index is
  not rebuilt after a take back.
