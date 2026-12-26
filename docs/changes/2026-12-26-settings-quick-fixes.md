# Settings: a safe warning, budgets that keep, and settings in Go to or run

Three findings of a UX review of Settings on 2026-12-26. The larger step, each setting beside what it controls, follows.

- **The budget line in the left bar opens AI and cost › Limits.** It ran "Go on this month" at once, so bots and dreams
  spent again without the person seeing that choice. On Home the button that says it still does it.
- **Budgets and Time tracking save by themselves**, when a field is left, on Enter, on a tick, and when the page is left
  (`useSavedField`, `SavedInput`). There was one Save button far below the amounts, and leaving lost the change without a
  word. A value that cannot be kept stays in its field with the reason. Start and end of the day are kept together.
- **"Go to or run" finds settings and more places.** Budgets, Who does the work and Limits were made but never listed.
  Every row of Settings › User can be found by name or an everyday word ("dark" finds Theme); they show only when asked
  for (`commands/settings.ts`; a test keeps the list the same as the page).
- `saveSettings` saves one change at a time, so two at the same moment do not undo each other.

## Known gaps

- Settings of a project or a repository are not in "Go to or run".
- A change made in the moment the whole app closes can be lost.
