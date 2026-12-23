# Confluence step 3: choosing it, its screens and shared brains — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can connect a Confluence site, follow a space or a page of it in a brain, and see and refresh it like an Azure DevOps wiki, also on a shared brain.

**Architecture:** The choice is a field of its own on the brain (`confluence`) and, on a shared brain, a file of its own (`brain/confluence.json`). `brainHandlers` picks the reader; reading happens outside the brain's lock, writing inside it. A failed refresh leaves its reason as numbers in the run log, from which the Sources row says what the person can do.

**Tech Stack:** Electron IPC, zod, React, Vitest with Testing Library. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-23-confluence-wiki-design.md`, sections 2, 3, 7, 8 and 9; what step 2 left: `docs/changes/2026-12-23-confluence-reader.md`, "For step 3".

## Global Constraints

- `Brain.wiki`, `BrainWikiSchema` and `shared.json` keep their shape: an older Shellie must still read `brains.json` and `shared.json`.
- At most one of `wiki` and `confluence` is set.
- Starting a task never refreshes Confluence (`hasWiki` in `handlers.ts` keeps reading `wiki`).
- On a shared brain only the keeper chooses and refreshes Confluence; main refuses it too.
- The token never reaches the renderer after it was typed, a log, an error or telemetry. Site, space, titles and email never reach telemetry.
- `TEMPLATES_VERSION` stays 22.
- Azure DevOps wikis behave as today.
- Every figure keeps or gets a `HelpTip`. Sentence case, plain words. Light and dark, 960 × 600 and 1440 × 900.
- Windows: no new shell or path logic outside existing helpers.

## Review Focus

- The brain is handed over, archived, deleted, or its job starts while a refresh is reading: nothing is written by a computer that should not (Task 2).
- The token expires between two refreshes: the row says so and a new token fixes it without choosing the space again (Task 2, Task 4).
- More pages are lost than the number the person agreed to: Shellie asks again (Task 2).
- A site with hundreds of spaces, or a space with thousands of pages: the lists can be searched and do not freeze (Task 3).
- A brain with a Confluence choice opened by the release before this one, then by this one again: the choice is still there on a shared brain, and no brain is lost (Task 1).

---

### Task 1: Where the choice lives

**Files:**
- Modify: `src/shared/brain.ts`, `src/main/brain/confluence/read.ts` (takes the type from shared), `src/main/brain/scheduler.ts`, `src/main/brain/share/{files,keeper,afterSync,share,join,jsonMerge,merge}.ts`, `src/main/brain/share/folder/joinFromFolder.ts`, `src/renderer/components/brain/{AutoRuns,RunNow}.tsx`, `src/renderer/screens/BrainScreen.tsx`
- Create: `src/main/brain/share/confluenceFile.ts`, `confluenceFile.test.ts`, `src/shared/brainWiki.ts`, `src/shared/brainWiki.test.ts`

**Interfaces:**
- Produces:

```ts
// shared/brain.ts; BrainSchema gains `confluence: ConfluenceWikiSchema.nullable().default(null).catch(null)`
export const ConfluenceWikiSchema; // today's ConfluenceChoice; siteUrl must match https://<site>.atlassian.net
export type ConfluenceWiki = z.infer<typeof ConfluenceWikiSchema>;
export type WikiChoice = BrainWiki | ConfluenceWiki;

// shared/brainWiki.ts
export const followsWiki: (b: Pick<Brain, 'wiki' | 'confluence'>) => boolean;
export function wikiLabel(b: Pick<Brain, 'wiki' | 'confluence'>):
  { source: 'Azure DevOps wiki' | 'Confluence'; name: string; start: string | null } | null; // start null: all of it
export const isConfluence: (w: WikiChoice) => w is ConfluenceWiki;

// share/confluenceFile.ts: brain/confluence.json is { format: 1, confluence: ConfluenceWiki | null, at: ISO time }
export const CONFLUENCE_FILE = 'brain/confluence.json';
export function readConfluenceFile(dir: string): Promise<ConfluenceFile | null>;
export function writeConfluenceFile(dir: string, c: ConfluenceWiki | null, now: Date): Promise<void>;
/** Which wiki a shared brain follows: the later choice wins. */
export function sharedWiki(shared: SharedFacts | null, file: ConfluenceFile | null):
  { wiki: BrainWiki | null; confluence: ConfluenceWiki | null };
// share/keeper.ts
export function saveWikiChoice(d, id: string, choice: WikiChoice | null, now: Date): Promise<Brain>; // also clears lastRefreshAt
```

- [ ] **Step 1: Failing tests:**
  - `wikiLabel`: Azure DevOps with `/` → `start: null`; with `/A/B` → `'/A/B'`; Confluence whole space → `{ source: 'Confluence', name: 'Handbook', start: null }`; with a root → its `rootTitle`; neither → null.
  - A brain record without `confluence` parses to null; one with a broken `confluence` parses to null and keeps the rest. **The schema of the last release** (a copy of today's `BrainSchema` shape with `confluence` omitted) parses a record that has it.
  - `sharedWiki`: only the file → Confluence and `wiki: null`; `shared.wiki` set later than the file → Azure DevOps; the file later or at the same time → Confluence; a file holding null → `shared.wiki`; a file that is not valid → `shared.wiki`.
  - `saveWikiChoice` on a shared brain: writes `confluence.json`, sets `shared.json`'s `wiki` to null with the same time, one commit holding both, the record has `confluence` set, `wiki: null`, `lastRefreshAt: null`. Choosing Azure DevOps afterwards writes null in the file. On a local brain no file is written.
  - `copySharedFacts` brings a keeper's Confluence choice into a member's record, and an Azure DevOps choice made later by an older Shellie replaces it.
  - Sharing a local brain that follows Confluence writes and commits the file; joining (git and Teams folder) gives a record with the choice.
  - Both sides changed `confluence.json`: the later `at` wins, theirs on a tie.
  - The scheduler refreshes a brain with only `confluence` set.
- [ ] **Step 2:** `npx vitest run src/shared/brainWiki.test.ts src/main/brain/share src/main/brain/scheduler.test.ts` fails on the new tests only.
- [ ] **Step 3: Implement.** Replace `brain.wiki &&` by `followsWiki(brain)` in `scheduler.ts`, `AutoRuns.tsx`, `RunNow.tsx` and `BrainScreen.tsx`. `RunNow`'s text says "the linked wiki". Check how a job's own edit of an unknown file in `brain/` is treated, and give `confluence.json` the same protection as `brain/mail-decisions.json`.
- [ ] **Step 4:** Passes; so does `npm run typecheck`.
- [ ] **Step 5: Commit** `Confluence: a brain can hold it as its wiki, shared or not`.

### Task 2: Refreshing it

**Files:**
- Modify: `src/main/brain/brainHandlers.ts`, `src/main/brain/confluence/read.ts`, `src/main/brain/brainTelemetry.ts`, `src/shared/{ipc,brain}.ts`, `src/main.ts`, `src/main/ipc/handlersHarness.ts`, `docs/telemetry.md`
- Create: `src/main/brain/confluence/refresh.ts`, `refresh.test.ts`; tests added to `brainHandlers.test.ts`

**Interfaces:**
- Consumes: Task 1; `SiteStore`, `ConfluenceClient`, `readConfluence`, `writeWikiCopy`.
- Produces:

```ts
// read.ts: `acceptLost?: number` replaces the boolean: up to that many lost pages may go without a question
// confluence/refresh.ts
export type ConfluenceProblem = { signIn: true } | { lost: number };
export function refreshConfluence(d: {
  git: GitClient; sites: Pick<SiteStore, 'get'>; now: () => Date; fetchImpl?: typeof fetch;
  /** The brain as it is now when it may still be written, else why not. Asked after reading, under the lock. */
  still: () => Promise<Brain | string>;
  lock: () => Promise<boolean>; release: () => Promise<void>;
}, b: Brain, acceptLost?: number): Promise<RefreshResult & { problem?: ConfluenceProblem }>;
// ipc: 'brain:refresh' args: [brainId, background?: boolean, acceptLost?: number]
// BrainView gains `confluenceEmail: string | null`: who is signed in to the brain's site on this computer
```

- [ ] **Step 1: Failing tests** (on `fakeConfluence`, with a scaffolded brain):
  - A refresh copies the pages and reports `leftOut`; the run log's counts hold `leftOut`.
  - While the listing is on its way the brain's lock is free; while it writes it is held. A job holding the lock when reading is done: tried again every second for 30 seconds, then `BUSY`, nothing written.
  - After reading, the brain is archived, deleted, has another choice, or has another keeper: nothing is written, `ok: false`.
  - No sign-in, and a 401: `ok: false`, the failed run's counts are `{ signIn: 1 }`. 38 lost: counts `{ lost: 38 }`. `acceptLost: 38` lets 38 go and stops at 39.
  - Two calls at once give one refresh. The scheduler's and the button's share it.
  - A member of a shared brain gets `This brain is refreshed on <keeper>'s Shellie`, and no request is made.
  - After a refresh with changes and `syncAfterRefresh`, `/sync` is queued, as for Azure DevOps; a new picture queues the picture check.
  - Starting a task on a brain with only `confluence` calls no refresh.
  - `brain.refresh` has `wiki: 'azure' | 'confluence'`, and no property holds the site, space, a title or the email.
- [ ] **Step 2:** `npx vitest run src/main/brain/confluence src/main/brain/brainHandlers.test.ts` fails on the new tests only.
- [ ] **Step 3: Implement.** The Azure DevOps path keeps its lock around reading and writing. `main.ts` makes the `SiteStore` on `confluence-sites.json` with `secretCrypto` and loads it with the other stores. Site host, space name and email go to `remember`.
- [ ] **Step 4:** Passes.
- [ ] **Step 5: Commit** `Confluence: refreshed like the other wiki, without holding up the brain`.

### Task 3: Connecting and choosing

**Files:**
- Modify: `src/shared/ipc.ts`, `src/main/brain/brainHandlers.ts`, `src/main/brain/confluence/ConfluenceClient.ts`, `src/renderer/components/brain/sources/WikiChoice.tsx`, `src/renderer/screens/settings/BrainsSection.tsx`, `src/renderer/components/brain/WikiRootPicker.tsx` (only if shared parts move), the brain stylesheet
- Create: `src/renderer/components/brain/confluence/{ConnectSite,ConfluencePicker,WikiKindPicker}.tsx` with tests

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces:

```ts
'confluence:sites': { args: []; result: { siteUrl: string; email: string }[] };
'confluence:connect': { args: [{ siteUrl: string; email: string; token: string }]; result: { siteUrl: string; email: string } };
'confluence:signOut': { args: [siteUrl: string]; result: void };
'confluence:spaces': { args: [siteUrl: string]; result: { id: string; key: string; name: string }[] };
/** In tree order; pages only, without their text. */
'confluence:pages': { args: [siteUrl: string, spaceId: string]; result: { id: string; title: string; depth: number }[] };
// 'brain:create' and 'brain:update' take `wiki?: WikiChoice | null`
// ConfluenceClient: pageTitles(spaceId): Promise<Container[]>, the listing without `body-format`
```

What the person sees, for an Azure DevOps project (a GitHub project gets the second half only):

```
Which wiki?   (•) Azure DevOps   ( ) Confluence

Site          [ acme.atlassian.net            v ]   Connect another site
Space         [ Search spaces…                  ]
                Handbook · HB
                Operations · OPS
Start at      [ Whole space                     ]   search a page to follow only that page and what is under it

Everyone who shares this brain can read what is copied. Pages only some people may view in
Confluence are left out.
                                                                     [ Follow this wiki ]
```

```
Connect Confluence
Site address  [ your-site.atlassian.net ]
Email         [                         ]
API token     [ ••••••••                ]   Create a token (opens Atlassian)
Shellie keeps the token encrypted on this computer.          [ Connect ]  [ Cancel ]
```

- [ ] **Step 1: Failing tests:**
  - Main: `connect` stores what `connectSite` returns and answers without the token; a refused sign-in stores nothing; a wrong address is refused before any request; failures of `confluence:*` reach telemetry only as a fixed sentence (as `JOIN_FAILED_PUBLIC`).
  - Main: `brain:update` with a Confluence choice on a shared brain by a member throws `Only <keeper> can choose Confluence for this brain`; `brain:create` with one stores it in `confluence`, `wiki: null`.
  - `ConnectSite`: the token field is a password field, is emptied after success and failure, and the error is announced (`role="alert"`).
  - `ConfluencePicker`: with no site it opens on the form; with one it lists its spaces; typing narrows by name and key; at most 50 are drawn, with `Showing 50 of 312: type to narrow`; the same for pages; changing the space clears the page; a failed list offers Try again; a refused sign-in offers the form.
  - `WikiChoice`: an Azure DevOps project shows both kinds, a GitHub project only Confluence; a member sees `Only <keeper> can choose Confluence for this brain` and can still choose Azure DevOps; a shared brain also shows `Colleagues need the latest Shellie to see this wiki in Sources`.
  - `CreateBrainForm`: the same picker, for a GitHub project too; its old sentence "for Azure DevOps projects only" is gone from the app.
- [ ] **Step 2:** `npx vitest run src/renderer/components/brain src/renderer/screens/settings src/main/brain/brainHandlers.test.ts` fails on the new tests only.
- [ ] **Step 3: Implement.** `shell.openExternal` through the existing channel, for `https://id.atlassian.com/manage-profile/security/api-tokens`.
- [ ] **Step 4:** Passes.
- [ ] **Step 5: Commit** `Confluence: connect a site and follow a space`.

### Task 4: The Sources row and the other places

**Files:**
- Modify: `src/renderer/components/brain/sources/{sourcesModel.ts,SourceDetail.tsx}`, `src/renderer/components/brain/brainActions.ts`, `src/renderer/screens/BrainScreen.tsx`, `src/renderer/screens/project/BrainsBand.tsx`, `src/renderer/screens/settings/BrainsSection.tsx`, their tests

**Interfaces:**
- Consumes: `wikiLabel`, `followsWiki`, `confluenceEmail`, the counts `leftOut`, `signIn` and `lost` of the last refresh, `ConnectSite`.
- Produces: `SourceAction` gains `'connect-confluence'` and `'accept-lost'`.

- [ ] **Step 1: Failing tests** for `sourceRows`:
  - Name: `Wiki` when none is chosen, else `Azure DevOps wiki` or `Confluence`. Sub: `Handbook / Architecture · 142 pages`.
  - Confluence has the line `Left out` with the last good refresh's count and the help `Pages that only some people may view in Confluence, and everything under them. Shellie does not copy those into any brain. Counted at the last refresh.` No such line for Azure DevOps.
  - `lost: 38` → tone `warn`, `38 pages can no longer be seen with this sign-in. Remove them from the brain, or check the sign-in?`, buttons `Remove 38 pages` and `Check the sign-in`.
  - `signIn` → tone `bad`, `The sign-in to acme.atlassian.net no longer works. The copied pages stay as they are.`, button `Enter a new token`. No sign-in here and never one: `Connect acme.atlassian.net to keep this wiki up to date.`, button `Connect`.
  - On a member's computer: `Runs on <keeper>'s Shellie`, no Refresh button, none of the questions above.
  - The panel shows `Signed in as <email>`, `Change` and `Sign out` (keeper or local brain only). A new sign-in refreshes at once.
  - `Remove 38 pages` calls `brain:refresh` with `acceptLost: 38`.
  - The Project page's band and Settings show name and start page for both kinds.
- [ ] **Step 2:** `npx vitest run src/renderer` fails on the new tests only.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Passes.
- [ ] **Step 5: Commit** `Confluence: its row in Sources says how it is doing`.

### Task 5: Walk it in the real app

**Files:**
- Create: `docs/changes/2026-12-23-confluence-in-the-app.md`
- Modify: `docs/telemetry.md` if a walk changes an event

- [ ] **Step 1: Walk in the dev app** with a fresh `SHELLIE_USER_DATA`, its own debug port, and stand-in `claude` and `opencode` first on the PATH, on the owner's test site. The token is typed from the Keychain by the script and never printed. Connect; follow "Shellie Test" whole; see 10 pages and 2 left out; refresh again with no change; make a second brain that follows only "Architecture"; replace the stored sign-in by a wrong token and see the row ask, then fix it there.
- [ ] **Step 2: Shared brain**, with a local bare repository and two copies: the member sees the row, cannot choose or refresh; a hand-over asks the new keeper to connect.
- [ ] **Step 3: The last release's code** (a worktree at tag `v1.228.0`) opens the same data folder and the shared brain: all brains are there, the wiki shows as not set up, nothing crashes. Then this version again.
- [ ] **Step 4: Screenshots** of the picker, the form, the row in each state, New brain and the Project page, at 960 × 600 and 1440 × 900, light and dark. Look at each and fix what is wrong.
- [ ] **Step 5: Change note:** how it works, what was seen for real, what was not (scopes, a second account, Windows, thousands of pages).
- [ ] **Step 6: Full checks** at the same time: `npm test` in parts, `npm run typecheck`, `npm run lint`. Expected: all pass.
- [ ] **Step 7: Commit** `Confluence in the app: walked on a real site, change note`.
