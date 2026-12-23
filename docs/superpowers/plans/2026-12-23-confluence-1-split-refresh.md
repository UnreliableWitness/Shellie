# Confluence step 1: split the wiki refresh — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Separate reading a wiki from writing its copy into the brain, so a Confluence reader can be added beside the Azure DevOps one.

**Architecture:** `mirror.ts` keeps everything that knows Azure DevOps and git remotes, and returns a `WikiRead`. A new `wikiCopy.ts` takes a `WikiRead` and does the rest: files, pictures, removals, warnings, commit. `refreshMirror` keeps its signature and becomes "read, then write".

**Tech Stack:** TypeScript, Node fs, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-23-confluence-wiki-design.md`, section 1 and "Order" step 1.

Steps 2 (sign-in, reader, converter) and 3 (choice, screens, shared brains) get their own plans. Step 2's plan waits for a real Confluence site, because the spec's "Not yet proven" facts decide its details.

## Global Constraints

- No change in behaviour: the tests now in `src/main/brain/mirror.test.ts` pass without edits. New tests may be added.
- `refreshMirror`, `sparsePatterns`, `toLf`, `decodeName` and `MirrorAuth` stay exported from `mirror.ts` with the same signatures; no caller changes.
- Warning texts, their order, the commit message `Brain: refresh wiki mirror (+a ~c -r)` and the counts stay the same.
- Nothing about Confluence is added in this step: no `kind`, no setting, no screen.
- Windows: paths are built with `path.join` from segments, text is written with LF.

## Review Focus

- A page holding a credential: copied, with the warning naming the page and line (Task 1).
- A page linking a picture that is not in the wiki: the page is copied, with one warning (Task 1).
- Several warnings in one refresh: same texts, same order as before (Task 1).
- A read that fails on an existing copy: nothing in `sources/wiki/` is touched and nothing is committed (Task 1).
- A picture replaced under the same name: the copy is updated and counted (Task 1).

---

### Task 1: Reader and writer

**Files:**
- Create: `src/main/brain/wikiCopy.ts`, `src/main/brain/wikiCopy.test.ts`
- Modify: `src/main/brain/mirror.ts`
- Test: `src/main/brain/mirror.test.ts` (additions only)

**Interfaces:**
- Produces, in `wikiCopy.ts`:

```ts
/** One page as a reader gives it. */
export type WikiPage = {
  /** Folder names and the file name (ending in .md) as people read them; the writer makes them safe. */
  path: string[];
  /** What a warning calls the page when its path cannot be used. */
  label: string;
  sourceUrl: string;
  /** Final Markdown with LF; picture links already point at `.attachments/`, relative to the page. */
  text: string;
};

export type WikiRead = {
  pages: WikiPage[];
  /** File names of the pictures the pages link. */
  wanted: Set<string>;
  /** File names of linked attachments the agent cannot view. */
  unviewable: Set<string>;
  /** A wanted picture's bytes; null when the wiki does not have it. */
  picture: (name: string) => Promise<Buffer | null>;
  warnings: string[];
};

export async function writeWikiCopy(
  git: GitClient, brainDir: string, read: WikiRead, now: () => Date,
): Promise<Extract<RefreshResult, { ok: true }>>;
```

- Also exported from `wikiCopy.ts` for readers: `ATTACHMENTS`, `segments`, `walk`, `relativePicture(name: string, depth: number): string` (today's link-building inside `relinkAttachments`).
- In `mirror.ts`, not exported: `readAzureWiki(git, brainDir, wiki, rootGitItemPath, auth, pageUrl): Promise<WikiRead>`.

- [ ] **Step 1: Pin today's behaviour.** Add to `mirror.test.ts`, using its existing `put`, `auth` and `pageUrl` helpers:
  - `'warns about a credential in a page and still copies it'`: a page whose third line holds a value `findSecrets` recognises (take one from `secrets.test.ts`); expect the file to exist and `warnings` to equal ``[`Second brain/Keys.md looks like it holds a ${kind} (line 3)`]``.
  - `'warns once for linked pictures the wiki does not have'`: two pages each link a different missing `.png`; expect `warnings` to contain `'2 linked attachments not found in the wiki'` and both pages to exist.
  - `'gives its warnings in a fixed order'`: one page with an unviewable `.emf` link, a credential and a missing `.png`; expect the full `warnings` array: formats, credential, missing.
  - `'leaves the copy alone when reading fails'`: refresh, then refresh with `version: 'nope'`; expect `ok: false`, the same file list and contents, and the same `count()`.
  - `'updates a picture replaced under the same name'`: refresh, commit other bytes for the same `.png`, refresh; expect `{ added: 0, changed: 0, removed: 0, attachments: 1 }` and the new bytes in the copy.

- [ ] **Step 2: Run them against today's code.**
Run: `npx vitest run src/main/brain/mirror.test.ts`
Expected: PASS, all of them. A failure means the test misreads today's behaviour: correct the test, not the code.

- [ ] **Step 3: Commit** as `Wiki refresh: tests for its warnings, a failed read and a replaced picture`.

- [ ] **Step 4: Write the failing writer tests** in `wikiCopy.test.ts`, on a brain from `scaffoldBrain`, with no wiki repository:
  - `'writes pages from any reader'`: pages `['Guide.md']` and `['Guide', 'What: now?.md']`; expect `sources/wiki/Guide.md` and `sources/wiki/Guide/What_ now_.md`, the front matter title `What: now?`, the given `source_url`, `{ added: 2, pages: 2 }`, and one commit `Brain: refresh wiki mirror (+2 ~0 -0)`.
  - `'removes pages the reader no longer gives'`: write two, then one; expect `removed: 1` and the empty folder gone.
  - `'copies the pictures the reader has and warns about the others'`: `wanted` of `a.png` and `b.png`, `picture` answering bytes for `a.png` and null for `b.png`; expect `.attachments/a.png`, `attachments: 1` and `'1 linked attachment not found in the wiki'`.
  - `'refuses a picture name that leaves the folder'`: `wanted` of `../x.png`; expect no file outside `.attachments/` and the same warning.
  - `'puts the reader\'s warnings first'`: `warnings: ['from the reader']` plus a missing picture; expect that order.

- [ ] **Step 5: Run to see them fail.**
Run: `npx vitest run src/main/brain/wikiCopy.test.ts`
Expected: FAIL, `wikiCopy` cannot be resolved.

- [ ] **Step 6: Split the code.** Move, do not rewrite.
  - To `wikiCopy.ts`: `WIKI_DIR`, `ATTACHMENTS`, `segments`, `walk`, `safeSegment`, `formatOf`, `recordDrops`, `linkPath`, `pruneEmptyDirs`, the writing half of `syncAttachments` (bytes now from `read.picture`), and `refreshMirror` from reading `existing` to its result, without the reading of pages.
  - Staying in `mirror.ts`: git and sparse checkout, the attachment link pattern, `attachmentsOf`, relinking (depth is `path.length - 1`), the "formats the agent cannot view" and "could not be fetched" warnings, and the check that a picture's path stays inside the checkout's attachments folder (outside: null).
  - `refreshMirror` keeps the `try`/`catch` that turns any error into `{ ok: false, message }`. `writeWikiCopy` throws.

- [ ] **Step 7: Run everything.**
Run: `npx vitest run src/main/brain && npm run typecheck && npm run lint`
Expected: PASS. `git diff main -- src/main/brain/mirror.test.ts` shows additions only.

- [ ] **Step 8: Commit** as `Wiki refresh: reading the wiki and writing the copy are two parts`.

### Task 2: Prove it on a real wiki, and the change note

**Files:**
- Create: `docs/changes/2026-12-23-wiki-refresh-split.md`

**Interfaces:**
- Consumes: `refreshMirror`, unchanged signature.

- [ ] **Step 1: Compare before and after on the Azure DevOps test project's wiki.** In a scratch folder outside the repository, one temporary Vitest file runs `refreshMirror` with `rootPath: '/'` and a fixed `now`, once from this branch and once from a detached worktree of `origin/main`, each into its own scaffolded brain. Refresh twice per version. The token is read from the Keychain (account `shellie`, service `shellie-ado-unreliablewitness`) inside the script and never printed.
Expected: `diff -r` of the two `sources/` folders and of `brain/pictures-dropped.json` is empty; both results are equal; the second refresh reports 0 added, changed and removed. Remove the temporary file and worktree.

- [ ] **Step 2: Write the change note:** the spec it follows, the two parts and what each knows, what was compared and with how many pages, and that no user sees a difference.

- [ ] **Step 3: Full checks.**
Run: `npm test && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 4: Commit** as `Wiki refresh split: change note`.
