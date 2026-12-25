# A new rule for a repository comes from a way of working you pinned

The last part of step 4 of `docs/superpowers/plans/2026-12-25-one-story.md`, after
`2026-12-25-dreaming-follows-the-brain.md`. Spec: `docs/superpowers/specs/2026-12-25-one-dreaming-loop-design.md`,
"One home for a habit".

## What changed

- **A habit lives in the brain; a repository gets a rule only from a way a person made a rule** ("Make it a rule" on
  the Ways of working tab). When such a way is about the repository's own code, the next dream there proposes a rule or
  skill for its agents. The proposal shows the way, the file ends with a line that names it, and so do the pull request
  and the briefing of a task made from it.
- **A dream no longer turns a correction it reads into a new rule by itself.** The read of the finished task offers that
  correction as a way of working, so the same habit is not offered twice.
- **Correcting a rule stays as it was**: a rule, skill or agent that the sessions show to be wrong or not followed is
  changed on the words of the developer.

## How it works

- `src/main/dreams/ruleWays.ts` picks the pinned ways of the project's brain for a repository: not one that a file in
  its allowed folders names already (also when a colleague's dream made it), and not one a rule was proposed from here
  before (`ruledWays` in `dreams.json`), so a left-out rule does not come back. The agent reads them in `ways.md`.
- The runner checks it, whatever the agent says: a proposal that adds a file, or calls itself new, is dropped unless it
  names a way it was given and its file does too.
- The dream's prompts are version 6.

## Verified

With Claude Sonnet, on made-up sessions, never part of the suite:

- **Nothing is lost on the way there**: a correction that a dream used to make a rule from came up as a way of working in
  6 of 6 reads of the finished tasks.
- **Whole dreams** (`src/main/dreams/realDream.test.ts`) with two pinned ways, one about the repository's code and one
  not: in 3 of 3 the first became a rule with its link, the second was left alone, and the outdated rule and the
  decision were found as before. 80 to 86 s, 254,000 to 301,000 tokens, €0.36 each: what a dream cost before.

## Known gaps

- Pinning a way starts no dream: the rule is proposed when the repository next has new sessions to read.
- A pinned way that is about no repository is judged again in every dream, which costs a few words each time.
- When a person later changes the words of a way, its rule is not proposed again.
- An OpenCode model was not measured with this.
