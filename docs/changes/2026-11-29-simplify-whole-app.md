# Simplify pass over the whole application, round two

A second `/simplify` review of all of `src/`, weighted to the roughly 60k lines added since the first pass (#239, `docs/changes/2026-11-06-simplify-whole-app.md`). Four reviewers looked for reuse, simplification, efficiency and altitude issues; four fixers applied the safe, local findings. No feature changed; the small visible deltas are listed under each item.

## What changed

**Shared helpers**

- `dayKey` moved to `src/shared/time.ts` (re-exported from `budget.ts`) and replaces seven hand-written local `YYYY-MM-DD` builders (brain handlers, pages, check, cost CSV name, timesheet, Week). `LedgerService`'s unpadded in-memory key now pads; it is only compared.
- `src/renderer/format.ts`: `shortDate` ("4 Nov", en-GB) for five copies, `hhmm` for three. Delta: dream dates show September as "Sept" (en-GB), like the other copies already did; `RecentlyFinished` shows an unparseable date raw instead of "Invalid Date". `brain/recent.ts` keeps its app-locale `shortDay`.
- `src/shared/text.ts` gained `oneLine`; `clip` replaces seven re-rolled copies (it also trims trailing whitespace before the "…"); `plural` replaces about 25 hand-written plurals.
- `src/shared/guards.ts` `isRecord` (five copies), `src/main/jsonc.ts` (the stricter `secrets/classify` parser; the brain ask's weaker copy, which also edited `,}` inside strings, is gone), `src/shared/csv.ts` `csvField`/`formulaSafe` for the ledger report, timesheet, usage and time CSVs. Delta: the usage and time CSVs now get the formula guard too.
- `fsRetry.ts` `writeJsonAtomic` (four brain JSON writers; `conflicts.json` now creates `brain/` if missing), `brain/paths.ts` `relUnder` (the four "path under a brain folder" guards, same checks), `readParts.ts` `stripFrontmatter`, `prSummary.ts` `timedOut`.
- `errorMessage` replaces `(e as Error).message` across `src/main/brain/**`, the store, `PrDrafts` and the pty host's private copy; a thrown non-Error now shows as text, not `undefined`.
- Renderer hooks: `usePushedValue` (phone reader and cost server status), `useCopied`, `useBusyCall` (DreamScreen, DreamAsk), `useBrainFile` (BrainPage, BrainLongRead), `useAssetSrc` (MarkdownView images); `usePulse` is built on `useLiveQuery`.
- `src/shared/agentTools.ts`: one `AGENT_TOOLS` list, zod enum and `TOOL_NAME`/`TOOL_SHORT`/`TOOL_COLOR` records. `UsageTool` and `BudgetTool` are aliases of `AgentTool`; six redeclared lists and the per-tool maps in UsagePanel, TimePanel, `modelColor` and `usageViews` use it; FinishScreen's OpenCode label special case is gone (`TOOL_LABEL` keeps "OpenCode est." for time).
- `src/main/sessions/taskTabs.ts`: `hasTab`, `tabSessionIds`, `claudeSessionIds`, `opencodeDirs` replace nine copies of "open and closed tabs and their sessions". The set is the same; closed tabs are now visited first.
- `shared/brain.ts` `brainModel`/`agentReady` at the pure-read sites (main boot readiness, Brains settings, model picker).
- `Platform.killTree` (darwin and taskkill implementations) replaces `GitClient`'s `killTree`; `paths.ts` `pathKey` is the one case-folding rule for `samePath`, `isInside` and session docs.

**Simplifications and dead code**

- Deleted the IPC channels nothing called (`secrets:discover`, `repos:refresh`, `repos:clearOverrides`, `brain:unpark`; the telemetry doc loses the "Reset all" override key), `isDreamRecord`, `useBrain`, `DreamRepo`, `ReaderMarks`, the CSS left from the old Home (reading, what's new, places), the dream cards, and single dead classes. 221 exports used only in their own file lost `export`.
- `dream:adjustUndo`/`adjustRedo` share `stepAdjustment`; pptx and xlsx share `convert/ooxml.ts` (pptx `attr` now also reads single-quoted values); review git's two untracked listings share `untrackedPaths`; `sources.ts` uses scrub's `tracked`; the two CSV save handlers share `saveCsv`; `BrainRunDeps` is declared once; FinishScreen has one `finishAny`/`finishAnyWithoutPr`; DangerCategory and AddRepoScreen no longer re-read `repos:list` after the broadcast.
- `handlers.ts` has one `ledger()` accessor that waits for the ledger's load, so no reader can forget `ledgerReady` (the synchronous `weekCost` reader still could not await; it does since `2026-11-30-426-week-ai-cost-awaits-ledger.md`).
- `prOpencodeEnv` uses `opencodePermission(...).read` for its read denials (identical config).

**Efficiency**

- Sprint and the Home tasks band read costs once per page (`useTaskCosts(ids)`), not one full-ledger scan per row on every `ledger:changed`.
- `brain:counts` counts sources and page files without reading state or parsing pages (source heads still parse; a head without valid frontmatter does not count). `readBook` takes pages the caller already has (`brain:run`, the book pass, `nextToWrite`); long-read page hashing runs in parallel.
- OpenCode: `writtenPaths` skips the database when it and its WAL are unchanged since the last identical call; `dreamTokens` is memoised by fingerprint and arguments (both capped at 200 entries).
- `ledgerToday`/`brainCostSince` iterate `ledgerStore.values()` instead of copying the ledger, and compute the day's bounds once. `readClaudeTheme` caches by file size and mtime (two parses of `~/.claude.json` per Claude tab spawn before).
- `useBrains` consumers share one module-level list: one `brain:list` per change instead of one per mounted consumer.
- The Docs tab's session poll runs only while the window has focus and refreshes on focus, like its sibling polls (delta: a visible but unfocused window no longer polls). Session docs run their two sources and the realpath/stat lookups in parallel.
- `homeStats` resolves each task's and org/project's connection once per call; `brainHealth` and `brain:conflicts` read state and conflicts together; the reader store loads alongside the ask threads at boot; `costReport` is one pass.

## Verified

- `npx vitest run`: Test Files 493 passed | 1 skipped (494); Tests 6453 passed | 31 skipped (6484). `npm run typecheck` clean; `npm run lint` 0 errors, the same warnings as `main` minus two unused imports removed here; format check clean.
- New tests: `useBrains.test.tsx`, the OpenCode memo and short-circuit cases, the Claude theme cache.

## Known gaps

- Not applied, by choice (behaviour-changing or subsystem-sized): one per-agent table for the ~20 `kind === 'claude' | 'opencode'` branches and a per-agent launch adapter; one headless agent runner for brain jobs, asks and PR summaries (and one OpenCode config builder inside it); setup tabs as an `agents` list instead of four booleans (settings and IPC shape); one `terminals.submit` owning the type-then-Enter delay (50 ms vs 150 ms today); `focusAsk` without its 800 ms timer; the per-task "ledger, else usage store" fallback in `usage:costs` (and its `||` treating €0 as missing); a shared `debounceByKey`; moving `mergeEnv`'s case-blind env, cmd.exe run-argument rules and editor detection behind `Platform`.
- Also left: the three menus' key handling (they diverge), SprintScreen's throttle (relative to the last load, not a fixed delay), `useReceiverStatus`/`UpdateNotice` (different pushed-value rules), sharing one counts read between ProjectFacts and BrainsBand, `ReadingService` page reuse, the 61 hand-rolled read-once fetch effects, a `<BackForward>` component for the brain readers.
- Not run in the app; unit and component tests only. Windows unverified (`killTree`'s taskkill path moved, unchanged).
