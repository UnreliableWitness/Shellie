# The project in the brain, step 2b: the computer check

Step 2b of four of "the project in the brain" (design `docs/superpowers/specs/2026-12-21-project-step-2-join-and-preflight-design.md`, section 2b; plan `docs/superpowers/plans/2026-12-21-project-step-2b-computer-check.md`; parent design `docs/superpowers/specs/2026-12-20-project-in-the-brain-design.md`; the join before it: `2026-12-21-project-join.md`). For each project, Shellie says what this computer still lacks to work on it, and for most lines what to do about it. Steps 3 (task folders) and 4 (`.shellie.yml` in the brain) are not built.

## What it is for

A colleague joins a project and has the repositories. That does not mean the computer can build them. Node may be too old, .NET may be missing, the tracker sign-in may have run out, the repository may be in the person's own folder with another address. Before this step the person found out when a task failed. Now one list says it, with a button where Shellie can help.

The check never blocks. It does not stop a task from starting, a bot from running or the app from opening. It runs in the background and can fail without anything waiting for it.

## What a person sees

**"This computer" in the Project view.** A card right under the header, above the project card.

- It has one summary sentence, a "Show what was checked" button and "Check again". When no part of the summary applies, it reads "Ready to work on this project." and the lines are folded. Otherwise the lines are open. A fold the person made while everything was ready gives way when something arrives; one made while lines were open stays.
- The summary is built from these parts, in this order, and only the parts that apply are used:
  - "1 thing needs you." or "3 things need you." This counts every line that is missing, signed out or refused, a differing address included.
  - "1 repository is being fetched." or "2 repositories are being fetched."
  - "1 thing could not be checked." or "2 things could not be checked."
  - "1 thing to check yourself." or "2 things to check yourself." This counts the "Check this yourself" lines: a need Shellie cannot read, and each sign-in the project page names beyond the tracker's.
  - "Checking this computer…" right after launch, while the setup check has not finished its first run: the sign-in and agent lines say "Checking…" then, never "could not be checked". Alone it keeps the card folded. If that first check itself fails, "Checking…" stays until "Check again" is pressed.
- A bots line with something to look at is never counted. The rule is one function, `reportSummary` in `src/shared/projectReport.ts`: main fills the report's `summary` with it and the screens show that.
- The lines come in four groups: Project (the pages and the tracker sign-in), Repositories (each repository with its needs under it), Agent and Bots. Each line has a mark and a hidden word for screen readers ("Ready", "Missing", "Signed out" (also a refused sign-in), "Needs you", "Being fetched", "To check yourself", "Checking", "Not checked", "Yours to look at"); a screen reader hears the word, then the sentence once ("To check yourself: npm registry."). A quiet dashed mark is used for "Check this yourself" and for a bots line with something to look at.
- A line says what it found, for example "api needs .NET 9 or newer. This computer has 8.0.404." or "api needs Go 1.22 or newer. Go is not on this computer." Under the lines: "Shellie checks the tracker's sign-in, repositories and the tools it knows. It runs nothing a page names."
- Fixes, by line:
  - A repository that is not here: the same Fetch row as on the repository's card (progress, Cancel, Try again), from the same fetch states. A fetch that waits or runs shows its state and has no second button. A failed fetch's reason is said once, in the row under the line ("web is not on this computer." then the reason and Try again).
  - A tool Shellie installs already (Git, Node, Azure CLI): Install, using the setup check's own ways, and the person clicks it. When the install has run, the setup check's new line makes main read the tool again and rebuild the report; the card asks for nothing itself. Node that is there but too old gets only "How to get it": the install recipes (`brew install node`, `winget install OpenJS.NodeJS.LTS`) install, they do not upgrade a Node that is there. Any other tool: "How to get it" opens the tool's own page. The address is taken from Shellie's table by the tool's id (the line carries the id, never an address), and main opens exactly the install pages of that table and of the setup check's vendors. A page that cannot be opened says "Shellie could not open this page. Look it up in your browser." under its line.
  - A sign-in that no longer works: "Sign in" opens Settings at that connection. Once a new token is saved there (or the connection is checked and works), main probes that sign-in's setup line again, and the report follows. For a single sign-on case the line gives "Authorise on GitHub" (the spelling the setup list uses).
  - A sign-in the project page names beyond the tracker's ("npm registry"): "Check this yourself: npm registry." with no fix. Shellie cannot check it. One that looks like a token reads "Check this yourself: a name that looks like a token." and is never quoted.
  - A need for a tool outside the table says its range in words when it can be read ("Check this yourself: terraform 1.5 or newer."), as written only when it cannot.
  - An agent that is not installed or not signed in: the setup check's fix.
  - The bots: "Look at it" (one bot) or "Look at them" opens the bots screen.
  - A repository in the person's own folder whose address is not the page's: "Is this the right folder?" with "This is the right folder" (remembered) and "Add the folder that has the address of <name>" (opens the folder picker, then Add repository).
  - Pages that do not fit their form: the line says so and only it and the sign-in line are given; the cards below show what is wrong.
- Before the first answer the card says "Looking at this computer...". When the read fails it says "This computer could not be checked." with Check again. When Check again fails it says "The check could not be finished. These are the last answers." and keeps the old lines.
- When the brain has no project page the card says "Once the project page is in the brain, Shellie checks what this computer needs for it."

**The summary in Settings and after a join.** Settings > project > Project in the brain shows "This computer: <summary>" above the existing "Open the Project view" button. The join screen shows the same line after Set up. When something besides a fetch under way is in the summary, it has "See what is missing", which opens the Project view; repositories only being fetched show no button, since the join's list above shows them. A failed read says "This computer could not be checked."

**One line on the New task screen.** Under the repository choice, when the report has a problem for that repository: the report's own sentence if there is one, or "This computer lacks 3 things for api.", with "See what is missing". It counts problems of that repository's pages, address and needs, and the tracker sign-in. It leaves out the agent, the bots, "Check this yourself", lines that could not be checked and fetches under way. It never blocks Start. "See what is missing" opens the brain the report was built from.

**Sign-ins and bots are editable on the project card.** Step 1 left them read-only.

- Sign-ins: each name listed with Remove, and a field "A sign-in to add" with Add (Enter adds). A name that looks like a token is refused in place ("That looks like a token; write the sign-in's name only."), and so is one already listed. A page that already holds one (written by hand) still loads: the card lists it as "a name that looks like a token", never its text, with Remove; Health flags the page; writing it back is refused.
- The list of the brain's bots follows the bots' change event: a bot made on the Bots screen shows without a reload.
- Bots: a checkbox for each bot in the brain, by name. A bot on the page that the brain no longer has is listed as "<id> no longer in this brain" with Remove. A bot ticked again goes back where the page had it, so ticking and unticking leaves the card unedited.
- A quiet line says: "Taking a bot off this list does not switch it off anywhere. A bot added here is not set up on any computer: This computer says it waits."
- It saves through the same three-way save as the rest of the card (Save changes, Undo changes, Load again).
- The tracker stays read-only: "It follows the project this brain belongs to."

## How it works

**The tools Shellie knows** (`src/shared/projectNeeds.ts`). One fixed table: Node, .NET, Python, Java, Go, Docker, Git and the Azure CLI, each with its common name, lower-case aliases and an https install page. A page's tool name goes through `knownTool()` first. A name outside the table gives "Check this yourself: <tool> <range>." and nothing is run. A tool name or range from a page is never passed to a shell or used as a program name.

**Ranges.** `parseRange` reads a range and `satisfies` compares it with a version.

- A bare version means that version or newer. Also `>=`, `>`, `<=`, `<`, `=`, `^` and `~` as in npm, "9.x" and "9.*" for any 9, "*" for any version, and two comparators with a space for both. A partial version stands for all of it: ">9" means 10 or newer and "<=9" includes every 9.
- Anything else gives "Check this yourself" with the text as written: `||`, hyphen ranges, a suffix, a fourth part and three or more comparators.
- Versions are compared by their leading numbers. A missing part counts as 0.
- `rangeWords` says a range in plain words: "22 or newer", "below 22", "exactly 9.0.1", "9" for any 9 ("api needs .NET 9."), "at least 17 and below 22".
- A version written on a page without quotes (`range: 3.10`) is read from the text as written, so it stays 3.10 (since step 1; a report test pins it).

**Reading a version** (`src/main/projects/toolVersions.ts`). Each tool has its own fixed command, run through the platform's tool command and the setup check's runner: `node --version`, `dotnet --list-sdks`, `java -version`, `go version`, `docker --version`, `az version --output json`, Python in the order the platform gives (`Platform.pythonVersionArgs`: a Mac `python3 --version` then `python --version`, Windows `py -3 --version` first), and Git through the setup check's own Git probe. Each reader takes the last match, so a login shell's own lines do no harm. An answer is one of: a version, missing, or unreadable. The Azure CLI gets 15 seconds, every other tool 5.

- .NET: every SDK installed side by side is read (`dotnet --list-sdks`, on Windows and macOS alike). A need holds when any of them satisfies it, and the line names the newest that does; when none does it names the newest SDK. A `dotnet` with runtimes only, which lists no SDK, is missing. With 8.0.404 and 9.0.100 installed, "8.x" reads "api needs .NET 8. This computer has 8.0.404." and ">=10" reads "api needs .NET 10 or newer. This computer has 9.0.100."

- Apple's placeholders are never run. On a Mac, `/usr/bin/python3` and `/usr/bin/java` are stubs that can open an install window. The platform names them (`Platform.appleStub`: the stub's path, `command -v` to find where the name resolves, and the probe that says the real tool is there); Windows has none. Shellie first looks where the name resolves. If it is `/usr/bin/python3`, it runs `xcode-select -p` and runs python3 only if that works. If it is `/usr/bin/java`, it runs `/usr/libexec/java_home` and runs java only if that finds a JDK. Any other path (python.org, Homebrew) runs as usual. Git uses the setup check's probe for the same reason.
- The Windows Store's python placeholder, which prints nothing and exits 9009 for `--version`, reads as missing.
- A read that runs past its limit (plus one second) answers "could not be read" whatever the process does.
- A sure answer (a version, or missing) is kept for ten minutes per tool; an unreadable one for two minutes, so rebuilds do not start a slow `az` again and again. "Check again" reads again at once, whatever is kept. Reads that arrive together share one run. When the setup check's line for Git, Node or the Azure CLI changes (an install from the card, the setup list), that tool's kept answer is dropped and read again.
- Python 2 is reported as found, so a range fails with "This computer has 2.7.18", which is true.

**The report** (`src/main/projects/projectReport.ts`, types in `src/shared/projectReport.ts`). Built in main for one brain (`brainId` is in the report) from its project and repository pages, the fetch queue, the setup check's lines (sign-in and agent) and the tools. Each line has an id, a state (the setup check's states plus "Check this yourself" and "being fetched"), a sentence, an optional fix, the repository's identity and `repoIds`. The report never throws. Each part has its own time limit (pages 10 seconds; the left-out list, remotes and tools 30 seconds each). A part that runs out gives a line that "could not be checked" and the rest still arrives; when the tools run out, the tools already read keep their answer.

- Order: the pages (one line), the tracker's sign-in, a "Check this yourself" line for each other sign-in the page names (case ignored against the tracker's name, `trackerSignIn`, and against each other), one line per repository page, the needs of the repositories that are here, the agent, the bots (only when the page expects bots).
- Pages: "The project page and its 2 repository pages fit their form." When one does not, only that line and the sign-in line are given.
- The sign-in is read from the setup check's per-connection line, so Azure DevOps and GitHub connections both work. The line names the connection it checks, as the connection says it ("Signed in to contoso/Shop on Azure DevOps."), and the page's tracker only when the connection cannot be read.
- A repository is here when a registered folder of any project, or none, has its remote. The connection's own folders come first. A repository left out on this computer is a quiet ok line and its needs are not checked. A repository that is not here is not checked for needs either.
- A fork or a moved repository is an own folder of this connection, not Shellie's copy, whose remote is no page's and whose name matches the page's repository name. It gives "api is in your own folder, but its address is github.com/me/api, not github.com/acme/api." with the question above.
- `acceptedRemote`: an optional field on the repository's record (old records read as before). "This is the right folder" stores the folder's address there through `repos:acceptRemote`. Main reads the folder's current address and refuses another with "The folder of <name> no longer has that address. Check again, then answer for the address it has now." While the folder still has that address, the line is a quiet ok: "api is in your own folder, at github.com/me/api. You confirmed it is right." Its needs are checked, since the tools are this computer's. "Let Shellie keep it" drops the field, because Shellie's copy has the page's address.
- `repoIds`: every registered folder that has the line's remote, the connection's own first. The New task screen uses it to tell which lines belong to the repository the task starts in, instead of guessing by name.
- Bots: counts how many bots the page expects are really set up here, from each bot card's state (on and its model tested; waiting for a look; paused on this computer; not on). A paused bot never counts as set up: "Of the 2 bots the project expects, 1 is set up here. 1 is paused on this computer.", with the quiet mark and the bots fix. The line reads for example "Of the 2 bots the project expects, 1 is set up here and 1 waits for you to look at it.", "The 2 bots the project expects wait for you to look at them." or "None of the 3 bots the project expects is set up here; 1 waits for you to look at it." (`botsHere` in `src/main/projects/botsHere.ts` reads them). Its state is always ok, with the fix "Look at it" or "Look at them" when not all are set up, because bots run on the computers the team chose and a colleague without them has no problem.
- Telemetry: `project.report` counts lines and states, never a name. It is sent only for builds a person asked for (the first build of a view and Check again). `project-computer-again`, `project-computer-fix`, `project-computer-open`, `project-sign-in` and `project-bot` are screen actions without names. `docs/telemetry.md` is in sync.

**Which brain.** One kept report per brain, built one at a time. A connection can have two brains (two projects of one organisation, or two brains of one project); each has its own report. The Project view, Settings and the join name their brain (`project:report` with `brainId`; main answers only for a brain of that connection that is not archived), and a view shows only a report of its own brain. The New task screen names none: main takes the connection's project brain by `projectBrainOf` in `src/shared/brain.ts`, the one rule `BrainStore.forProject` (a task's brain) and Settings also use, and "See what is missing" opens the report's `brainId`. A brain that is deleted or archived, or whose connection is removed, loses its report when its `brain:changed` (or `connections:changed`) arrives: the window is told and reads null. Its fetch states go with it.

**What keeps the report fresh.** A change or a Check again during a build queues exactly one build after it, and every waiting ask gets that build's result.

- Rebuilt after a change of the brain's pages or record, a change of the repositories or connections, a fetch whose state changed (not its percentage), and a repository left out or proposed again. Only reports a view asked for are rebuilt.
- A change of the setup check rebuilds only the reports whose lines of it changed (the connection's sign-in, the agents, Git, Node, the Azure CLI), and never the one a Check again is building.
- Rebuilds from events wait for the events to be quiet for one second (a fetch's steps, a sync's burst of changes), and never more than five seconds after the first. A view that asks meanwhile has it built at once; a Check again is never delayed.
- A kept report older than ten minutes is given at once to a view that asks, or to the New task screen's read, and a plain rebuild starts behind it; the card is never left empty. So a tool installed in the person's own terminal shows within ten minutes of looking, without a click.
- A bot tick (a bot run starting or ending) refreshes the bots line alone. It reads no tool, page or remote, sends nothing when the line did not change, and sends no telemetry.
- The warm build: the New task screen reads the kept report and never waits for one. When none exists or it is older than ten minutes, that read starts one plain background build two seconds later, reading one tool at a time, and returns at once. The build does not re-probe the sign-in and sends no telemetry. The line arrives when the build ends. Nothing is built at app start.
- A setup change that arrives while a Check again builds is compared when that build ends: at most one plain rebuild after it, never a second fresh one. One Check again is exactly one fresh build (pinned by a test that sends the re-probe's `setup:changed` back into the reports).
- At quit, the reports' waiting rebuilds and background builds are dropped (`dispose`), so no new rebuild starts from a timer during quit's waits. A build that is already running at quit can still start the one build queued behind it.
- Check again: one call, `project:report` with `fresh`. It reads the tools again and first re-checks the sign-in, so a token the person just fixed reads ok. When the re-check fails or runs out of time the sign-in line says "could not be checked" and the other lines use the cached setup check. It rebuilds only the report asked for.
- A fix made inside Shellie shows without Check again: an install run from the card ends with the setup check's new line, which makes main forget the tool's kept version and rebuild the reports that read it (the card asks for nothing: an earlier version asked for a fresh build on every setup event and could loop, since a fresh build's sign-in re-probe sends one); a sign-in saved in Settings, or a connection checked and found working, makes main probe that sign-in's setup line again, and the reports that read it follow.

**Process counts** (pinned by tests with a fake runner; builds / `git remote` reads / tool runs, for a project with two repositories here and an Azure CLI that cannot be read, two brains kept):

| What | Before this wave | Now |
| --- | --- | --- |
| Ten fetch steps in a row | 2 / 4 / 2 | 1 / 2 / 0 |
| A sync's burst of 20 brain changes | 2 / 4 / 2 | 1 / 2 / 0 |
| Three Check agains, one after another | 9 / 18 / 12 | 3 / 6 / 6 |

**The save merges sign-ins and bots as sets** (`src/main/brain/project/accept.ts`). When both the person and a colleague changed the sign-ins or the bots, the result is the page's list now, minus what the person removed since they looked, plus what they added. Two people who add different bots keep both, and a colleague's removal stays removed. Sign-ins are the same name whatever their case, as the card's own duplicate rule says, and the spelling already on the page stays. A proposal saved after a colleague's page arrived keeps both people's lists. Any other field both changed (the name, the tracker) is still refused with the existing sentence. Repository pages (needs, relations) are unchanged. Writing still refuses a token-like sign-in: `looksLikeToken` tests every part of a name split on spaces and `:=,;"'()` for a token's shape (the known prefixes `ghp_` and the other GitHub ones, `github_pat_`, `glpat-` and GitLab's others, `xox…-`, `sk-`, `ATBB`, `AKIA…`, a PEM header, or a run of 40 or more letters and digits mixed with no dot and no GUID in it). So "npm ghp_…" and "token: ghp_…" are refused by the card and the save, while "NuGet <a GUID>", "npm https://pkgs.dev.azure.com/…/feed1/…" and "Node 22.11.0" are names. Reading a page never fails on it.

**A fetched repository reads its default branch once.** Several callers load a new repository's config at once (its base branch: `symbolic-ref` of origin's HEAD and up to four `rev-parse`). `defaultBaseBranch` in `ShellieConfig.ts` now keeps the answer 30 s per folder and shares a read under way. The walk counted 32 short git reads during one 11 s fetch (git's trace): 20 were these base-branch reads (6 `symbolic-ref`, 14 `rev-parse --verify`), the rest `rev-parse --show-toplevel`, 7 remote reads (3 when the fetch started, 4 by the report's one rebuild after `repos:changed`, one per registered folder) and the bots' `rev-parse HEAD`. With the keep the base branch is read once (2 git), so the same fetch is about 14 short reads: estimated from the trace, not measured again in the app.

## What was verified

- Unit and component tests for each part, written first for the tool table and ranges, the tool reader, the sign-in and bots merge, and the card; the report and the screens were written with their tests. A fake runner and fake platform stand in for every tool: no real tool is run by any test. Many review fixes came with a test that fails on the old code.
- Test counts from the task reports: tools and ranges 68 tests in the three touched files; the report 38 tests in its own file; the screen's own tests 30 at first, then split by seam; focused runs of 304, 334 and 508 tests passed. The last full suite run, after the sign-ins and bots task: 11369 tests passed, 41 skipped, 740 files. Typecheck and format were clean. Lint showed only warnings in files this change did not touch. One full run had a timing test in the ontology validation fail under load; it passes alone.
- Tasks 1 to 4 were each reviewed by a second agent and re-reviewed after their fixes; task 5 was reviewed and approved; task 6 is this note. Every Critical and Important finding was fixed.
- A whole-branch review followed (one Critical: "How to get it" opened nothing, because main allowed no install page; seven Important: a fix made in Shellie left the line wrong, a kept report never aged, "Ready" over lines never checked, the report was the connection's while the view is a brain's, a token inside a sign-in's name, process cost when events come together, a second .NET SDK read as the wrong version; and minors). One fix wave fixed all of them, each behaviour change with a test that fails on the old code, and the process counts above.
- After the fix wave: the full suite passed, 11403 tests, 41 skipped, 750 files (742 passed, 8 skipped), and the same again with git's default branch set to `master`. Typecheck, lint and format were clean (lint warnings only in files this change did not touch).
- **The builders did not start the app.** A walk in the dev app followed (below); its oddities were fixed in a last round, with a re-review's one Critical (the card's loop of fresh builds, N1) and its minors. That round was checked by tests only, not walked again.
- After that round: the full suite passed, 11414 tests, 41 skipped, 750 files (742 passed, 8 skipped), and the same with git's default branch set to `master`; typecheck, lint and format clean.

### The walk (14 steps, dev app at a5a93c74)

A dev app on its own data folder, with stand-in agents, a stand-in `node`, `dotnet` and `go` first in the login shell, a local https git server with an adjustable delay, every git process and login shell logged. Azure DevOps was only read; nothing was created on it or on GitHub; no real agent ran. 960 × 600 and normal size, light and dark.

| # | Step | Result |
|---|------|--------|
| 1 | Needs met (Node 22, .NET 8.0.404 and 9.0.100) | Pass: "Ready to work on this project." folded; ".NET 8. This computer has 8.0.404." |
| 2 | Needs not met (Node 24, .NET 10, Go) | Pass: "3 things need you.", each "How to get it" asked for the table's own page; a refused open said so in place; a missing Node shows Install. Odd: lines folded by hand stayed folded when problems came (fixed: a fold made while ready gives way). |
| 3 | Unknown tool, extra sign-in | Pass: "2 things to check yourself." Odd: "terraform >=1.5" as written, and a screen reader heard "Check this yourself: Check this yourself: …" (fixed: range in words, state word "To check yourself", the sentence once). |
| 4 | Repository not here, fetch | Pass: Fetch, "web is being fetched. Connecting", then "web is here.". Odd: a failure's reason twice (fixed: once, in the row); the reason gone later and plain Fetch back (the queue keeps a failure for the session; it is not kept across a restart of Shellie, see gaps); "Connecting" for the whole 11 s clone (the section's row and the card read the same fetch state, and a test pins "Downloading 30%" in the row: git sent no progress until the test server released the pack). 32 short git reads during the fetch (fixed: the default branch is kept, see above). |
| 5 | Own folder, other remote | Pass, the stale-address refusal included. Odd: "tools's address" (fixed: "the address of tools"). |
| 6 | Wrong token, then fixed | Pass with a forced 401: "Shellie cannot sign in to …", Sign in opens Settings, Verify brings "Signed in to…" back without a restart. Odd: the state word was "Needs you" (fixed: "Signed out"). Not this feature: see gaps. |
| 7 | Bots | Pass: not set up, all on (tick), one waits (quiet mark). Odd: "Look at them" for one bot (fixed: "Look at it"); a bot made on the Bots screen showed only after a reload (fixed: the card follows `bot:changed`); a paused bot counted as set up (fixed: "1 is paused on this computer."). |
| 8 | Check again; ten minutes | Pass: "Checking…" keeps the old lines; a `go` added meanwhile shows after Check again. The ten minutes were waited for real: a report built 22:07:55, `go` removed at 22:08, the view opened at 22:18:15 rebuilt it at 22:18:20 with no click. |
| 9 | New task line | Pass: "This computer lacks 2 things for api.", one problem's own sentence, nothing for web; See what is missing opens the Project view; Create task 101 ms with the line, 96 ms without. |
| 10 | Settings › project; join | Settings pass ("This computer: 2 things need you. 2 things to check yourself."). The join's last step was not walked: sharing first runs an agent job the stand-in cannot do. |
| 11 | Project card edits | Pass: add, token refused in place, duplicate refused, tick and untick leaves it unedited, save. |
| 12 | Two brains on one connection | Pass: each brain its own summary. |
| 13 | Calm and words | Pass: no dialog, no notification from this feature, nothing cut off at 960 × 600 ("Check again" wraps below the summary), light and dark readable. Odd: right after launch "2 things could not be checked." for about 20 s (fixed: "Checking this computer…", lines "Checking…"). |
| 14 | Processes | Pass: idle two minutes, 0 shells, 0 git, 0 tool runs (bots on: 2 git a minute, the bots'); five quick Check agains with fast tools, 5 × three tool runs and 3 git; with a 4 s `dotnet`, one build (the button waits). Token grep over the data folder and logs: no token found. |

### The second walk (8 steps, dev app at e0ea97ce)

A short walk of what the last round changed, same method. All eight passed.

- Launch: "Checking this computer…" for about 20 s, then it settled. "could not be checked" never showed.
- A folded "Ready" card opened by itself when a problem arrived through Shellie. A tool removed in the person's own terminal is only seen at "Check again" or after ten minutes: the tool's answer is kept that long.
- One good fetch started 17 git processes (the first walk counted 32): the clone, 6 of its helpers and 10 short reads.
- A bot added on the Bots screen showed on the card without a reload. A paused bot reads "is paused on this computer." with the quiet mark.
- The loop check: an install run from the card, its panel left open, one "Check again", then three minutes idle: no shells, no tool reads, no tracker calls. Four quick "Check again" clicks made four builds.
- A page with a token-like sign-in name loaded. The made-up text was found 0 times on screen, in 2040 files of data and logs, and in the page written back.
- Left as seen: "Add the folder that has the address of …" is a borderless button beside an outlined one, so it reads as plain text.

After the second walk, one more gap in the token rule was closed (a token followed by a full stop, or inside brackets or an address), with tests.

## Rulings made without the owner

Each with what it costs if wrong.

1. A repository that differs from the page, and a page that does not fit its form, use the state "refused". The setup check's states have no better word. Cost: none visible; both are problems and the summary says "need you".
2. A fork is found by name. A folder's only link to a page is its remote. Cost: a fork renamed on the fork's side reads "not on this computer".
3. The bots line is always ok, with a fix when bots are not all set up. Cost: a colleague's computer never reads "needs you" for a bot.
4. A bot counts as set up when it is on and its model was tested here. Cost: see the gap about a dropped model.
5. The agent line is in the report and in the summary, but not in the New task line. The design lists the line, the New task line is for the repository.
6. "Sign in" goes to the connection's row in Settings, not to a token field in the card. The join's own token field needs the tracker's facts and would be a second sign-in flow.
7. "This computer" asks for its report only once the Project view has shown, and Settings only while its scope is shown. Main keeps rebuilding a report once asked, so asking early costs reads.
8. "See what is missing" opens the Project view, where the card is the first card. No deeper anchor exists.
9. Sign-ins are free-text names. The project page's form has no kinds of sign-in, so there is no list to pick from. The name Shellie itself would propose (for example "Azure DevOps acme") is the field's placeholder.
10. Python 2 is read as found; the range then fails with its version.
11. The New task screen warms one background build (see how it works) instead of Shellie building at app start. Since the fix wave it waits two seconds and reads one tool at a time. Cost: the line can be a few seconds late.
12. "Check this yourself" lines are a fourth part of the summary and open the card; every sign-in the page names beyond the tracker's is one. Cost: the card is open more often.
13. A kept report older than ten minutes is rebuilt when a view or the New task screen asks. Cost: a few tool reads per ten minutes while a view is open.
14. Rebuilds from events wait one second (trailing, at most five); an unreadable tool is kept two minutes for plain reads. Cost: a line up to a few seconds, or for a slow tool two minutes, late.
15. .NET is read with `--list-sdks` and a need holds when any installed SDK satisfies it, since a `global.json` picks among installed SDKs. Cost: wrong when a repository pins nothing and a tool insists on the newest SDK.
16. The install pages main opens are exactly those of Shellie's two tables (the tools a repository can need, the setup check's vendors), one allow-list function tested over both tables. Cost: a vendor moving its page breaks the link until Shellie's table is updated.

## Known gaps

- A tool read that is cut off at its limit leaves child processes running. The shared runner gives no process id, so Shellie cannot kill the whole tree. The Azure CLI's Python is the likeliest to keep running after Shellie has answered "could not be read". Since the fix wave such a tool is not started again by plain rebuilds for two minutes.
- A tested bot model that OpenCode stopped offering still reads as set up.
- "Add the folder that has the address of <name>" opens the folder picker, then Add repository. That makes a second record. The fork's own record keeps its folder and still shows as a proposal in the Project view. There is no way yet to point an existing record at another folder (step 3).
- Forks are matched by name only. A renamed fork reads "not on this computer".
- Sign-ins are typed by name. Nothing checks that a name matches a real kind of sign-in; each one beyond the tracker's reads "Check this yourself".
- Settings refuses a token that does not work without saying anything on screen (the walk saw it only in the log). Older than this feature.
- Settings › project › Connection can say "Connected as …" while the card says Shellie cannot sign in, until Verify.
- The join's last step ("This computer: …" after Set up, See what is missing) was read in code and tested, not walked.
- A failed fetch's reason is kept for the session only: the fetch queue stores what waits or runs, so after a restart the line offers plain Fetch again. The first walk also saw a reason go within one session and plain Fetch come back. No path that drops it was found, and the second walk did not see it again (the reason stayed after leaving the view and coming back).
- Node that is there but too old offers only "How to get it": the install recipes do not upgrade an installed Node.
- The Project view reads its view again on each bot change event while it is shown (one read of the pages and the cached remotes per bot pass).
- A token that runs out during a session still reads "Signed in" until Check again, a save of the connection or the next launch: the setup check probes the sign-in once per launch, and the ten-minute rebuild uses its cached line.
- Docker reads ok when its client is installed and the engine is not running: a need is a version.
- A repository that is here only in another project's folder reads "api is here." (step 2a's rule: used where it is).
- A fetch that used the remote's default branch because the page's was missing is not flagged yet (2a asked 2b to).
- Windows was not tried beyond CI: the Store's python placeholder, Java's output, `py -3` and the Azure CLI's speed were written from the tools' known behaviour, not captured on a Windows computer. On an older Mac a "need a JDK" window from `/usr/bin/java` is not checked either.
- Real outputs of the tools were written from knowledge of their formats, not captured. Two are least sure: `dotnet --list-sdks` on a computer without an SDK (read as missing whether it prints nothing or fails), and the Store placeholder's exact behaviour. Both fall to missing or unreadable, never to ok. In the walk, look at Java through Windows PowerShell 5.1, `py -3`, the Store's python, `dotnet --list-sdks` with two SDKs, and `az` on a cold start.
- A python3 on `/usr/bin` of a Mac without the command line tools reads missing, which is true. A python.org python3 elsewhere is run.
- Left as they are after the whole-branch review:
  - Two bot ticks close together can leave an older bots line for about a minute.
  - The window's fetch fixtures are copies of lines main writes (the main test pins the same lines).
  - A failed fetch's "Try again" can stay when the line is already ok, until the queue clears it.
  - A finished fetch's note is not shown in the section.
  - A build that throws is warmed again on each reload of the New task screen's hook.
  - A warm build that finds no project page sends one event.
  - No telemetry test for bot ticks.
  - A brain job's end is not heard by the reports: jobs are kept off Shellie's pages, so no line depends on one.
  - A brain folder on a dead network drive: each rebuild starts a page read that never ends (the time limit answers). True of every reader of a brain; the one-second wait makes them fewer.
- Nothing in the app changed for a person who does not open the Project view, Settings or the New task screen: no report is built for them, except one background build when they open the New task screen with a project.
