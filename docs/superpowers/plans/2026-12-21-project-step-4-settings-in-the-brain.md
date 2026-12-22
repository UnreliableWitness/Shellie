# The project in the brain, step 4: `.shellie.yml` into the brain, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A repository's `.shellie.yml` settings move onto its page in the brain once, a person accepting; Shellie then reads the page; commands from the page run on a computer only after a person there accepted them; files that `copy` names live per computer, for clones in the project folder.

**Architecture:** The page's settings become a new source in the effective config (`override` > `page` > `file` > `default`), read through the brain's repository pages. A per-repository record on this computer holds the last accepted commands; a small "commands gate" decides, for every reader that runs commands, which commands to use (the page's, or the accepted old ones, or none) and whether a Review line is due. The move, the card edits and Review live on the Project view's repository card and "This computer" card.

**Tech Stack:** Electron, React, TypeScript, Zod, Vitest. Formatter oxfmt.

**Spec:** `docs/superpowers/specs/2026-12-21-project-step-4-settings-in-the-brain-design.md` (read "Settled after the builder check"); parent `docs/superpowers/specs/2026-12-20-project-in-the-brain-design.md`. What exists: `docs/changes/2026-12-21-project-task-folders.md` (step 3), `docs/changes/2026-12-21-project-computer-check.md` (the computer check).

## Global Constraints

- A command from the brain (the page's setup commands, run commands, agent packages) never runs on a computer where no person accepted it. Shellie's own defaults (`npm ci` with a `package-lock.json` and no setup; apm's own file when the page names none) are not commands from the brain.
- A repository whose page has no settings reads `.shellie.yml` exactly as today, with no prompt (owner's A).
- No prompt when nothing changed: only when this computer has no accepted commands for the repository, and only for setup, run and apm: if the page's equal those in this computer's `.shellie.yml` of that repository at that moment, they are accepted without a prompt.
- Agents never accept and never write repository pages. `shellie use` / `shellie run` on a repository waiting for a yes: "<repo>'s commands changed in the project. A person must accept them in Shellie first." exit 1.
- Bots and dreams skip a repository waiting for a yes (or never accepted) with the reason "Waits for someone to accept <repo>'s commands", not a failure, no back-off; they go on after an accept.
- The local override (Settings › Repository) still wins per field on this computer and needs no yes; an override of setup or run hides the Review line for that field.
- Files `copy` names never go in the brain. Shellie-owned clones (moved or not) copy from `<data>/workspaces/<project>/local/<repo>/<entry>`; a repository in a person's own folder copies from that folder as today.
- Shellie never deletes `.shellie.yml` and never opens a pull request for it.
- UI text: plain short sentences, no em-dashes; "Project", "Repository". Telemetry: counts and outcomes only, no commands, names or paths; `docs/telemetry.md` in sync.
- Change note `docs/changes/2026-12-21-project-settings-in-the-brain.md` (Task 8); nothing in CLAUDE.md.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_0187XrpFnHBtcCY5GbeDwACR`.
- Per task: `npm run typecheck`, `npm run lint`, touched tests (one full `npm test` at a time on this Mac). Tests that make git repositories name their branches.

## Review Focus

- A fresh computer joining a brain whose page has commands: nothing from the page runs anywhere (task setup, run tabs, palette, quick start, bots, dreams, `shellie run`, `shellie use`) until Accept. Test per reader in Task 4.
- A page whose commands contain shell characters, multi-line text, or a run name that is also a reserved name (`test`): stored and compared exactly, never interpreted while comparing; `test` stays refused by `shellie run`. Test in Tasks 1 and 3.
- Two computers saving different settings to one page at once: the page's three-way merge refuses or merges per field; nothing is lost silently. Test in Task 2.
- A page edited to remove `setup` while this computer accepted older commands: the gate treats "no setup on the page" as a change only if a page command was accepted before (Shellie's default is not a brain command). Test in Task 3.
- A `copy` entry with `..`, an absolute path, or a name that slugs oddly on Windows: refused or kept inside `local/<repo>/`, never written outside it. Test in Task 6.

---

### Task 1: The settings on the page

**Files:** Modify `src/shared/projectPages.ts` (repository page fields, reader, writer), `src/shared/types.ts` if a shared type is needed (+ tests).

**Produces:**
```ts
export type PageSettings = {
  baseBranch?: string; branchName?: string; copyFiles?: string[]; copyAgentConfig?: boolean;
  setupCommands?: string[]; runCommands?: Record<string, string>; agentPackages?: false | string[]; reviewCollapse?: string[];
};
// on the repository facts read from a page:
settings: PageSettings | null;   // null when none of the fields is present
// writer: writePage keeps unknown keys as today and writes/removes these fields
```
- Field names as above (camelCase, no clash with `defaultBranch`, `needs`, relations). Value shapes mirror `ShellieYmlSchema` (`src/shared/shellieYml.ts`): same validation (a run name that is not a word, a non-string command: the page does not fit its form and shows in Health as today's form errors do).
- Commands are stored as written: multi-line strings and shell characters round-trip byte for byte.

- [ ] Tests first: round trip of every field; a page with none has `settings: null`; a page with only `setupCommands: []` has settings (present, empty); invalid run name gives a form error; multi-line and `&&`/`|`/quotes round trip; unknown keys still kept. Implement. Commit.

### Task 2: The page as a config source and the move

**Files:** Modify `src/shared/repoConfig.ts` (`ConfigSource` gains `'page'`), `src/main/services/effectiveConfig.ts`, `src/main/brain/project/accept.ts` (save of settings with the three-way merge), the IPC for the move (`src/shared/ipc.ts`, `src/main/ipc/handlers.ts` or the project handlers), `src/main/main.ts` wiring (+ tests).

**Consumes:** Task 1.

**Produces:**
```ts
// effectiveConfig deps gain:
pageSettings?: (repo: Repo) => PageSettings | null;   // from the brain's repository page matched by remote identity
// EffectiveConfig gains `fromPage: boolean` and `pageCommands: { setup: string[] | null; run: Record<string,string> | null; apm: false | string[] | null } | null`
// IPC
'project:moveSettings': (connectionId: string, repoId: string) => Promise<{ ok: true } | { ok: false; reason: string }>;
'project:saveSettings': (connectionId: string, repoId: string, base: PageSettings | null, next: PageSettings) => Promise<{ ok: true } | { ok: false; reason: string }>;
```
- Order per field: override > page > file > default; when the page has settings, the file is not read at all (its keys count as absent). `sources[k]` is `'page'` for a field the page sets.
- The move writes the fields `.shellie.yml` sets (not defaults) with the page's save (one commit as the person); refused with the parse error when the file does not parse; refused when the page already has settings. A successful move or save also records the written commands as accepted on this computer (Task 3's store).
- Saving uses the existing three-way merge per field (`mergeFacts`); `runCommands` merges per run name as a set does; a conflict refuses with today's sentence.

- [ ] Tests first: effective config per source (override wins over page, page over file, file ignored when page has settings, defaults when neither); `sources` says `page`; move writes only file-set fields, refuses an unparsable file and a page that has settings; two saves on one page merge per field and a real clash refuses (Review Focus). Implement. Commit.

### Task 3: Accepted commands and the gate

**Files:** Modify `src/shared/types.ts` (`Repo.acceptedCommands`), `src/main/services/RepoRegistry.ts`; create `src/shared/commandsGate.ts` (+ tests).

**Produces:**
```ts
// Repo (state.json, per computer)
acceptedCommands?: { setup: string[] | null; run: Record<string, string> | null; apm: false | string[] | null; at: string };
// commandsGate.ts (pure)
export type Commands = { setup: string[] | null; run: Record<string, string> | null; apm: false | string[] | null };
export type Gate =
  | { state: 'file' }                                   // page has no settings: today's behaviour
  | { state: 'accepted'; use: Commands }                // page's commands are accepted
  | { state: 'waiting'; use: Commands; next: Commands } // changed: old accepted ones are used, Review due
  | { state: 'never'; next: Commands };                 // none accepted on this computer: nothing from the page runs
export function commandsGate(o: { page: Commands | null; accepted: Commands | null; fileNow: Commands | null; overrides: { setup?: unknown; run?: unknown } }): Gate & { autoAccept?: Commands };
```
- Equality is exact: arrays in order, run maps by name with exact command text.
- `never` + `fileNow` equal to `page` gives `accepted` with `autoAccept` set (the caller stores it): the "nothing changed" rule.
- An override of setup (or run) takes that field out of the comparison (Review hidden for it).
- A field the page leaves out compares as `null`; Shellie's defaults never appear in `Commands`.
- `RepoRegistry.acceptCommands(repoId, commands)` stores with `at`.

- [ ] Tests first: each state; auto-accept only from `never`; a later change after auto-accept is `waiting`; override hides the field; page removes setup after an accepted setup gives `waiting` with `next.setup: null` (Review Focus); exact comparison of shell characters and multi-line text (Review Focus). Implement. Commit.

### Task 4: Every reader goes through the gate

**Files:** Modify `src/main/ipc/handlers.ts` (task setup `buildPlan`, run tabs, `repos:config` for New task and quick start, the palette's run list, `shellie use` setup, `shellie run` catalog backend), `src/main/secrets/RunHub.ts` (refusal sentence), `src/main/bots/` and `src/main/dreams/` start paths that run setup or commands (+ tests).

**Consumes:** Tasks 2-3.

**Produces:**
```ts
// handlers
const commandsFor: (repo: Repo) => Promise<{ config: EffectiveConfig; gate: Gate; commands: Commands | null }>;
// commands null: nothing from the page may run (state never); otherwise the commands to use
```
- Every place that runs `setup`, `run` or `apm` takes them from `commandsFor`, not from the raw config. With `never`, a task starts without those commands and its setup says "<repo>'s commands wait for someone to accept them in Shellie."; with `waiting`, the old ones run.
- `shellie run` and `shellie use` on `waiting`/`never` refuse with the Global Constraints sentence, exit 1 (a `waiting` repository may still run the old commands for a person in the app, never for an agent asking by name: the agent is refused so it does not act on stale commands).
- Bots and dreams: before starting work in a repository, `never`/`waiting` skip it with the reason from Global Constraints, shown where the bot's or dream's last reason shows today; not counted as a failure, no back-off.
- The auto-accept from Task 3 is stored the first time `commandsFor` meets it.

- [ ] Tests first, one per reader on a `never` repository: setup runs no page command; run tabs list none; New task's `repos:config` offers none; palette none; `shellie run` and `shellie use` refused with the sentence; a bot skips with the reason and no back-off; a dream likewise. One `waiting` test: setup runs the accepted old commands. One `file` test: today's behaviour byte for byte. Implement. Commit.

### Task 5: Review and the cards

**Files:** Modify the Project view's repository card and "This computer" card (`src/renderer/components/brain/project/`), `src/main/projects/projectReport.ts` (a line per repository waiting), New task's computer line, Settings › Repository (read-only page values with a link to the card; source label "the project" / "this computer"), IPC `project:acceptCommands(repoId)` (+ tests).

**Consumes:** Tasks 2-4.

- Repository card: "Move .shellie.yml into the project" when the file exists and the page has no settings (shows the fields it would write); after the move, "Shellie no longer reads .shellie.yml in <repo>. You can delete it in a pull request." while the file exists; "The repository's .shellie.yml differs from the project" with "Show the difference" when it differs; the shared settings edited on the card with the page's save (saving accepts on this computer).
- Report line per waiting repository: "<repo>'s commands changed. Review." (`never`: "<repo>'s commands wait for you. Review."); Review shows old and new side by side (never: only new) with Accept, which calls `project:acceptCommands` with exactly the commands shown (main refuses if the page changed meanwhile: "The project's commands changed again. Look again.").
- New task's line for that repository shows the same sentence and Review.
- Settings › Repository: fields from the page show read-only with "Edit in the Project view"; the override works as today.

- [ ] Tests first: the move button and its preview; the three card sentences; Review old/new and Accept; Accept refused when the page changed meanwhile; Settings source labels. Look at the card and Review at 960 × 600, light and dark (screenshots for the walk can wait for Task 8). Commit.

### Task 6: Local files for clones

**Files:** Modify `src/main/services/SetupRunner.ts` (copy source), `src/main/projects/projectFolder.ts` (a `localFilesFolder(root, project, repoSlug)`), `src/main/projects/projectReport.ts` (missing-file lines and their fix), the copy readers (`copyOf` users: secrets status, worktree clean-up, task-folder deny rules, the removal question) (+ tests).

- For a managed repository (`repo.managed`): copy source is `<data>/workspaces/<project>/local/<repo>/<entry>`; own folders: the folder as today. Agent config files for a clone come from the same folder when present.
- Report line per missing entry: "<repo> needs <entry>: choose the file" (or "choose the folder"), whose fix opens a file or folder picker and copies the choice into `local/<repo>/<entry>`. An entry with `..` or an absolute path is never written; the line says it cannot be kept (Review Focus).
- Copy readers read the copy list from the effective config (page or file) as before; nothing else changes for own folders.

- [ ] Tests first: clone copies from the local folder; own folder from itself; missing entry gives the line; choosing a file and a folder copies them; `..` and absolute entries refused (Review Focus). Implement. Commit.

### Task 7: Telemetry and docs

**Files:** `src/main/telemetry` call sites, `docs/telemetry.md`.

- Events: `settings.moved` (ok/refused kind), `commands.accepted` (auto | review | save), `commands.gate` counts per state at task start (no names, no commands). `docs/telemetry.md` in sync.

- [ ] Tests where telemetry tests exist. Commit.

### Task 8: Change note and the walk

**Files:** Create `docs/changes/2026-12-21-project-settings-in-the-brain.md`.

- The walk (stand-in agents, two data folders sharing one brain through a local git server or the Teams folder test setup, a third fresh one joining): move on the first (no prompt there); the second sees no prompt when its file matches and Review when it differs; change a command on the first, the second asks once and runs the old ones until Accept; the third runs nothing from the page until Accept (task, run tab, `shellie run`, a bot); a clone's missing `.env` asked for and copied. No Azure DevOps or GitHub writes are needed beyond reading.
- The note: spec followed, how it works, what was verified (tests, reviews, the walk), rulings, known gaps.

- [ ] Walk, write the note. Commit.
