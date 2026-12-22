# The project in the brain, step 4: settings in the brain

Step 4 of four of "the project in the brain" (design `docs/superpowers/specs/2026-12-21-project-step-4-settings-in-the-brain-design.md`; plan `docs/superpowers/plans/2026-12-21-project-step-4-settings-in-the-brain.md`; parent design `docs/superpowers/specs/2026-12-20-project-in-the-brain-design.md`; the step before it: `2026-12-21-project-task-folders.md`). A repository's `.shellie.yml` settings move onto its page in the brain, once, with a person accepting. Shellie then reads the page. Commands that come from the page run on a computer only after a person on that computer said yes. With this step "the project in the brain" is complete: the project, its repositories, the computer check, the task folders and the settings all live in the brain.

## What it is for

Nothing about Shellie should live in a repository. `.shellie.yml` was the last Shellie file in one. A brain page changes without a pull request and syncs to every member, so commands on a page must not run on a computer until a person there agrees. This is also what a dark factory will need later: commands somebody approved.

The owner chose (2026-12-20 and 2026-12-21):
- Only commands that come from the brain are asked for. A repository that still reads its `.shellie.yml` runs its commands as today, without a question, because a change to that file goes through a reviewed pull request.
- The settings are fields on the repository page, saved and merged like the page's other fields. Not a second file in the brain.
- Out of this step: kinds for sign-ins, and the factory's named-person rule.

## What a person sees

**The settings on the page.** A repository page can hold: base branch, branch name, copy list, copy agent config, setup commands, run commands (name to command), agent packages and review collapse. A page "has settings" when any of these is present. From then on Shellie reads the page for that repository and never its `.shellie.yml`. A page without them: `.shellie.yml` is read as before.

**The move.** On a repository's card in the Project view, when the repository has a `.shellie.yml` and its page has no settings, the card offers "Move .shellie.yml into the project".
- The preview lists the fields it will write and the ones it will not ("Not in the file, so not written: branch name, copy agent config, agent packages.") and says "This also accepts these commands on this computer."
- Accept makes one commit "Brain: project pages", as the person. The file is not touched.
- After it the card says "Shellie no longer reads .shellie.yml in <repo>. You can delete it in a pull request." Shellie does not delete the file and does not open that pull request.
- If the file changes after the move, the card says "The repository's .shellie.yml differs from the project" with "Show the difference" (old and new side by side). Nothing is applied by itself.
- A `.shellie.yml` that does not parse cannot be moved; the card names the error.

**Editing on the card.** The settings are edited on the repository's card with the page's save and merge. A save that changes commands accepts the commands it changed on this computer. A save of anything else (for example the copy list) does not accept commands that wait.

**The yes per computer.** The commands are setup, run and agent packages. Base, branch, copy and collapse are not asked for.
- When the page's commands differ from what this computer accepted, "<repo>'s commands changed." and a Review button show on the "This computer" card and in New task. Review shows what runs on this computer now beside what the project says, with Accept. If the project changed again meanwhile, Accept says "The project's commands changed again. Look again."
- Until Accept, setup, `shellie run`, `shellie use`, quick start and the palette use the accepted (older) commands.
- A computer that never accepted any (a new colleague, a fresh clone) has none to fall back on. Setup commands, run tabs and agent packages wait. The task starts with its terminals. The line says "<repo>'s commands wait for you."
- The task page shows a line for each repository whose commands waited, with the Review in place. It goes away after Accept. Its wording: "<repo>'s commands wait for someone to accept them in Shellie." when nothing was ever accepted; when older commands exist it says "<repo>'s commands changed." and, as it applies, "Its setup was Shellie's default.", "No agent packages were installed." or "This task uses the ones accepted before."
- Nothing changed, nothing asked: when this computer has accepted nothing yet for a repository, and the page's setup, run and agent packages equal those in this computer's own `.shellie.yml` of that repository at that moment, they count as accepted with no prompt (once). So a team moving one repository sees a prompt only where the file and the page really differ.
- An agent cannot accept. `shellie run` and `shellie use` on a repository that waits answer with one sentence and exit 1. When something changed: "<repo>'s commands changed in the project. A person must accept them in Shellie first." When nothing was ever accepted: "<repo>'s commands wait for a person to accept them in Shellie."
- The local override in Settings › Repository still wins per field, on this computer, and needs no yes. An override of setup or run hides the Review line for that field.
- Shellie's own defaults are not commands from the brain: `npm ci` with a `package-lock.json` and no setup runs as before. The exception is agent packages the page names and nobody accepted here: those are skipped, even the default install, so what the person sees ("waiting") is what happens.

**Unreadable pages.** A page with a typo, or a remote that cannot be read, is not "no settings". New task says "Shellie could not read <repo>'s settings in the project. <reason>", Create is disabled, `shellie run` is refused, and `.shellie.yml` is not run in its place. The computer check names the page that does not fit and keeps the lines of the other repositories.

**Files the copy list names.** They are never in git, so they never go in the brain.
- A repository in a person's own folder copies from that folder as before.
- For a Shellie-owned clone, each computer keeps the files in `<data>/workspaces/<project>/local/<repo>/<entry>`, and tasks copy from there. The computer check says "<repo> needs <entry>: choose the file" (or "the folder"), and the card's button copies the chosen file there. "Replace <entry>" on the card swaps a kept file. The folders are readable by this user only.
- A task starts without a missing file and says "skipped .env (not on this computer yet, choose it in the Project view)".
- A `.env` already in a clone (put there by hand) is still copied when the local folder has none, and then no line asks for it.
- A confirmed removal of a repository deletes the kept files, after naming them in the question.

**Elsewhere.**
- Settings › Repository shows the page's values read-only with a link to the card, beside the local override. Source labels read "the project" or "this computer".
- "Create .shellie.yml" and Add a repository's choice to write one are refused for a repository whose settings come from the project: "<repo>'s settings are in the project. Shellie does not read .shellie.yml for it."
- The Project graph and the repositories band no longer warn "no .shellie.yml" for a repository whose settings are on the page.
- New task's legend says where the setup comes from: "Setup from the project", "Setup from .shellie.yml" or "Setup from Shellie's defaults". It follows a brain sync without leaving the screen.
- Long unbroken setup commands wrap in New task's right pane, no sideways scroll.
- The project folder's name is now saved, so a restart does not make a new `shellie-2` folder (found in the walk; it was older, from step 3).

## How it works

**The page** (`src/shared/projectPages.ts`). `SETTINGS_KEYS` and `PageSettings` are the eight fields, camelCase, validated like `src/shared/shellieYml.ts`. Commands are stored as written, multi-line and shell characters byte for byte. Unknown keys are still kept. A page with none of the fields has `settings: null`.

**The config source** (`src/shared/repoConfig.ts`, `src/main/services/effectiveConfig.ts`, `src/main/projects/pageSettings.ts`). The order per field is override, page, file, defaults, and each field reports its source (`page` is new). `pageSettingsOf` reads the brain's repository pages and gives three outcomes: settings, none, or "cannot be read" (a failed or timed-out remote read, an unreadable file, a page that does not fit, no brain folder). Only "none" falls back to `.shellie.yml`. For a repository this computer last saw with page settings (remembered on the repository record), "none" is read once more after 300 ms, because git replaces files during a sync. A missing or unreadable brain folder stops tasks only for such a repository; the others go on as before. Reads share `PagesShare` except for saves, moves and accepts.

**The gate** (`src/shared/commandsGate.ts`, `src/main/services/commandsFor.ts`). `commandsGate` is pure. It compares the page's commands with the ones this computer accepted (exact text, order kept; a field this computer overrides is left out) and returns `file`, `accepted`, `waiting` (old ones to use, new ones next) or `never` (nothing may run). `commandsFor` gives every reader its gated config: task setup and reopen, `shellie use`, `shellie run`, New task, quick start and the palette. `apmWaits` and `setupWaitLineOf` word the one waiting line. The "nothing changed" accept goes through `RepoRegistry.acceptUnchanged` and is stored once per repository, even for two reads at once.

**What is stored** (`src/main/services/RepoRegistry.ts`, `src/shared/types.ts`). `Repo.acceptedCommands` holds the last accepted setup, run and apm (the commands themselves, so the old ones can run) and when. `RepoRegistry.acceptCommands` stores it. Nothing else is kept: no history.

**The move and the save** (`src/main/brain/project/settingsMove.ts`, `accept.ts`, `src/shared/settingsEdit.ts`). IPC: `project:moveSettings`, `project:saveSettings`, `project:settings`. Both write through the page's save (one commit, as the person). The move accepts every command it wrote; the save accepts only the command fields the person changed (`keepUntouched`). A file whose fields are all defaults, a stale read, or a page that changed meanwhile is refused with a sentence.

**Review** (`src/shared/commandsReview.ts`, `src/shared/commandsGate.ts`, `src/main/projects/commandsReview.ts`, `CommandsReviewPanel.tsx`, `useProjectRead.ts`). IPC: `project:commands`, `project:acceptCommands`. Accept names the commands the person saw; if the page moved on, it answers `CHANGED_AGAIN`. Hidden characters (right-to-left marks, zero-width characters) show as `<U+200F>` and line ends as ↵ (`src/shared/visibleText.ts`), and long commands wrap. `repos:changed` is broadcast on accept.

**Merging two computers' edits** (`src/main/brain/share/merge.ts`). `setupCommands` and `agentPackages` merge as one ordered value: ours when only we changed it, theirs when only they did, the server's with a note when both did. `runCommands` merge per name, so both additions are kept, and a clash gets a note. `copyFiles` and `reviewCollapse` stay sets.

**Local files** (`src/main/projects/localFiles.ts`, `src/main/copyEntry.ts`, `src/main/projects/projectFolder.ts`). `localFilesOf` gives `<project>/local/<repo>` for a managed clone, null otherwise. Entries are checked segment by segment (`entrySegments`): `..`, an absolute path or a name that goes wrong on Windows is refused, and no link is followed in the folder or out of it. IPC: `project:chooseLocalFile`, `project:keptFiles`. `SetupRunner` copies from there (also agent config files for a clone, when present). The copy readers (secrets status, worktree clean-up, task-folder deny rules, the removal question) read the copy list from wherever the settings come from.

**Agents cannot read the kept files.**
- Claude Code: the tab's settings file denies Read, and `cat`, `type` and `Get-Content`, of the task folder's copy entries (step 3) and now of the project's `local/` folder (`src/main/secrets/deny.ts`).
- OpenCode (`src/main/attention/opencodePlugin.ts`, `opencodeAgents.ts`): the denies are also written per agent (`agent.<name>.permission`) for every agent a tab can use. Before this, a later top-level `"*": "allow"` in a developer's own `opencode.json` beat Shellie's read deny (seen on OpenCode 1.19.3). A rule the developer wrote is never loosened. `OPENCODE_DISABLE_PROJECT_CONFIG` counts as on only for `true` or `1`.

**Other readers.** `repos:createConfigFile` and `repos:add` with `writeConfig` refuse when the settings come from the page (`RepoRegistry.ts`, `handlers.ts`). `describe()`, `projectGraph.ts` and `ReposBand.tsx` count page settings as found. Bots, dreams and the review-fix bot do not read the config or run setup, run or apm (checked by grep), so they cannot run an unaccepted command.

**Telemetry** (`docs/telemetry.md`, in sync). `settings.moved` (`outcome`, and for a refusal `kind`), `commands.accepted` (`source`: `auto`, `review`, `save`, `move`) and `commands.gate` (once per real first start of a task, not on a setup retry or a reopen; one of `file`, `accepted`, `waiting`, `never` is 1). Never a repository, a command or a path.

## Rulings made while building

These were calls by Claude while the owner was away. Each says what it costs if wrong.

- **Task 2 adds the accepted-commands store, not Task 3.** The plan put it later, but the move and the save need it first. Costs nothing.
- **Step 4 was built on step 3's branch while #593 was in CI,** then rebased onto main after the merge. Costs: a rebase conflict, which did not happen.
- **Bots and dreams get no skip while commands wait.** The design said they skip and show "Waits for someone to accept <repo>'s commands". A grep showed neither reads the config nor runs setup, run or apm, so the owner's rule (never run an unaccepted command) already holds, and a skip would only stop bots for nothing. If wrong: a small skip and its reason line have to be added. The owner has to be told.
- **`repos:createConfigFile` refuses when the settings come from the page.** Otherwise page commands could land in `.shellie.yml` and be auto-accepted unseen. Costs nothing a person needs.
- **A save on the card accepts only the command fields it changed.** The plan's wider rule would have let an unrelated save (a copy-list edit) accept commands that wait. If wrong: a person clicks Review once more after a save.
- **Task 5's three small accept-rule issues** (a blank entry accepting an untouched setup list, removing all run commands undoing a newer accept, setup silent when a never-accepted setup was left out under `waiting`) were fixed as a first commit of Task 6, not deferred, since they touch the accept rule.
- **A clone's own file, put there by hand, is still copied when the local folder has none,** and then no line asks for it. Otherwise people with clones since v1.205.0 lose a working `.env`. If wrong: two places to look for a file.
- **Kept files can be replaced from the card ("Replace <entry>").** Secrets change, and without it the only way is by hand in the data folder. A small UI addition.
- **A confirmed removal deletes the kept local files** after naming them in the question, like other work at risk. Costs nothing.
- **The older OpenCode hole is fixed here** (per-agent denies), though it existed before this branch, because this step leans on that deny to keep `.env` unreadable. Costs nothing.
- **A missing or unreadable brain folder stops tasks only for a repository this computer last saw with page settings.** Others go on with `.shellie.yml`, so people who never moved anything do not lose their tasks when a brain folder is away. If wrong: a repository moved by a colleague while this brain was away runs its old, reviewed file once.
- **One extra narrow fix round after the final review,** and a second after the walk, instead of waiting for the next change. Shipping without them would have stopped people's agents or confused the Review. Costs one more round of review each.
- **Walk fixes cover O1 to O6 and O8 to O10 and the two walk-found fixes.** O2 is older (step 3) but fixed here because `local/` and the deny rules are keyed on the project folder.
- **O6: while the page's agent packages are not accepted here, setup skips agent packages,** also Shellie's default install. Running defaults the page overrides would contradict "waiting". If wrong: a fresh colleague's agent packages wait for one Accept.
- **O7 is left as is.** The conflict note format is shared by every page kind (see Known gaps).
- **The past-tense task line is computed from today's accepts,** not from what the task ran (see Known gaps). Fixing it needs a record per task. If wrong: one misleading line in a rare case.

## What was verified

- Tests were written first for each task and each fix; every review and walk fix came with a test that fails on the old code, except where the report says the test was changed together with the code (the `never` sentence in the handlers tests; the unit test for it is red without the code).
- Every task was reviewed by a second agent and fixed until clean (rounds: Task 1 one, Task 3 one, Task 4 one, Task 5 one, Task 6 one). A whole-branch review (0 Critical, 4 Important, 5 Minor) went into a nine-item fix wave; its re-review found one new Important (a registered repository whose folder is gone stopped all agent tabs of the project's task-folder tasks), fixed in one extra round and re-reviewed (5 of 5 addressed). The walk fixes were reviewed and re-reviewed twice (the second round: 4 of 4 addressed, no new Critical or Important).
- Full suite at `af0baaab` (after the walk fixes): 766 files and 11983 tests passed, 41 skipped, no failures. Typecheck and lint clean.
- Full suite at `6baf7b90`: 11977 passed, 1 failed. The failure is the `brainHandlers` Teams test "another version wrote the same pages differently", which hit its 20 s limit under load. Alone it takes about 5 s, the same at `fb403a30`, and the whole file passes alone (159 of 159). Load timing, not this branch.
- Typecheck and lint clean.
- The gate was walked over about 9,000 combinations (5896 merges and 2880 combinations in Task 5, more later) with no unaccepted command run. 200,000 random OpenCode permission sets: no developer rule loosened, no Shellie deny lost.
- OpenCode denies checked on the real OpenCode 1.19.3.
- One real Claude Code run (Haiku, the owner's subscription, `ANTHROPIC_API_KEY` unset, a fake secret): Read and `cat` of the kept `.env` were denied ("denied by your permission settings"); Read of `README.md` worked.
- The walk, with a dev app at `fb403a30` on three data folders (A and B own folders, C a fresh join with Shellie-owned clones), stand-in agents, a local HTTPS git server with a brain shared by the app itself, and Azure DevOps `unreliablewitness/Shellie` connected and only read:

| # | Step | Result |
|---|------|--------|
| 1 | Move on A | Pass. One commit as the person, file untouched, no prompt on A, "no longer reads" and "differs" lines shown. |
| 2 | B, same file | Pass. No line, old setup ran. Nothing changed, nothing asked. |
| 3 | C, fresh, file deleted | Pass with oddities O1, O4, O5, O6. Nothing ran before Accept; agents were refused; after Accept `shellie run` and `shellie use` ran. |
| 4 | A changes, B reviews | Pass. B kept the old commands until Accept; "changed again" handled. |
| 5 | Unrelated save while waiting | Pass. Review line stayed, copy list changed. |
| 6 | Both edit before syncing | Pass. No run command lost, setup was one of the two as written, B got a note and a Review. |
| 7 | Hidden characters | Pass. Shown as `<U+…>` and ↵, 45 lines present, nothing cut at 960 × 600 dark. |
| 8 | Page unreadable | Pass with oddity O3. Named in New task and `shellie run`, nothing run in its place, repaired within 0.5 s of a sync. |
| 9 | Local files on C | Pass (file picker over IPC). Kept file mode 600, folders 700, copied into the task. |
| 10 | Agents cannot read them | Pass for Claude Code (one real run). OpenCode not walked then; checked on 1.19.3 afterwards. |
| 11 | Settings and Add a repository | Partly. The `createConfigFile` refusal was checked; the read-only values in Settings and Add a repository were not seen. |
| 12 | Without page settings | Pass. `.shellie.yml` repository ran with no prompt. |
| 13 | Looks | Partly. Move, Review, editor, This computer at 1280 light and 960 dark, readable. Settings at 960 and the kept-files row not seen. |
| 14 | Processes and secrets | Pass (30 s idle, no git started by the app; the access token was not found in any file). |

Counts: 11 passed, 0 failed, 3 partly. The owner's "git polling" worry: the walk's idle watcher saw no git started by the app, so nothing was changed for it.

- Oddities found and fixed after the walk: O1 (task page says why), O2 (project folder name saved), O3 (New task follows a sync), O4 (legend and the kept clone's missing file), O5 (refusal for `never`), O6 (agent packages wait), O8 (no "Review." before a Review button), O9 (the broken page is named, the other lines stay), O10 (wrapping), plus the page read once more before "none" and the OpenCode flag.

## The short re-walk

A second, shorter walk at `6baf7b90` (45 minutes, one app at a time, stand-in agents, no model calls) checked the walk fixes and the parts the first walk did not reach:

| # | Check | Result |
|---|---|---|
| 1 | C, nothing accepted: New task legend for api | Pass. "Setup from Shellie's defaults" before Accept, "Setup from the project" after. |
| 2 | Waiting line on a task started before Accept | Pass. A `role="status"` line with Review; Accept removes it. |
| 3 | Restart A twice | Pass. Tasks stay in the same project folder; `project-fetches.json` keeps the name. |
| 4 | New task open while a page breaks and is repaired | Pass. Create turns off, then on again on the same screen. |
| 5 | 960 × 600 with a 300-character setup command | Pass. No sideways scroll; the command wraps. |
| 6 | This computer with api's page broken | Pass. The other repositories' lines stay. (It named the page, not the repository: fixed after the walk.) |
| 7 | Settings › Repository for api | Pass. Page values read-only with "Edit in the Project view"; an override wins and says "From this computer". |
| 8 | Add a repository whose page has settings | Pass, added over IPC (the folder picker was not driven). No `.shellie.yml` written; settings come from the page and wait. |
| 9 | Real OpenCode 1.19.3 `debug agent build` with a developer `"*": "allow"` last | Pass. Shellie's `local/**` read denies come after it, so they win. |

Three small findings were fixed after it: New task called a computer override "Shellie's defaults"; This computer named the page instead of the repository; the toast after Accept suggested restarting a Setup tab the task did not have.

## Known gaps

- **An older Shellie on another computer still merges setup commands as a set.** After a sync from such a computer, a mixed list (order or repeats lost) waits for a yes on the newer computers.
- **Copilot tabs, old tasks (made before step 3), and dream, bot and brain agents get no `local/` deny.** Only agent tabs of task-folder tasks do.
- **`main.ts` wiring is untested** (the new handlers' dependencies are passed there).
- **A marked repository with no brain on this computer still reads `.shellie.yml`.** The stop applies only to a brain whose folder is missing or unreadable for a repository this computer has seen with page settings.
- **Windows and OpenCode on Windows were not tried.** All checks ran on macOS.
- **The task-page waiting line is worded from today's accepts, not from what the task ran.** If someone accepts and the page then changes while the task is open, the line can say "uses the ones accepted before" for a task that ran defaults. A record per task of the fields that waited at start would fix it.
- **The conflict note after a both-edit says "Fold what this edit adds into the wiki." (O7).** That is an instruction for an agent's capture, but agents may not write repository pages. Sources shows "1 waiting to be captured" and it is unclear who acts on it.
- **Agent packages are stricter than setup.** An accepted `null` for agent packages, once the page names some, skips the install; an accepted `null` setup falls back to the default with no line.
- **Parked small items from the reviews.**
  - Moving from `.shellie.yml`: `baseBranch` and `branchName` reject an empty string that the file allowed.
  - The page's settings are awaited before each config load (a git read on a cache miss).
  - `copyFiles` and `reviewCollapse` are compared in order.
  - An empty `runCommands` is written as `{}`.
  - Fail-closed also hits a `.shellie.yml` repository on a non-parse read error.
  - A developer's later `"*": "deny"` no longer blocks the folders Shellie opens through `external_directory`.
  - New task re-reads on every brain's change, not only this project's, and two quick events can land out of order.
  - A marked repository whose remote cannot be read and that has no page waits 300 ms on every read until it is back.
  - Two broken pages with the same address are named twice ("tool and tool").
  - When only agent packages wait, the Setup tab by hand runs as before.
  - The task-page line has no warning icon.
  - The card notices a `.shellie.yml` edit only after a focus with a read older than 30 s.
  - A broken page whose open `[` list is followed by another one-line list names the second line, not the first.
  - Not looked at in the real app: Settings at 960, the kept-files row, the card's "Choose the file" button, "a `.env` already in the clone is used", and Add a repository through the folder picker (it was added over IPC).
- **Never run for real:** the sign-in and merge cases with an older Shellie, Windows paths for `local/`, OpenCode on Windows, and a real colleague's two-laptop sync.
