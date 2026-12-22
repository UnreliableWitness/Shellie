# Brain redesign, step 1b, part two: which repository a page is about — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pages say which of the project's repositories they are about (`livesInRepository`): agents note it when they write a page, and one pass a person starts notes it on the pages a brain already has. Home draws the lines (part one does that already) and says why each is there.

**Architecture:** Skills v21 tell the page-writing skills to note the relation when the source shows it, and add a `link` skill that answers with JSON and has no tools. A new job kind `link` runs one batch of pages per job on Haiku; Shellie builds its input (repositories and page texts), checks the answer, writes only front matter and `brain/page-links.json`, one commit per batch. Home gets the "Connect your pages to the parts" card, a waiting row for the pages Shellie was unsure about, and the reason (and Remove) on each part line in the panel.

**Tech Stack:** Electron, React, TypeScript, Zod, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-21-brain-redesign-design.md`, section "Which repository a page is about" (binding), with "Constraints" and "Checking it". Mockup: `design/mockups/brain-redesign/DayOne.dc.html` (the card's three states and the panel's "why" line).

**Owner's ruling, 2026-12-22:** "generate a sample brain and keep going": the real run before release is done on a generated sample brain (about 40 pages, 6 repositories), not on one of the owner's brains, and its links are read by Claude, who reports them.

## Global Constraints

- The relation is `livesInRepository` in a page's front matter: a YAML list of repository page paths in the form `browse.ts` `repositoryTargets`/`relationTarget` already reads. Shellie only adds to it; it never removes a value a person or an agent wrote, except through Remove, Undo or a "No" a person gave.
- Left out of the pass: repository pages, the project page, `digest` and `glossary` pages, pages that already have the relation, page–repository pairs a person removed or said no to, pages an earlier pass already answered.
- The `link` job: Haiku on Claude Code whatever the brain's model; OpenCode keeps the brain's OpenCode model. No tools at all (Claude Code) and every OpenCode permission denied: it reads nothing from disk and writes nothing. Its input goes over stdin, never on the command line.
- Answer form: `{"links":[{"page","repository","reason","quote"}],"unsure":[{"page","repository","reason"}]}`. Shellie keeps a link only when the page was in the batch, the repository is a repository page of this brain, the quote (whitespace collapsed, case ignored, at least 12 characters) is in the page's text, and no secret is in the answer (`findSecrets` on the whole answer first, as the relate pass does). Reason and quote plain one-line text, at most 200 characters (`MAX_REASON`).
- `brain/page-links.json` is written by Shellie only: denied to agents in `.claude/settings.json` and `opencode.json`, mentioned in `SCHEMA.md` as Shellie's. It holds reasons, removals, the unsure questions and the passes; the links themselves are on the pages. On a shared brain it merges like Shellie's other JSON records (`share/jsonMerge.ts`); an older app that takes the server's side loses only reasons.
- `last_updated` is not changed by Shellie writing the relation.
- One commit per batch, subject from `jobSubject` for the job. Undo, Remove and answers make one commit each, with subjects `parseJobSubject` does not read as a job.
- The offer returns when a repository page was added since the last pass, or at least 10 pages are not answered yet. First time: at least one repository page and one page to ask about.
- Cost shown before starting: tokens worked out from the real length of the pages, "about", and euros at Haiku's price from Shellie's price table.
- A member of a shared brain may start it; it runs on their computer, under their limit (no keeper check).
- `TEMPLATES_VERSION` becomes 21.
- Words from the mockup: "Connect your pages to the parts", "Connect them", "Not now", "Connecting your pages", "You can go on working. The lines appear as Shellie reads.", "Stop", "Your pages are connected", "pages belong with one or more parts", "are about something else, such as people or agreements", "Shellie was unsure about.", "Look at them", "New pages get this by themselves from now on. Click a part to see its pages, and why.", "Undo". A link without a reason: "Noted when this page was written".
- Telemetry: event `brain.links` with `action` one of `offered`, `started`, `batch`, `stopped`, `undone`, `removed`, `answered`, and counts only; `docs/telemetry.md` in step.
- Colours are tokens; no new code runs in the page beyond React; 960 × 600 works; state is never colour alone.

## Review Focus

- A page whose front matter has `livesInRepository` as one string, or a broken YAML block: the writer keeps what is there (a string becomes a list with it) or leaves the page alone and counts it as not answered; never rewrites the page body.
- The agent names a page outside its batch, a repository that is not one, the project page, or a quote that is not on the page: that entry is dropped, the rest of the answer kept.
- Stop during the second of three batches: the first batch's links stay, the queued batches go, the card says how far it got, Undo still takes back what was written.
- A person edits a page by hand between the pass and Undo: Undo takes out only the values the pass added and leaves the rest of the page as the person left it.
- A shared brain where the colleague's older Shellie rewrites `page-links.json`: links on the pages stay; the panel says "Noted when this page was written".

---

### Task 1: The record and the front matter writer

**Files:** create `src/shared/pageLinks.ts`, `src/main/brain/links/record.ts`, `src/main/brain/links/frontMatter.ts` with tests; register the file in `src/main/brain/share/jsonMerge.ts` (and wherever Shellie's other records are listed as Shellie-only, e.g. `brainOpencodePermission`, `.claude/settings.json` deny rules in `templates.ts` — the template text itself changes in Task 2, the permission lists here).

**Interfaces (produces):**
- `PAGE_LINKS_FILE = 'brain/page-links.json'`.
- `PageLinksFileSchema` / `PageLinksFile`: `{ reasons: Record<page, Record<repo, { reason: string; quote: string | null; at: string; pass: string | null }>>; removed: Record<page, string[]>; answered: string[]; unsure: { page: string; repository: string; reason: string }[]; passes: { id: string; at: string; repositories: string[]; pages: string[]; linked: { page: string; repository: string }[]; ended: 'running' | 'done' | 'stopped' | 'failed'; undone: boolean }[] }`; every key optional on read, defaults empty; unknown keys kept (`passthrough`) so a newer app's fields survive.
- `readPageLinks(dir): Promise<PageLinksFile>` (missing or unreadable file: empty record, never a throw), `writePageLinks(dir, f)` (stable key order, trailing newline).
- `addRepositories(text: string, repos: string[]): string | null` and `removeRepository(text: string, repo: string): string | null` on a page's whole text: change only the `livesInRepository` line(s) of the front matter, keep every other byte; null when the page has no readable front matter. One value written as a flow list `[wiki/shellie-repo-a.md, …]` in the form `relationTarget` reads.
- `mergePageLinks(ours, theirs, base)` for `jsonMerge` (union of reasons, removed, answered; unsure minus the ones answered on either side; passes by id).

- [ ] Tests: add to a page without the key, with a list, with one string; never a duplicate; remove the last value drops the key; a page without front matter gives null; the body and other keys byte for byte the same; `last_updated` untouched. Record: missing file is empty; a file with an unknown key keeps it on write; merge cases above.
- [ ] Fail, implement, pass, commit.

### Task 2: Skills v21

**Files:** `src/main/brain/templates.ts` (+ `templates.test.ts`), the lessons input where Shellie writes a finished task's source (find where `lessons` jobs get their source and add the task's repositories), `src/shared/brain.ts` (`'link'` in `BRAIN_JOB_KINDS` with its doc comment).

- [ ] `SCHEMA.md` gets a section "Which repository a page is about": add `livesInRepository: [<repository page path>]` when the source shows the page is about that repository (it names it, its code, its service, its folder); never as a guess; keep values already there; never remove one. Name each one added in the closing lines with a one-sentence reason. `brain/page-links.json` is Shellie's: never touch it.
- [ ] `capture`, `sync`, `lessons`, `settle` point to that section in the step where they write front matter. `lessons`: the source names the task's repositories (by repository page path when the brain has one for it); use those.
- [ ] A `link` skill: the input is a JSON object `{repositories:[{page,name,line,role}], pages:[{page,title,text}]}`; answer only with the JSON object of the Global Constraints, in one ```json block; a link only when the page's own words show it, with a quote copied from the page; unsure when it may be but the page does not say; nothing for a page about something else. Never read, write or run anything. The OpenCode command for `link` gets the read-only line `ask` and `relate` get.
- [ ] `TEMPLATES_VERSION = 21`. Tests: each of the four skills mentions `livesInRepository`; the link skill and its OpenCode command exist; `page-links.json` is denied in both permission sets; version 21.
- [ ] Fail, implement, pass, commit.

### Task 3: The link job and its hooks

**Files:** create `src/main/brain/links/linkHooks.ts`, `src/main/brain/links/candidates.ts` with tests; modify `src/main/brain/jobs.ts` (prompt for `link`, a `link` job without rights never runs, as `relate`), `src/main.ts` (wire like `relateHooks`: `promptFor`, `rights`, `commit`, `discard`, `unattended`, `afterJob`), `src/main/brain/brainHandlers.ts` + test (IPC), `src/shared/pageLinks.ts` (view types), `docs/telemetry.md`, the job's words wherever every job kind is named (Activity, `jobReason`, run log; let the type checker find them).

**Interfaces (produces):**
- `linkCandidates(dir, record): Promise<{ page: string; title: string; chars: number }[]>` per the left-out list in Global Constraints.
- `linkBatches(pages, { maxChars: 24_000, maxPages: 12 }): string[][]`, page text cut at 6,000 characters each.
- `linkEstimate(pages, batches): { tokens: number }` = 6,000 per batch + characters ÷ 3.5 + 150 per page (from the measured 13,566 for 8 short pages; recheck against the sample-brain run and adjust in the change note).
- IPC: `brain:links:view(id) → PageLinksView` with `{ offer: { pages: number; repositories: number; tokens: number; euros: number | null } | null; running: { done: number; total: number } | null; last: { id: string; linked: number; other: number; unsure: number; ended: string; canUndo: boolean } | null; unsure: { page: string; title: string; repository: string; repositoryTitle: string; reason: string }[]; reasons: Record<page, Record<repo, string>> }`; `brain:links:start(id)`; `brain:links:stop(id)`; `brain:links:undo(id, passId)`; `brain:links:remove(id, page, repository)`; `brain:links:answer(id, page, repository, yes: boolean)`. A `brain:changed` broadcast after each.
- Start: refuses when a pass is pending or there is nothing to ask; writes the pass (`ended: 'running'`) and enqueues one `link` job per batch, its input `{"pass": id, "pages": [...]}`.
- `promptFor`: builds `/link <json>` with the repositories (page, name, summary line, role) and the batch's page texts (front matter left out); snapshots the brain as `relateHooks` does. Rights: `claudeTools: ''` (check with the real CLI that `--tools ""` gives none; if the CLI refuses it, use the narrowest flag that does and note it), `claudeFlags: []`, `claudeModel: 'haiku'`, `opencodePermission` denying read, edit, bash, webfetch, task and external directories.
- `commit`: a run that changed a file is put back and refused (as relate); secrets refused; the JSON checked per Global Constraints; pages written with `addRepositories`; the record gets reasons, answered pages (every page of the batch), unsure, and the pass's `linked`; one commit. The last batch sets `ended: 'done'`. A stopped or failed batch sets `stopped`/`failed` and the pass's queued jobs are removed.
- Undo: for each `linked` pair of the pass, `removeRepository` and drop its reason; `undone: true`; one commit `Brain links taken back`. Remove: one pair, adds to `removed`. Answer yes: `addRepositories`, reason "You said so", out of `unsure`; no: into `removed`, out of `unsure`.

- [ ] Tests (hooks with a temp git brain and a fake runner, as `relate.test.ts`): candidates leave out each excluded kind; batches by size; a good answer writes front matter and the record in one commit; each dropped entry of Review Focus line 2; a secret refuses the batch; Stop mid-pass (Review Focus 3); Undo after a hand edit (Review Focus 4); remove and answer; the offer rules (first time, a repository added, 10 unanswered); a member of a shared brain can start.
- [ ] Fail, implement, pass, typecheck, commit.

### Task 4: Home: the card, the questions, the reasons

**Files:** create `src/renderer/components/brain/home/ConnectCard.tsx`, `LinkQuestions.tsx`, `usePageLinks.ts` with tests; modify `HomeSide.tsx`, `HomePanel.tsx`, `homeWaiting.ts`, `BrainHome.tsx` (+ tests), `brain.css`.

- [ ] `ConnectCard` in the side column above What changed, the three states of `DayOne.dc.html`: offer (pages and parts counted, "About N tokens", the share of today's limit, a `HelpTip` saying what the figure counts, "Connect them", "Not now"); running ("Connecting your pages", done of total, "Stop"); done (the three counts, "Look at them" when unsure > 0, the closing sentence, "Undo"). "Not now" hides the offer on this computer until the offer's page count grows by 10 or a repository is added (kept per brain in the renderer's local storage). Done shows until the person closes it.
- [ ] `homeWaiting` gets a row `links`: "Shellie was unsure about N pages", detail "Say which part they belong with", questions N; its action opens `LinkQuestions` in Home's side column: per page its title, the part, the reason, "Yes, it is" and "No".
- [ ] `HomePanel`: a part under "Goes with" on a star's panel, and a star on a part's panel, shows its reason under the title (or "Noted when this page was written"), and a small "Remove" that calls `brain:links:remove`. Only for `livesInRepository` lines, not for text links.
- [ ] Tests: each card state and its buttons; Not now and its return; the waiting row and its answers; the reason and Remove in the panel; a failed IPC call shows one line with Try again, never a crash.
- [ ] Fail, implement, pass, commit.

### Task 5 (controller): the sample brain, the real run, the note

- [ ] A script in the scratchpad writes a sample brain (a made-up webshop "Harbor Goods": 6 repositories with roles and relations, about 40 pages of meetings, decisions, components, scopes, subjects and lessons, some clearly about one repository, some about two, some about none, two ambiguous).
- [ ] A dev app on its own data folder and CDP port, real Claude Code: Connect them; read every link and every unsure question and judge them; note tokens and time against the estimate; Undo; Connect again; Remove one; answer one.
- [ ] A walk at 960 × 600 and full screen, light and dark, with screenshots beside `DayOne.dc.html`.
- [ ] `docs/changes/2026-12-22-brain-redesign-step-1b-links.md`: what was built, the run's figures and the links read, rulings, gaps.
