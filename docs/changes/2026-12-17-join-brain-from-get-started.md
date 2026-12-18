# Join an existing brain from Get started

Spec: `docs/superpowers/specs/2026-12-17-brain-in-teams-folder-design.md`, step 0. Plan: `docs/superpowers/plans/2026-12-17-join-brain-from-get-started.md`.

## What changed

A colleague whose team already has a brain could only create a new one on first run. A project holds one brain, so creating first blocked joining. Now they can join.

- Get started: the brain step's card is always there, with Create and Join. When a project's team has a shared brain, the card changes to the offer (`Your team has a brain for <project>.`) with a Join button that goes to the join screen with that brain's link, and `Create a new one instead`.
- The brain step's page (`BrainNewScreen`): above the create form it shows the same card for the chosen project. Under the form a link button, `Join an existing brain…`, switches in place to the join form (`JoinSharedBrain`, now exported from `BrainsSection.tsx`). There `Create a new one instead` switches back. Back and Skip for now stay in both. In the join way the `Create it for` select is hidden, because a link names its own project, and the offer shows for every connected project whose team has a brain. The create form stays mounted (hidden) while joining, so what was typed is there on the way back.
- The join screen keeps a person in setup. The Get started card's Join, and the offer and the join form on the brain step's page, open it with `from: 'get-started'`. It then has Back (to Get started) in place of `Not now` in every state, including loading and errors; after a join it goes to the next unfinished setup step, or opens the joined brain when none is left; `Add project` opens Connect inside setup. Without `from` it is as before.
- The screen `brain-new` takes `way: 'join'` and `connectionId`. The page opens on that way and project. `App.tsx` gives it a `key` of both, so a new `go` with other values takes effect.
- The search for a team brain is one hook, `useTeamBrains(connectionIds)` (`src/renderer/hooks/useTeamBrains.ts`), shared by the card and the Get started step. A project that already has a brain (archived too) gets none, and a project that cannot be searched is skipped without hiding the others.

## Verified

Tests: `BrainNewScreen.test.tsx` (opens on the join form, create form offers joining, team brain card above the form, opens on the given project, Back from the join screen returns to Get started with the store's real `go` and `back`), `BrainJoinScreen.test.tsx` (from setup), the Home band's offer in `GetStartedScreen.test.tsx`, `JoinCard.test.tsx`, the hook's tests.

Seen in the running dev app on macOS, dark theme, at 960 × 600 and 1400 × 900 (Get started), with two made-up projects and a stand-in for the search: the card and the page with and without a team brain, the Home band, and Back on the join screen. Not run for real: a brain found in a real Azure DevOps project, a join carried through from setup, Windows.

## Known gap

A brain on GitHub is not found by itself: its link or address is needed (the join form takes either).

A link to a project that is not connected has to be pasted again after connecting. A project whose only brain here is archived gets no offer (on purpose: someone who left a brain and archived it is not asked again).
