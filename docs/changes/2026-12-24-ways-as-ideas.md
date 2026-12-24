# Ways of working: ideas, not orders (2026-12-24)

Design: `docs/superpowers/specs/2026-12-24-ways-as-ideas-design.md`. On top of the signals (`2026-12-24-ways-signals.md`) and the performance sweep.

## Why

The owner, 2026-12-24: "I want the implementer not to be limited by ways but to give it good ideas. Are we sure this is the correct way we implemented this?" It was not: every agent read its ways under "Walk the steps in order unless the person you work for says otherwise", a way earned its record only from work that followed it, and the look back took only routes a person had asked for, and nothing from a bot's session. Asked what to change, the owner said "Do all of it".

## How it works

1. **Two kinds in what an agent reads** (`offer.ts`, a bot's brain folder, the Implementer's prompt, the brain context). Pinned ways stand under "Rules on this project" with the old words. Proven ways ("What worked here before") and ways being tried or costly ("Worth trying") stand under: "Ideas from earlier work on this project, not orders. Use what helps. When you see a better route, take it, and say in a line what you did instead and why." A bot's rule that a step reaching another system is not its to do holds in both.
2. **Another route counts.** `otherWay {n, good}` per way (`src/shared/ways.ts`): looked-at, ended work since the way last changed that was given the way in full and used none of its steps, and how much of it ended good. The tab shows from 3 such tasks "Given to 6 tasks that went another way; 5 of them ended well." with a tip. It is a hint and changes no state. The mark "never followed" is gone.
3. **An agent's own route can become a way** (skills version 27). The look back of a session, a bot's build included, may give a route the agent took unasked, marked `own`. Such a proposal is **held on the computer** (`ways.json`) and not shown until the work ended good: its pull request merged with no change asked, and for a bot's route approved or completed by a person. Any other end, 60 days, or an unticked "Learn from how I worked" drops it. In the look it stands with a line in normal text: "A bot's own route. Nobody asked for it; its pull request was merged without a change asked. Read each step." (or "The agent's own route. You did not ask for it; …"). It enters the brain only by a person's tick.
4. **What guards a bot's own route**, in order:
   - every command it rests on or names must fit a strict grammar of local work (`localWork.ts`): a short list of programs, per program a short list of flags, plain relative paths, no environment assignments, no redirection into files, no `node`, script names only like `test`, `lint`, `build`; else the whole route is dropped;
   - its words may not be copied (8 words in a row) from the session's prompts, the work's title, or the work item's text and comments; when that text cannot be read, own routes are dropped;
   - a step rests on commands that were run, never on a file that was read;
   - it never changes a pinned way (checked at the answer, when it is released and when it is ticked);
   - a route found after a task was reopened needs a merge later than the one already used.
   The grammar is a second line: **the person's tick is the guard**, which is why the label says to read each step.
5. **The weekly look** is told the other-way figures in words, and that a way most work walks around successfully is a candidate for a change to its steps.
6. **Release 3 of the Implementer is redrawn** in `2026-12-24-how-we-work-design.md`: it starts from the ways and reports which ideas it used and where it went its own way; nothing of it is built.

A brain below skills 27 gets no own routes; the offer's words and the tab's line do not depend on the version. The page format is unchanged.

## Verified

- `npm test`: 17,474 passed, 61 skipped, 3 failed, all three in tests of git watching and bot start-up that this change does not touch and that pass when run alone (the computer was under load); typecheck clean; lint without errors.
- A real model (Haiku on the Claude subscription, made-up content): a bot's session that was given a way, did not use it and reached the end by three commands gave one own route that passed the checks, and did not claim the given way, in 5 of 5 runs on the final code. Before that it failed 4 of 7 runs on the strict grammar, for two reasons the runs showed and that were then put right: the model writes a way's commands with open places (`npm run test:bench -- {page}`), which the grammar refused, and it sometimes leaves the `own` mark out, so every way of a bot's session now counts as its own. In two runs the review case of an earlier release failed (once a proposed way was dropped by a check, once a way kept words about the one change); not looked into.
- A reviewer attacked the allow list with 268 hostile command lines: 160 passed the first version; all 268 are refused by the grammar and are a test now. 28 of its 37 ordinary lines pass.
- The same reviewer reproduced, and the fixes closed: a reopened task releasing a new route on its old merge; work item text coming back as a way; an own route rewriting a pinned way.
- The tab and the look as screenshots, light.

## Not verified

- The running app, OpenCode, Windows; a real bot build that ends in an own route; `otherWay` on real work.
- The last fix round (the grammar, the item text read at queueing, pinning checked again) and what followed it (one `--` before a script's own plain arguments, an open place such as `{page}` as an argument, a bot's way counting as its own without the mark) were not reviewed by a separate agent; the grammar's tests are the reviewer's own 268 cases.

## Known gaps

- **The grammar refuses much ordinary work**: `git add .`, `./path`, `CI=1 npm test`, `git diff HEAD~1`, quotes with brackets, a flag behind `--`. A bot's route with such a step is lost whole. `npx <tool>` can still download a tool the project does not have.
- "Went another way" also counts work that simply did not fit the way's situation.
- An own route is never asked from training on past sessions, as their end is not known.
- "Accepted after changes" drops a held route.
- If a task's first session held no route, its merge is not remembered, so a route found after reopening can still be released by that merge.
- A build that was given no ways is now looked back at when it has a pull request: one more brain job per such build.
- Bots open pull requests in the person's name, so "approved or completed by a person" cannot tell the bot's account from the person's on a project set up that way.
- Going back to an older version of the app strips the own-route label from routes already released into the look.
- Unticking "Learn from how I worked" on a task a bot built: still as in the signals' note.
