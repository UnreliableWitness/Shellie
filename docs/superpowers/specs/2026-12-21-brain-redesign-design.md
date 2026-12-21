# The brain, redesigned

Date: 2026-12-21. Status: direction agreed with the owner on the mockups; this document waits for approval.
Mockups: https://claude.ai/artifact/3dJfFtNa3htnc9Hs15dvr4, snapshot in `design/mockups/brain-redesign/`.
"My call" marks a choice the owner has not made; each can be overruled while reading.

## Why

The owner: the brain "quickly becomes the biggest feature of Shellie"; analyze all its features and settings and make them one whole, and "a
user that has NO knowledge at all should be able to understand everything". While reviewing the mockups they added:

- the graph is "visually very pleasing and users love it": it becomes the heart of the brain;
- the project structure with its repositories is "paramount";
- the ontology is "still an important part that allows us to put structure in the brain";
- "model choice, cost and daily limit is a big part of shellie".

What is wrong today, read from the code: eight tabs, three of which need explaining first; files not yet read show in seven places,
conflicts in five; 13 options on two screens, some under two names; about sixty different words for some twenty things.

## Goals

- Someone who never saw a brain knows what it is, what to do first, and what Shellie wants from them, without help.
- One place for each thing. All that waits for a person is one list.
- The project, its repositories, and what is known about them are one picture.
- What AI costs is always in view, and the person decides which model does what.
- Nothing the brain can do today is lost. `Where.dc.html` and `SettingsMap.dc.html` say where each feature and setting goes.

**Not goals:** new sources, a new page format, a new ontology engine, invoicing, changes to the phone reader, bots or dreams beyond the words
and links named here.

**It fails if** a new screen hides something people use daily; if the sky or a figure shows something that is not true; if a routine costs
more AI than today without the person having chosen it; or if a brain shared with a colleague on an older Shellie breaks.

## Approaches

1. **One brain with six tabs, rebuilt around the sky and the project (picked, on the mockups).** Most work, and the only one that removes places.
2. Keep the eight tabs, change the words and add a start page. Cheap, but the seven places for one file stay.
3. A simple mode beside today's screens. Two brains to build, explain and keep in step.

For the links between pages and repositories the owner picked: agents always note them, and one pass over existing pages. Matching names in text was dropped.

## The screens

Tabs, in this order: **Home, Project, Pages, Structure, Sources, Settings.** In the header of each: the box "Search or ask", today's cost,
"How this works". The mockups are the target for layout, wording and look; the app's own tokens, light and dark. Page bodies get no max-width
(PR #594); a long read keeps its 40em column. Everything works at 960 × 600.

### Home

- **The sky** (today's Explore scene) fills the page. The project's repositories stand in the middle as named cards with icons. They do not
  turn; the chapters circle around them. Near chapters pass below, far ones above.
- **Lines** are only recorded facts: links in the text of pages (as today), relations between repositories, and which repository a page is
  about. The last two are in the pages' front matter and are not drawn today.
- **A star's colour is its kind.** The legend names the kinds and lights one up. Clicking a star or card dims the rest and opens a panel: kind,
  one line, "Open this page", and what it goes with. A line to a repository says why it is there.
- **A ring** marks a page Shellie has a question about; pages new since the last visit pulse, as today.
- **Ask box.** Typing finds pages at once, without AI. Asking opens the answer, with today's threads, follow-ups, cost and time, and the pages it
  used lit in a small sky.
- **Beside the sky:** Shellie's questions, what changed, and "Tell it something". Dropping a file anywhere on Home adds it.
- **Many repositories.** Up to eight cards: first those the project works on, then by number of lines; the rest behind "+ 12 more", which opens
  Project. (My call.)
- **It must not slow opening a brain.** Box, questions and changes show at once; the scene loads after them, stops when hidden, and stands still under
  Reduce Motion. Without WebGL the flat map of today takes its place, with the same cards in the middle.

| State | The middle | Beside it |
|---|---|---|
| No page yet | "Add a first document" | The steps of `FirstPages` while one is read |
| Project not described | "Add the parts of this project", opens Project | As usual |
| Described, pages not connected | Cards, no lines to pages | "Connect your pages to the parts", with the cost |
| Old skills | The sky as far as it can be drawn | What it waits for, in one line |

### Project

One flat map of all repositories in three columns: people use these, these do the work behind them, we look things up in these. The chosen one is
beside it: what it does, "Start a task on …", the pages about it, what it needs, whether it is here, "Change".

- The map replaces the list and the small picture of `2026-12-21-brain-project-screen-design.md`. The rest of that spec stands: the to-dos for this
  computer, its words and states, forms in place, suggestions as questions, the first time. Its plan must be adapted before it is built.
- Which column: a repository with role reference or sample goes right. A working one that others get data from or depend on goes in the middle.
  The rest goes left. The column is worked out, not stored. (My call.) With no relations known, working ones stand left under "We work on these".
- More than about twelve repositories: columns scroll as one, and lines show only for the chosen one. (My call.)

### Structure

The ontology, one kind at a time. Left: kinds with a page of their own, kinds noted inside pages, how many there are, how many are incomplete.
Right: what the chosen kind is, its rules ("must" or "may"), how it connects, and a list of all of them with a filter per question, such as
"Which decisions name nobody? 3".

- Same files, checker, sentences and take back as today. A rule changed here writes the sentence it stands for; "Write it as text" opens today's
  editor. Built-in rules cannot be loosened; that control is shown but off, and says why.
- Before saving, it says how many pages will fall short.
- A proposal is a question on Home and a line here. Accepting and taking back are in the same place.
- The map of kinds does not come back: the owner found it unclear (2026-12-16).

### Shellie's questions

One screen, `Decide`, for everything only a person can decide. Each question has the same shape: the question in the project's words, why it is
asked, answers to pick, what happens then, Not now. The badge on Home counts them.

| Comes from | Becomes |
|---|---|
| A conflict | "How long can a customer return an order?" with both claims and where they come from; today's answers all stay |
| An ontology proposal | One question per suggested kind: keep, it is the same as (any kind there is), no. The answers are kept and used together after the last one, in one Accept; until then "Saved" says "Used when you have answered all 3" with "Use them now" |
| A Brain keeper proposal | "Is the page about payments out of date?" It stays on the bot's page too |
| Pages that do not fit their kind, or pages Shellie was unsure about | One question per kind or group |
| Something Shellie could not repair | "This page points to one that is gone. Which one is meant?" |

The question text is what the checking job already writes; where an old finding has none, a fixed sentence is used. No extra AI run writes questions.
Tagging after an Accept starts with the pages the proposal names. The others follow only when a person asks, cost shown. (My call: today it goes through every page.)
A failed file, a missing sign-in or a reached limit is not a question: it is one line on the page where it happens, and on Home.

### Pages, Sources, Settings, first time, task, help

As in the mockups. What they must hold:

- **Pages:** the book, or the sky full size. A page says in one sentence whether a person has checked it. "Tell Shellie" opens a note about this page.
- **Sources:** Add and Sources in one. Five rows Shellie follows by itself; the files, each with its state, what it became, its cost, and Remove.
  Runs, 14-day strips and figures of today open from a row. The wiki can be chosen and changed here.
- **Settings:** "How much may Shellie do by itself?" in three steps with the five switches behind it, the team, and rarely used things. The brain's
  card in the app's settings becomes one line that opens it; create, join and restore stay there.
- **First time:** one document starts a brain. Name, folder and AI are filled in and can be changed.
- **Task tab:** which repositories the task works on, the pages that fit, ask, and tell. The Finish screen's two ticks become one, off by default.
- **How this works:** the five steps, the first questions people have, and seven words.

## AI and cost

A page of its own behind the figure in the header, which shows today's cost and how much of the limit is used.

- **A model for each kind of work.** Eight rows; every job belongs to exactly one:

| Row | Jobs | New brains start with |
|---|---|---|
| Reading what you add | capture, lessons, retract, settle | Sonnet |
| Answering questions | ask, and the brain agent in tasks: its model only, its cost stays with the task and the row says so | Sonnet |
| Following the wiki | sync | Sonnet |
| Looking at pictures | pictures | Sonnet |
| Checking and repairing | lint, tidy | Sonnet, until the trial below |
| Structure | ontology | Sonnet, until the trial below |
| Connections | link (new), relate | Haiku |
| Long reads and weekly summaries | write, digest | Sonnet |

- **An existing brain keeps its one model for every row but Connections, which runs on Haiku** (relate does today; link was measured on it), until the person changes it. Nothing gets dearer or worse by an update.
- Three ready-made mixes. Amounts are this month's tokens at the chosen model's price, from Shellie's own price table, and say "about".
- OpenCode brains get the same rows with OpenCode's model list; empty means the brain's own model.
- A file and a question can use another model once.
- **The limit** is kept in tokens and shown in euros too, worked out from this brain's average price of the last 30 days. (My call: a limit in euros would
  move with prices and models.)
- **A fifth is kept for the person** (on by default): work Shellie starts itself stops at 80%; what a person asks for goes on to 100%.
- **After the limit Shellie goes on by itself the next local day.** Today it stays paused until Resume, although the share screen says otherwise.
- Every figure has the app's `HelpTip` that says what it counts. Figures cover this computer. The ledger, the cost server and the customer's cost do not change.

**The trial.** Haiku 5.5 costs 10 to 20 times less than Sonnet 5.5 in Shellie's price table, but only 2 to 4 times less for a request of more than 100,000 tokens, which a check
of a large brain may reach. Before "Balanced" gives it checking or tagging, both run on the same two real
brains (chosen by the owner), and a person compares the findings and the cost. If Haiku misses a real conflict that Sonnet finds, checking stays on Sonnet.

## Which repository a page is about

The relation exists: `livesInRepository`, from any page to repository pages. Today agents *may* write it, nothing fills it, and nothing draws it.

- **From now on.** The skills that write pages (capture, sync, lessons, settle) add it when the source shows it, never as a guess. Lessons get the task's
  repositories from Shellie, which knows them. Their closing lines name each link with a one-sentence reason.
- **Once for existing pages.** A new job `link`, started by a person, cost shown first. Shellie puts the repositories (name, line, role) and a batch of page texts
  in the prompt; the agent has no tools and answers with JSON: page, repository, reason, a short quote, and the pages it is unsure about. Shellie checks
  each answer (the page and repository exist, the quote is on the page, no secret) and writes only front matter. One commit per batch.
- Repository, project, digest and glossary pages are left out. A page that has the relation is not asked about again. The button returns when a repository is added
  or ten pages have no answer yet. (My call.)
- **Links are written at once, with Undo for the whole pass.** Pages it was unsure about become one question. A person can remove a link in the panel; the pass does not
  put it back.
- **The reasons** live in `brain/page-links.json`, written by Shellie only and merged like its other records. A link without one says "Noted when this page was written".
- **Cost, measured** on the 8-page demo brain with Haiku, 2026-12-21: 13,566 tokens, 11 seconds, 5 links on 4 pages, 3 pages left alone, 1 unsure, none to a
  repository no page was about. About 1,700 tokens a page on short pages, against about 45,000 for the ontology's tagging, whose agent opens and rewrites every page. Longer
  pages cost more: the estimate uses the real length of the pages.
- A shared brain: a member may start it; it runs on their computer, under their limit. Agents and `related.ts` use the relation already.

## Settings and who they count for

| Setting | Counts for | Default |
|---|---|---|
| How much Shellie does by itself (five switches) | The whole team, in `brain/team.json` | New brains: update from the wiki, repair, and suggest kinds on; summary and long reads off |
| Models, limit, the kept fifth, Claude Code or OpenCode | This computer | As above |
| Agents in tasks may use the brain (two switches in one) | This computer | On |
| Phone | This computer | Off |

- **Existing brains keep their switches.** "Update pages when the wiki changes" is off in most of them; Home asks once whether to turn it on, with what it means. (My call:
  the owner agreed to the default, not to a cost starting unasked.)
- **The five switches are changed only on the computer that does the work**, since that person's plan pays. Everyone sees them, and whose they are. The question about the
  wiki is asked only there. (My call.)
- **A new file, not `shared.json`:** an older Shellie rewrites that file through its own schema and would delete new fields. Only the computer that does the work writes
  `team.json`, so it never conflicts. Its present switches fill it the first time. If an older Shellie does the work, it keeps following its own switches; the others then show
  "Anna's Shellie is older and uses its own choices".
- **Skills update by themselves**, on the computer that does the work, for files nobody edited by hand. An edited one becomes a question with today's comparison.
  **A shared brain waits seven days** after this computer first had the new skills: a brain with newer skills than a colleague's Shellie stops that colleague's jobs and questions, and
  installed apps update themselves well within a week. "Update now" says so and stays possible. (My call; the owner agreed to updating without being asked.)
- **A new name counts for the whole team** and is only a name: the brain's own ontology file is found by its name today, so it first gets a fixed place that a rename does not touch.
- **Another wiki:** the pages written from the old one stay, and Shellie asks what to do with them: keep them, marked as coming from a wiki it no longer follows, or take their claims
  out, cost shown. Following no wiki works the same way. (My call.)
- `openBrainTerminalOnStart` goes. "Brain home" in User settings goes once sharing asks for it.

## Words

`Words.dc.html` is the list. It holds on every brain screen, in notices, failure sentences, and the phone. Names in files, jobs, telemetry and code stay. One shared
table holds the words, as `FIELD_WORDS` does for the project page. "Part" is used for a repository on brain screens only.

## Order of building

Each step ships by itself, has its own plan, and leaves a brain that works. Tabs of today go only when their last function has a new place.

| Step | What | Tabs after it |
|---|---|---|
| 0 | Two repairs: after the limit the queue goes on the next day; a brain without a wiki can be given one (the app can do it, no screen offers it) | As today |
| 1a | The Project screen: the approved spec of that screen in full, with the map in place of its list | As today |
| 1b | Home (ask, sky with parts, changes) and the links | Home, Project, Read, Add, Sources, Ontology |
| 2 | Structure, and Shellie's questions on one screen | Home, Project, Read, Structure, Add, Sources |
| 3 | AI and cost, the figure in the header, the trial | As 2 |
| 4 | Pages; Add and Sources become one; Health goes | Home, Project, Pages, Structure, Sources |
| 5 | Settings, first time, task tab, How this works, and the last of the words | The six |

- **Step 1a starts after project step 4** (`UnreliableWitness/project-step-4-settings`) is on main: it changes the same Project view. 1a uses that screen's own plan, adapted; 1b does not touch its folder. Step 0 can go first.
- Another wiki, no wiki and a new name come with step 5, `team.json` too. Until then skills are updated as today.
- In step 1b the questions on Home are a list that opens today's Settle, Ontology and Bots. The one screen comes in step 2.
- Every old link keeps working: `focus` values, `open` requests, notices, palette commands and `shellie://join`. A remembered tab that is gone opens Home.
- The unbuilt Settings page of `2026-12-13-brain-sources-and-settings-design.md` is replaced by step 5.

## Constraints

- `three` stays behind `import()`; colours are tokens (`tokens.test.ts`); new brain data goes through IPC, and nothing new runs in the page.
- Shared brains: an older app must not delete or break what a newer one wrote. On a clash it takes the server's side of a file it does not know, so nothing that matters
  may live only in a file two computers write (`page-links.json` holds reasons; the links themselves are on the pages).
- Job rights stay as tight as today: `link` reads nothing from disk and writes nothing.
- Windows: no new long command lines; prompts go in over stdin.
- Telemetry: new views and actions as fixed words and counts, never names; `docs/telemetry.md` in step.
- State is never colour alone; the sky's content can be reached by keyboard through the box, the legend and the panel.

## Checking it

- Per step: tests for each behaviour moved, none dropped without a line in the change note; a walk in the real app at 960 × 600 and full screen, light and dark, on both
  trackers and on a brain shared by two data folders. A picture of each screen is laid beside its mockup before it is called done.
- The sky on 65 pages with 7 repositories, 2,000 pages with 20, no pages, and no repositories. Opening a brain may not get slower than today's Read.
- The link pass once for real on a brain the owner picks, before step 1b is released; its links are read by a person.
- **The real test:** after step 1b and after step 5, someone who never used a brain gets four tasks without help: say what this is, find how long a return takes, add a document,
  answer one question. What they stumble on is fixed before the next step.

## Left to the builder

Component structure; the placing of cards and lines for other numbers than the mockup's; how a hand-edited skill file is recognised; batch size of `link` by page length;
the look of the flat map without WebGL; what a row in Sources opens.
