# UX Release Review Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix what the 2026-12-12 UX review of every screen found, so a new user's first hour in Shellie has no broken, stuck or misleading page.

**Architecture:** Twelve small, independent renderer fixes plus two in main (a price row, an error sentence). No new screens, no new IPC channels, no settings. Each task touches its own files, so they can be done and reviewed in any order; Task 12 closes with the change note and a check in the real app.

**Tech Stack:** Electron, React, TypeScript, plain CSS with tokens (`src/renderer/styles/`), Vitest (`npx vitest run --project renderer` / `--project main`), `oxfmt` for formatting (`npm run lint:fix`).

**Spec:** There is no separate spec. The review's findings are the requirements, and they are restated in each task under "Finding". The review ran the dev app on a fresh data folder, then with the Azure DevOps test project, one repo, two tasks and a four-page brain, in both themes, at 1440 × 900 and at the minimum window 960 × 600.

## Global Constraints

- Branch `fix/ux-release-review`, from `origin/main` (not from `feat/setup-fixes`, which is PR #509).
- The minimum window is 960 × 600 (`src/main.ts`), the wide nav is 240 px: every page must be readable in a 720 px content column.
- Colours only through tokens in `src/renderer/styles/tokens.css`; no raw hex in component CSS.
- Words in the UI are plain and say what happens; no jargon, no internal paths, no API routes.
- Quiet shell rule (spec `docs/superpowers/specs/2026-11-23-quiet-shell-design.md`): no new permanent controls in the task bar or the nav.
- No new telemetry events (`docs/telemetry.md` stays as it is).
- Every change gets a line in one new change note, `docs/changes/2026-12-12-ux-release-review.md`; `CLAUDE.md` is not edited.
- Format with `npm run lint:fix` before each commit, never prettier.

## Review Focus

- **A window between 960 and 1100 px wide with the nav open:** the Sprint list must still show each item's title. Pinned by the check in Task 1, step 4 (CSS, so checked in the app, not in a unit test).
- **No project at all (fresh install, or the last project removed):** every bot page says so and offers the way to add one, never "Loading…". Pinned in Task 2.
- **A notice with a button the user ignores:** it leaves by itself, and hovering or focusing it keeps it. Pinned in Task 3.
- **A month with only usage from outside Shellie's tasks:** the Cost page says that in words and its figures do not contradict Home. Pinned in Task 4.
- **A brain page whose body does not repeat its title or summary (hand-written pages, older brains):** nothing is cut from it. Pinned in Task 7.

---

### Task 1: Sprint stays readable in a narrow window

**Finding:** At 960 × 600 the Title column collapses to nothing; ids, icons and states print over each other. The grid is `24px minmax(0, 1fr) 120px 150px 120px 130px 150px` plus 52 px of padding: 746 px of fixed width in a 720 px column.

**Files:**
- Modify: `src/renderer/styles/screens.css` (`.sprint-body`, `.grid.sprint-grid`, around line 555)
- Modify: `src/renderer/screens/SprintScreen.tsx` (class names on the Assigned to and Remaining work cells and headers)

- [ ] **Step 1:** Give the Assigned to cell and header the class `sprint-assigned` and make sure Remaining work's cell and header both carry `sprint-num` (the cell has it; check the header).
- [ ] **Step 2:** Make `.sprint-body` a size container (`container-type: inline-size; container-name: sprint`). Under `@container sprint (max-width: 900px)` hide `.sprint-num` and set `--grid-cols: 24px minmax(0, 1fr) 120px 150px 130px 150px`. Under `@container sprint (max-width: 780px)` also hide `.sprint-assigned` and set `--grid-cols: 24px minmax(0, 1fr) 120px 130px 150px`.
- [ ] **Step 3:** Run `npx vitest run --project renderer src/renderer/screens/SprintScreen` — expected: PASS (the tests query by role and text, hidden-by-CSS cells stay in the DOM).
- [ ] **Step 4:** In the dev app at 960 × 600 with the nav open, the title of every item is readable and State, Spent / est. and the project column remain. At 1440 × 900 all seven columns show as before. (Done in Task 12's app check; note the result there.)
- [ ] **Step 5:** Commit `UX review: the Sprint list keeps its titles in a narrow window`.

### Task 2: Bot pages without a project say so

**Finding:** With no project, Bots and "Let this computer run the bots" show "Loading…" forever. Dreams says "Dreams belong to a project. Add a project first."

**Files:**
- Modify: `src/renderer/components/bots/BotsLoading.tsx`
- Modify: `src/renderer/screens/BotsScreen.tsx`, `BotScreen.tsx`, `BotSetupScreen.tsx`, `BotMakeScreen.tsx`, `BotTryScreen.tsx`, `BotTeamWeekScreen.tsx` (each passes its `project`)
- Test: `src/renderer/components/bots/BotsLoading.test.tsx` (create)

**Interfaces:**
- Produces: `BotsLoading(p: { title: string; failed: boolean; retry: () => void; before?: ReactNode; noProject?: boolean })`. With `noProject` it renders `<p>Bots belong to a project. Add a project first.</p>` and a button "Add a project" that calls `go({ kind: 'connect', from: 'settings' })`; neither "Loading…" nor "Try again".

- [ ] **Step 1: Failing test** in `BotsLoading.test.tsx`:

```tsx
it('says a project is needed when there is none', () => {
  render(<BotsLoading title="Bots" failed={false} retry={() => {}} noProject />);
  expect(screen.getByText('Bots belong to a project. Add a project first.')).toBeInTheDocument();
  expect(screen.queryByText(/Loading/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Add a project' }));
  expect(useStore.getState().screen).toEqual({ kind: 'connect', from: 'settings' });
});
it('still says Loading while a project loads', () => {
  render(<BotsLoading title="Bots" failed={false} retry={() => {}} />);
  expect(screen.getByText(/Loading/)).toBeInTheDocument();
});
```

- [ ] **Step 2:** Run it — expected: FAIL (no such text).
- [ ] **Step 3:** Implement `noProject` in `BotsLoading`; in each of the six screens pass `noProject={project === null}`.
- [ ] **Step 4:** Run `npx vitest run --project renderer src/renderer/components/bots src/renderer/screens/Bot` — expected: PASS.
- [ ] **Step 5:** Commit `UX review: bot pages without a project say so`.

### Task 3: A notice with a button leaves by itself

**Finding:** A notice with an action never times out. It sits bottom right over the page's own buttons (New task's Cancel and Create task) until dismissed.

**Decision:** Keep the corner and the look. A notice with an action times out after 30 s (`ACTION_NOTICE_MS = 30_000`); hover, focus, Show all and Details pause it as they do for the others. Everything an action notice says today also has a lasting place (Home's Needs you, the setup line, the Cost page).

**Files:**
- Modify: `src/renderer/components/Notices.tsx` (the timer effect in `NoticeItem`, line ~157)
- Modify: `src/shared/types.ts` (the comment on `Notice.action`)
- Test: `src/renderer/components/Notices.test.tsx`

- [ ] **Step 1: Failing test** (fake timers): a notice with `action` is still shown after 12 000 ms and gone after 30 000 ms; with the pointer over it, it is still shown after 60 000 ms. Replace any existing test that asserts an action notice stays forever.
- [ ] **Step 2:** Run — expected: FAIL (still shown at 30 000 ms).
- [ ] **Step 3:** In the effect, drop `notice.action` from the early return and use `notice.action ? ACTION_NOTICE_MS : NOTICE_MS[notice.level]`.
- [ ] **Step 4:** Run `npx vitest run --project renderer src/renderer/components/Notices` — expected: PASS.
- [ ] **Step 5:** Commit `UX review: a notice with a button leaves after half a minute`.

### Task 4: Cost's first impression

**Finding:** On a new install Cost opens with "Total €234.81", all of it this computer's AI use from outside Shellie, while Home says "€0.00 in Shellie's tasks". Nothing says why.

**Decision:** The data stays (it is what the ledger holds). The Total tile's small line gains the split, and a sentence explains a period that has only outside usage.

**Files:**
- Modify: `src/renderer/components/cost/CostReport.tsx` (the `cost-totals` block, line ~297)
- Test: `src/renderer/components/cost/CostReport.test.tsx` (or the existing test file that renders `CostReport`; find with `grep -rl CostReport src/renderer --include=*.test.tsx`)

- [ ] **Step 1: Failing tests:**
  - totals `{ costEur: 234.81, notLinkedEur: 234.81, requests: 7859 }` and no task rows → the page shows `All of this is AI use on this computer outside Shellie's tasks. A task's cost shows here once you start one.` and the Total tile shows `€0.00 in tasks · €234.81 outside`.
  - totals `{ costEur: 50, notLinkedEur: 10 }` → the tile shows `€40.00 in tasks · €10.00 outside` and the sentence is absent.
  - `notLinkedEur: 0` → the tile shows neither "in tasks" nor "outside" (as today).
- [ ] **Step 2:** Run — expected: FAIL.
- [ ] **Step 3:** Implement: in the Total tile, when `notLinkedEur > 0`, a second small line `` `${eur(costEur - notLinkedEur)} in tasks · ${eur(notLinkedEur)} outside` ``. Under the tiles, when `notLinkedEur > 0 && costEur - notLinkedEur < 0.005`, a `<p className="muted small">` with the sentence above.
- [ ] **Step 4:** Run the test file — expected: PASS.
- [ ] **Step 5:** Commit `UX review: Cost says when everything is from outside Shellie's tasks`.

### Task 5: A price for Claude Fable 5.2

**Finding:** `claude-fable-5-2` (and `claude-mythos-5-2`) has no official rate, so its requests are "Not priced" and outside every total.

**Values** (Anthropic's list prices per million tokens, as cached in the Claude API reference on 2026-11-03): input 8, cache read 0.20, 5-minute cache write 10 (1.25 × input, the table's rule), output 40. Fast mode: 16 / 0.40 / 20 / 80.

**Files:**
- Modify: `src/main/pricing/officialRates.ts` (first rows of `ANTHROPIC`)
- Test: `src/main/pricing/officialRates.test.ts` if present, else `src/main/pricing/priceBook.test.ts`

- [ ] **Step 1: Failing test:** with only official rates, `selectRate(rates, 'claude-fable-5-2', 1000, false)` matches `{ id: 'anthropic-fable-5-2', inputPerM: 8, cachedInputPerM: 0.2, cacheWritePerM: 10, outputPerM: 40 }`; with `fast` true it is `anthropic-fable-5-2-fast` at 16 / 80; `claude-mythos-5-2` gets the same; `claude-fable-5-1` still gets `anthropic-fable-5-1`.
- [ ] **Step 2:** Run — expected: FAIL (no rate, or the 5 / 5.1 row).
- [ ] **Step 3:** Add the two rows before `anthropic-fable-5-1`, matching `['claude-fable-5-2', 'claude-mythos-5-2']`, with a comment naming the source date. If an existing test uses `claude-fable-5-2` as its example of a model without an official rate, change that example to a made-up id (`claude-fable-9`).
- [ ] **Step 4:** Run `npx vitest run --project main src/main/pricing src/main/ledger` — expected: PASS.
- [ ] **Step 5:** Commit `UX review: an official rate for Claude Fable 5.2`.

### Task 6: A wrong organization is said in words

**Finding:** Testing a connection to an organization that does not exist shows `Not found: /_apis/connectionData`.

**Files:**
- Modify: the `connections:probe` handler in `src/main/ipc/handlers.ts` (and `connections:save` if it signs in through the same call)
- Test: the handlers test part that covers `connections:probe` (`grep -ln "connections:probe" src/main/ipc/*.test.ts`)

- [ ] **Step 1: Failing test:** when the client's sign-in call rejects with an `AdoError` of kind `not-found`, `connections:probe` rejects with `Azure DevOps has no organization at https://dev.azure.com/nope. Check the organization URL.` (the URL is the input's `organizationUrl`).
- [ ] **Step 2:** Run — expected: FAIL with `Not found: /_apis/connectionData`.
- [ ] **Step 3:** Catch `AdoError` kind `not-found` around the sign-in call only (not around the project list) and rethrow with the sentence. Other errors pass unchanged.
- [ ] **Step 4:** Run the test part — expected: PASS.
- [ ] **Step 5:** Commit `UX review: a wrong organization URL is said in words`.

### Task 7: A brain page shows its title and summary once

**Finding:** The Read view prints the page's title and summary in its header and again as the first lines of the body, because the brain's own rules have the agent repeat the summary under the title.

**Files:**
- Create: `src/renderer/components/brain/pageBody.ts`
- Test: `src/renderer/components/brain/pageBody.test.ts`
- Modify: `src/renderer/components/brain/BrainPage.tsx` (line ~199, the `text=` of `MarkdownView`)

**Interfaces:**
- Produces: `bodyWithoutLead(body: string, row: { title: string; summary: string | null } | undefined): string` — `body` is the markdown after frontmatter. Removes a first `# ` heading only when its text equals `row.title`, and then a first paragraph only when it equals `row.summary`; comparison ignores case, surrounding whitespace and a trailing full stop. Without `row` it returns `body` unchanged.

- [ ] **Step 1: Failing tests:**

```ts
const row = { title: 'Cart', summary: 'The cart holds the items.' };
expect(bodyWithoutLead('# Cart\n\nThe cart holds the items.\n\n## Details\n\nMore.', row)).toBe('## Details\n\nMore.');
expect(bodyWithoutLead('# Cart\n\nSomething else.\n', row)).toBe('Something else.\n');
expect(bodyWithoutLead('# Shopping cart\n\nThe cart holds the items.\n', row)).toBe('# Shopping cart\n\nThe cart holds the items.\n');
expect(bodyWithoutLead('Intro.\n\n# Cart\n', row)).toBe('Intro.\n\n# Cart\n');
expect(bodyWithoutLead('# Cart\n', undefined)).toBe('# Cart\n');
expect(bodyWithoutLead('# cart \n\nthe cart holds the items\n\nRest.', row)).toBe('Rest.');
```

- [ ] **Step 2:** Run — expected: FAIL (module missing).
- [ ] **Step 3:** Implement and use it in `BrainPage` only where the header with `row.title` is rendered (not for sources or the wiki mirror).
- [ ] **Step 4:** Run `npx vitest run --project renderer src/renderer/components/brain/pageBody src/renderer/components/brain/BrainPage` — expected: PASS (adjust a BrainPage test that counted the title twice).
- [ ] **Step 5:** Commit `UX review: a brain page shows its title and summary once`.

### Task 8: Project page header and Repositories card

**Finding:** The Repositories card's header wraps into four lines ("1 linked · 0 used from elsewhere", "Show as a graph") even at 1440 px. At 960 px the project name truncates to "She…" and New task runs off the right edge.

**Files:**
- Modify: `src/renderer/screens/project/ReposBand.tsx`, `src/renderer/styles/project.css`
- Modify: `src/renderer/screens/ProjectScreen.tsx` or its header CSS (find the rule that sets the header row)

- [ ] **Step 1:** Repositories card: the head row holds only the caps title and the "Add repository" button; the counts line and "Show as a graph" move to a second row under it (`muted small`, one line, the link right-aligned), `white-space: nowrap` on both.
- [ ] **Step 2:** Project header: the name keeps at least its own width up to 40 % of the row (`flex: 0 1 auto; min-width: 0` on the name with the subtitle as the part that gives way and truncates first), and the buttons never shrink or overflow (`flex: none`).
- [ ] **Step 3:** Run `npx vitest run --project renderer src/renderer/screens/project src/renderer/screens/ProjectScreen` — expected: PASS.
- [ ] **Step 4:** App check at 960 and 1440 in Task 12.
- [ ] **Step 5:** Commit `UX review: the project page's header and Repositories card fit`.

### Task 9: Sprint's Start is visible

**Finding:** Start on a sprint row appears only on hover, under a column headed with the project's name and otherwise empty.

**Files:**
- Modify: `src/renderer/styles/screens.css` (the rule that hides `.sprint-shellie` content until hover), `src/renderer/screens/SprintScreen.tsx` if the header text is set there

- [ ] **Step 1:** Show the Start button at rest as a quiet button (`btn btn-subtle btn-sm` look, full strength on row hover or focus); rows that already have a task keep their "Open" state as today.
- [ ] **Step 2:** Leave the column header as it is when the sprint spans several projects; with one project show no header text (the project's name over a column of Start buttons says nothing).
- [ ] **Step 3:** Run the SprintScreen tests — expected: PASS (update a test that asserts the header text for one project).
- [ ] **Step 4:** Commit `UX review: Start is visible on every sprint row`.

### Task 10: Words and small states

Each item is one small edit with one assertion in the component's existing test file.

**Files and changes:**
- `src/renderer/components/brain/BrainTab.tsx` — the line "Picked from the work item's words. No AI used." reads "Picked from the task's name. No AI used." when the task has no work item.
- `src/renderer/screens/BrainScreen.tsx` — the muted project name next to the brain's name is left out when both are the same (ignoring case).
- `src/renderer/screens/DreamSetupScreen.tsx` — with no saved limit, "Tokens" is selected with `500 000` (the same default Bot setup shows).
- `src/renderer/screens/SecretsScreen.tsx` — while "Import from .env…" is disabled for lack of a repository it carries `title="Add a repository first"` and the same words as visually hidden text.
- `src/renderer/components/home/PrBand.tsx` — a pull request title that starts with a work item id (`prTitle()`'s `"3 Coupon field…"`) shows the id as `#3` in muted text before the title; titles without one are unchanged.
- `src/renderer/components/UsagePanel.tsx` — the Export card's button reads "Export usage (CSV)", next to "Export time (CSV)".
- `src/renderer/components/brain/BrainAsk.tsx` — an empty Ask view shows three starters under the box, as the task's Brain tab does: "What has been decided so far?", "What is in scope and what is not?", "What changed in the last two weeks?"; a click puts the question in the box (it does not send).
- `src/renderer/components/TaskBarMenu.tsx` or wherever the cost button's ⚠ is rendered — the warning mark gets `title` and an accessible name with the capture-off sentence.

- [ ] **Step 1:** Write the eight assertions (one per item) in the components' test files; run — expected: FAIL on each.
- [ ] **Step 2:** Make the eight edits.
- [ ] **Step 3:** Run `npx vitest run --project renderer` on the touched files — expected: PASS.
- [ ] **Step 4:** Commit `UX review: words and small states`.

### Task 11: Three unfinished-looking layouts

**Files:**
- `src/renderer/components/brain/ShareDialog.tsx` + `src/renderer/styles/brain.css` — the two "Where it lives" choices use the same choice-card radios as Connect's tracker choice (the existing class for those cards), with space between the radio and its label.
- `src/renderer/screens/GetStartedScreen.tsx` + `src/renderer/styles/screens.css` — the right column's empty card with the small logo goes; "What you get" stands alone, with the logo at 40 px next to its title.
- `src/renderer/screens/AddRepoScreen.tsx` + CSS — the Back / Add repository row is as wide as the card above it at every step (the card's own width, not the page's).

- [ ] **Step 1:** Make the three edits; keep every role and label the tests query.
- [ ] **Step 2:** Run `npx vitest run --project renderer src/renderer/components/brain/ShareDialog src/renderer/screens/GetStartedScreen src/renderer/screens/AddRepoScreen` — expected: PASS.
- [ ] **Step 3:** App check in Task 12.
- [ ] **Step 4:** Commit `UX review: Share, Welcome and Add a repository look finished`.

### Task 12: Change note, checks, the real app, pull request

**Files:**
- Create: `docs/changes/2026-12-12-ux-release-review.md` (what the review was, each fix in a line, what was checked in the app and at which sizes, what was left and why)

- [ ] **Step 1:** `npm run lint:fix && npm run typecheck && npm run lint` — expected: clean.
- [ ] **Step 2:** `npx vitest run --project renderer` and `npx vitest run --project main src/main/pricing src/main/ledger src/main/ipc` — expected: PASS. (A full `npm test` can time out on a loaded Mac; CI judges the rest.)
- [ ] **Step 3:** Dev app on a scratch data folder with its own debug port: fresh install (Welcome, Bots without a project, Cost, a connect error), then with the test project, a repo, a task and a brain page, at 1440 × 900 and 960 × 600, light and dark. Each task's finding must be gone; record any that is not.
- [ ] **Step 4:** Write the change note; commit; push; open the pull request with the list of fixes and of what was left.

**Left on purpose (goes in the change note):**
- The task page shows the task's name only in the left list, and branch and work item behind ⋯: the owner's quiet-shell choice.
- Finish task uses the left half of the window; Explore's stars are pale in the light theme; the jargon in Brain › Add's right column (Lint, Sync, Digest, Wiki mirror); the empty deleted line above an added file in Changes (Monaco's diff of an empty original); page titles starting at slightly different left edges. Each is a design pass of its own.
- Home's Needs you and the corner notice both say "AI usage capture is off": after Task 3 the notice leaves by itself.
