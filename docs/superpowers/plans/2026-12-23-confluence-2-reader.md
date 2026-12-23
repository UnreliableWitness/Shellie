# Confluence step 2: sign-in, reader and converter — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Shellie can sign in to a Confluence Cloud site and turn a space, or a page and what is under it, into a `WikiRead`. Nothing uses it in the app until step 3.

**Architecture:** Four small units in `src/main/brain/confluence/`: a store for sign-ins, an HTTP client, a pure converter from storage format to Markdown, and a reader that joins them. `wikiCopy.ts` writes what the reader returns, as it does for Azure DevOps.

**Tech Stack:** TypeScript, zod, `@xmldom/xmldom` 0.9 (new direct dependency, no dependencies of its own), turndown through `src/shared/htmlToMarkdown.ts`, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-23-confluence-wiki-design.md`, sections 3 to 6 and "Checked on a real site".

## Global Constraints

- Only `https://<site>.atlassian.net` is accepted as a site.
- The email and token never reach a log, an error message, telemetry, the brain, or a host other than the site and `api.atlassian.com`.
- All or nothing: any failed listing, folder lookup or restriction check throws. A failed picture is a warning.
- A view-restricted page is left out with everything under it, for every brain; only their number is reported.
- The Azure DevOps refresh does not change: `mirror.test.ts` passes without edits.
- Text has LF; file names are safe on Windows.
- No screen, IPC channel, setting or telemetry event in this step.

## Review Focus

- A title of 255 characters: the file is still written, on Windows too (Task 4).
- Two titles that differ only in capitals or in characters a file name cannot hold: two files, and links go to the right one (Task 4).
- A page that cannot be parsed: title and link are written with a warning, the refresh goes on (Task 3, Task 4).
- Table cells holding `|`, lists or several paragraphs: the table keeps its columns (Task 3).
- A chosen page moved to the trash: the refresh fails and says so, nothing is removed (Task 4).

---

### Task 1: Sign-ins

**Files:**
- Create: `src/main/brain/confluence/SiteStore.ts`, `src/main/brain/confluence/SiteStore.test.ts`

**Interfaces:**
- Produces:

```ts
export function normalizeSiteUrl(input: string): string; // 'https://acme.atlassian.net'
export type ConfluenceSignIn = {
  siteUrl: string; email: string; token: string;
  /** Where the API is reached: the site itself, or the gateway for a token with scopes. */
  apiBase: string;
};
export class SiteStore {
  constructor(file: string, crypto: TokenCrypto);
  load(): Promise<{ recovered: boolean; backup?: string }>;
  /** Without tokens. */
  list(): { siteUrl: string; email: string }[];
  get(siteUrl: string): Promise<ConfluenceSignIn | null>;
  set(s: ConfluenceSignIn): Promise<void>;
  remove(siteUrl: string): Promise<void>;
}
```

- [ ] **Step 1: Failing tests**, with `fakeCrypto` from `src/main/test-helpers/fakeCrypto.ts`:
  - `normalizeSiteUrl` gives `https://acme.atlassian.net` for `acme.atlassian.net`, `https://ACME.atlassian.net/wiki/spaces/X`; throws for `http://acme.atlassian.net`, `https://acme.atlassian.net.evil.com`, `https://atlassian.net`, `https://a.b.atlassian.net`, `https://me@acme.atlassian.net`, `https://acme.atlassian.net:8443`, and empty text.
  - A sign-in survives a second store on the same file; the file's text does not contain the token; `list()` has no `token` key; a second `set` for a site replaces the first; `get` is null when the token cannot be decrypted; `set` throws when `available()` is false.
- [ ] **Step 2:** `npx vitest run src/main/brain/confluence` fails: module not found.
- [ ] **Step 3: Implement**, after the model of `CostServerStore` (`JsonFileStore`, zod schema, `tokenCiphertext` in base64).
- [ ] **Step 4:** The same command passes.
- [ ] **Step 5: Commit** `Confluence: sign-ins kept per site`.

### Task 2: The client

**Files:**
- Create: `src/main/brain/confluence/ConfluenceClient.ts`, `ConfluenceClient.test.ts`, `fakeConfluence.ts` (test helper: a `fetch` answering from a table of spaces, pages, folders, restrictions and attachments, recording its requests)

**Interfaces:**
- Consumes: `ConfluenceSignIn`.
- Produces:

```ts
export type ErrorKind = 'unauthorized' | 'not-found' | 'rate-limited' | 'unreachable' | 'http';
export class ConfluenceError extends Error { readonly kind: ErrorKind; readonly status?: number }
export type ParentType = 'page' | 'folder' | 'whiteboard' | 'database' | 'embed';
export type Space = { id: string; key: string; name: string };
export type Page = { id: string; title: string; parentId: string | null; parentType: ParentType | null; body: string };
export type Container = { id: string; title: string; parentId: string | null; parentType: ParentType | null };
export type Attachment = { id: string; title: string; version: number; downloadLink: string };
export class ConfluenceClient {
  constructor(signIn: ConfluenceSignIn, fetchImpl?: typeof fetch, wait?: (ms: number) => Promise<void>);
  spaces(): Promise<Space[]>;
  pages(spaceId: string): Promise<Page[]>;
  /** The page's status, or null when it cannot be found. */
  pageStatus(id: string): Promise<string | null>;
  container(type: ParentType, id: string): Promise<Container>;
  restricted(type: ParentType, id: string): Promise<boolean>;
  attachments(pageId: string): Promise<Attachment[]>;
  download(a: Attachment): Promise<Buffer>;
}
/** Tries the site, then the gateway; returns what worked. */
export function connectSite(
  input: { siteUrl: string; email: string; token: string }, fetchImpl?: typeof fetch,
): Promise<ConfluenceSignIn>;
```

- [ ] **Step 1: Failing tests:**
  - `pages` follows `_links.next` over three listings, on the site and through the gateway (`next` is `/wiki/api/v2/…`; the gateway request must start with `https://api.atlassian.com/ex/confluence/<cloudId>/wiki/api/v2/`). A `next` naming another host throws and is not requested.
  - `restricted` is true for `VIEW_RESTRICTED`, false for `OPEN` and for an edit-only restriction, and **throws for a state it does not know**.
  - `pageStatus` gives `'trashed'` for a trashed page and null on 404.
  - 401 is `unauthorized`; an HTML answer with status 200 is `unauthorized`; a failed `fetch` is `unreachable`; no error's message contains the token, the email or their base64.
  - 429 with `Retry-After: 2` waits 2000 ms and tries again; no header waits 5000 ms; more than 60 seconds asked, or a fourth 429, is `rate-limited`.
  - `download` follows a 302 to another host **without an `authorization` header**; it refuses a redirect that is not `https:`.
  - `connectSite` gives `apiBase` = the site when that answers; on 401 it reads `/_edge/tenant_info`, tries the gateway and gives its address; when both refuse it throws `unauthorized`. Its test request is `GET /wiki/api/v2/spaces?limit=1`.
- [ ] **Step 2:** `npx vitest run src/main/brain/confluence` fails on the new file only.
- [ ] **Step 3: Implement.** Basic auth, `redirect: 'manual'`, 30 s timeout per request, `limit=250`. The allowed values of `restriction-state` come from Atlassian's v2 API definition; check them there, not from memory.
- [ ] **Step 4:** Passes.
- [ ] **Step 5: Commit** `Confluence: a client for its pages, restrictions and attachments`.

### Task 3: The converter

**Files:**
- Create: `src/main/brain/confluence/convert.ts`, `convert.test.ts`, `fixtures/every-macro.xml`, `fixtures/editor.xml` (the bodies of "Every macro" and "Written in the editor" from the test space, with the account id replaced by `someone`)
- Modify: `package.json`, `package-lock.json` (`npm install @xmldom/xmldom@0.9.12`)

**Interfaces:**
- Produces:

```ts
export type ConvertContext = {
  pageUrl: string;
  /** Where a link to a page goes: a relative path to its copy, or its address in Confluence. */
  linkTo: (title: string, spaceKey: string | null) => string;
  /** The link to an attachment of this page: its copy, or its address when it is not copied. */
  attachment: (filename: string) => string;
};
/** Throws when the markup cannot be parsed. */
export function storageToMarkdown(storage: string, ctx: ConvertContext): string;
/** File names of the attachments a page shows or links. */
export function attachmentsIn(storage: string): string[];
```

- [ ] **Step 1: Failing tests**, one per row of the table in section 6 of the spec, with these exact results:
  - code: `` ```typescript\nconst a = 1 < 2 && "x";\n\n// ]] keeps\nexport default a;\n``` ``; code that itself holds ``` gets a longer fence.
  - info: `> **Info:** This is info.`; the same for Note, Tip, Warning; a panel with a title: `> **Custom:** A panel with a [link](https://example.com/?a=1&b=2).`; without one: `> **Panel:** …`.
  - expand: `**More**` and then `Hidden text.`; tasks: `- [ ] Write tests` and `- [x] Draw plan`; status: `IN PROGRESS`; mention: `a person`; date: `2026-12-23`; emoticon: its `ac:emoji-fallback`.
  - layout: `Left column.` before `Right column.`; `toc` and `children`: nothing.
  - jira: `[Confluence macro "jira" is not copied: open the page](<pageUrl>)`; excerpt: its text and the same kind of line.
  - picture: `![Shellie](…)` through `attachment`; a picture by URL keeps its URL; a link to an attachment uses its text; a page link uses `linkTo` and its text, or the title when it has no text.
  - decision list: `- we decided`, once (the fallback, not the `adf-node` as well).
  - a cell with `8080 | tcp` gives `8080 \| tcp`; a cell with a list or two paragraphs stays on one row; a merged cell keeps the column count.
  - `&eacute;&nbsp;&mdash;` gives `é`, a space and `—`; unclosed markup throws; an empty body gives `''`.
  - Both fixtures convert with no `ac:` or `ri:` left in the result.
- [ ] **Step 2:** `npx vitest run src/main/brain/confluence/convert.test.ts` fails.
- [ ] **Step 3: Implement.** Wrap the body in a root that declares `ac` and `ri`; parse with `DOMParser` as `application/xhtml+xml`, throwing from `onError` for `error` and `fatalError`; rewrite the tree to plain HTML; serialize; `htmlToMarkdown`. Cell clean-up happens on the tree, so `htmlToMarkdown` stays as it is for mails.
- [ ] **Step 4:** Passes, and so does `npx vitest run src/shared/htmlToMarkdown.test.ts`.
- [ ] **Step 5: Commit** `Confluence: its pages as Markdown`.

### Task 4: The reader

**Files:**
- Create: `src/main/brain/confluence/read.ts`, `read.test.ts`
- Modify: `src/main/brain/wikiCopy.ts` (export `safeSegment`; `WikiPage.title?: string`, used for the front matter when given; `WikiRead.leftOut?: number`, passed on in the result), `src/shared/brain.ts` (`leftOut?: number` in a successful `RefreshResult`), `src/main/brain/wikiCopy.test.ts`

**Interfaces:**
- Consumes: `ConfluenceClient`, `storageToMarkdown`, `attachmentsIn`, `relativePicture`, `VIEWABLE`.
- Produces:

```ts
export type ConfluenceChoice = {
  kind: 'confluence'; siteUrl: string; spaceId: string; spaceKey: string; spaceName: string;
  rootPageId: string | null; rootTitle: string | null;
};
/** Many copied pages can no longer be seen: the person decides. */
export class PagesLostError extends Error { readonly lost: number }
export function readConfluence(opts: {
  client: ConfluenceClient; choice: ConfluenceChoice;
  /** `sources/wiki` of the brain, for the ids of the pages copied last time. */
  copyDir: string;
  /** `<brain>/.mirror/confluence`: downloaded pictures as `<attachment id>-v<version>`. */
  pictureCache: string;
  /** The person said the lost pages may go. */
  acceptLost?: boolean;
}): Promise<WikiRead>;
```

- [ ] **Step 1: Failing tests**, on `fakeConfluence`:
  - Whole space: `Handbook.md`, `Handbook/Architecture.md`, and `Handbook/Guides/In a folder.md` for a page in a folder. One page as root: that page at the top, its children in a folder with its name, nothing else.
  - `sourceUrl` is `https://acme.atlassian.net/wiki/spaces/<key>/pages/<id>`, also through the gateway.
  - Names: `Release: 1/2?` and `Release_ 1_2_` under one parent both get ` (<id>)` added; so do `API` and `api`; a title of 255 letters is cut to 80 characters plus ` (<id>)`; `CON` gets the id too; `title` stays the full title. A page's folder carries the same name as its file.
  - Links: to a copied page `linkTo` gives the relative path, wrapped in `<…>` when it has spaces; to a listed page outside the choice its `sourceUrl`; to another space `https://acme.atlassian.net/wiki/display/<KEY>/<title>`.
  - Restricted: the page and everything under it are absent and counted; a restricted folder does the same; a restricted parent **above** the chosen page throws, naming the reason; a page whose parent is not listed and answers 404 is left out and counted; a failed check throws.
  - Gone: a page copied before and now trashed, or moved out of the choice, is simply absent. With 60 copied, 13 not found throws `PagesLostError` with `lost: 13`; 10 not found does not; with 100 copied, 15 not found does not; `acceptLost` lets it pass.
  - An empty listing while the copy has pages throws; the chosen page trashed or not found throws `The chosen page is no longer in Confluence`.
  - Pictures: `image.png` on two pages gives `<page id>-image.png` for each; a second read downloads nothing; a new version downloads once and the old file is removed from the cache; a failed download gives one warning and the page stays; an `.svg` goes to `unviewable`; `picture` never throws.
  - A page that cannot be parsed becomes `[Open this page in Confluence](<sourceUrl>)` with the warning `<title> could not be read and is only linked`.
  - Nothing is written outside `pictureCache`.
  - In `wikiCopy.test.ts`: `title` reaches the front matter, `leftOut: 5` reaches the result, and without either the result is as before.
- [ ] **Step 2:** `npx vitest run src/main/brain/confluence src/main/brain/wikiCopy.test.ts` fails on the new tests only.
- [ ] **Step 3: Implement.** Order: list, choose, look up parents, check restrictions (8 at a time), check what is gone, name, convert, pictures (3 at a time). "Lost" means `pageStatus` is null; the limit is more than 10 **and** more than a fifth of the copied pages. Ids come from `/pages/(\d+)` in each copy's `source_url`.
- [ ] **Step 4:** `npx vitest run src/main/brain/confluence src/main/brain/wikiCopy.test.ts src/main/brain/mirror.test.ts` passes; `mirror.test.ts` has no edits.
- [ ] **Step 5: Commit** `Confluence: reading a space into the brain's copy`.

### Task 5: Prove it on the real site

**Files:**
- Create: `src/main/brain/confluence/realSite.test.ts` (skipped unless `CONFLUENCE_SITE`, `CONFLUENCE_EMAIL` and `CONFLUENCE_TOKEN` are set, like the other `real*.test.ts` files), `tools/confluence/README.md`, `docs/changes/2026-12-23-confluence-reader.md`
- Keep: `tools/confluence/seed-test-space.mjs`

- [ ] **Step 1: Write the test:** `connectSite`, find `SHELLIETEST`, `readConfluence` and `writeWikiCopy` into a scaffolded brain. Expect: no file contains `Only for me.` or `Inherits the restriction.`; `leftOut: 2`; the picture's bytes equal `assets/bots/angler.png`; every relative link in the copy points at a file that exists; no `ac:` in any page; a second run changes nothing.
- [ ] **Step 2: Run it** with the token read from the Keychain into the environment of that one command, never printed. Read the produced Markdown yourself.
- [ ] **Step 3:** If the owner gave a token with scopes, run it with that one too: it must connect through the gateway. If not, the change note says the scopes are unproven.
- [ ] **Step 4: Write the README** (how to seed and run) and the change note (what was built, what was measured, what is unproven, and that no user sees anything yet).
- [ ] **Step 5: Full checks**, at the same time: `npm test`, `npm run typecheck`, `npm run lint`. Expected: all pass.
- [ ] **Step 6: Commit** `Confluence reader: proven on a real site, change note`.
