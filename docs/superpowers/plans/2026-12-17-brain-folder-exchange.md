# Brain folder exchange (step 1): Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tested engine that keeps copies of a brain in step through files in a plain folder, with no server and no person resolving anything.

**Architecture:** Each install writes git bundles into its own subfolder. Every install fetches the bundles into its own brain repo, reduces their tips to the independent heads, and merges those in a fixed order with byte-identical merge commits, so all reach the same commit. The existing `mergeServer` does the merging, in a scratch worktree, with the stronger head as "theirs". Nothing in the app calls the engine yet; step 2 wires it into `BrainSync` and the screens.

**Tech Stack:** TypeScript, git CLI through `GitClient`, zod, Vitest with real git.

**Spec:** `docs/superpowers/specs/2026-12-17-brain-in-teams-folder-design.md`, "The folder" to "Starting points", and the simulation under "Verification".

## Global Constraints

- In the shared folder Shellie only adds files: never changes, renames (other than its own temporary file) or deletes one. Each install writes only in its own subfolder.
- No git repository in the shared folder.
- Order of heads, from their common base, merges left out: more installs (distinct author emails), more commits, older newest commit, lower commit id. The line so far wins each clash.
- A merge commit depends only on the two commits merged. A merge is never sent on its own.
- Order of a sync: send, read, compute the line, move. A held brain reads but neither sends nor moves.
- The brain folder changes once per sync. A person's uncommitted file is never overwritten.
- Starting point after more than 200 change files. A loss is the keeper's after one hour from when the keeper first saw it.
- Behaviour of the git homes does not change: every existing test in `src/main/brain/share/` passes unedited.
- Forward slashes in stored paths; must work on Windows. No new dependencies.
- Tests use real git with `vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })`.

## Review Focus

- A change file from another brain, or made by hand, lands in the folder: it is never merged in, and the rest goes on. (Task 2)
- OneDrive makes a copy named `000003-…-Anna's laptop.bundle`, or a person drops a file there: ignored. (Task 1)
- A laptop is restored from a backup, so its own record is older than its files in the folder: no name is used twice and nothing is lost. (Task 2)
- The whole folder disappears or shows empty for a while: the brain stays as it is, nothing is refilled by itself, and it goes on when the folder is back. (Task 5)
- Colleagues' computers are set to different languages, time zones or git settings: the same merge gives the same commit. (Task 3)

## Files

All new files in `src/main/brain/share/folder/`, each with its test beside it.

| File | Responsibility |
|---|---|
| `layout.ts` | Names, `brain.json`, listing a shared folder. No git. |
| `record.ts` | What this machine has read and sent: one JSON file in the brain's git dir. |
| `changeFiles.ts` | Bundles: write one, read new ones, keep the heads. |
| `line.ts` | Order the heads, compute the line. |
| `losses.ts` | Losses named in merges: read, which are open, who acts, mark redone. |
| `exchange.ts` | `sync`, `startFolder`, `joinFolder`, `fillAgain`: the only file step 2 calls. |
| `simulation.test.ts` | Several laptops, bad delivery, seeded. |

Modified: `share/merge.ts`, `brain/brainCommits.ts`, `brain/pages.ts`, `brain/indexPage.ts`.

---

### Task 1: Layout and record

**Files:** Create `layout.ts`, `layout.test.ts`, `record.ts`, `record.test.ts`.

**Interfaces, produced:**

```ts
export const CHANGES_DIR = 'Shellie';
export const MARKER = 'brain.json';
/** Written once at share. `root`: the share commit; a change file not built on it is not of this brain. */
export type SharedFolderInfo = { format: 1; id: string; name: string; organizationUrl: string; project: string; root: string; sharedBy: string; sharedAt: string };
export type ChangeFile = { rel: string /* '<install dir>/<name>' */; installDir: string; seq: number; tip: string /* 12 hex */; whole: boolean };
export class NewerFormatError extends Error {}
export function installDirName(person: string, installId: string): string;   // 'dries-3f2a9c'
export function changeFileName(seq: number, commit: string, whole: boolean): string; // '000012-<12 hex>[-all].bundle'
export function parseChangeFileName(name: string): { seq: number; tip: string; whole: boolean } | null;
export function readMarker(folder: string): Promise<SharedFolderInfo | null>;
export function writeMarker(folder: string, info: SharedFolderInfo): Promise<void>; // refuses when one exists
export function listChangeFiles(folder: string): Promise<ChangeFile[]>; // by installDir, then seq

export type FolderRecord = { version: 1; read: string[]; lastSeq: number; filesAtLastWhole: number; waiting: Record<string, string>; started: string[]; seenLosses: Record<string, string> };
export function readRecord(git: GitRun, dir: string): Promise<FolderRecord>;  // missing or unreadable: an empty one
export function writeRecord(git: GitRun, dir: string, r: FolderRecord): Promise<void>; // <git dir>/shellie-folder.json
```

`GitRun = Pick<GitClient, 'run'>`, exported from `share/gitUtil.ts`; `succeeds`, `headOf` and `isAncestor` there take it. `waiting` maps a file to when it first could not be read; `started` and `seenLosses` belong to Task 4.

- [ ] **Step 1: Write failing tests.**
  - `installDirName('Dries Hoebeke', '3f2a9c1e-…')` is `'dries-hoebeke-3f2a9c'`; a name with no usable letters gives `'shellie-3f2a9c'`.
  - Round trip: `parseChangeFileName(changeFileName(12, sha, true))` equals `{ seq: 12, tip: sha.slice(0, 12), whole: true }`.
  - Null for `000003-aaaaaaaaaaaa-Anna's laptop.bundle`, `000003-aaaaaaaaaaaa.bundle.tmp`, `.x.bundle`, `notes.txt`.
  - Listing: order by folder then number; stray files and a file directly in `Shellie/` left out; a missing folder rejects (it must not read as "no files").
  - Marker: `format: 2` throws `NewerFormatError`; missing gives null; a second `writeMarker` rejects and leaves the first.
  - Record: round trip; broken JSON gives the empty record.
- [ ] **Step 2:** `npx vitest run src/main/brain/share/folder` → FAIL, modules missing.
- [ ] **Step 3: Implement.** `slugify` from `sourceFile.ts`, `writeJsonAtomic` from `fsRetry.ts`, zod for both JSON files.
- [ ] **Step 4:** same command → PASS. `npm run typecheck` → clean.
- [ ] **Step 5: Commit** `Brain folder: names, marker and record`.

### Task 2: Change files

**Files:** Create `changeFiles.ts`, `changeFiles.test.ts`.

**Interfaces:**
- Consumes: Task 1.
- Produces:

```ts
export type FolderBrain = { git: GitRun; dir: string /* the brain */; folder: string /* 'Shellie brain - X' */; work: string /* scratch folder of this brain, outside it and outside the shared folder */; installDir: string; root: string };
export function headsOf(b: FolderBrain): Promise<string[]>;       // refs/shellie/heads/<id>, sorted
export function unsentOf(b: FolderBrain): Promise<string[]>;      // rev-list --no-merges HEAD --not <heads>
export function writeChangeFile(b: FolderBrain, commit: string, o?: { whole?: boolean }): Promise<ChangeFile>;
export function readChangeFiles(b: FolderBrain, o: { now: Date; timeoutMs?: number }): Promise<{ read: ChangeFile[]; waiting: { file: ChangeFile; since: string }[]; foreign: ChangeFile[] }>;
```

How: the bundle holds one ref, `refs/shellie/out`, made with `bundle create <f> refs/shellie/out --not <heads>` (no `--not` when `whole`). Build it in `work`, copy it in as a name starting with `.`, rename. Reading copies to `work` first (60 s limit by default), then `git -c fetch.fsckObjects=true fetch <copy> refs/shellie/out:refs/shellie/in`. A tip that does not contain `root` is foreign: recorded as read, its ref dropped. After each write and read, the heads are `git merge-base --independent` of old heads and new tips, and only those keep a ref. A file whose `tip` is already inside a head is recorded as read without opening it. Whole files not inside a head are tried first. Passes repeat until one reads nothing new, so order does not matter.

- [ ] **Step 1: Write failing tests** (two brain repos A and B from one root, one shared folder):
  - `B reads what A wrote`: B's heads equal `[A's HEAD]`; a second read returns `read: []`.
  - `files in any order`: A writes 1, 2, 3; B sees only 3 → `waiting` is file 3 with `since`; then 1 and 2 appear → all read, `waiting` empty.
  - `half a file waits`: the first 150 bytes of file 1 → waiting; the full file → read. `since` keeps the first time.
  - `a foreign bundle is left out`: a bundle of another repo under a valid name in another install's folder → in `foreign`, heads unchanged, not tried again, and a good file beside it is read.
  - `a whole file needs nothing before it`: a new repo reads only the `-all` file and has A's HEAD; the earlier files then count as read without being opened (make them unreadable: 0 bytes).
  - `numbers go on from the folder after a restore`: delete A's record, write again → seq is one above the highest in the folder.
  - `unsent leaves merges out`: HEAD a merge of two heads → `unsentOf` is `[]`.
- [ ] **Step 2:** `npx vitest run src/main/brain/share/folder/changeFiles.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** same command → PASS.
- [ ] **Step 5: Commit** `Brain folder: write and read change files`.

### Task 3: The line

**Files:** Create `line.ts`, `line.test.ts`. Modify `share/merge.ts` (`mergeServer`, `resolvePage`), `brain/pages.ts:224`, `brain/indexPage.ts` (sorting).

**Interfaces:**
- Consumes: `FolderBrain`, `headsOf`.
- Produces:

```ts
// merge.ts: fifth parameter; absent, everything is as today.
export async function mergeServer(git: GitRun, dir: string, ref: string, now?: Date, o?: { recordLosses?: boolean }): Promise<MergeResult>;
// recordLosses: the merge commit's body has one line per commit of a job that lost a page: 'Lost: <40 hex> <path>', sorted.

// line.ts
export function orderHeads(git: GitRun, dir: string, heads: string[]): Promise<string[]>; // strongest first
export function computeLine(b: FolderBrain): Promise<string | null>; // null without heads
```

How: one head is the line. Otherwise start at the strongest; for each next head, check it out detached in a worktree under `b.work`, and `mergeServer(env git, worktree, <line so far>, <that head's commit date>, { recordLosses: true })`; its HEAD is the new line. Every git call there runs with: `GIT_CONFIG_GLOBAL` = an empty file in `b.work`, `GIT_CONFIG_NOSYSTEM=1`, author and committer `Shellie <merge@install.shellie>`, both dates the later of the two parents' as `@<seconds> +0000`, and through `GIT_CONFIG_COUNT`: `core.autocrlf=false`, `core.longpaths=true`, `commit.gpgsign=false`. Remove the worktree afterwards, also on failure. Keep the last result for the same heads in memory.

- [ ] **Step 1: Write failing tests.**
  - Order, one test each: two installs with one commit each beat one install with five commits; same installs, more commits win; same again, the older newest commit wins; all equal, the lower id wins. The input order never matters.
  - `the same merge is the same commit everywhere`: two repos with the same heads, one with `user.name` set, `merge.conflictStyle=diff3`, `TZ=Asia/Tokyo` and `LANG=sv_SE.UTF-8`, a minute apart by the test's clock, pages named `wiki/ö.md`, `wiki/z.md`, `wiki/a.md` → equal ids.
  - `the line so far wins a page`: a clash on `wiki/x.md` → the stronger head's text; body holds `Lost: <the weaker head's capture commit> wiki/x.md`.
  - `a lost hand edit is a note`: `sources/notes/<date of that head>-…-local.md` with the lost text, and no `Lost:` line for it.
  - `three heads`: all changes to different pages are in the line; six input orders give one id.
  - `the brain folder is not touched`: `git status --porcelain` and HEAD the same before and after; no worktree left.
- [ ] **Step 2:** `npx vitest run src/main/brain/share/folder/line.test.ts` → FAIL.
- [ ] **Step 3: Implement.** In `pages.ts` and `indexPage.ts` replace the bare `localeCompare` calls with one shared `new Intl.Collator('en').compare`, so the order does not follow the computer's language.
- [ ] **Step 4:** `npx vitest run src/main/brain/share src/main/brain/pages.test.ts src/main/brain/indexPage.test.ts` → PASS, `merge.test.ts` unedited.
- [ ] **Step 5: Commit** `Brain folder: one line from the same files`.

### Task 4: Losses

**Files:** Create `losses.ts`, `losses.test.ts`. Modify `brain/brainCommits.ts` (`REDONE_MESSAGE = 'Brain: redone after a clash'`, in `PERSON_FREE`).

**Interfaces:**
- Consumes: the `Lost:` lines (Task 3), `parseJobSubject`, `FolderRecord`.
- Produces:

```ts
export type Loss = { commit: string; paths: string[]; installId: string; job: JobRef };
export function openLosses(git: GitRun, dir: string, line: string): Promise<Loss[]>; // oldest first
/** Those this machine must run now, and the record with `started` and `seenLosses` brought up to date. */
export function dueLosses(open: Loss[], me: { installId: string; keeper: boolean }, record: FolderRecord, now: Date): { due: Loss[]; record: FolderRecord };
export function commitRedone(git: GitRun, dir: string, commits: string[]): Promise<void>; // empty commit, body 'Redone: <40 hex>' per commit
```

A loss is open when no commit in the line's history says `Redone:` for it. The install id is the author email's part before `@install.shellie`.

- [ ] **Step 1: Write failing tests.**
  - A merge with two `Lost:` lines of one commit → one loss with both paths and the job of that commit's subject; after `commitRedone` → none.
  - `Lost:` written by a person in an ordinary commit's body is not a loss (only commits with subject `MERGE_MESSAGE` count).
  - `dueLosses`: my own loss is due at once and, with the returned record, not again. Another's is never due for a member. For the keeper it is not due at 59 minutes after first seen and is at 60, even when the lost commit is a week old. A loss no longer open leaves both lists.
- [ ] **Step 2:** `npx vitest run src/main/brain/share/folder/losses.test.ts` → FAIL.
- [ ] **Step 3: Implement.** `dueLosses` is pure.
- [ ] **Step 4:** same command, and `npx vitest run src/main/brain/brainCommits.test.ts` → PASS.
- [ ] **Step 5: Commit** `Brain folder: losses anyone can see and redo`.

### Task 5: The exchange

**Files:** Create `exchange.ts`, `exchange.test.ts`.

**Interfaces, produced (what step 2 calls):**

```ts
export type SyncResult = {
  outcome: 'ok' | 'held' | 'dirty';      // dirty: an uncommitted file was in the way; the next sync tries again
  sent: number; read: number; moved: boolean; line: string | null;
  waiting: { file: ChangeFile; since: string }[];
  missing: number;                       // files this machine read that are gone from the folder
  losses: Loss[];                        // due on this machine now
};
export function syncFolder(b: FolderBrain, o: { me: { installId: string; keeper: boolean }; now: Date; mayStillSend: (range: string) => Promise<boolean> }): Promise<SyncResult>;
export function startFolder(b: Omit<FolderBrain, 'root'>, info: Omit<SharedFolderInfo, 'format' | 'root'>): Promise<SharedFolderInfo>; // HEAD must be a root commit
export function joinFolder(git: GitRun, o: { folder: string; dir: string; work: string; now: Date }): Promise<SharedFolderInfo>; // makes the repo at dir on branch main
export function fillAgain(b: FolderBrain): Promise<ChangeFile>; // a whole file of the line
```

How: `syncFolder` runs inside `withBrainGit`; the caller has committed outside edits. Nothing unsent: no file. Unsent and `mayStillSend` false: read, then return `held` without moving. The move is `git reset -q --keep <line>`. A keeper writes a whole file of the line when the folder has over 200 more change files than `filesAtLastWhole`. The folder or its marker missing: throw, and change nothing.

- [ ] **Step 1: Write failing tests.**
  - `two machines meet`: A and B change different pages, sync A, B, A → same HEAD, both texts, and two change files in all (no merge was sent).
  - `quiet machines stay quiet`: five more syncs each → no new file.
  - `held`: `mayStillSend` false → `held`, no file, HEAD unchanged although B's file was read; then true → sent and moved.
  - `an uncommitted edit stays`: B's line changes `wiki/x.md`, A has it edited on disk → `dirty`, A's text still there; after a commit → `ok`.
  - `recorded commits stay`: A writes its HEAD, a merge made by Shellie, into `state.lastSyncCommit` and commits; after all sync, that id exists in B.
  - `an empty or missing folder changes nothing`: marker gone → rejects, HEAD and record unchanged; the folder back → `ok`. Files gone but marker there → `missing` counts them, nothing is written; `fillAgain` → a new machine joins from that one file.
  - `the 201st file makes a starting point`: with `filesAtLastWhole` set so the limit is passed, the keeper writes one `-all` file, a member none, and the next sync none.
  - `join`: gives HEAD = the line on branch `main`, a clean tree, `core.autocrlf=false`.
  - `startFolder` on a commit with a parent rejects; in a folder with a marker rejects.
- [ ] **Step 2:** `npx vitest run src/main/brain/share/folder/exchange.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** same command → PASS.
- [ ] **Step 5: Commit** `Brain folder: the exchange`.

### Task 6: The simulation

**Files:** Create `simulation.test.ts`. Create `docs/changes/2026-12-17-brain-folder-exchange.md`.

**Interfaces:** Consumes `syncFolder`, `startFolder`, `joinFolder`, `commitRedone`.

Each laptop has its own copy of the shared folder. A "OneDrive" in the test copies files between the copies: late, in any order, sometimes the first half of a file first, and withholds one laptop for a long stretch. A seeded generator (a few lines, no dependency) decides everything. Moves: a hand edit, a job commit (`Brain: capture sources/<n>.md` touching one to three of eight shared pages and `brain/state.json`), a `lastSyncCommit` update, a sync, a delivery, a join (up to five laptops). A due loss is "run again" by appending its source's name to each page it touched that lacks it, and committing the job, then `commitRedone`.

- [ ] **Step 1: Write the test** `laptops agree, whatever the delivery (seed %i)` for seeds 1, 2 and 3, 40 moves each; `SHELLIE_SIM_SEEDS=<n>` runs seeds 1 to n. At the end deliver everything and sync all in turn until a full round sends nothing, at most 20 rounds, then assert:
  - every laptop has the same HEAD and a clean tree;
  - no change file's tip is a merge commit;
  - `openLosses` is empty;
  - every job's source name is on every page that job touched;
  - every hand edit's text is on its page or in a note in `sources/notes/`;
  - every `lastSyncCommit` ever recorded exists in every laptop;
  - no name in the folder was written twice.
  A failure prints the seed and the moves.
- [ ] **Step 2:** `npx vitest run src/main/brain/share/folder/simulation.test.ts`. A failure here is a finding about Tasks 2 to 5: fix it there with a test of its own, never by loosening an assertion. If the spec's rule itself is wrong, stop and report.
- [ ] **Step 3:** `SHELLIE_SIM_SEEDS=50 npx vitest run src/main/brain/share/folder/simulation.test.ts --testTimeout=1800000` once → PASS. Note the time seeds 1 to 3 take; if over 60 s, cut the moves, not the assertions.
- [ ] **Step 4:** `npm test && npm run typecheck && npm run lint` → all pass.
- [ ] **Step 5:** Write the change note: what the engine does, that nothing in the app uses it yet, what was verified, and the gaps (never run through OneDrive, never on Windows outside CI). Commit `Brain folder: simulation of several laptops`.
