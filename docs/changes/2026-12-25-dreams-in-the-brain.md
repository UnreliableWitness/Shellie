# Dreams is a tab of the brain, and the one place to say yes

The first half of release A of `docs/superpowers/specs/2026-12-25-one-dreaming-loop-design.md` (step 4 of
`docs/superpowers/plans/2026-12-25-one-story.md`). The second half, lessons as proposals and one tick at Finish,
comes next.

## What changed

- **The brain has a Dreams tab.** It asks for one proposal at a time, by kind: something to know (a dream's pages and
  the Brain keeper's changes), ways of working (their look moved here), rules for a repository. Its badge counts what
  waits. Under it: how dreaming stands, the repositories and the journal.
- **What is kept goes on its way at the end of a kind**, per repository: into the brain, or as a pull request (a
  pushed branch where none can be made). Nothing is sent while a proposal of that dream and kind was not looked at.
- **The Dreams page is gone** for a project with a brain: its route leads to the tab. "See the whole dream" still
  opens a dream's own page, with everything it could do (open as a task, discard).
- **A project without a brain does not dream any more** (owner, 2026-12-25), Dream now included. The Dreams route then
  says so, offers to make a brain, and keeps what was dreamt before to be looked at. The wait is `no-brain`.
- **"Needs you", the brain's Home and the Bots page have one row** for all of it: "4 things from dreaming to look at".
  The rows per dream, for ways and for the keeper's proposals are gone; the keeper's questions keep theirs.
- Ways of working lists the ways the brain has, and links to the look.

## Claude's calls

- "Keep it" on a dream's proposal is remembered by the window only (`dreamLook.ts`): main keeps every proposal that
  was not left out, so it has nothing to store. After a restart those are asked about again; what was left out stays
  left out.
- "Not now" on a dream in "Needs you" is gone with the row it was for.
- The tab stays on a kind until that is sent, also when another kind has more to decide.
- Dreams come to the project's own brain only; another brain's tab has ways alone.

## Not as designed

- Exact duplicates across the three kinds are not dropped by code. The kinds are worded so differently (a page's
  text, steps, a rule file) that equal text is unlikely; release B compares what they mean.

## Verified

`npm run typecheck`, `npm run lint`, the renderer test project and the tests of `src/main/dreams`. Seen by eye with
test data in a browser, dark and light.

## Known gaps

- Not seen with a real dream, nor on Windows.
- `Needs you` counts a kept proposal until it is sent, as it still waits for that.
