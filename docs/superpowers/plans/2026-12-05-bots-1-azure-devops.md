# Bots 1 of 4: Azure DevOps reads and writes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Shellie can read work item tags, claim an item by tag with a revision test, post a comment through the tracker, and find the items a Triage bot should look at; the Sprint page shows size and risk.

**Architecture:** Everything is added to `AdoClient` and passed through `Tracker`, as the existing calls are. Tag arithmetic is pure and lives in `src/shared/botTags.ts` so the engine (plan 2) and the renderer share it. A dev script proves the claim against the real test project before the client code is written to it.

**Tech Stack:** TypeScript, Vitest, the local stand-in server `startAdoServer`, Azure DevOps REST 7.1, oxlint + oxfmt.

**Spec:** `docs/superpowers/specs/2026-12-05-bots-design.md` (read "Triage, step by step" and "Testing"). This plan is build-order step 1. Plans 2-4 are written when this one has merged, because Task 1's findings shape them.

## Global Constraints

- Branch `bots-azure-devops` from `origin/main`, in its own worktree. One pull request.
- Nothing in this pull request is reachable by a user except the Sprint chips. No bot runs.
- Tag names, exactly: `triaging`, `triaged`, `triage-failed`, `size-s`, `size-m`, `size-l`, `risk-low`, `risk-medium`, `risk-high`.
- Tags compare case-insensitively and trimmed; Shellie writes them lower case. Tags a person set are never removed or replaced, except `triaging` and `triage-failed`, which are Shellie's.
- The PAT is read from the macOS Keychain in dev scripts (account `shellie`, service `shellie-ado-unreliablewitness`); never printed, pasted or committed.
- No colour literals in `src/renderer/styles/*.css`; use tokens.
- Checks before every commit that touches `src/`: `npm run typecheck`, `npm run lint`, and the test files named in the task. Full `npm test` once before the pull request (on a loaded Mac it can time out; rerun the failing files alone before believing a failure).
- Commit messages and the pull request end with the attribution lines the session gives.
- A change note `docs/changes/2026-12-05-bots-azure-devops.md` is part of this pull request (Task 7). Do not edit `CLAUDE.md`.

## Review Focus

1. Tags typed by people: `Triaged`, ` size-L `, a tag string with a trailing `;`. Expected: recognised as the same tag; never duplicated on write. → Task 2.
2. An item deleted or moved to another project between the look and the claim (404 on read or patch). Expected: the claim reports `gone`, no throw up to the scheduler. → Task 4.
3. A token that can read but not write, or an account that may not create a new tag. Expected: an `AdoError('unauthorized')` with `WRITE_DENIED`, distinguishable from "another computer took it". → Task 4 (the tag-creation case is pinned to what Task 1 observes).
4. Azure DevOps throttling (429) on the claim patch. Expected: the existing single retry applies; a second 429 surfaces as an error, not as `moved`. → Task 4.
5. A project with zero work items, or none since `since`. Expected: empty lists, no query error. → Task 5.

---

### Task 1: Prove the claim against the real test project

**Files:**
- Create: `tools/ado/bot-claim-check.mjs`
- Modify: `tools/ado/README.md` (document the script; replace the outdated sentence "Unlike the app, which only reads, this script writes to Azure DevOps." with one that says the app writes state, estimates, pull requests and, from this change, tags and comments)
- Create: `docs/changes/2026-12-05-bots-azure-devops.md` (start it here with a "What Azure DevOps really does" section)

**Interfaces:**
- Produces: four observed facts, written into the change note, that Tasks 4 and 5 code against:
  - F1: HTTP status and `message`/`typeKey` of a json-patch whose `test /rev` fails.
  - F2: whether adding a comment changes the item's `rev`.
  - F3: whether WIQL `[System.Tags] NOT CONTAINS 'triaged'` excludes an item tagged `triaged` and keeps one tagged `not-triaged-yet`.
  - F4: whether `POST wiql?timePrecision=true` accepts `[System.CreatedDate] >= '<ISO time>'` and filters to the minute.
  - F5: status and message when the token's account adds a tag that does not exist yet (only observable if such an account is at hand; otherwise record "not observed").

- [ ] **Step 1: Write the script.** Usage `node tools/ado/bot-claim-check.mjs <organizationUrl> <project> <keychain-service>`, same Keychain read and `api()` helper shape as `seed-test-items.mjs`. It:
  1. creates one Issue titled `Bot claim check <ISO time>`;
  2. reads it (`rev` r0), then sends two patches at once with `Promise.allSettled`, each `[{op:'test',path:'/rev',value:r0},{op:'add',path:'/fields/System.Tags',value:'triaging'}]`; prints both statuses and the loser's body (F1); asserts exactly one succeeded;
  3. reads `rev`, posts a markdown comment, reads `rev` again (F2);
  4. sets tags to `triaged; size-s; risk-low`, creates a second Issue tagged `not-triaged-yet`, runs the F3 query restricted to the two ids, prints which ids came back;
  5. runs the F4 query with a time one minute before and one minute after the first item's `System.CreatedDate`;
  6. sets both items to state `Done` and tags them `bot-claim-check` (the PAT may not delete; closed items stay out of the bot's look).
  Exit code 0 only if step 2 had exactly one winner.
- [ ] **Step 2: Run it.** `node tools/ado/bot-claim-check.mjs https://dev.azure.com/unreliablewitness Shellie shellie-ado-unreliablewitness`. Expected: one winner, one loser, and printed F1-F4.
- [ ] **Step 3: Record F1-F5 in the change note**, with the exact status and message text. If F3 or F4 is "no", stop and report: Task 5's query needs a different shape (fetch tags and filter in code).
- [ ] **Step 4: Commit** `tools/ado/bot-claim-check.mjs`, `tools/ado/README.md`, the change note. Message: `Bots: check the tag claim against Azure DevOps`.

### Task 2: Tag arithmetic

**Files:**
- Create: `src/shared/botTags.ts`
- Test: `src/shared/botTags.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const BOT_TAGS = { claim: 'triaging', done: 'triaged', failed: 'triage-failed' } as const;
  export type BotSize = 's' | 'm' | 'l';
  export type BotRisk = 'low' | 'medium' | 'high';
  export function parseTags(field: unknown): string[];            // "A; b ;" -> ['A','b']; non-string -> []
  export function formatTags(tags: string[]): string;             // joined with '; '
  export function hasTag(tags: string[], tag: string): boolean;   // trimmed, case-insensitive
  export function sizeOf(tags: string[]): BotSize | null;         // first size-* tag
  export function riskOf(tags: string[]): BotRisk | null;
  export function withClaim(tags: string[]): string[];            // adds 'triaging' once
  export function withoutClaim(tags: string[]): string[];
  export function withTriage(tags: string[], r: { size: BotSize; risk: BotRisk }): string[];
  export function withFailed(tags: string[]): string[];           // minus claim, plus 'triage-failed'
  export function withoutFailed(tags: string[]): string[];
  ```

- [ ] **Step 1: Write the failing tests** (names and assertions):
  - `parses what people type`: `parseTags(' Triaged ; size-L;')` equals `['Triaged', 'size-L']`; `parseTags(undefined)` equals `[]`.
  - `finds a tag whatever its case`: `hasTag(['Triaged'], 'triaged')` is true.
  - `reads size and risk`: `sizeOf(['x', 'Size-L'])` is `'l'`; `riskOf(['risk-urgent'])` is `null`.
  - `claims once`: `withClaim(['a', 'Triaging'])` equals `['a', 'Triaging']`; `withClaim(['a'])` equals `['a', 'triaging']`.
  - `finishes a triage`: `withTriage(['a', 'triaging'], {size: 'm', risk: 'high'})` equals `['a', 'triaged', 'size-m', 'risk-high']`.
  - `keeps a size or risk a person set`: `withTriage(['size-s', 'triaging'], {size: 'l', risk: 'low'})` equals `['size-s', 'triaged', 'risk-low']`.
  - `does not mark triaged twice`: `withTriage(['Triaged'], {size: 's', risk: 'low'})` contains exactly one tag matching `/^triaged$/i`.
  - `marks a failure`: `withFailed(['a', 'triaging'])` equals `['a', 'triage-failed']`; `withoutFailed(['a', 'Triage-Failed'])` equals `['a']`.
  - `round-trips`: `parseTags(formatTags(['a', 'b c']))` equals `['a', 'b c']`.
- [ ] **Step 2: Run** `npx vitest run src/shared/botTags.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the functions above. Order is preserved; added tags go at the end.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit.** `Bots: tag arithmetic`.

### Task 3: Tags on every work item Shellie lists

**Files:**
- Modify: `src/shared/types.ts` (`WorkItemSummary`: add `tags: string[]`)
- Modify: `src/main/services/AdoClient.ts` (`FIELDS` gains `'System.Tags'`; `summary()` sets `tags: parseTags(f['System.Tags'])`)
- Modify: every fixture `tsc` then reports (test helpers such as `src/renderer/test-helpers/fakeApi.ts`, handler harness fixtures): add `tags: []`
- Test: `src/main/services/AdoClient.test.ts`

**Interfaces:**
- Consumes: `parseTags` from Task 2.
- Produces: `WorkItemSummary.tags: string[]`, so `SprintItem.tags` too.

- [ ] **Step 1: Write the failing test** in the existing work-items describe block: a batch route whose item has `fields: {'System.Tags': 'triaged; size-m'}`; `client.workItems('Shellie', [7])` returns an item with `tags` equal to `['triaged', 'size-m']`; an item without the field has `tags` equal to `[]`; the request path's `fields=` list contains `System.Tags`.
- [ ] **Step 2: Run** `npx vitest run src/main/services/AdoClient.test.ts`. Expected: FAIL on `tags`.
- [ ] **Step 3: Implement**, then `npm run typecheck` and add `tags: []` wherever a `WorkItemSummary` literal is reported.
- [ ] **Step 4: Run** `npx vitest run src/main/services/AdoClient.test.ts` and `npm run typecheck`. Expected: PASS, no errors.
- [ ] **Step 5: Commit.** `Work items carry their tags`.

### Task 4: Read an item for a bot, and write its tags with a revision test

**Files:**
- Modify: `src/main/services/AdoClient.ts`
- Test: `src/main/services/AdoClient.test.ts` (new describe `bot reads and writes`)

**Interfaces:**
- Consumes: F1 and F5 from Task 1; `formatTags`, `parseTags`.
- Produces:
  ```ts
  export type BotItem = {
    id: number; rev: number; project: string; type: string; title: string; state: string;
    tags: string[]; createdDate: string; changedDate: string; changedBy: string | null;
  };
  /** null when the item is gone or not readable. */
  workItemForBot(id: number): Promise<BotItem | null>;
  /** 'moved': the revision is no longer `rev`. 'gone': the item no longer exists. */
  updateWorkItemTags(id: number, rev: number, tags: string[]): Promise<'ok' | 'moved' | 'gone'>;
  ```

- [ ] **Step 1: Write the failing tests:**
  - `reads an item for a bot`: route `GET /unreliablewitness/_apis/wit/workitems/7` returning `{id: 7, rev: 12, fields: {'System.TeamProject': 'Shellie', 'System.WorkItemType': 'Issue', 'System.Title': 'T', 'System.State': 'To Do', 'System.Tags': 'a; Triaging', 'System.CreatedDate': '2026-12-05T08:00:00Z', 'System.ChangedDate': '2026-12-05T09:00:00Z', 'System.ChangedBy': {displayName: 'Anna'}}}`; result equals the matching `BotItem` with `tags: ['a', 'Triaging']`, `changedBy: 'Anna'`.
  - `an item that is gone reads as null`: 404 route; `workItemForBot(7)` resolves to `null`.
  - `writes tags behind a revision test`: route `PATCH …/workitems/7` 200; `updateWorkItemTags(7, 12, ['a', 'triaging'])` resolves `'ok'`; the body equals `[{op: 'test', path: '/rev', value: 12}, {op: 'add', path: '/fields/System.Tags', value: 'a; triaging'}]`; content type `application/json-patch+json`.
  - `clearing every tag sends an empty string`: `updateWorkItemTags(7, 12, [])` sends `value: ''`.
  - `another computer was first`: the PATCH route answers with the status and body recorded as F1; resolves `'moved'`.
  - `the item is gone`: PATCH 404; resolves `'gone'`.
  - `a token that cannot write`: PATCH 403; rejects with `{kind: 'unauthorized', message: WRITE_DENIED}`.
  - `throttled twice is an error, not a lost claim`: PATCH 429 with `retry-after: 0` on every call; rejects (an `AdoError`), and two PATCH requests were recorded.
  - If F5 was observed: `an account that may not create tags` rejects with `kind: 'unauthorized'` and `WRITE_DENIED`; map F5's status and message to it in `updateWorkItemTags`.
- [ ] **Step 2: Run** `npx vitest run src/main/services/AdoClient.test.ts -t "bot reads and writes"`. Expected: FAIL, methods missing.
- [ ] **Step 3: Implement.** `workItemForBot` requests exactly the fields in the test with `fields=`. `updateWorkItemTags` uses `send(..., {write: true}, 'application/json-patch+json')` and turns only F1's status (and message, when F1's status is a generic 400) into `'moved'`; every other error is rethrown.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit.** `Azure DevOps: tags with a revision test`.

### Task 5: What a Triage bot looks at

**Files:**
- Modify: `src/main/services/AdoClient.ts`
- Test: `src/main/services/AdoClient.test.ts`

**Interfaces:**
- Consumes: F3, F4; `BotItem` and the bot field list from Task 4; `BOT_TAGS`.
- Produces:
  ```ts
  export function buildBotLookWiql(sinceIso: string): string;
  export function buildStaleClaimWiql(sinceIso: string): string;
  /** New items no bot has touched, oldest first, at most 20. */
  botCandidates(project: string, sinceIso: string): Promise<BotItem[]>;
  /** Items tagged 'triaging' whose last change is before `olderThanIso`, oldest first, at most 20. */
  staleBotClaims(project: string, sinceIso: string, olderThanIso: string): Promise<BotItem[]>;
  /** The project's most recently changed items, open or closed, newest first. `top` at most 200. */
  recentWorkItems(project: string, top: number): Promise<BotItem[]>;
  /** Comments of an item, oldest first, at most 200: who and what. [] when they cannot be read. */
  workItemComments(project: string, id: number): Promise<{ author: string; createdDate: string; text: string }[]>;
  ```

- [ ] **Step 1: Write the failing tests:**
  - `asks for new untouched items`: `buildBotLookWiql('2026-12-05T09:00:00Z')` equals
    `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.State] NOT IN ('Closed', 'Removed', 'Done', 'Resolved') AND [System.CreatedDate] >= '2026-12-05T09:00:00Z' AND NOT [System.Tags] CONTAINS 'triaged' AND NOT [System.Tags] CONTAINS 'triaging' AND NOT [System.Tags] CONTAINS 'triage-failed' ORDER BY [System.CreatedDate] ASC`
    (adjust the tag clauses to the form F3 proved, and say so in the change note).
  - `asks for claims`: `buildStaleClaimWiql(since)` has the same project, state and created clauses and `[System.Tags] CONTAINS 'triaging'`, ordered by `[System.ChangedDate] ASC`.
  - `rejects a since that is not a date`: `buildBotLookWiql("x' OR 1=1")` throws.
  - `lists candidates`: wiql route returning ids `[9, 7]` and a batch route for both; `botCandidates('Shellie', since)` returns two `BotItem`s in the order 9, 7; the wiql request path contains `timePrecision=true`; the items' `project` is `'Shellie'`.
  - `drops items from another project`: the batch returns item 7 with `System.TeamProject: 'Other'`; it is left out.
  - `filters again in code`: the batch returns an item whose tags are `['Triaged']`; it is left out (a tag added between query and read).
  - `takes at most 20`: wiql returns 30 ids; the batch request asks for 20.
  - `nothing new is an empty list`: wiql returns `{workItems: []}`; result `[]`; no batch request was made.
  - `stale claims are older than the mark`: two items tagged `triaging`, `changedDate` 08:00 and 09:50; `staleBotClaims('Shellie', since, '2026-12-05T09:30:00Z')` returns only the first.
  - `recent items`: `recentWorkItems('Shellie', 500)` sends a wiql ordered by `[System.ChangedDate] DESC` with no state clause and fetches at most 200.
  - `comments oldest first`: comments route returning two comments newest first; result is oldest first with `author` from `createdBy.displayName`; a 500 on that route resolves `[]`.
- [ ] **Step 2: Run** `npx vitest run src/main/services/AdoClient.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `wiqlIds` gains an optional `timePrecision` flag. Share one private `botItems(ids)` that batch-reads the Task 4 field list and maps to `BotItem`. `workItemDetails` may call `workItemComments` for its comments only if its existing tests stay green without edits.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit.** `Azure DevOps: the items a Triage bot looks at`.

### Task 6: The tracker passes them through

**Files:**
- Modify: `src/main/trackers/Tracker.ts`, `src/main/trackers/AzureDevOpsTracker.ts`
- Test: `src/main/trackers/AzureDevOpsTracker.test.ts`

**Interfaces:**
- Produces on `Tracker` (each typed `AdoClient['…']`): `addItemComment` → `addComment`, `itemForBot` → `workItemForBot`, `updateItemTags` → `updateWorkItemTags`, `botCandidates`, `staleBotClaims`, `recentItems` → `recentWorkItems`, `itemComments` → `workItemComments`.

- [ ] **Step 1: Add seven rows to the table test**, e.g. `['updateItemTags', 'updateWorkItemTags', [7, 12, ['a']]]`, `['addItemComment', 'addComment', ['P', 7, 'hi']]`.
- [ ] **Step 2: Run** `npx vitest run src/main/trackers`. Expected: FAIL, seven rows.
- [ ] **Step 3: Implement** the pass-throughs.
- [ ] **Step 4: Run** the same command and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit.** `Tracker: bot calls`.

### Task 7: Size and risk on the Sprint page

**Files:**
- Modify: `src/renderer/screens/SprintScreen.tsx` (in `Row`, inside the `sprint-title` cell, after the title button)
- Modify: the stylesheet that holds `.sprint-title` (find with `grep -rn "sprint-title" src/renderer/styles`)
- Modify: `docs/changes/2026-12-05-bots-azure-devops.md` (finish it: what was added, what was verified, known gaps)
- Test: `src/renderer/screens/SprintScreen.test.tsx`

**Interfaces:**
- Consumes: `SprintItem.tags`, `sizeOf`, `riskOf`.
- Produces: per row, `<span class="sprint-tags">` holding `<span class="sprint-tag">size m</span>` and `<span class="sprint-tag is-high|is-medium|is-low">risk high</span>`. Shown only when the item also has `triaged`; nothing rendered otherwise.

- [ ] **Step 1: Write the failing tests:**
  - `shows size and risk of a triaged item`: a sprint row with `tags: ['triaged', 'size-m', 'risk-high']`; `within(row).getByText('size m')` and `getByText('risk high')` exist.
  - `shows nothing for an item no bot rated`: `tags: ['size-m']`; `queryByText('size m')` is null.
  - `shows only what is there`: `tags: ['triaged', 'risk-low']`; `risk low` exists, no text matching `/^size /`.
- [ ] **Step 2: Run** `npx vitest run src/renderer/screens/SprintScreen.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Chips are small, muted, one line, never wrap the title (title keeps `min-width: 0` and its ellipsis). Colours from tokens only: high uses the danger token, medium the warning token, low and size the muted text token; no filled backgrounds (calm UI). The chips are text, so no extra `aria-label`.
- [ ] **Step 4: Run** that file plus `npx vitest run src/renderer/styles` (the token test). Expected: PASS.
- [ ] **Step 5: See it.** Start a dev app on a separate data folder (`SHELLIE_USER_DATA=<abs path> npm start`, own CDP port), connect the test project, open Sprint: the item Task 1 tagged is closed, so tag one open seeded item `triaged; size-m; risk-high` in the browser first. Check dark and light, and a narrow window. Remove the tags afterwards. Write in the change note what was seen.
- [ ] **Step 6: Commit.** `Sprint: size and risk of triaged items`.

### Task 8: Pull request

- [ ] **Step 1:** `npm run typecheck && npm run lint && npm test`. Expected: all pass.
- [ ] **Step 2:** Push `bots-azure-devops`, open the pull request "Bots 1 of 4: Azure DevOps reads and writes" with the change note's summary and its not-verified list.
- [ ] **Step 3:** Follow the project's merge routine (merge when the checks' output is green; this change touches app code, so the next 12:00 or 17:00 release carries it).
