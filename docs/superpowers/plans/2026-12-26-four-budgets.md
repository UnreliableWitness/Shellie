# Four budgets, in plain view: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Every AI request falls in one of four monthly budgets, and what is left today is always in view.

**Architecture:** One table describes the budgets, as `AGENTS` does the agents. Which budget a request is in is worked out from its tool and provider when it is read; what is stored and sent keeps its old shape. One new read, `budget:today`, feeds the left bar and Home.

**Tech Stack:** TypeScript, React, Zod, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-budgets-share-the-work-design.md` (sections 1 and 4; release 1 of its order).

## Global Constraints

- Budgets: Claude, Copilot, OpenAI, Other. No amount means nothing stops and no line shows for it.
- `budget.json`, the ledger and what goes to the cost server keep `vendor` as `claude`, `copilot` or null: an older Shellie must still read the files, and no record may be sent again.
- Every figure has a `HelpTip`. Words: "monthly budget", "daily limit", "unattended work" (`docs/words.md`).
- The left bar is calm: its lines appear once, when read, and never move a task row.
- Not in this release: holding chores for the day, moving tasks, "chores wait" and "new tasks go to" on Home.

## Review Focus

- Usage not read yet: the bar says "reading…", never "€4 left".
- Today overspent, or the month used up: "used", never a negative amount.
- A cost server that knows only two budgets: hello still works, and the new two stay editable.
- An older `budget.json` with OpenAI rows of vendor null: they count in OpenAI at once.
- A budget month that starts on another day than the 1st: the share uses that month.

---

### Task 1: The table, and every request in one budget

**Files:** Modify `src/shared/budget.ts`, `budgetView.ts`, `unattended.ts`, `ledger.ts`, `usage.ts`, `costServer.ts`; `src/main/budget/{BudgetStore,BudgetService,unattended}.ts`, `src/main/ledger/LedgerService.ts`, `src/main/costServer/{client,CostServerStore}.ts`, `src/main.ts`; `src/renderer/components/{BudgetSection,home/BudgetBand,cost/BudgetLines,cost/unattendedWords}.tsx`, `src/renderer/screens/CostScreen.tsx`. Tests beside each.

**Produces:**

- `BUDGETS: Record<Vendor, { name; settingsKey; counts; info }>`; `Vendor = keyof typeof BUDGETS`; `VENDORS` in the order claude, copilot, openai, other.
- `vendorOf(r): Vendor` (never null); `storedVendorOf(r): 'claude' | 'copilot' | null` for files and the server.
- Settings keys `openaiBudget`, `otherBudget`; `budgetGoOn` takes any vendor.
- `ServerBudgets` with `openai?` and `other?`.

- [ ] Tests: `vendorOf` OpenCode through `openai` is `openai`, through `zai` is `other`; `storedVendorOf` gives null for both. `budgetView` for `openai` counts a stored row with vendor null and provider `openai`. `unattendedView` counts such a ledger record against the OpenAI budget. `hello` accepts an answer with two budgets and one with four. A ledger record of OpenCode through OpenAI still has `vendor: null`.
- [ ] Run them, see them fail; implement. `BudgetView.notCounted` goes: nothing is outside a budget. `vendorOfModel(null)` stays null: which budget pays is not known, and work is not held on a guess.
- [ ] Settings, AI and cost and the limits tab loop over `VENDORS`; a band without use or amount stays hidden, but for Claude's.
- [ ] Type check, tests, commit.

### Task 2: What is left today

**Files:** Create `src/shared/budgetToday.ts` and its test, `src/renderer/hooks/useBudgetsToday.ts`. Modify `src/shared/ipc.ts`, `src/main/ipc/handlers.ts`, `src/renderer/test-helpers/fakeApi.ts`.

**Produces:**

- `BudgetToday = { vendor; budgetEur; spentEur; forecastEur; shareEur; todayEur; leftEur; state: 'reading' | 'room' | 'low' | 'used' }`
- `budgetToday(vendor, view): BudgetToday | null` (null without an amount). `low` from 80% of the share, `used` when less than half a cent is left.
- IPC `'budget:today': { args: []; result: BudgetToday[] }`; hook `useBudgetsToday(): BudgetToday[] | null`.

- [ ] Tests: room, 80%, used, overspent gives `leftEur` 0, month used up gives `used`, not scanned gives `reading`, no amount gives null.
- [ ] Implement, commit.

### Task 3: The left bar and Home

**Files:** Create `src/renderer/components/budget/{NavBudgets,TodayBudgets}.tsx` and tests, `src/renderer/styles/budget.css`. Modify `TaskNav.tsx`, `HomeScreen.tsx`, `HomeSide.tsx` and its test.

- [ ] `NavBudgets({ rail })`, above Settings in the foot: a button "Today" with a line per budget (name, bar, "€0.80 left" or "used"), to AI and cost. Without budgets: "No budgets set" with "Set one", to Settings. In the rail: only the bars, the words in the title.
- [ ] `TodayBudgets`, a band "Today's budget" on Home above the columns: per budget today of the share, month of the amount, pace; a `HelpTip`. Without budgets one line with "Set one". `HomeSide` loses its budget bars, which said the same.
- [ ] Tests for both, each state, and that a click goes to the right page.
- [ ] Look at both in dark and light, at 960 x 600, with made-up budgets. Commit.

### Task 4: Words, note, release

- [ ] `docs/words.md` (monthly budget; "today's share"), `docs/telemetry.md` (`budget.alert` vendors, the `band` values `nav-budget`, `budget-today`), `docs/changes/2026-12-26-four-budgets.md`.
- [ ] All tests in parallel parts, type check, lint. A fresh reviewer reads the branch. Pull request, green checks, merge.
