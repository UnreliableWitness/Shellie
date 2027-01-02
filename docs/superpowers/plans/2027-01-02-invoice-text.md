# What was done, in words a customer can read: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (the owner's choice for this line of work) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every finished task has one or two sentences a customer can read, checked by a person, and they are in Export work items.

**Architecture:** the text lives on the task (`Task.invoice`), so it survives leaving the page, a restart and Finish. A service in main (`InvoiceTexts`) owns the draft and every change; the Finish page and the finished task's page are two views of it. The draft is one run of `taskWriter`'s `unattended` in an empty folder, from material that is gathered first.

**Tech Stack:** Electron, React, TypeScript, Vitest.

**Spec:** `docs/superpowers/specs/2027-01-02-invoice-text-design.md`

## Global Constraints

- At most 400 characters, no line breaks. Names no files, branches, people, tools, item numbers, hours or cost.
- Finish never waits for the draft, except at most 5 s until its material is gathered.
- What a person typed is never replaced without asking.
- The text leaves the computer only in the export. Telemetry never has it.
- Languages offered: English, Dutch, French, German, or a typed one (letters, spaces and hyphens, at most 40).
- On screen: "For the invoice", "Write again", "Write it", "Looks right", "No text".
- Each release: own pull request, change note in `docs/changes/`, wiki and `docs/telemetry.md` in the same pull request.

## Review Focus

- Finish pressed in the first moment, before the material is gathered: the folder goes, the text still comes or the page says why not. (Task 3)
- Two answers for one task (Write again, another language, Reopen during a run): only the last one asked for lands. (Task 3)
- A reply that is not a text: a fence, quotes, a heading, an explanation, an empty one, 2000 characters. (Task 1)
- A brain's project page that is missing, cannot be read, or is changed by a colleague at the same moment. (Task 4)
- A task without project, without repository, with a dropped repository, or with a folder that is gone. (Tasks 2 and 3)

---

# Release 1: the text

### Task 1: The words

**Files:** Create `src/shared/invoiceText.ts`, `src/main/invoice/prompt.ts`, tests beside both, `src/main/invoice/realText.test.ts` (runs only with `SHELLIE_REAL_INVOICE=1`).

**Produces:**
- `INVOICE_TEXT_MAX = 400`; `InvoiceTextSchema` = `{ text: string; read: boolean; typed: boolean; none?: true; basis: string; language: string; failed?: string }`, `type InvoiceText`.
- `INVOICE_LANGUAGES = ['English','Dutch','French','German']`; `languageName(raw: string): string | null` (trimmed, capital first, null when it does not fit).
- `invoicePrompt(m: InvoiceMaterial, language: string): string`; `InvoiceMaterial = { heading: string; brief: string | null; turns: readonly Turn[]; changes: { repo: string; log: string; stat: string; diff: string }[]; report: string | null }`.
- `readInvoiceText(reply: string): string | null`.

- [ ] Tests for `readInvoiceText`: a plain reply; fence, quotes, `**`, heading and "Text:" label taken off; line breaks become one space; 2000 characters are clipped at a word within 400; empty or only a label is null.
- [ ] Tests for `invoicePrompt`: has the language, every repository by name, the report, `(none)` for what is missing, stays within `PR_PROMPT_MAX` with a 200 000 character diff, and the last turns survive a long conversation.
- [ ] Implement; run; commit.
- [ ] `realText.test.ts`: seven made-up tasks (feature, fix, version update, only looked into, stopped halfway, security fix, talk that claims more than was done) in English and Dutch, run four at a time with `prSummaryFlags('sonnet')`; prints every text; asserts length, no forbidden words (file names, names of people in the material, the made-up secret, "AI", "agent", branch). Read all fourteen by eye against the spec and change the instructions until none is untrue or internal. Keep the last run's texts in the change note.

### Task 2: The run, and whose cost it is

**Files:** Modify `src/main/prDraft/taskWriter.ts`, `src/shared/types.ts` (`Task.draftSessions?: string[]`, `Task.invoice?: InvoiceText`), `src/main/ledger/attribute.ts`, the handler of a session's billable mark, `src/main/ipc/handlers.ts`; tests beside.

**Produces:** `taskWriter.invoiceMaterial(taskId): Promise<{ material: InvoiceMaterial; basis: string } | null>` (null: nothing to write from) and `taskWriter.writeInvoice(taskId, material, language, signal): Promise<{ text: string } | { error: string }>`; dep `ran(taskId, tool, sessionId): Promise<void>`.

- [ ] Tests, material: every repository that was not dropped, its kept commit titles when the folder is gone, no turns but the build's last report for a task with `botBuild`, secrets masked in prompt and answer, `basis` changes with a new commit or turn and not with `.shellie/task.md`.
- [ ] Tests, run: `cwd` is an empty folder outside every worktree, removed afterwards, also when it fails.
- [ ] Tests, cost: an OpenCode record with a session of `draftSessions` is the task's wherever it ran; a draft's session is marked not billable when every other session of the task is, and follows when that changes; with no other session it is billable.
- [ ] Implement; the work item draft and the pull request draft note their session the same way. Commit.

### Task 3: The text of a task

**Files:** Create `src/main/invoice/InvoiceTexts.ts` and test; modify `src/shared/ipc.ts`, `src/main/ipc/handlers.ts`, `FinishOptions`, `docs/telemetry.md`.

**Produces:**
- `InvoiceView = { asked: boolean; text: string; state: 'writing'|'drafted'|'typed'|'none'|'empty'|'failed'; read: boolean; why: string | null; language: string; notRead: string[] }` (`notRead`: agents whose conversation Shellie cannot read; `asked` false for a task of no project).
- Channels `invoice:get`, `invoice:open` (Finish page opened: drafts when needed), `invoice:write`, `invoice:type(taskId, text)`, `invoice:read`, `invoice:none`, `invoice:language(taskId, language)`; event `invoice:changed { taskId, view }`.
- `FinishOptions.invoiceText?: string`: what the page showed; absent while the draft is still being written.
- `gathered(taskId): Promise<void>` (at most 5 s), `finished(taskId, shown?: string)`, `forget(taskId)`.

- [ ] Tests: `open` drafts once, not again when nothing changed, again when `basis` changed and nothing was typed, never over what was typed, never with the setting off (`open`; `write` still does); `write` over typed text needs `{ replace: true }`, else it is refused; a second run stops the first and only the last lands; another language writes again unless typed; a failure keeps the earlier text.
- [ ] Tests: `finished` with a text → `read: true`; with `''` → `none`; without → the run goes on, lands with `read: false`; `read`, `type` and `none` on a finished task; Reopen keeps the text with `read: false`; Discard stops the run; a restart leaves no state "writing".
- [ ] Handler tests, real git: Finish in one repository, several and none, with the draft still running, removes the folder at once and the text lands; Finish waits for the material only.
- [ ] Implement. Telemetry `invoice.text` with `action` (`drafted|failed|typed|kept|none|read`), `agent`, and ms. Commit.

### Task 4: The language

**Files:** `src/shared/projectPages.ts` (`ProjectFacts.invoiceLanguage?: string`), `src/main/brain/project/accept.ts`, `src/shared/types.ts` (`Connection.invoiceLanguage`, `ConnectionPatch`), `src/main/services/ConnectionStore.ts`, `src/main/invoice/language.ts`; tests beside.

**Produces:** `languageOf(task): Promise<string>` (page, else connection, else computer) and `setLanguage(task, language): Promise<void>` (page when the brain has one it can write, else connection).

- [ ] Tests: the order; `nl-BE` gives Dutch; an unreadable page falls back; a save keeps a colleague's other fields and their text; a page with an uncommitted change is not written and the connection keeps it, with a sentence; the Project screen's own save keeps the field; a page without the field is unchanged byte for byte.
- [ ] Implement, commit.

### Task 5: The screens

**Files:** Create `src/renderer/components/InvoiceText.tsx`, `src/renderer/hooks/useInvoiceText.ts`, tests; modify `FinishScreen.tsx` (both pages, before Clean up), `DoneTaskPage.tsx` (above the commits), `AgentsSection.tsx` (`settings.invoiceDrafts`, default on), CSS.

- [ ] Tests, Finish: the section in both pages; typing while the draft runs keeps what is typed; the text goes with Finish, and is left out while it is being written; the button is never off because of it; Write again over typed text asks in place; the language box with a typed one; the note for Codex and Copilot; nothing for a task of no project.
- [ ] Tests, finished: shows the text, "Nobody has read this yet" with Looks right, Write it for none, a change is saved without a button.
- [ ] Implement. Real app at 960 × 600 and 1280 × 800, light and dark: a Finish with the draft ready, one pressed at once. Commit.

### Task 6: Ship release 1

- [ ] Change note, wiki (`Finish-and-pull-requests.md`, `Settings.md`, `AI-cost.md`, `Data-on-disk.md`, `Privacy-and-security.md`), `docs/words.md`, `docs/telemetry.md`; full suite, types, lint, wiki check; pull request; one fresh reviewer; fixes; merge when green.

# Release 2: the export

### Task 7: The column

**Files:** `src/main/ledger/workItemsCsv.ts`, `workItemTasks.ts`; tests beside.

- [ ] Tests: `invoice text` is the last column and every other cell of every line is byte for byte what it was; two tasks oldest first; the same sentence once; only read texts, only tasks finished in the period; "Billable only"; a task that only finished in the period gets its text on its item's line; none on Dreams, brain, Not linked and Total; a text starting with `=` cannot become a formula; records walked once.
- [ ] Implement, commit.

### Task 8: What nobody has read

**Files:** `src/main/invoice/unread.ts` with channel `invoice:unread(q: CostReportQuery)`, `src/renderer/components/cost/UnreadTexts.tsx`, `CostReport.tsx`; tests beside.

- [ ] Tests: counts for the period and filters shown; a text by choice and tasks from before the release are left out; Looks right, Write it, No text and the link to the task each work and take it off the list; the export buttons never wait.
- [ ] Implement, real app, docs, pull request, review, merge, confirm the release.
