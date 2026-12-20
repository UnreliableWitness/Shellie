# The project in the brain, step 2b: the computer check

Step 2b of four of "the project in the brain" (design `docs/superpowers/specs/2026-12-21-project-step-2-join-and-preflight-design.md`, section 2b; plan `docs/superpowers/plans/2026-12-21-project-step-2b-computer-check.md`; parent design `docs/superpowers/specs/2026-12-20-project-in-the-brain-design.md`; the join before it: `2026-12-21-project-join.md`). For each project, Shellie says what this computer still lacks to work on it, and for most lines what to do about it. Steps 3 (task folders) and 4 (`.shellie.yml` in the brain) are not built.

## What it is for

A colleague joins a project and has the repositories. That does not mean the computer can build them. Node may be too old, .NET may be missing, the tracker sign-in may have run out, the repository may be in the person's own folder with another address. Before this step the person found out when a task failed. Now one list says it, with a button where Shellie can help.

The check never blocks. It does not stop a task from starting, a bot from running or the app from opening. It runs in the background and can fail without anything waiting for it.

## What a person sees

**"This computer" in the Project view.** A card right under the header, above the project card.

- It has one summary sentence, a "Show what was checked" button and "Check again". When nothing is wrong, the summary reads "Ready to work on this project." and the lines are folded. When something is wrong the lines are open.
- The summary is built from these parts, in this order, and only the parts that apply are used:
  - "1 thing needs you." or "3 things need you." This counts every line that is missing, signed out or refused, a differing address included.
  - "1 repository is being fetched." or "2 repositories are being fetched."
  - "1 thing could not be checked." or "2 things could not be checked."
- A line that reads "Check this yourself" never counts in the summary. A bots line with something to look at does not count either.
- The lines come in four groups: Project (the pages and the tracker sign-in), Repositories (each repository with its needs under it), Agent and Bots. Each line has a mark and a hidden word for screen readers ("Ready", "Missing", "Signed out", "Needs you", "Being fetched", "Check this yourself", "Not checked", "Yours to look at"). A quiet dashed mark is used for "Check this yourself" and for a bots line with something to look at.
- A line says what it found, for example "api needs .NET 9 or newer. This computer has 8.0.404." or "api needs Go 1.22 or newer. Go is not on this computer." Under the lines: "Shellie checks sign-ins, repositories and the tools it knows. It runs nothing a page names."
- Fixes, by line:
  - A repository that is not here: the same Fetch row as on the repository's card (progress, Cancel, Try again). A fetch that waits or runs shows its state and has no second button.
  - A tool Shellie installs already (Git, Node, Azure CLI): Install, using the setup check's own ways, and the person clicks it. Any other tool: "How to get it" opens the tool's own page.
  - A sign-in that no longer works: "Sign in" opens Settings at that connection. For a single sign-on case the line gives a link to authorise on GitHub.
  - An agent that is not installed or not signed in: the setup check's fix.
  - The bots: "Look at them" opens the bots screen.
  - A repository in the person's own folder whose address is not the page's: "Is this the right folder?" with "This is the right folder" (remembered) and "Add the folder that has <name>'s address" (opens the folder picker, then Add repository).
  - Pages that do not fit their form: the line says so and only it and the sign-in line are given; the cards below show what is wrong.
- Before the first answer the card says "Looking at this computer...". When the read fails it says "This computer could not be checked." with Check again. When Check again fails it says "The check could not be finished. These are the last answers." and keeps the old lines.
- When the brain has no project page the card says "Once the project page is in the brain, Shellie checks what this computer needs for it."

**The summary in Settings and after a join.** Settings > project > Project in the brain shows "This computer: <summary>" above the existing "Open the Project view" button. The join screen shows the same line after Set up. When the summary is not "Ready", it has "See what is missing", which opens the Project view. A failed read says "This computer could not be checked."

**One line on the New task screen.** Under the repository choice, when the report has a problem for that repository: the report's own sentence if there is one, or "This computer lacks 3 things for api.", with "See what is missing". It counts problems of that repository's pages, address and needs, and the tracker sign-in. It leaves out the agent, the bots, "Check this yourself", lines that could not be checked and fetches under way. It never blocks Start.

**Sign-ins and bots are editable on the project card.** Step 1 left them read-only.

- Sign-ins: each name listed with Remove, and a field "A sign-in to add" with Add (Enter adds). A name that looks like a token is refused in place ("That looks like a token; write the sign-in's name only."), and so is one already listed.
- Bots: a checkbox for each bot in the brain, by name. A bot on the page that the brain no longer has is listed as "<id> no longer in this brain" with Remove.
- A quiet line says: "Taking a bot off this list does not switch it off anywhere. A bot added here is not set up on any computer: This computer says it waits."
- It saves through the same three-way save as the rest of the card (Save changes, Undo changes, Load again).
- The tracker stays read-only: "It follows the project this brain belongs to."

## How it works

**The tools Shellie knows** (`src/shared/projectNeeds.ts`). One fixed table: Node, .NET, Python, Java, Go, Docker, Git and the Azure CLI, each with its common name, lower-case aliases and an https install page. A page's tool name goes through `knownTool()` first. A name outside the table gives "Check this yourself: <tool> <range>." and nothing is run. A tool name or range from a page is never passed to a shell or used as a program name.

**Ranges.** `parseRange` reads a range and `satisfies` compares it with a version.

- A bare version means that version or newer. Also `>=`, `>`, `<=`, `<`, `=`, `^` and `~` as in npm, "9.x" and "9.*" for any 9, "*" for any version, and two comparators with a space for both. A partial version stands for all of it: ">9" means 10 or newer and "<=9" includes every 9.
- Anything else gives "Check this yourself" with the text as written: `||`, hyphen ranges, a suffix, a fourth part and three or more comparators.
- Versions are compared by their leading numbers. A missing part counts as 0.
- `rangeWords` says a range in plain words: "22 or newer", "below 22", "exactly 9.0.1", "any 9", "at least 17 and below 22".

**Reading a version** (`src/main/projects/toolVersions.ts`). Each tool has its own fixed command, run through the platform's tool command and the setup check's runner: `node --version`, `dotnet --version`, `java -version`, `go version`, `docker --version`, `az version --output json`, Python as `python3 --version` then `python --version` (on Windows `py -3 --version` first), and Git through the setup check's own Git probe. Each reader takes the last match, so a login shell's own lines do no harm. An answer is one of: a version, missing, or unreadable. The Azure CLI gets 15 seconds, every other tool 5.

- Apple's placeholders are never run. On a Mac, `/usr/bin/python3` and `/usr/bin/java` are stubs that can open an install window. Shellie first looks where the name resolves. If it is `/usr/bin/python3`, it runs `xcode-select -p` and runs python3 only if that works. If it is `/usr/bin/java`, it runs `/usr/libexec/java_home` and runs java only if that finds a JDK. Any other path (python.org, Homebrew) runs as usual. Git uses the setup check's probe for the same reason.
- The Windows Store's python placeholder, which prints nothing and exits 9009 for `--version`, reads as missing.
- A read that runs past its limit (plus one second) answers "could not be read" whatever the process does.
- Only a sure answer (a version, or missing) is kept, for ten minutes per tool. An unreadable answer is read again at the next ask. "Check again" reads again at once. Reads that arrive together share one run.
- Python 2 is reported as found, so a range fails with "This computer has 2.7.18", which is true.

**The report** (`src/main/projects/projectReport.ts`, types in `src/shared/projectReport.ts`). Built in main from the brain's project and repository pages, the fetch queue, the setup check's lines (sign-in and agent) and the tools. Each line has an id, a state (the setup check's states plus "Check this yourself" and "being fetched"), a sentence, an optional fix, the repository's identity and `repoIds`. The report never throws. Each part has its own time limit (pages 10 seconds; the left-out list, remotes and tools 30 seconds each). A part that runs out gives a line that "could not be checked" and the rest still arrives.

- Order: the pages (one line), the tracker's sign-in, one line per repository page, the needs of the repositories that are here, the agent, the bots (only when the page expects bots).
- Pages: "The project page and its 2 repository pages fit their form." When one does not, only that line and the sign-in line are given.
- The sign-in is read from the setup check's per-connection line and never probed, so Azure DevOps and GitHub connections both work.
- A repository is here when a registered folder of any project, or none, has its remote. The connection's own folders come first. A repository left out on this computer is a quiet ok line and its needs are not checked. A repository that is not here is not checked for needs either.
- A fork or a moved repository is an own folder of this connection, not Shellie's copy, whose remote is no page's and whose name matches the page's repository name. It gives "api is in your own folder, but its address is github.com/me/api, not github.com/acme/api." with the question above.
- `acceptedRemote`: an optional field on the repository's record (old records read as before). "This is the right folder" stores the folder's address there through `repos:acceptRemote`. Main reads the folder's current address and refuses another with "The folder of <name> no longer has that address. Check again, then answer for the address it has now." While the folder still has that address, the line is a quiet ok: "api is in your own folder, at github.com/me/api. You confirmed it is right." Its needs are checked, since the tools are this computer's. "Let Shellie keep it" drops the field, because Shellie's copy has the page's address.
- `repoIds`: every registered folder that has the line's remote, the connection's own first. The New task screen uses it to tell which lines belong to the repository the task starts in, instead of guessing by name.
- Bots: counts how many bots the page expects are really set up here, from each bot card's state (on and its model tested; waiting for a look; not on). The line reads for example "Of the 2 bots the project expects, 1 is set up here and 1 waits for you to look at it." Its state is always ok, with the fix "Look at them" when not all are set up, because bots run on the computers the team chose and a colleague without them has no problem.
- Telemetry: `project.report` counts lines and states, never a name. It is sent only for builds a person asked for (the first build of a view and Check again). `project-computer-again`, `project-computer-fix`, `project-computer-open`, `project-sign-in` and `project-bot` are screen actions without names. `docs/telemetry.md` is in sync.

**What keeps the report fresh.** One kept report per connection, built one at a time. A change or a Check again during a build queues exactly one build after it, and every waiting ask gets that build's result.

- Rebuilt after a change of the brain's pages, a change of the repositories, connections or setup check, a fetch whose state changed (not its percentage), and a repository left out or proposed again. Only reports a view asked for are rebuilt.
- A bot tick (a bot run starting or ending) refreshes the bots line alone. It reads no tool, page or remote, sends nothing when the line did not change, and sends no telemetry.
- The warm build: the New task screen reads the kept report and never builds one. When none exists, that read starts one plain background build and returns at once. The build does not re-probe the sign-in and sends no telemetry. The line arrives when the build ends. Nothing is built at app start. The cost is a few tool version reads while the New task screen is open.
- Check again: one call, `project:report` with `fresh`. It reads the tools again and first re-checks the sign-in, so a token the person just fixed reads ok. When the re-check fails or runs out of time the sign-in line says "could not be checked" and the other lines use the cached setup check.

**The save merges sign-ins and bots as sets** (`src/main/brain/project/accept.ts`). When both the person and a colleague changed the sign-ins or the bots, the result is the page's list now, minus what the person removed since they looked, plus what they added. Two people who add different bots keep both, and a colleague's removal stays removed. Any other field both changed (the name, the tracker) is still refused with the existing sentence. Repository pages (needs, relations) are unchanged. The form's rules still refuse a token-like sign-in.

## What was verified

- Unit and component tests for each part, written first for the tool table and ranges, the tool reader, the sign-in and bots merge, and the card; the report and the screens were written with their tests. A fake runner and fake platform stand in for every tool: no real tool is run by any test. Many review fixes came with a test that fails on the old code.
- Test counts from the task reports: tools and ranges 68 tests in the three touched files; the report 38 tests in its own file; the screen's own tests 30 at first, then split by seam; focused runs of 304, 334 and 508 tests passed. The last full suite run, after the sign-ins and bots task: 11369 tests passed, 41 skipped, 740 files. Typecheck and format were clean. Lint showed only warnings in files this change did not touch. One full run had a timing test in the ontology validation fail under load; it passes alone.
- Tasks 1 to 4 were each reviewed by a second agent and re-reviewed after their fixes. Every Critical and Important finding was fixed.
- **The builders did not start the app.** The screens are checked by component tests only. Nothing was looked at in the real app: not the look at 960 × 600, not light and dark, not the New task line, not the card's sign-in and bot fields. A walk follows.
- Walk: to be added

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
11. The New task screen warms one background build (see how it works) instead of Shellie building at app start.

## Known gaps

- A tool read that is cut off at its limit leaves child processes running. The shared runner gives no process id, so Shellie cannot kill the whole tree. The Azure CLI's Python is the likeliest to keep running after Shellie has answered "could not be read".
- A tested bot model that OpenCode stopped offering still reads as set up.
- "Add the folder that has <name>'s address" opens the folder picker, then Add repository. That makes a second record. The fork's own record keeps its folder and still shows as a proposal in the Project view. There is no way yet to point an existing record at another folder. `choose-folder` exists as a kind of fix and is never produced.
- Forks are matched by name only. A renamed fork reads "not on this computer".
- Sign-ins are typed by name. Nothing checks that a name matches a real kind of sign-in.
- A fetch that used the remote's default branch because the page's was missing is not flagged yet (2a asked 2b to).
- Windows was not tried beyond CI: the Store's python placeholder, Java's output, `py -3` and the Azure CLI's speed were written from the tools' known behaviour, not captured on a Windows computer. On an older Mac a "need a JDK" window from `/usr/bin/java` is not checked either.
- Real outputs of the tools were written from knowledge of their formats, not captured. Two are least sure: `dotnet --version` without an SDK, and the Store placeholder's exact behaviour. Both fall to missing or unreadable, never to ok.
- A python3 on `/usr/bin` of a Mac without the command line tools reads missing, which is true. A python.org python3 elsewhere is run.
- Minors noted for the final review:
  - Two bot ticks close together can leave an older bots line for about a minute.
  - The sentence "none is set up here and 2 wait" can read oddly.
  - Check again re-checks the sign-in and so queues one plain rebuild for each kept connection.
  - The window's fetch fixtures are copies of lines main writes (the main test pins the same lines).
  - A failed fetch's "Try again" can stay when the line is already ok, until the queue clears it.
  - A finished fetch's note is not shown in the section.
  - A build that throws is warmed again on each reload of the New task screen's hook.
  - A warm build that finds no project page sends one event.
  - One New task test has a name that no longer says what it checks.
- `botsHere` in main (the read of the bot pages plus each bot card's state) has no test of its own. Its pieces are tested.
- Nothing in the app changed for a person who does not open the Project view, Settings or the New task screen: no report is built for them, except one background build when they open the New task screen with a project.
