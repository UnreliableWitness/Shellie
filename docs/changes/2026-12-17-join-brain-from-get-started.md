# Join an existing brain from Get started

Spec: `docs/superpowers/specs/2026-12-17-brain-in-teams-folder-design.md`, step 0. Plan: `docs/superpowers/plans/` (join from Get started).

## What changed

A colleague whose team already has a brain could only create a new one on first run. A project holds one brain, so creating first blocked joining. Now they can join.

- Get started: when a project's team has a shared brain, the brain step shows a card with a Join button. It goes to the join screen with that brain's link. Without a team brain the card is not there.
- The brain step's page (`BrainNewScreen`): above the create form it shows the same card for the chosen project. Under the form a link button, `Join an existing brain…`, switches in place to the join form (`JoinSharedBrain`, now exported from `BrainsSection.tsx`). There `Create a new one instead` switches back. Back and Skip for now stay in both. In the join way the `Create it for` select is hidden, because a link names its own project.
- The screen `brain-new` takes `way: 'join'` and `connectionId`. The page opens on that way and project. `App.tsx` gives it a `key` of both, so a new `go` with other values takes effect.
- The search for a team brain is one hook, `useTeamBrains(connectionIds)` (`src/renderer/hooks/useTeamBrains.ts`), shared by the card and the Get started step. A project that already has a brain (archived too) gets none, and a project that cannot be searched is skipped without hiding the others.

## Verified

Tests only: `BrainNewScreen.test.tsx` (opens on the join form, create form offers joining, team brain card above the form, opens on the given project, Back from the join screen returns to Get started with the store's real `go` and `back`), `JoinCard.test.tsx`, the hook's tests. Not yet seen in the running app.

## Known gap

A brain on GitHub is not found by itself: its link or address is needed (the join form takes either).
