# The verifier before `live`: no carry over a forged merge, no timer on a person's commit

2026-12-17. Follows the list "Open before `verifier: live`" in `docs/changes/2026-12-17-agent-pr-verifier.md`, the first two of its three points, and the review of this change. The verifier stays in `shadow`; this change makes nothing merge that did not before.

## What was open

- A verification carried over a commit shaped like GitHub's merge of `main` whose first parent was a head the poller had asked GitHub to update. The fixer's machine runs PR code. After an update, it could push such a commit itself, with any content, and the stored `pass` would carry over to it.
- The review carried over any commit shaped like GitHub's merge of `main`: two parents, the message "Merge branch 'main' into ..." and the committer name "GitHub". All three are free text any machine can write. A fixer's or implementer's machine could push such a commit with any content; the review's approval carried over to it, the verifier then ran that commit's own code, and in `live` a `pass` it wrote could merge it with nobody having read it.
- The poller remembered a person's head commit only while a timer existed. A first `unsure` on a person's commit got one dated "Merges by itself on" comment before the next poll switched the timer off. A person's commit seen before any timer was not recorded at all.

## How it works now

- **GitHub's signature.** `isMergeOfMain` (`tools/agents/carry.mjs`) is true only for a merge that GitHub itself made and signed: two parents, the message as before, committer name "GitHub" and email `noreply@github.com`, `commit.verification.verified` true, and the top-level committer `web-flow`. GitHub's own update-branch merges in this repository carry exactly that (checked on the live API). An agent machine cannot produce the signature. The one function serves the review carry, the verification carry and the poller's check for a person's head commit, so all three use the stricter rule. An unsigned merge-shaped commit gets a fresh review, and as a head it counts as its author's commit.
- **Carrying a verification** (`carriedVerification`). On top of the signature, every step back from the head must have a first parent in `updatedFrom` (a head the poller asked GitHub to update) and a second parent that `main` contains: `gh.compare('main', parent)` must say `ahead_by` 0. A compare that fails or returns nothing, or any other error in the walk, means no carry, so the PR is verified again instead of failing every poll.
- **Each update carries once.** The carry returns the recorded heads it used, and the poller drops them from `updatedFrom` in the same write that stores the carried copy (`tools/agents/pr.mjs`). GitHub makes one merge commit per update the poller asked for.
- **A fix forgets the updates.** Handing out a fix task empties `updatedFrom` in the same write that counts the round. After a fix, only a new update by the poller of a newly verified head can carry.
- **A person's head commit.** The poller now looks at the head's author whenever the verifier has touched the PR (a result in `verify`, a `verifyRunning` mark, or a timer). A person's commit then sets `timerOff: 'owner'` once, with the same status line as before. On a PR the verifier never touched it reads and writes nothing, as before.
- **No date while a person's commit is the head.** `decidePr` takes `headAuthorIsHuman` (missing means false). When it is true there is no `timerHours`, no dated comment and no timer merge for that decision, whatever `timerOff` says. The poller passes what it found, so the first `unsure` on a person's commit gets a parking comment without a date.

## What was verified

Unit tests only, written first and seen to fail:

- `tools/agents/carry.test.ts`: `isMergeOfMain` is false without the signature, with another committer email, another committer login, another committer name, one parent or another message; both carries refuse such commits and still carry a signed merge.
- `tools/agents/pr-decide.test.ts`: `headAuthorIsHuman` gives no `timerHours`, and no merge on a run-out timer.
- `tools/agents/pr.test.ts`: an unsigned merge whose first parent was updated by the poller and whose second parent is on `main` carries neither the review nor the verification, and the PR waits for a fresh review; a signed merge whose second parent is not on `main` does not carry and is verified again; an honest update carries and is used up; the same update does not carry a second merge; two updates made in turn carry and merge as verified; a compare that throws or returns nothing carries nothing and the poll still hands out a verify task; a fix task empties `updatedFrom`; a first `unsure` on a person's commit gets no date, no timer and `timerOff: 'owner'`; a person's commit on a PR with a result or a running verification is recorded, and a later bot commit with `unsure` gets no timer; an unsigned merge-shaped head by a person counts as their commit.
- `npx vitest run tools/agents`, `npm run typecheck` and `npm run lint` pass.

Nothing ran for real: the verifier is still in `shadow`. The signature fields were read from two of GitHub's real update-branch merges in this repository.

## Known gaps

- A person's commit that came and went before the verifier first touched the PR is not remembered, so a later bot commit can still start a timer. That commit was part of the head the verifier then reviewed and verified.
- A person with push access who commits with an email not linked to a GitHub account, or who rewrites a bot commit, is not recognised as a person: the commit has no login, or the bot's.
- A person's commit followed by their own Update branch click before the next poll is not seen by the poller: the head is then GitHub's signed merge. The timer then runs, with a dated comment.
- Every carry step now costs one compare call. A carry is rare (once per update), so this is small.
- Reading the first shadow verdicts is still open before `live`.
- A person's conflict resolution made in GitHub's web editor is a merge of `main` that GitHub signs. The review carries over it, so the resolution is not reviewed, and it does not count as a person's commit. Only someone with push access can do this. The verification does not carry over it.
