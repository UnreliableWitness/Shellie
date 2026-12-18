# Brain in a Teams folder, step 2a: the folder as a home — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A brain can be shared to, joined from and kept in sync with a OneDrive-synced folder from the main process, with every IPC channel the guides need; no screen changes beyond what keeps today's screens correct.

**Architecture:** `BrainSharing.home` gets a fourth value, `folder`. A new `FolderSync` class has the public surface of `BrainSync` and drives the step 1 engine (`src/main/brain/share/folder/`); a small `SyncRouter` sends each call to the one that owns the brain's home, so `BrainSync` itself only learns to skip folder brains. OneDrive is found through two new `Platform` methods. Share and join for a folder are new functions beside `share.ts` and `join.ts`, behind new IPC channels.

**Tech Stack:** Electron main (TypeScript), zod, Vitest with real git on temp folders, oxlint + oxfmt.

**Spec:** `docs/superpowers/specs/2026-12-17-brain-in-teams-folder-design.md` (sections "Two ways, each a guide", "Status", "Safety", "What step 2 must handle"). The guides and the status line on screen are step 2b, a separate plan written after the owner has seen the mockups (https://claude.ai/artifact/DqdQom1ePjtyGg4stt7nUi).

## Global Constraints

- The git homes do not change: every existing share, join, merge and `BrainSync` test keeps passing unedited, except where a type gains a member.
- All shell, path and spawn logic goes behind the `Platform` interface. No `process.platform` outside `src/main/platform/`.
- Nothing about a folder brain touches a network API: no Microsoft Graph, no sign-in. Only files in a folder the OneDrive app syncs.
- Telemetry never carries a name, path or channel. `docs/telemetry.md` is updated in the task that adds a value.
- Git must be at least **2.33** at share and at join through a folder.
- The keeper redoes another machine's lost work after **one working day** (24 hours, not counting Saturday and Sunday), not one hour. A job is redone at most **2** times; after that the loss is closed and shown as left.
- A sync never runs with nothing to do: it is skipped while the folder's listing, HEAD and the waiting files are unchanged.
- `mayStillSend` runs inside `withBrainGit` and must not call `withBrainGit` or `withBrainLock`.
- Windows CI checks text out with CRLF and has a 32k command line: tests compare file text after normalising line endings and never pass long text as an argument. New git tests are also run locally with `GIT_CONFIG_GLOBAL` pointing at a file holding `core.autocrlf=true`.
- Checks: `npm test`, `npm run typecheck`, `npm run lint` (oxfmt, not prettier).
- User-facing words: "Teams folder", never "bundle", "change file", "line" or "head".

## Review Focus

1. **OneDrive signed out or paused mid-session**: the folder empties or stops changing. Expected: status says so, nothing is rewritten, nothing is filled again without the person asking. (Task 4)
2. **A person's uncommitted edit in a page the team changed**: `dirty` for hours. Expected: their text is never lost, the status says which page after 15 minutes, and sync goes on when it is saved. (Task 4)
3. **A folder picked that is not synced, or is another brain's folder, or a brain folder for the same project**: Expected: a warning, a refusal, and an offer to join, in that order. (Task 5)
4. **A job that keeps losing the clash**: Expected: redone at most twice, then closed, the person told; never an endless run of paid agent work. (Task 4)
5. **The app quits or the laptop sleeps during a read of a cloud-only file**: Expected: git is stopped, no half pack fills the disk, the next launch goes on. (Task 4)

---

### Task 1: The folder home in the shared model

**Files:**
- Modify: `src/shared/brain.ts` (`BrainSharingSchema`, l.87–110), `src/shared/brainShare.ts`
- Modify: `src/main/brain/share/BrainSync.ts` (`shared()`, l.142), `src/main/brain/brainHandlers.ts` (`ahead`, l.816–826; telemetry clamp l.1490–1506; `brain:joinLink` l.1508), `src/main/services/gitAuth.ts:111`, `src/main/brain/share/repoSignIn.ts:220`
- Modify (wording only, so nothing reads `undefined`): `src/renderer/components/brain/SharedStatus.tsx`, `SharingControls.tsx`, `sharing.ts`, `sources/sourcesModel.ts`, `src/renderer/screens/BrainScreen.tsx:577`
- Test: `src/shared/brainShare.test.ts`, `src/main/brain/share/BrainSync.test.ts`, the renderer tests of the files above

**Interfaces:**
- Produces, in `src/shared/brain.ts`:

```ts
home: z.enum(['customer', 'company', 'repo', 'folder'])
status: z.enum(['ok','pending','held','unreachable','unauthorized','noOneDrive','noFolder','newer'])
/** Only on a `folder` home. */
folder: z.object({
  path: z.string(),            // 'Shellie brain - X', absolute, on this machine
  id: z.string(),              // brain.json's id
  installDir: z.string(),
  waiting: z.array(z.object({ from: z.string(), since: z.string() })).default([]),
  dirtySince: z.string().nullable().default(null),
  dirtyFile: z.string().nullable().default(null),
  missing: z.number().int().default(0),
  wholeError: z.string().nullable().default(null),
  left: z.number().int().default(0),   // losses closed without a redo
}).optional()
```

- Produces, in `src/shared/brainShare.ts`: `isFolderHome(s: BrainSharing | null): boolean`, `homeLabel(s: BrainSharing): string` (`'Teams'` for a folder, else today's `orgName(...)` wording moved here from the renderer's `sharing.ts`, which re-exports it).
- A folder home stores `remoteUrl: ''`, `repositoryId: ''`, and `homeOrganizationUrl`/`homeProject` of the project, as other homes.

- [ ] **Step 1: Failing tests.** `BrainSharingSchema` parses a folder home and still parses every fixture in `brainFixture.ts`; `BrainSync` with one git brain and one folder brain never calls `git.fetch`/`git.push` for the folder one (`pull`, `push`, `afterGit`, `start`, `squashUnsent` all return without a git call); `brain:joinLink` for a folder home returns `null`; `SharedStatus` with a folder home and status `ok` renders "Shared through Teams · up to date" and contains no "undefined".
- [ ] **Step 2: Run them, see them fail.**
- [ ] **Step 3: Implement.** Every `home === 'repo'` / `home !== 'repo'` branch listed above gets an explicit folder case; where none fits, a folder home takes the "no sign-in, no link" path. `ahead` for a folder home is `(await unsentOf(folderBrainOf(b))).length`, added in Task 4 (return 0 here).
- [ ] **Step 4: `npm test`, `npm run typecheck`, `npm run lint` pass.**
- [ ] **Step 5: Commit** `Brain folder home: the shared model`.

### Task 2: Finding OneDrive and its folders

**Files:**
- Modify: `src/main/platform/Platform.ts`, `darwin.ts`, `windows.ts`
- Create: `src/main/brain/share/folder/find.ts`, `find.test.ts`; `src/main/platform/oneDrive.test.ts`

**Interfaces:**
- Produces on `Platform`:

```ts
type OneDriveAccount = { kind: 'work' | 'personal'; name: string; root: string };
type OneDriveState = { installed: boolean; running: boolean; accounts: OneDriveAccount[] };
oneDrive(): Promise<OneDriveState>;
openTeams(): Promise<void>;   // the Teams app, else https://teams.microsoft.com
openOneDrive(): Promise<void>;
```

  - macOS: accounts are the folders `~/Library/CloudStorage/OneDrive-*` (`OneDrive-Personal` is personal; `OneDrive-<Org>` is work with name `<Org>`); running is `pgrep -x OneDrive`; installed is `/Applications/OneDrive.app` or any account folder.
  - Windows: accounts from `HKCU\Software\Microsoft\OneDrive\Accounts\*` (`UserFolder`; `Business*` keys are work with `DisplayName`, `Personal` is personal), read with `reg query`; running is `tasklist /FI "IMAGENAME eq OneDrive.exe" /NH /FO CSV`; installed is any account key or `%LOCALAPPDATA%\Microsoft\OneDrive\OneDrive.exe`.
  - Both take their command runner and `env`/home through `createPlatform`'s existing injection, so the tests feed canned output; each command has a 5 s limit and a failure reads as `running: false` with the accounts still listed.
- Produces in `find.ts`:

```ts
const BRAIN_FOLDER = /^Shellie brain - (.+)$/;
export const brainFolderName = (brain: string) => `Shellie brain - ${safeName(brain)}`;
/** Top-level folders of the work accounts: channel shortcuts and the account's own folders. */
export async function channelFolders(accounts: OneDriveAccount[]): Promise<{ name: string; path: string; account: string }[]>;
/** Folders named like a brain folder, at most 3 levels under each root. Names only: no file is opened. */
export async function findBrainFolders(roots: string[]): Promise<{ path: string; name: string }[]>;
/** Whether `p` is inside any account's root (after realpath). */
export function isSynced(p: string, accounts: OneDriveAccount[]): boolean;
```

  - Listing uses the step 1 helper that lists OneDrive's reparse-point folders (`layout.ts`, used by `listChangeFiles`); a folder that cannot be listed is skipped, never an error. At most 2000 folders are visited per root.

- [ ] **Step 1: Failing tests** with canned `reg`/`tasklist`/`pgrep` output and temp folders: a work and a personal account on each platform; OneDrive not running; no OneDrive at all (`installed: false`, no accounts); `findBrainFolders` finds `Shellie brain - Webshop` two levels down, ignores `Shellie brain - Webshop (1).txt` and a fourth-level match, and stops at 2000; `isSynced` true under a root reached through a symlink.
- [ ] **Step 2: Fail.** **Step 3: Implement.** **Step 4: Pass**, also `npm run typecheck`.
- [ ] **Step 5: Commit** `Brain folder home: find OneDrive and its folders`.

### Task 3: The checks before sending

**Files:**
- Modify: `src/main/brain/share/secretScan.ts`, `secretScan.test.ts`
- Create: `src/main/brain/share/folder/checks.ts`, `checks.test.ts`

**Interfaces:**
- Produces in `secretScan.ts`: `unsentSecretFile(dir, range, clean?, opts?: ScanOpts & { merges?: boolean })`. With `merges: true` the log drops `--no-merges` and adds `--diff-merges=dense-combined`, so a merge shows only what it changed against all its parents. The default stays as today.
- Produces in `checks.ts`:

```ts
export const MIN_GIT = [2, 33];
/** Throws `OldGitError` (exported, message "Shellie needs git 2.33 or newer for a Teams folder; this is <x>.") */
export async function requireGit(git: GitRun, dir: string): Promise<void>;
/** For SyncOptions.mayStillSend: false when a possible secret is in `range`; the hit goes to `onHit(file)`. No lock taken. */
export function mayStillSendOf(dir: string, clean: Set<string>, onHit: (file: string | null) => void): (range: string) => Promise<boolean>;
/** Removes `tmp_pack_*` in the brain's object store older than an hour. */
export async function clearOldPacks(gitDir: string, now: Date): Promise<number>;
/** Change files larger than this are not read automatically: they wait, and the status says from whom. */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;
```

- [ ] **Step 1: Failing tests.** A merge made by hand whose resolution adds `password = "hunter2hunter2"`-style text (use the scan's own fixture secret) is found with `merges: true` and not without; a merge that only takes one side's secret-free text passes; a clean merge of two sides passes without re-reporting a line either side added; `requireGit` passes on the machine's git and throws for a fake `GitRun` answering `git version 2.30.1`; a scan that throws makes `mayStillSendOf` resolve false and call `onHit(null)`; `clearOldPacks` removes a two-hour-old `tmp_pack_x` and keeps a fresh one and every other file.
- [ ] **Step 2–4.** Implement, run, pass (also under `core.autocrlf=true`).
- [ ] **Step 5: Commit** `Brain folder home: checks before sending`.

### Task 4: FolderSync

**Files:**
- Create: `src/main/brain/share/folder/FolderSync.ts`, `FolderSync.test.ts`, `workingDay.ts`, `workingDay.test.ts`
- Modify: `src/main/brain/share/folder/losses.ts` (`dueLosses` takes the wait as a function), `record.ts` (`redone: Record<string, number>`, `timedOut: Record<string, { tries: number; at: string }>`; `version` stays 1, both default empty when absent), `exchange.ts` only if a hook is missing
- Create: `src/main/brain/share/SyncRouter.ts`, `SyncRouter.test.ts`

**Interfaces:**
- Consumes: `syncFolder`, `fillAgain`, `FolderBrain`, `unsentOf`, `openLosses`, `dueLosses`, `commitRedone` (step 1); `mayStillSendOf`, `clearOldPacks`, `MAX_FILE_BYTES` (Task 3); `Platform.oneDrive` (Task 2); `SyncRunner`, `BrainSyncDeps` shapes from `BrainSync.ts`.
- Produces:

```ts
// workingDay.ts
/** `from` plus 24 hours, not counting Saturday and Sunday in local time. Fri 15:00 → Mon 15:00; Sat 10:00 → Tue 00:00. */
export function afterWorkingDay(from: Date): Date;

// losses.ts
export function dueLosses(open, me, record, now, keeperDue: (seen: Date) => Date = afterWorkingDay): { due; record };

// FolderSync.ts
export const MAX_REDO = 2;
export const LOOK_MS = 2 * 60 * 1000;          // how often the folder's listing is compared
export const DIRTY_SAY_MS = 15 * 60 * 1000;
export const WAIT_SAY_MS = 60 * 60 * 1000;
export type FolderSyncDeps = Omit<BrainSyncDeps, 'signInEnded' | 'scanUnsent' | 'pushDelayMs'> & {
  oneDrive: () => Promise<OneDriveState>;
  workDir: (brainId: string) => string;        // <userData>/brain-work/<id>
  personName: () => string;
  lookMs?: number;
};
export class FolderSync {
  constructor(d: FolderSyncDeps);
  pull(id: string, o?: { lockHeld?: boolean; byHand?: boolean }): Promise<void>;
  push(id: string, o?: { byHand?: boolean }): Promise<void>;
  afterGit(dir: string): void;
  start(): () => void;                          // stop also kills a running git of a read
  squashUnsent(id: string): Promise<boolean>;   // always false: a folder brain has no fold
  fillAgain(id: string): Promise<void>;
  folderBrain(id: string): FolderBrain | null;
  /** A job the redo of a loss started has ended; `ok` false clears `started` so it is tried again. */
  jobEnded(id: string, job: { id: string; replayOf?: string[] }, ok: boolean): Promise<void>;
}

// SyncRouter.ts — the object main.ts and the handlers hold instead of BrainSync
export function createSyncRouter(d: { brains; git: BrainSync; folder: FolderSync }): Pick<BrainSync, 'pull'|'push'|'afterGit'|'squashUnsent'> & { start(): () => void; fillAgain(id: string): Promise<void> };
```

**Behaviour the tests pin (each a test in `FolderSync.test.ts`, two brains on one plain folder, built with `exchange.test.ts`'s `starter`/`joiner` helpers moved to a shared `testHelpers.ts`):**

- [ ] **Step 1: Write the failing tests:**
  1. `pull` and `push` are one thing: each commits outside edits (`commitOutsideEdits`), then runs one `syncFolder`; two calls at once make one sync (`serial`).
  2. After a sync `sharing.status` is `ok` with nothing unsent and `pending` otherwise, `lastPushAt` set when `sent > 0`, `lastPullAt` when `read > 0`, and `changed(id)` is called once.
  3. `oneDrive().running === false` → status `noOneDrive`; the sync still runs (files already in the folder are read, new ones are written for later).
  4. Folder gone, or marker with another id → status `noFolder`, no write anywhere, `syncFolder` not called again until the folder's listing changes or `byHand`.
  5. `NewerFormatError` → status `newer`.
  6. `outcome: 'held'` → status `held`, `heldFile` and `heldReason` from `mayStillSendOf`'s `onHit`.
  7. `outcome: 'dirty'` → `folder.dirtySince` set on the first, kept on later ones, cleared on `ok`; `dirtyFile` is the first path in the way.
  8. `waiting` entries older than `WAIT_SAY_MS` appear in `folder.waiting` as `{ from: <person part of the install folder name>, since }`; younger ones do not.
  9. **Skip:** with the folder's listing (names and sizes of every install folder), HEAD and the waiting set unchanged since the last sync, a tick makes no git call at all (`git.run` spy count 0). A new file in the folder, a new commit, or `byHand` makes it sync.
  10. **Growing pause:** a file that ran out of time is not tried again before 5 min, then 10, 20, … capped at 6 hours (`record.timedOut`); a file over `MAX_FILE_BYTES` is not read by a tick, only `byHand`.
  11. **Redo:** a due loss is enqueued as `BrainSync.runAgain` does (`front: true`, `replays`, `jobTargetOpts`), skipped while the same job is queued or running; when the job ends well, `commitRedone` closes it and a sync follows; when it fails, `started` loses the commit so the next sync starts it again.
  12. **Limit:** a job already redone `MAX_REDO` times (`record.redone`, keyed `kind:target`) is not run; the loss is closed with `commitRedone`, `folder.left` goes up by one, and `runner.fail` is called with `RAN_AGAIN` when a finished job of that kind exists.
  13. **Keeper's wait:** the keeper does not run another machine's loss seen on Friday 15:00 before Monday 15:00; a machine runs its own at once.
  14. **Notes:** notes a merge returned are captured only on the machine whose install made the lost edit (compare the loss's `installId`).
  15. `start()` ticks every `lookMs`, calls `clearOldPacks` once per launch per brain, and its stop function kills a read in flight (the test hangs a fake bundle read and asserts the stop resolves within 2 s and no `git` child is left; skip the process check on Windows as step 1's tests do).
  16. `afterGit(dir)` for a folder brain syncs after 2 s; for a commit made by the sync itself it does not loop (at most one follow-up sync).
  17. No `Brain: index` commit is made by a sync that only moved HEAD (two installs syncing in turn 5 times end with the same HEAD and no new commits).
  18. `brain.sync` telemetry carries `home: 'folder'`, `outcome` (`sent|read|idle|held|dirty|noFolder|noOneDrive|newer|failed`), `waiting: <count>`; `SyncRouter` routes by `isFolderHome` and `start()` starts both.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement `afterWorkingDay`, the `dueLosses` parameter and the two record fields**, with their own tests (`workingDay.test.ts`: the two examples above, a Wednesday, and a DST change in `Europe/Brussels` using a fixed `TZ` in the test's env).
- [ ] **Step 4: Implement `FolderSync` and `SyncRouter`.** The run log gets entries on channel `'team'` as `BrainSync.logRun` does. `brain.sync` in `BrainSync.report()` gains `home` too (`customer|company|repo`). Update `docs/telemetry.md:141`.
- [ ] **Step 5: `npm test -- src/main/brain/share` passes, also with `core.autocrlf=true`; `SHELLIE_SIM_SEEDS=20` simulation still passes** (the `dueLosses` default changed: the simulation passes its own one-hour function so its figures stay comparable).
- [ ] **Step 6: Commit** `Brain folder home: FolderSync`.

### Task 5: Share and join through a folder

**Files:**
- Create: `src/main/brain/share/folder/shareFolder.ts`, `shareFolder.test.ts`, `joinFolder.ts` → name it `joinFromFolder.ts`, `joinFromFolder.test.ts`
- Modify: `src/shared/ipc.ts`, `src/shared/brainShare.ts`, `src/main/brain/brainHandlers.ts` (+ test), `src/main/brain/share/share.ts` (`stopSharing`, `leaveBrain` folder cases), `docs/telemetry.md`

**Interfaces:**
- Consumes: `startFolder`, `joinFolder`, `readMarker`, `brainFolderName`, `channelFolders`, `findBrainFolders`, `isSynced`, `requireGit`, `treeSecretFiles`, `needsSync`, `setCommitIdentity`, `writeOrigin`, `upsertMember`, `connectionFor`/`haveBrain` from `join.ts`.
- Produces (IPC, all in `Channels`):

```ts
'brain:teams:look': () => TeamsLook;
type TeamsLook = {
  oneDrive: 'missing' | 'stopped' | 'personalOnly' | 'ok';
  git: 'ok' | 'missing' | 'old';
  gitVersion: string | null;
  folders: { name: string; path: string; account: string }[];           // to share into
  brains: { path: string; name: string; project: string | null;         // found brain folders
            connectionId: string | null; alreadyHave: boolean; ready: boolean }[];
};
'brain:teams:inspect': (path: string) => FolderInspect;                  // a folder picked by hand
type FolderInspect = { synced: boolean; brain: TeamsLook['brains'][number] | null; duplicateMarker: boolean; writable: boolean };
'brain:shareFolder': (i: { brainId: string; parent: string }) => FolderShareResult;
type FolderShareResult =
  | { status: 'shared'; folder: string; text: string }                   // text: what to paste in the channel
  | { status: 'syncing' } | { status: 'secrets'; files: string[] }
  | { status: 'hasBrain'; brain: TeamsLook['brains'][number] }
  | { status: 'oldGit'; version: string };
'brain:joinFolder': (i: { folder: string; via: 'folder' | 'card' }) => Brain;
'brain:fillFolderAgain': (brainId: string) => void;
'brain:teams:open': (what: 'teams' | 'onedrive') => void;
```

  - `brains[].project`/`connectionId` come from reading each found folder's `brain.json` (a small file; `ready` is false and `project` null while OneDrive has not brought it down within 3 s). `duplicateMarker` is true when the `Shellie` folder holds another file matching `/^brain.*\.json$/i` besides `brain.json`.
  - Event `brain:shareProgress` is reused with steps `'checking' | 'creating' | 'uploading'`; a join sends `brain:joinProgress { folder, read, of }`.
- `shareBrainToFolder(d, i)`: `requireGit`; brain exists, not shared, runner not busy; `i.parent` exists and is writable; the target is `<parent>/<brainFolderName(name)>`; a marker there for the same project → `hasBrain`; any other marker → throws "This folder already has a shared brain."; a folder with our name, no marker, and an install folder of this install → adopted (a start that died: its files are removed and the start runs again); then `needsSync` → `syncing`; `treeSecretFiles` → `secrets`; then under `withBrainLock`, as `share.ts` l.300–350 does (reuse by extracting `freshShareCommit(d, b, origin)` from `share.ts`, used by both), one fresh commit with `origin.json`, `members.json`, `shared.json`; `setCommitIdentity`; `startFolder`; `brains.patch({ sharing: { home: 'folder', folder: {...}, status: 'pending', ... } })`. On failure `restore()` as today and the new folder is removed when this call made it.
  - The pasted text is exactly:

```
We keep the <name> brain in this channel now.
1. Update Shellie.
2. In Teams: open this channel's Files and choose "Add shortcut to OneDrive".
3. In Shellie: Settings › <project> › Brains › Join a shared brain.
```

- `joinBrainFromFolder(d, i)`: `requireGit`; `readMarker` (none → "This folder holds no shared brain."; `duplicateMarker` → "This folder has two brain files. Ask the person who shared it to remove the copy."); `connectionFor` (else `NoConnectionError`); `alreadyHave`; one join at a time per project; `joinFolder` into `<userData>/brains/<uuid>` with `work` from `workDir`; then `setCommitIdentity`, `upsertMember`, commit `JOIN_MESSAGE`, `brains.add` with the folder home. A failure leaves no folder under `brains/`.
- `stopSharing` for a folder home removes the refs under `refs/shellie/heads/` and `refs/shellie/kept/`, the record, and `sharing`; it deletes nothing in the Teams folder. `leaveBrain` commits `LEAVE_MESSAGE`, runs one sync, then stops.
- `brain:fillFolderAgain` calls `FolderSync.fillAgain`; when the marker is gone too it writes it again from the brain's own `origin.json` and stored `folder.id` (new helper `restoreMarker` in `shareFolder.ts`; refuses when a marker with another id is there).
- Telemetry: `brain.share` `home: 'folder'`, outcomes as the result's `status` or `failed`; `brain.join` `via: 'folder' | 'card'` with `home: 'folder'`.

- [ ] **Step 1: Failing tests** for each bullet above, on temp folders with real git: share then join on a second "machine" gives the same files; `hasBrain`; another brain's folder refused with nothing written; a start that died is adopted; old git refused before anything is written; secrets and `/sync` results as the git way's tests assert them (`share.test.ts` l.57 `deps` as the model); join with no project, with a brain already there, with a duplicate marker, with files not arrived (the engine's message passes through); identity set after join (`git config user.email` is the install's); stop sharing leaves the folder's files; fill again with and without the marker; `brain:teams:look` with OneDrive `stopped`, `personalOnly` and two found brains of which one is already joined.
- [ ] **Step 2–4.** Fail, implement, pass (`npm test`, typecheck, lint; folder tests also under `core.autocrlf=true`).
- [ ] **Step 5: Commit** `Brain folder home: share and join`.

### Task 6: Keeper, scrub and wiring

**Files:**
- Modify: `src/main/brain/share/keeper.ts` (+ test), `src/main/brain/scrub.ts` or `brainHandlers.ts` `afterScrub` l.742–752 (+ tests), `src/main.ts` (l.1447–1462, 1516–1574, 1590–1595, 2288), `src/main/brain/brainHandlers.ts` (`view()`'s `ahead`, `brain:syncNow`, `keeperChange`)
- Create: `docs/changes/2026-12-18-brain-folder-home.md`

**Interfaces:**
- Consumes: `FolderSync`, `createSyncRouter`, `listChangeFiles`, `Platform.oneDrive`.
- Produces: `takeOverFolder(git, b: FolderBrain, installId, now, oneDrive: OneDriveState): Promise<void>` in `keeper.ts`; `installEmail` exported from `keeper.ts` and used by `folder/losses.ts` instead of its own pattern.

- [ ] **Step 1: Failing tests.**
  - `takeOverFolder`: refuses when OneDrive is not running ("OneDrive isn't running, so Shellie can't tell whether the keeper is still active."), when the folder is missing, when unread files wait, and when the newest change file in the keeper's install folder (by its file time, else the commit time of what it reaches) is 14 days old or younger; otherwise commits `KEEPER_MESSAGE` as `takeOver` does. `handOver` works unchanged on a folder brain.
  - Scrub on a folder brain: the value is gone from the working tree, from every commit not yet in a change file, and from commits under `refs/shellie/kept/*`; commits already sent are left and the result carries `sentBefore: true`, which the handler returns so the screen can say "Files already sent stay in the Teams folder and in SharePoint's history. Change the secret itself." (the sentence is asserted in the handler test as the returned `note`); a held folder brain syncs after the scrub and is no longer held.
  - `view()` gives a folder brain `ahead` = number of unsent commits; `brain:syncNow` on a folder brain runs one sync by hand; the runner's `beforeJob` syncs a folder brain through the router; `failedAfter`/`afterJob` reach `FolderSync.jobEnded`.
  - `stopBrains` stops the folder syncer (its stop function is called).
- [ ] **Step 2–3.** Fail, implement. In `main.ts` build `FolderSync` beside `BrainSync`, hand the router to everything that took `brainSync`, and register `onBrainGitIdle` once for the router.
- [ ] **Step 4: Full checks:** `npm test`, `npm run typecheck`, `npm run lint`; `SHELLIE_SIM_SEEDS=20 npx vitest run src/main/brain/share/folder/simulation.test.ts`.
- [ ] **Step 5: App check without OneDrive.** With `SHELLIE_USER_DATA=<scratch>` and a dev build, call `brain:shareFolder` and `brain:joinFolder` over CDP between two data folders sharing one plain folder (own CDP port; recipe in the memory note `dev-app-and-merge-gotchas`), add a page on each, and confirm both show it and `SharedStatus` reads "Shared through Teams · up to date". Record what was and was not seen in the change note.
- [ ] **Step 6: Write the change note** (the spec followed, how it works, what was verified, known gaps: never run on a real OneDrive folder or on Windows outside CI; the screens are step 2b) and **commit** `Brain folder home: keeper, scrub and wiring`.

---

## Not in this plan

- The choice, the guides, the Join card for a found folder and the full status wording on screen: step 2b.
- A raised folder format when a brain file's `schemaVersion` changes: noted in the change note as a rule for the next schema change; no schema changes here.
- The readable copy (step 3) and moving from git (step 4).
