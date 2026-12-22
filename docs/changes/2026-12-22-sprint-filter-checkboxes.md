# Checkbox lists for the Sprint page's state and assignee filters

The state and assignee filters on the Sprint page are lists of checkboxes, as in Azure DevOps (asked by the owner, 2026-12-22). Several boxes can be checked: an item shows when it has one of the checked states and one of the checked assignees. "Unassigned" is always the first assignee box, also when every item has someone. The list stays open while checking; Clear at its bottom unchecks that list. The button reads the one checked value, or a count such as "State (2)", with all of them in its hover. This replaces the one-value dropdowns of [the first version](2026-12-22-sprint-filter-state-assignee.md); the rest of that note still holds.

How it works: `CheckMenu` in `src/renderer/components/ui/` is a button over the shared `PopupMenu`, so arrows, Escape and an outside click work as in the other menus. `SprintFilter` in `src/renderer/uiPrefs.ts` holds `states` and `assignees` lists; `readSprintFilter` still reads the single `state` and `assignee` that v1.220.0 stored.

Known gaps: no search box inside a long list (it scrolls), and no "@Me" box. Not verified against a live project or on Windows.
