# Join an existing brain from Get started: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** First-run setup offers joining the team's brain next to creating one, so nobody makes a second brain by accident.

**Architecture:** The discovery inside `JoinCard` becomes a hook that Get started and the create page share. The brain step's page gets two ways, create and join; join holds the existing paste form and hands over to the existing `brain-join` screen. No change in main.

**Tech Stack:** React, zustand store, Vitest with Testing Library, `installFakeApi`.

**Spec:** `docs/superpowers/specs/2026-12-17-brain-in-teams-folder-design.md`, "Joining from Get started" and step 0 of "Order of work".

## Global Constraints

- Copy, verbatim: `Create brain…`, `Join an existing brain…`, `Your team has a brain for <project>`, `Join`, `Create a new one instead`.
- Only the ways to join that exist today: a `shellie://join` link, a repo address, a brain found in the project's Azure DevOps. Nothing about Teams yet.
- Until a project is connected the card keeps its one button, `Connect a project`.
- A joined brain ticks the step as a made one does (any active brain; `stepsFrom` already does this).
- Checks: `npm test`, `npm run typecheck`, `npm run lint`.

## Review Focus

- Discovery fails or is slow (offline, expired token): both plain buttons show at once, no error, and the card changes only if a brain is found. (Task 2)
- The only brain for the project is archived: discovery does not offer Join, as the join would be refused. (Task 1)
- Two connected projects, the team brain belongs to the second: the offer names the second and its create page opens on it. (Task 2)
- The step was skipped earlier: the card still says Skipped. and opens Settings; no offer is made. (Task 2)
- Back from the join screen returns to Get started, not to a blank page. (Task 3)

---

### Task 1: The discovery as a hook

**Files:**
- Create: `src/renderer/hooks/useTeamBrains.ts`
- Modify: `src/renderer/components/brain/JoinCard.tsx`
- Test: `src/renderer/hooks/useTeamBrains.test.tsx`, existing `JoinCard.test.tsx`

**Interfaces:**
- Produces: `useTeamBrains(connectionIds: readonly string[]): TeamBrain[]` with `type TeamBrain = { connectionId: string; brain: DiscoveredBrain }`, in the order of `connectionIds`, at most one per connection, none for a connection that has any local brain (archived included, via `useBrains()`).

- [ ] **Step 1: Write failing tests** in `useTeamBrains.test.tsx` (`renderHook`, `installFakeApi` with a `brain:discover` handler):
  - `finds the team brain of each project, in order`: ids `['c1','c2']`, only c2 has one → `[{ connectionId: 'c2', brain }]`.
  - `leaves out a project with a local brain, archived too`: a `listedBrain` with `connectionId: 'c1'`, `archived: true` → `[]`.
  - `a project that cannot be searched does not hide another's`: c1 rejects, c2 resolves → c2's only.
  - `asks once per project while the list is the same`: rerender with a new array of equal ids → `brain:discover` called once per id.
- [ ] **Step 2:** `npx vitest run src/renderer/hooks/useTeamBrains.test.tsx` → FAIL, module missing.
- [ ] **Step 3: Implement the hook** (effect keyed on the joined ids) and make `JoinCard` use `useTeamBrains([connectionId])[0]`.
- [ ] **Step 4:** `npx vitest run src/renderer/hooks/useTeamBrains.test.tsx src/renderer/components/brain/JoinCard.test.tsx` → PASS, JoinCard's tests unchanged.
- [ ] **Step 5: Commit** `Brain: the search for a team brain as a hook`.

### Task 2: The Get started card

**Files:**
- Modify: `src/renderer/screens/GetStartedScreen.tsx`, `src/renderer/store.ts:172` (screen type), `src/renderer/styles/screens.css` (the card's second button)
- Test: `src/renderer/screens/GetStartedScreen.test.tsx`

**Interfaces:**
- Consumes: `useTeamBrains` (Task 1).
- Produces: the screen `{ kind: 'brain-new'; from: 'get-started'; way?: 'join'; connectionId?: string }`.

Card 4 while its action is `create`:

| | Main button | Second button (`btn btn-ghost`) |
|---|---|---|
| no team brain found | `Create brain…` → `brain-new` | `Join an existing brain…` → `brain-new`, `way: 'join'` |
| team brain found | `Join` → `brain-join`, `link: joinLink`, `via: 'card'` | `Create a new one instead` → `brain-new`, `connectionId` of that project |

With a brain found the card's text starts with `Your team has a brain for <project>.` (the connection's `project`), in the Home band too, where cards otherwise have no text.

- [ ] **Step 1: Write failing tests:**
  - `offers Create brain… and Join an existing brain…`: both buttons in the region `A brain for your project`; Join's click leaves `useStore.getState().screen` equal to `{ kind: 'brain-new', from: 'get-started', way: 'join' }`.
  - `a team brain makes Join the main button`: `brain:discover` returns one → text `Your team has a brain for Shellie.`; `Join` goes to `{ kind: 'brain-join', link, via: 'card' }`; `Create a new one instead` is there; `Create brain…` is not.
  - `names the second project when its team has the brain`: two connections → the text names the second project and Create a new one instead carries its `connectionId`.
  - `a search that fails leaves both plain choices`: `brain:discover` rejects → both buttons, no alert.
  - `a skipped step makes no offer`: `onboarding.brain: 'none'` with a discovered brain → `Skipped.`, one button `Open`.
  - `no project connected: one button`: only `Connect a project`.
- [ ] **Step 2:** `npx vitest run src/renderer/screens/GetStartedScreen.test.tsx` → the new ones FAIL.
- [ ] **Step 3: Implement.** Search only when the action is `create`: pass `[]` to the hook otherwise.
- [ ] **Step 4:** same command → PASS, all earlier tests too.
- [ ] **Step 5: Commit** `Get started: join an existing brain`.

### Task 3: The brain step's page

**Files:**
- Modify: `src/renderer/screens/BrainNewScreen.tsx` (props `way?: 'join'`, `connectionId?: string`), `src/renderer/App.tsx:54`, `src/renderer/screens/settings/BrainsSection.tsx:700` (export `JoinSharedBrain`)
- Test: `src/renderer/screens/BrainNewScreen.test.tsx`

**Interfaces:**
- Consumes: the screen type (Task 2), `useTeamBrains` (Task 1), `JoinSharedBrain(): JSX.Element`.

Behaviour: above the form, for the chosen project, `JoinCard` when its team has a brain. Then the create form with a link button `Join an existing brain…` under it, or, with `way: 'join'`, `JoinSharedBrain` with a link button `Create a new one instead`. The link buttons switch in place. `connectionId` is the project selected at first. Back and Skip for now stay in both.

- [ ] **Step 1: Write failing tests:**
  - `opens on the join form when asked`: `way="join"` → form `Join a shared brain`, no `Create brain` button; `Create a new one instead` switches to the create form.
  - `the create form offers joining`: click `Join an existing brain…` → form `Join a shared brain`.
  - `a team brain is offered above the create form`: region `Join a brain` with `Join`.
  - `opens on the project it was given`: two connections, `connectionId="c2"` → the select's value is `c2`.
  - `Back from the join screen returns to Get started`: from Get started, join way, submit a link, then `useStore.getState().back()` → `screen.kind === 'get-started'`.
- [ ] **Step 2:** `npx vitest run src/renderer/screens/BrainNewScreen.test.tsx` → the new ones FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** same command → PASS. Then `npm test && npm run typecheck && npm run lint` → all pass.
- [ ] **Step 5:** See it in the dev app (`SHELLIE_USER_DATA=<scratch folder> npm start`, window 960 × 600): the card with and without a team brain, and the page both ways.
- [ ] **Step 6:** Write `docs/changes/2026-12-17-join-brain-from-get-started.md` (what, how, verified, known gap: a brain on GitHub is not found by itself, its link or address is needed). Commit `Brain step: join or create`.
