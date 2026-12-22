# The brain's Project screen in plain words

Design `docs/superpowers/specs/2026-12-21-brain-project-screen-design.md`; plan `docs/superpowers/plans/2026-12-21-brain-project-screen.md`; mockups in `design/mockups/brain-project/` (and `design/mockups/brain-redesign/Project.dc.html`, which replaced the list and the small picture with a map). It follows "the project in the brain", step 4 (`2026-12-21-project-settings-in-the-brain.md`). The brain's Project screen is rebuilt: what this computer still needs on top, a map of the project's parts beside the part you chose, forms that open only when asked for, and Shellie's suggestions asked as yes/no questions. The page formats, the page keys and every save rule stay as they were.

## What it is for

The owner said the screen "doesn't look very user friendly". People with little knowledge should be able to use it, and it should "make full use of screen real estate". Before this change every fact was an open form field, each repository carried a table of tick boxes, versions were typed as `>= 22`, and the words were the page's field names.

The goals: someone who never saw a brain knows what to do first, what the project is made of, and how to change one thing. Reading comes first. A form opens only when asked for. The whole window is used, from 960 × 600 up. Nothing the screen could do before is gone, and no edit is lost.

## What a person sees

"Part" is the screen's word for a repository. The lead under the map says what it is: "Each part is a repository: a folder of code with its own history." Settings, the join screen, New task and the pages keep "repository". The page's keys do not change.

**The top: this computer.** "3 things left to set up on this computer", then one card per thing, each with one button: Sign in, Download a part, Install a tool, Review the commands, Choose the file, Set up an agent. A tool two parts need is one card ("Install Node 22 or newer. api and web cannot run without it."). With more than six cards, six show and "Show all 9" shows the rest. "Show what was checked" opens what is fine, what could not be checked and what is the person's to check. When all is well it says "This computer is ready". A download that failed shows its reason, Try again and "Leave out on this computer". A part that is not downloaded has its tools checked only once it is here, so a download can add a card.

**The map.** "What <project> is made of" with the lead, then every part as a card in three columns: "People use these", "These do the work behind them", "We look things up in these". With no relations known the first column is "We work on these". A card has the part's name (long names are cut in the middle, the full name is the tooltip), one line and a flag: Needs fixing, Not saved, Downloading, Not downloaded, "2 questions" or Left out here (the first that applies). Lines between cards show what gets its data from what (solid: needs it to work; dashed: only looks at it). Words for a line show on hover and in a list for a screen reader. Cards are buttons and the arrow keys move between them. With more than twelve parts the columns scroll as one and only the chosen part's lines show. The header has "Add a part" and "Work out how they fit".

**The chosen part, beside the map.** Its name, what it does, Change, "Start a task on <part>", what is wrong with its page, "What the brain knows about it" (the pages that name it), What we do, "What must be installed to run it", Here, Address, how it fits (sentences, with the other part a button), and Open its page. Under it: Download, Use another folder, the kept local files, Leave out or Propose again, and "How Shellie runs it" (a fold with step 4's settings, its own save). On a wide window the space goes to this part.

**Change.** The part's form opens in place: What is it for, "What do we do with it" (three choices in words), the programs it needs (a list of known programs, a version choice in words: "any version", "22 or newer", "exactly 22", or a written range kept as it is), and lines "gets its data from", "cannot work without", "looks things up in", "is an example of how to use", each with a part chosen from the brain. Save is off until something changed; Cancel drops the change. A save a colleague's change refused says so above Save and offers "Load their version, keep my changes".

**Suggestions are questions.** What Shellie's pass suggests is no longer laid into a form. Each suggestion on a part is a question with its reason: "Is this right? We only look things up in api." Yes puts it into the form; No is remembered for as long as the app runs; "No to all" leaves that part's suggestions out of the file. The part's flag says how many questions are open. "Work out how they fit" runs the pass; its state ("How the parts fit": running, what it reads, last cost with its information icon, refused, failed, Dismiss all) shows under the header.

**Good to know.** Under the map: Work items, "Accounts you need", "Bots that help", "1 bot waits for you" with Look at it, and "Change these", which opens the project's form (work items, accounts, bots).

**The first time.** With no project page and no part in the brain, the screen lists what Shellie found, ticked, a choice for each ("We work on it", "We only look things up in it", "It is an example"), and one button, "Add 3 parts to the project", that saves the project and every ticked part in one save. Unticked parts are left out on this computer, but only after the save went through. This computer's to-dos show above the list. A quiet button, "Add only the project, or set it up part by part", opens the every-day screen instead.

**Leaving with a change not saved.** "Add a part" and "Start a task on <part>" open another screen. When something is not saved they ask first, in the page under the button: "api has a change that is not saved. Leave it?" (or "Your changes are not saved. Leave them?" for more than one, and for changed ticks or choices the first time), with Leave and Stay. Stay has the focus. A Leave out on a failed download's card goes through the same code as the part's own Leave out, so the map says "Left out here" at once. A file Shellie cannot keep (outside the repository, or a link in its place) shows main's sentence on its card, not "not on this computer yet". Cancel in a form also drops the refusal its last save got.

**Where the screen is narrower.** Two columns down to 680 px of content width, then stacked. There is no maximum width.

## How it works

All under `src/renderer/components/brain/project/` unless named.

- `BrainProject.tsx` is layout. `useProjectEditor.ts` holds what the screen edits and reads (the view, edits, saves, left-out parts, downloads, the suggestion pass and its answers). It takes `part?: string` (a page path) to choose a part from outside, which the brain redesign's Home will use.
- `ComputerTodos.tsx`, `projectTodos.ts` (`todosOf`, `restOf`, `heading`: one to-do per thing to do), `ProjectComputerFix.tsx` (the fix of a line, now with a card look: `FixContext.card`), `RepositoryFetch.tsx` (`download` words).
- `PartMap.tsx` with `partChoice.ts` (which part is chosen, and kept when the list changes), `partLinks.ts`, `partFlag.ts`. The columns come from `partColumns` and `cardTitles` in `sky/parts.ts`, the same rule as Home's cards.
- `PartDetail.tsx`, `PartForm.tsx`, `partDraft.ts`, `versionChoice.ts`, `ProjectForm.tsx`, `ProjectGoodToKnow.tsx`, `SaveRefused.tsx`, `ProjectFirstTime.tsx`.
- `SuggestionQuestions.tsx` (`questionsOf`), `SuggestPass.tsx` (the header button and the state under it), `questionAnswers.ts` (No answers, per brain, for as long as the app runs).
- `partWords.ts`: the one table of the screen's words (relations, roles). The page's keys stay.
- The report line carries its need (`ReportNeed`, in `src/shared/projectReport.ts`: tool id, range, version found), so one card can name a tool for several parts. Main fills it for every need line.
- Main's sentences shown only on this screen use "part": `src/main/brain/project/accept.ts` (refused saves: "api's "cannot work without" changed while you were editing." and "names a part the brain has no page for. Add that part first, or take that line out.", "Choose what we do with api: …", "this part"), `src/main/projects/projectReport.ts` (page sentences "api's page does not fit its form.", "waits to be downloaded", "is being downloaded") and the pass's refusal "Shellie is already working out how the parts fit." in `brainHandlers.ts`. The report's summary line, the commands wait sentence, the local file sentences ("not inside the repository": New task shows them) and the Health view's sentences are shown in Settings, the join or New task as well, so they keep "repository" and "fetch". The Project screen shows them as main says them.
- Telemetry: `project-start-task`, `project-add-part`, `project-first-time-skip` are new (no names); `project-save` also counts the first time's save (`from: first-time`, counts only). The others keep their names. `docs/telemetry.md` is in sync, and now also lists `project-file-replace`, which step 4 had left out.
- Removed: `ProjectComputer` (the old "This computer" list; `ComputerSummary`, which Settings and the join use, moved to its own file `ComputerSummary.tsx`), `ProjectRepository`, `ProjectCard` (became `ProjectForm`), `ProjectSuggestions` (became `SuggestPass`), the old list and picture, the line marks and groups in `projectComputerLines.ts`, and their CSS (`.project-computer-*`, `.setup-mark.is-self`).

## Rulings made while building

Each was decided without the owner. What it costs if wrong is named.

- **A map replaces the list and the small picture.** The brain redesign spec was approved after this screen's mockups and says so. Cost: rework the left side if the owner wanted the list.
- **"Work out how they fit" replaces "Suggest it for me".** Home and Project use one word. Cost: a label.
- **The map reuses `partColumns` and `cardTitles` from Home's sky.** One column rule for both. Cost: none.
- **"Start a task" on every part that is in the brain and on this computer**, not only the ones we work on, since New task accepts any repository. Cost: a sample gets a button it may not need.
- **"Change" (the redesign mockup) over the spec's "Change this".** A label.
- **"How Shellie runs it" stays folded under the form with its own save.** Step 4's save accepts the commands it changed; folding it into the part's save would change that rule. Cost: two Save buttons while both are open.
- **A quiet "Add only the project, or set it up part by part" on the first time**, rather than dropping the first time. The spec wants the first time and the constraint forbids losing a way to save the project page alone. Cost: one more link.
- **The to-do wordings** ("Fix the project's pages", "Set up an agent", "Shellie runs them only after you say yes.", "Shellie copies it into each task, and it is not on this computer yet.") are the implementer's. Cost: text.
- **The role answers' words** ("You work on it", "Tasks change this part.") and which versions read as "or newer" (only `22`; `^20.1`, `>=17 <22`, `9.x` and `1.0-preview` stay as written, byte for byte). Cost: a person sees a range as written.
- **The flag rule differs a little from the plain table.** "Needs fixing" also shows for a page with problems when two pages are for one part, and "Not downloaded" does not show for a part left out here, so "Left out here" can show. Cost: a different flag in two corners.
- **No answers hold for as long as the app runs, not across restarts.** Cost: a No asked again after a restart.
- **The first time's words that were missed on the first pass are fixed here** ("Add 3 parts to the project", "Add a part", "Part api"). Cost: none.

## Tests dropped, and why

No test of kept behaviour was dropped without a replacement; those that moved are named in the task reports (`.superpowers/sdd/2026-12-21-brain-project-screen/`).

- `ProjectComputer.test.tsx` and `ProjectComputerFix.test.tsx` (the old list, with marks and groups per line, its fold memory, its bots line): the component is gone. The cases that still mean something were ported to `ComputerTodos.test.tsx` in new words: Download, progress and Cancel, a failed download, Install, Open This computer, links from the tool table by id, Sign in, the fork question, Review, Choose the file, Check again. Dropped as no longer true: the marks and "state word: sentence" per line, groups, the fold remembered across rebuilds, and "no fix for a line to check yourself" (the maven line is no card; covered by the order test). The bots' Look at it moved to Good to know with its tests.
- `projectComputerLines.test.ts`: the marks and state words, the screen-reader words and `groupLines` went with the code; the summary tests stay.
- The old `ProjectSuggestions` tests that laid suggestions into a form as unsaved edits ("lay a valid file into its cards", "Use this line", "Dismiss suggestions takes them out of the card"): by decision there is no lay-in. They became the question tests (a question with its reason, Yes puts it in the form, a save with every question answered uses the suggestions, No holds, No to all).
- "Says what Needs means" (a help text that said a later release would check needs): untrue since the computer check, rewritten as what must be installed.
- The old repository card tests became part tests: the card helpers choose the part on the map and open Change.

## What was verified

- Task by task: each had its tests written first, then its code, then a review and a fix round (see the task reports and `progress.md`).
- Typecheck, lint, and `npx vitest run src/renderer/components/brain src/main/brain/project src/main/projects src/renderer/screens`: 154 files, 2951 tests passed.
- Words checked by grep: no "repository", "Fetch" or "Load again" left in the screen's own texts except where the text is shown in Settings, the join or New task too.

### Full suite

At 3dc907fb (before the fix wave): 793 test files passed (8 skipped), 12574 tests passed, 42 skipped; typecheck and lint clean.

At 051fcd85 (after the fix wave and a merge of main with the brain links, #601): 801 test files passed, 12703 tests passed, 1 failed, 42 skipped; typecheck and lint clean. The failure was the colour-literal check on the map's fade mask, which the fix wave's own runs did not include; fixed at 285b2d91 (`black` in the mask), and the style tests pass (110 of 110).

## The walk

How: a temporary harness page mounted the real `App` with `installFakeApi` and the test fixtures, opened on the brain's Project screen, served by the renderer's Vite and shot by headless Chrome over its debugging port: 960 × 600, 760 × 600, 1120 × 700 and 1600 × 1000, light and dark, 46 shots. The harness was deleted afterwards.

| What | Result |
| --- | --- |
| To-dos on top, ready computer in one heading, page end, Good to know | pass |
| No sideways scroll at any size; two columns from 680 px of content, stacked below | pass |
| Chosen part's detail, broken page ("Needs fixing", what is wrong, Open its page), questions | pass |
| Fifteen long names: cut in the middle with the full name as tooltip; only the chosen part's lines | pass |
| Focus ring on a card, text readable in dark | pass |
| Role choices in the part's form | fault F1: about 200 px apart |
| Map lines across the middle column | fault F2: ran under the middle card, so web → design-kit read as web → api → design-kit |
| First time | fault F3: "You can start a task" above "Which code belongs to Shop?" |
| 960 × 600 first screen | fault F4: only to-dos, no part of the map |
| Unchosen lines in dark | fault F5: about 1.5:1 |
| Fifteen parts at 960 × 600 | fault F6: a scroll box with no cue, headings scroll away |
| Link-like actions | fault F7: plain indented text |
| Address | fault F8: wrapped mid-URL |
| Middle-cut names | F9: the gap before the tail varies |
| Header at 760 | fault F10: Check again split from Show what was checked |

Fixed in the fix wave: F1 (the choices stand one under another, each explained on the line under it), F2 (a line whose ends are not in neighbouring columns goes into the gap, crosses above, below or between the middle cards and comes down the next gap; arrows meeting one side of a card are spread), F3 (no task invitation during the first time), F4 (below 900 px the to-dos are a compact list with the button on the right, and what the suggest pass reads and costs is folded behind "What it reads and costs"), F5 (unchosen lines in the muted colour at 60 %, about 3:1), F6 (sticky column headings and a fade at the bottom while more is below), F7 (Change, Open its page, How Shellie runs it, Change these, Add only the project, No, No to all are links), F8 (the address breaks only after a "/"), F10 (the two header actions are one group). The fix wave re-shot the changed states the same way. F9 is not fixed (it was not in the fix list).

Not seen: the real Electron app, a real brain and its IPC, the form's Save and refusal flows on screen, hover words on lines, and Windows.

## Known gaps

- The pages listed under "What the brain knows about it" do not yet show why a page belongs to the part (the reason the brain links, #601, keep per page). #601 merged after this screen was built; the redesign session can add the line.
- Home cannot yet open a chosen part: `BrainProject` takes `part?: string` (a page path), and Home passing it is the redesign session's follow-up.

Parked on purpose by the reviews:

- Sign-in provider on the to-do card is read from the report's sentence (`/github/i`); a sentence for single sign-on that does not say GitHub gets "Sign in to Azure DevOps".
- A need line without a tool id is neither a card nor under what was checked. Main makes unknown tools "check yourself", so none is known today.
- A repository problem that is not a download is titled "Download <part>".
- `Relation` (type) lives in `partWords.ts`; it could sit next to `RELATIONS`.
- Cards for a link or a "get this tool" have no primary button in some cases (to look at in the walk).
- The harness types its section as the old component; the install's terminal block was repeated until `ProjectComputer` went (now one).
- `showRepoId` (from Settings) only counts before a choice. A form's local state is lost on Close for the project's form. Visited details stay mounted, so their reads stay live (fifteen parts: fifteen reads). `project:report` is read twice (the to-dos and the bots line) and could be one hook.
- The map near 680 to 720 px, and the map header at 960, need a look in the real app.
- Middle-cut names leave a varying gap before the tail, and at 960 similar names are hard to tell apart (walk F9).
- Questions: "No to all" is blocked by any edit; rows' keys can drift after "Load their version, keep my changes"; a written range flips the choice while typing; a fitting page's problems are hidden while its form is open; the "did not read this part" line has two slightly different conditions.
- There is no test that the "Work out how they fit" button is absent when no part is in the brain.
- From the final review, left as they are (older patterns or follow-ups): typing right after a save can lose a keystroke when the new view arrives (#6); "Load their version, keep my changes" on a page that has gone since (#7); suggestions can still say they wait after a Cancel (#9); Home's `part` has no nonce, so asking for the same part twice in a row chooses it only once (#10).
- The first time: a success note is lost; a stale refusal stays after the ticks change; the telemetry assertion is weak; `roleOf(r)!` is a non-null assertion; if `setLeftOut` fails after a good save the part is proposed again later.
- Icons on the map's cards (Home's `PartCard` icons are not exported) and the words drawn along the chosen part's lines (the mockup has them) are not built. "Where it runs" and "People" under Good to know are left out: the screen has no such data. "What the brain knows about it" shows only when the screen already has the pages.
- `useLineFix` still has its non-card look (`FixContext.card` is optional); the app only uses the card look now. Removing the old branch is a clean-up.
- The job result "Suggestions for 2 repositories." (the Activity list) and the Health view keep "repository".
- "Home's See how it fits in" passing `part` is the brain redesign session's follow-up; this branch does not change Home.
- Not seen in the real app by the builders: the line geometry (jsdom has no layout), focus handoffs, and every screenshot. The walk above is where they are looked at.
