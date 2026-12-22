# Filter the Sprint page on state and assignee

The Sprint page's header has two dropdowns beside the text filter: state and assignee (asked by the owner, 2026-12-22). Each narrows the list to one value and combines with the other and with the text; "Unassigned" is a choice of its own. As with the text filter, a match keeps its parents so the tree still reads, and shows under a collapsed parent.

How it works: `filterRows` in `src/renderer/screens/SprintScreen.tsx` takes a `RowFilter` (query, state, assignee). The choices are the values in the loaded list, so custom states need no configuration. A picked value stays in its dropdown when a refresh or another sprint has none of it; the empty list then offers "Clear filters". GitHub projects' issue list has both dropdowns too. Between sprints, where the page lists only my own work, the assignee dropdown is left out. The header's commands wrap in a narrow window.

Known gaps: one value per dropdown (no "everything but Done"), and unlike the picked sprint the filters are not remembered when the page is left. A GitHub issue with several assignees is found by its first one only, the one the column shows. Not verified against a live project or on Windows.
