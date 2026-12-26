# One list of who takes over

With no order set, Settings › Coding agents listed every agent that may take over a task, and "Who does the work" (AI and cost) showed only the next one. The owner chose the full list on both (2026-12-26).

- Both pages now use `taskLine` (`src/shared/agentRoles.ts`): the agent that goes first, then the others that were used here and have a budget, the most left first.
- A card also names the model you gave its agent in Settings. It said "Its own model" before, while the task did open with yours.
- Which agent a task starts on did not change.
