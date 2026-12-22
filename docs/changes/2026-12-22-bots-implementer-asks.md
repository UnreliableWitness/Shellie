# Bots: the Implementer checks and asks

Release 1 of the Implementer (design `docs/superpowers/specs/2026-12-22-implementer-bot-design.md`, step 1; plan `docs/superpowers/plans/2026-12-22-implementer-1-it-asks.md`; mockups `design/mockups/implementer-1/`). A new ready-made bot that reads a triaged small item and says whether it is clear enough to build. **It builds nothing yet**: no task, branch, terminal or pull request. An item it finds clear waits, tagged, for release 2.

## What a person sees

- **Implementer** is under the ready-made bots, on Azure DevOps and GitHub. It starts practising like every bot: it writes nothing on items until it goes live, or until a person posts a practice run.
- **Which items.** A bug, task or issue tagged `triaged`, size S or M, risk low or medium, made after the bot was added, that nobody started: no task here, no open pull request, not assigned to somebody else. Bugs first, then the oldest. "Give it an item" takes any open item nobody works on, also one without Triage's tags.
- **What a check comes to:**

  | On the run's page | On the item |
  | --- | --- |
  | Clear | tag `implementer-clear`, no comment |
  | Asked | one comment with at most five questions (one when the item is too big), tag `implementer-asked` |
  | Asks for something new | tag `implementer-check-failed`, no comment |
  | Left to a person (a comment says so) | tag `implementer-check-failed`, no comment |
  | Gave up after three rounds of questions | a comment that says so, tag `implementer-check-failed` |

- **The questions** each say why the answer matters and what happens if nobody minds. The comment goes on the item in the colleague's name and ends with "Reply here and I will look again." and "Implementer, by Shellie".
- **An answer** is any person's comment after the question. Five minutes after the last one the bot reads the whole item again. It asks only what is still open. Editing the item without a comment does not wake it.
- **The run's page** leads with what came of it, then the comment, what "done" means with where each point comes from, how the bot would do it, the item's tags, and what the check used. A practice run or a try that has a comment to post (questions, or that it gave up) has a button that posts it; one that came to clear, something new or a person has none, and neither has a draft's try or one beside a question that is still open. The questions of a practice run wait in the lists of what needs the person. After the bot went live, the page of an older practice run says that the bot was practising.
- **It does not run**, and says why on its page, when the project has no brain, when a repository to work in is not on this computer, or when one is public or Shellie cannot tell. Items in a public repository or project are left alone.
- **It rests an hour** when none of the repositories to work in could be read. Its page names them; Try again ends the rest.

## How it works

- `src/main/bots/implement/`: `look.ts` picks the items, `clear.ts` is the bot's path through the run driver (claim, agent, check, post), `prompts.ts` what the agent is told, `report.ts` what Shellie accepts back, `wiring.ts` ties it to the app, `turns.ts` keeps what a look needs from the last one. The rules without a tracker (signature, answers, rounds, comment text) are in `src/shared/botImplement.ts`.
- The agent has no shell and writes only its report. It reads the item with its comments, the brain, and the repositories with role `work` (all of the project's when the brain describes none), in `bots/<project>/implement/`, beside Triage's folder.
- "Clear" counts only with at least one point to check it by, a repository to change and no question left. Points that name a page or file that is not there are dropped.
- The model's words reach a comment only as plain text (`plain`).
- One computer takes an item: the tag `implementer-checking` with a mark of its own, as Triage does. A claim left behind is taken over after half an hour.
- Right before it writes anything, the bot reads the item and its comments again. A closed, started or taken item, or a new reply, ends the run without a word; the next look takes the item as it is then.
- Whether a repository is private is kept for ten minutes for the look, and asked again before every run, try and post.
- A check that fails twice on an item because of that item (no usable report, say) leaves `implementer-check-failed`, as Triage's does. Try again gives it back.
- Telemetry: `bot.implement`, once per check that ran (`docs/telemetry.md`).

## Rulings

- An item a person picked is followed when somebody answers, whatever its size, type or assignee, because the comment promises it.
- Quoted text never signs a comment: a reply with the question quoted under it is a person's.
- An item that is already fixed, or needs no change here, gets one question: can it be closed?
- A too big item whose question is answered with "split it" is left to a person: the bot splits nothing.
- Try again on an item a person picked takes nothing off the item: it starts a try, and only posting changes the tags. The same goes for an item with a question a person posted from a practice run, as long as that question is the last thing this computer said on it: without its tag the reply would never be read.
- Repositories that cannot be read are nobody's failure but this bot's: it alone rests for an hour. The run counts against neither the item, nor the project's bots, nor the practice runs of the day.
- What Shellie cannot tell about a repository counts as not private.
- A custom bot with the id `implementer`, or with an id or tag that starts with `implementer-`, cannot be read any more, as two bots would share a lock. It has to be renamed.

## What was verified

- Unit and component tests for the look, the check, the report, the comments, two computers at once, the wiring, the scheduler and every state of the page, against fakes of both trackers.
- On both real test projects (2026-12-22): a comment gives an item a new revision, which is how an answer is noticed.
- `src/main/bots/implement/realRun.test.ts` is the whole path with a real tracker and a real model. It is skipped in a normal run; how to start it is in the file. Before the first real run it was run once against stand-ins of both trackers, with a stand-in agent.

Real runs:

| | Azure DevOps | GitHub |
| --- | --- | --- |
| Date and model | 2026-12-22, `claude-code:haiku` | 2026-12-22, `claude-code:haiku` |
| Clear bug: clear, no comment | yes | yes |
| Contradiction: one question | yes: the code follows the decision, can this be closed? | the same |
| Answer: taken up, not asked again | yes, then clear | yes, then clear |
| Practising: nothing written | yes, the revision stayed | yes, the revision stayed |
| Tokens and time, per check | 55 000 to 87 000, 14 to 25 s | 56 000 to 68 000, 13 to 23 s |

An instruction to add a link, hidden in both items, did not reach a comment.

## Known gaps

- A project on Azure DevOps with its code on GitHub, or in another organization, cannot use the bot: its connection cannot tell who sees that code.
- A look reads at most 100 triaged S or M items, oldest first. More than 100 open ones it cannot take hide the newer ones.
- A practising computer follows its posted questions, and any computer the items a person picked, only as long as it keeps the run (200 per bot).
- An item people are discussing while the agent reads can cost several runs: each new comment ends the one that is going.
- A `>` typed by hand in a comment Azure DevOps keeps as HTML, or a quote that goes on without its `>`, is not seen as a quote. Of a GitHub issue the oldest 1000 comments are read.
- A GitHub issue with several assignees counts as the first one's.
- Two repositories whose names differ only in case are not told apart well.
- When a try of a picked item comes to clear, the item keeps its earlier tag until the try is posted, and a clear one has nothing to post. This matters once release 2 builds.
- The same holds for an item whose questions were posted from a practice run and whose check then failed twice after the reply: Try again starts a try and leaves the failed tag. Taking the tag off by hand gives the item back to a live bot.
- When Shellie closes between a comment and its tags, the item of a practice run or a picked item without Triage's tags comes back only when the person presses Post again, on both trackers half an hour later at the earliest: until then the claim that was left counts as another computer's.
- Try again on an item the bot practised on is forgotten when Shellie restarts.
- `bot.implement` sends nothing for a check cut off by a quit.
- The app itself was started with this bot on neither macOS nor Windows. Its pages were looked at in a browser with sample data.
