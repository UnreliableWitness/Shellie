# Usage is always a tab in the task's row again

Date: 2026-12-12. Asked by the owner, branch `feat/usage-tab-in-row`.

Since #362 Usage opened on demand (the cost button, the task menu, the palette, `Mod+0`). The owner wants usage and
cost back among the tabs a task simply has.

## What changed

- **Usage is always in the row** of every task, right after Changes (first among the view tabs for a task without a
  repo or with a missing worktree, which has no Changes). It keeps its new-usage dot.
- **It cannot be closed**, like Changes (#386): `PINNED_TABS` in `TerminalTabs.tsx` holds both.
- **Opening stays a click.** The default tab is still the first terminal; the cost button, Show usage and cost and
  the shortcut only select the tab. `shownTabsByTask`, `closeTab` and `shownWith` are unchanged.
- The task menu no longer carries a new-usage dot on Show usage and cost: the tab is always there to carry it.
- Docs and Brain still open on demand. No telemetry change.

## Not verified

- Not run in the app; only the unit tests in `TaskScreen.test.tsx`. Not checked on Windows (CI runs the tests there).
