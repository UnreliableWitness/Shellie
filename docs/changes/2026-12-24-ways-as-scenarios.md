# Ways of working: a way is a route with steps (2026-12-24)

This changes what [observe and offer](2026-12-24-ways-observe-and-offer.md) built, before it was released. A way was one habit in one line, in general words that named no system. It is now a kind of situation, the steps that worked in it, in order, and what each step needs. Nothing with words of its own enters the brain before a person has looked at it.

Design: `docs/superpowers/specs/2026-12-24-ways-as-scenarios-design.md`. Plan: `docs/superpowers/plans/2026-12-24-ways-2-scenarios.md`. What this note does not name works as the first note says.

## Why

The owner, on seeing the first version: "I especially want the ways and steps to hold needed info to get to desirable results in typical scenario's and training on sessions." An agent told to look at real data still had to find out which API, which call and which sign-in, and the sessions already show that.

A way that names systems can also name what should not be shared. So the first version's rule, that what Finish learned went straight into the brain, had to go.

## A way

- **When** it applies, 1 to 8 **steps**, and optionally **Ends well when**. A step says what to do, what it needs (a call, a command, where the data is, the name of a sign-in) and whether it reaches another system than the repositories. A habit is a way with one step.
- The page is still `wiki/way-<name>.md`. `when` and `ends` are front matter; the text is a numbered list, with `Needs:` on the next line and `*(reaches another system)*` at a step's end (`stepsText` and `stepsOf` in `src/shared/ways.ts`). `1)` for `1.` and `Needs:` without its indentation are read too. Any other text is one step holding that text, and the way counts as **loose**.
- States: **worth trying** (a person let it in), **pinned**, **removed**. "Seen once" is gone: a way is given to agents from the next task on.
- Limits (`WAY_LIMITS`): 3 ways learned per piece of work, 8 steps, 200 characters for the when, a step and the ending, 300 for a step's needs.
- Nothing was released, so nothing is migrated, and the skills stay at version 23.

## Learning

- Each line of the digest has a number, and each step names the lines that show it. A step is kept only when one of them is something the person typed or something that ran. What the agent only talked about is no step, and a new way without steps is dropped.
- The digest now also holds a fetch's address (without query, sign-in, or any address with an `@` in its path), and the path of a file read or searched inside the repository. A connected tool shows only its name. Never any output.
- What stands between backticks in a step's needs must be in one of its lines. `{id}` stands for one value: no spaces, unless it stands between quotes. When one command is not found, the step loses all its needs and stays.
- **Backticks are checked everywhere**, in the same way. A command in what a step says to do must be somewhere in what was typed or ran, else the step is dropped. So must one in the `when`, else a new way is dropped and a proposed change only counts as seen again. One in the ending costs the way its ending.
- **Whether a step reaches another system is not only the agent's word.** A step shown by a fetch, or one that holds an address (`://`), is marked whatever the agent answered.
- PowerShell commands are in the digest like Bash ones (`PowerShell: <command>`).
- The person must have asked for the way or steered towards it, shown by a quote that is checked and stored nowhere, as before. Text that repeats **eight** words in a row that the person typed is dropped (it was six).
- For a way the brain has, the job says it was seen again. When the route differed it proposes a change, in which a step the page already has stays exactly as it is on the page.

## The look

- Only one thing goes into the brain by itself: that a way it has was seen in one more task, with no change to its words. A new way and a proposed change wait in `ways.json` on the computer that learned them, after Finish and after the training alike.
- "Waits for your look" on the Ways of working tab lists New, Proposed changes (beside the way as it is, with what changed marked) and those seen again. The words can be changed first. What is ticked goes in and is shared.
- **New ways and proposed changes start unticked**; only what was seen again starts ticked. A row nobody touched is neither added nor thrown away. "Leave out" on a row marks it to be thrown away with the next press of the button below the list, and "Undo" takes that back.
- What a person ticked, unticked and typed is kept until it was sent, also when the list is empty for a moment because pages could not be read. A row that is missing while others are listed is forgotten: when it comes back, it starts untouched.
- **A way's title is made by Shellie from its `when`.** The agent is not asked for one.
- **One proposed change per page goes in at a time.** The first one given wins, the others wait on. A change that cannot be put in, because it says too little, waits on too and does not hold up the rest.
- **A row that arrives while the look is open** is marked as new, and starts unticked whatever it is.
- An accepted new way is committed as a person's work, so a clash with a colleague's page keeps it as a note. History says "added a way of working"; a change of words says "changed a way".
- A `when` without a letter or digit is refused, on save and in the look.

## What agents and bots get

- The three ways that fit best are given in full, up to five more in one line with their page. Pinned ones come first. The agent is told to walk the steps in order unless the person says otherwise, and to say which one it left out and why.
- A bot gets of a step that reaches another system only that it is not its to do: no word of the step, and not what it needs. A step that holds an address counts as one, marked or not, so a colleague's edit is covered. Its folder holds pages made from the cleaned way, not copies of the brain's pages. A way's page whose top cannot be read is left out.
- **The brief of a bot's build (`task.md`) names no way's page.** It gets the ways given in full; those that would only be named are left out, because a name without a page to open says nothing.
- **A loose way never reaches a bot**, because what its text reaches cannot be told. The card says so. Saving it in the form solves it.

## Telemetry

`brain.ways` has `changes`, the number of proposed changes put in with `accepted`. New action: `ways-look-edit`. The list in `docs/telemetry.md` was compared with every `ways-*` action and every `brain.ways` property in the code.

## Verified

- Unit tests for each check, with real git repositories and a stand-in for the agent.
- **A real job, up to the look and into the brain**, with Claude Code Haiku on the subscription, a scratch brain and a made-up session (`src/main/brain/ways/realWays.test.ts`). The person asks for four things in turn, two are answered with a command, and the agent also talks about something it does not do. It ran twice.
  - The first run failed. The model cut the one route into two ways. One step was dropped because it repeated eight typed words, which the skill did not warn of. And the needs said "read-only", which was nowhere in the session but was in the skill's own example, about nearly the same situation. The checks were left as they are. The skill now says that a route is one way, what eight typed words cost, and to write only what the session shows; its example is about something else.
  - The second run passed: one way of four steps in the order of the session, the call in the needs with `{id}` for the invoice, the test command, and nothing of what was only talked about. Nothing was in the brain until it was accepted; then there was one page and one record of where it was seen. No typed sentence of eight words or more, and no such quote, was in the brain, its history, the queue or the job's result.
  - The second run took 9.7 seconds and 9,708 tokens: 7,749 in (649 of them from the cache) and 1,959 out. The first took 14.6 seconds and 10,122 tokens.
- The whole suite ran once on the finished code, on macOS: 16,254 tests passed, 56 were skipped, none failed (923 test files passed, 14 skipped). The type check is clean. The lint has no errors; none of its 25 warnings is on a line this change wrote.
- **After the fixes of the last review** (the look that starts unticked, backticks checked everywhere, the mark for fetches and addresses, the bot's brief, PowerShell), on macOS: the whole suite ran again, 16,268 tests passed, 56 were skipped and one failed (922 test files passed, 14 skipped, 1 failed): "clears the OpenCode folders…" in `src/main/bots/startBots.test.ts`, known to fail under load. That file passed when it ran alone. The type check is clean and the lint has no errors, with the same number of warnings. The real job was then run twice more. The first of those gave a good answer (four steps in the session's order, the address with `{id}`, the first step marked as reaching another system) and the test failed only because it looked for the word "compare" where the model wrote "set beside"; the test now looks for the export instead. The second passed: 12.1 seconds, 10,350 tokens. That makes four real runs in all, each on one short made-up session. A fifth, on the final code, gave the first three steps and lost the fourth: the model had repeated eight words the person typed, and the copied-words check dropped that step, as it should. The test now asks for the two steps answered by a command and lets the other two be missing. So of three runs after the last changes to the instructions, two kept every step and one lost a step; a person at the look is not told that a step was dropped.
- After the last round (no words of an outside step for a bot, "Leave out" in the look, backticks in a step looked up in the whole session), on macOS: the tests of the brain, the bots, the tasks and the brain's screens, 7,069 passed, 25 skipped, none failed. The type check is clean and the lint has no errors. After that the whole suite ran once more on the final code: 16,276 tests passed, 56 were skipped, none failed (923 test files passed, 14 skipped); the type check and the lint exit clean. The real job ran once more too (the fifth run above).
- The tab as a page on made-up data (a fake API) in headless Chrome, 1280 wide: the cards, the form and the look. Not looked at again after the look began to start unticked.

## Not verified

- One passing run with a small model on a short made-up session says little about long, real ones. No session of a real project was read, and no training was run.
- The job was not run with OpenCode.
- The real Electron app was not driven: Finish, the training and the look were not tried in it. The screenshots are of a page with a fake API, and not all of the dark ones were looked at.
- No agent or bot has worked with a real way yet.
- Nothing was run on Windows.

## Known gaps

**What only the person's look guards**

- A page the agent read can make it run a command, and that command then backs a step. The quote only shows that the person typed those words somewhere in the session, not that they asked for this way. So the person's look is the only guard before every agent is told to walk the steps.
- Text a person pasted counts as typed. A command a person only mentioned counts as backing.
- Plain words in a step or its needs, outside backticks, are checked against nothing but the rule on copied words.
- Beyond fetches and addresses, whether a step reaches another system is the agent's or a person's word.
- A fetch address keeps its whole path, ids included.
- A sighting that goes in by itself holds the title of the task or work item, and its file name holds the branch or work item. Nobody looks at those first.
- A name that slipped into a way cannot be fully taken out: Change keeps the file name and git history, Remove keeps the page.

**Learning**

- A real value inside a command passes the check, because it did run. The skill asks for `{id}`; the look is what stops the rest. The same goes for a name in plain words.
- One command that is not found costs a step all its needs. So does a quoted value that holds `;`, `|` or `&`. A command with fewer than three letters or digits (`ls`) is never found: between backticks it costs the needs, the step when it stands in what to do, and a new way when it stands in the `when`.
- A step that repeats eight typed words is dropped without a word in the look: the route then lacks a step.
- A way that was left out can come back with a later task.
- When a task walks a way that still waits by another route, that route is lost: it only counts as seen again. A route that only leaves out or reorders steps of the brain's way is no proposed change either.
- Two pages can say the same. When two new ways with the same words are ticked together, an ending a person wrote for the second is lost.
- A way's file name keeps the words of its first `when`, also when a person changes that later.
- An address with an `@` in its path, such as a scoped package's, is not in the digest.
- Work whose learning failed twice is given up until its task is finished again. A task that was reopened is read again at its next Finish.
- When OpenCode's sessions cannot be read, neither Finish nor the training says so.
- The training shows no cost before Start, and queues one job per task at once. Preparing a job reads OpenCode's database on the main thread.
- What a Finish learned is in no event of its own.
- The first note's gaps on masking, on the builder's lost records, on "Try again" in Health and on Finish and the training choosing another brain still hold.

**The look**

- Leaving out a proposed change also loses that the way was seen in that task.
- A card's unsaved words live as long as the window, and Save can then overwrite a colleague's later change.
- New ways and changes are ticked one by one, also the many a long training finds. There is no button for all of them.
- What is about a page that is gone or cannot be read is not shown. It stays in `ways.json` and comes back with the page.

**Pages edited by hand**

- An indented `2. …` is read as part of step 1.
- `needs:` in lower case is not read as needs.

**Giving**

- Nothing but its instructions holds a bot to "Not yours to do" before release 4. The Implementer's builder can still open the brain's own pages by itself, with what an outside step needs: the lock is release 4.
- A bot reads whatever stands in a way's `when` and ending. It also reads a step that reaches another system when neither a mark nor an address says so. A loose way without an address that somebody saved without ticking "Reaches another system" reaches bots as an ordinary step.
- A colleague on a Shellie from before this release has bots that read way pages as ordinary pages, outside needs included.
- A task that a person took over from a bot keeps the bot's wording.
- With the brain's context in `task.md` switched off, the Implementer's builder gets no ways.
- An agent in a task reads the brain's folder itself, so it can come across a removed way when it searches there.
- When no way fits, the agent is not asked to say so.
- Every task setup and every bot run reads all the ways.

**Placing sessions and sharing**: the gaps in the first note all still hold.

**No longer true of the first note's gaps**: that a way is given only after two tasks or a pin, that a way learned at Finish is shared without anyone looking, and that the real test only checks `ANTHROPIC_API_KEY` (it now refuses to run with any `ANTHROPIC_*` variable set).
