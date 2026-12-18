# Brain in a Teams folder, step 2b: the guides on screen — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person shares or joins a brain through Teams or through git by following a guide that checks each step itself, and the brain's page says truthfully how the sharing is doing.

**Architecture:** One `Guide` component draws a list of steps; each way (share or join, Teams or git) is a pure function from what Shellie knows to steps, so the order and the ticks are tested without a screen. A hook polls `brain:teams:look` while a Teams guide waits. Sharing opens on a choice of two ways and shows only the chosen one after it. Main gains three small things the reviews of step 2a asked for.

**Tech Stack:** React + zustand, the existing `.step-card` styles, Vitest with `installFakeApi`.

**Spec:** `docs/superpowers/specs/2026-12-17-brain-in-teams-folder-design.md`, sections "Two ways, each a guide", "Joining from Get started", "Status", "Safety". Screens as approved by the owner on 2026-12-18: https://claude.ai/artifact/DqdQom1ePjtyGg4stt7nUi. What step 2a built: `docs/changes/2026-12-18-brain-folder-home.md`.

## Global Constraints

- After the choice, no field or word of the other way appears, except one link to change over ("Share through git instead").
- Steps already in order are ticked from the start. A step that is done ticks itself; nobody presses a button to have it checked again.
- The checks and sign-in behind the git steps do not change: no new behaviour in `share.ts`, `join.ts`, `repoSignIn.ts` or `githubSignIn.ts`.
- The channel warning is always shown before a folder is used: "**Everyone in this channel can read and change the brain**, customers and guests included. Pick a channel that fits what the brain holds."
- Nothing is written to a Teams folder before the person presses the button that says so.
- The readable copy is step 3: no screen mentions it.
- Never "up to date" while something is missing, failed or left undone.
- User-facing words: "Teams folder", never "bundle", "change file", "line", "head" or "marker". Short sentences; they/them for anyone.
- Every screen works at 960 × 600, in dark and light, and with the keyboard. A step's state is said in text for a screen reader, not only by its mark.
- Telemetry never carries a name, path or channel; `docs/telemetry.md` changes with the events.
- The Windows part of CI takes up to 19 of its 30 minutes: new tests that use real git are kept few.

## Review Focus

1. **OneDrive stops while the guide is open**: the first step unticks and says so; nothing chosen further on is lost. (Task 2, 3)
2. **The guide is left and opened again**, also while a share waits for its `/sync`: it opens at the first step not done, and the waiting share goes on. (Task 3)
3. **The person already has a brain for the project** that the channel holds one for: told plainly, with what to do, never a Join that is then refused. (Task 3, 4)
4. **The folder is there but its files are not**: "waiting for OneDrive", with no error and no endless spinner without words. (Task 4)
5. **A brain held for a secret nobody can name any more**: a way out that cannot be pressed by accident. (Task 1, 5)

---

### Task 1: What main still owes the screens

**Files:**
- Modify: `src/main/brain/share/folder/markers.ts`, `FolderSync.ts`, `scrubMarker.ts`, `shareFolder.ts`, `joinFromFolder.ts`; `src/main/brain/brainHandlers.ts`; `src/shared/ipc.ts`, `src/shared/brainShare.ts`
- Test: the test files beside them

**Interfaces:**
- `MarkerReads.read(folder, ms, o?: { first?: boolean })`: the look passes nothing and uses at most 2 of the 3 places; the syncer, share, join and take-over pass `first: true` and may use all 3, before any waiting look.
- `'brain:releaseHold': { args: [brainId: string]; result: void }`: only for `heldReason: 'scrub'`; removes the note of the unfinished scrub, then syncs. Refused for any other hold.
- `teamsSyncText(s)` gives, in this order: files waiting or missing or a page in the way (as now, with detail, Task 5); `wholeError` → "Shared through Teams · a full copy could not be written" (warn); `left > 0` → "Shared through Teams · N lost jobs were not run again" (warn); else up to date.

- [ ] **Step 1: Failing tests.** Three looks that hang leave a place for the syncer, and a fourth look waits; a `first` read goes before waiting looks; `releaseHold` ends a hold with a damaged note and the commits are sent, and rejects for `heldReason: 'secret'`; git and system errors before the lock in a share, and inside `joinFolder`, reach the person as a plain sentence with the original as `cause`; `teamsSyncText` for `wholeError` and `left`.
- [ ] **Step 2–4:** fail, implement, pass; typecheck, lint.
- [ ] **Step 5: Commit** `Brain folder guides: what main owes the screens`.

### Task 2: The guide and the Teams look

**Files:**
- Create: `src/renderer/components/brain/guide/Guide.tsx`, `guideSteps.ts`, `useTeamsLook.ts`, each with a test
- Modify: `src/renderer/styles/screens.css` (only what `.step-card` lacks: the warning mark and border)

**Interfaces:**

```ts
export type GuideState = 'done' | 'now' | 'problem' | 'todo';
export type GuideStep = { id: string; title: string; note?: string; state: GuideState };
/** The first step not done is `now` (or `problem` when its check failed); the ones after it are `todo`. */
export function ordered(steps: { id: string; title: string; note?: string; ok: boolean; problem?: boolean }[]): GuideStep[];
/** `children(step)` draws the open step's body; done and todo steps have none. */
export function Guide(p: { label: string; steps: GuideStep[]; children: (s: GuideStep) => ReactNode }): JSX.Element;

/** Asks now, then every 3 s while `active` and the window is visible; one question at a time. */
export function useTeamsLook(active: boolean): { look: TeamsLook | null; error: string | null; again: () => void };

export type TeamsPick = { path: string; name: string } | null;
export function oneDriveStep(look: TeamsLook | null): { ok: boolean; problem: boolean; title: string; note: string };
export function shareTeamsSteps(i: { look: TeamsLook | null; known: ReadonlySet<string>; pick: TeamsPick; checked: boolean; shared: boolean }): GuideStep[];
export function joinTeamsSteps(i: { look: TeamsLook | null; brain: TeamsBrain | null; joined: boolean }): GuideStep[];
```

- `oneDriveStep` words: missing "OneDrive isn't installed" · stopped "OneDrive isn't running", button Open OneDrive · personalOnly "OneDrive is signed in to a personal account only. Sign in to your work account." · ok "OneDrive is running".
- Share steps: OneDrive · Add the channel's folder to your OneDrive (done when `look.folders` has one; "I added another one" keeps step 2 open until a folder not in `known` appears) · Pick the channel folder · Check the brain · Share, and tell your colleagues.
- Join steps: OneDrive · The channel's folder is in your OneDrive (done when a brain folder is found) · The project is in Shellie · Git is installed (old: "This is git X. Shellie needs 2.33 or newer.") · Join.

- [ ] **Step 1: Failing tests:** `ordered` (all done, first failing, a done step after one not done stays `done`); each step list for each `TeamsLook` value; `Guide` names each state for a screen reader ("Done", "Now", "Needs you", "Later"); `useTeamsLook` asks at once and every 3 s, never twice at a time, stops when inactive, hidden or unmounted, and keeps the last answer when one fails.
- [ ] **Step 2–4:** fail, implement, pass. **Step 5: Commit** `Brain folder guides: the guide`.

### Task 3: Sharing: the choice and both guides

**Files:**
- Create: `src/renderer/components/brain/share/ShareChoice.tsx`, `ShareTeams.tsx`, `ShareGit.tsx`, `shareWait.ts` (the waiting map, `SyncLine`, `ShareProgress` and the secrets block moved out of `ShareDialog.tsx`), tests
- Modify: `ShareDialog.tsx` (opens on the choice, or on the way a waiting share used), `BrainScreen.tsx`

**Behaviour:**
- The choice, as mocked: "Through Teams" (A folder in your project's Teams channel. Everyone in the channel can use it. No extra sign-in. Needs the OneDrive app on each computer.) and "Through git" (A repo on GitHub, Azure DevOps or another git host. Everyone needs an account with access to the repo. Each computer signs in once. Works without OneDrive.). Teams is the main button.
- **Teams:** step 2 shows the three numbered lines, Open Teams and "Choose the folder myself" (`brain:pickFolder`, then `brain:teams:inspect`). Step 3 lists `look.folders` as radios, with the channel warning above "Use this folder". A folder outside OneDrive: "Nothing seems to sync this folder. Colleagues only get the brain if something does." and a second press to go on. Step 4 and 5 run `brain:shareFolder`: `syncing` waits as today, `secrets` shows the scrub block, `oldGit` the setup help. Shared: the text to paste, Copy the text, Open the channel, Done.
- **A brain is there already:** when a found brain has the same `connectionId` as this one (whatever its folder is called), or the result is `hasBrain`: "This channel already has a brain for X, shared by your team. To use it, archive your own brain first (Settings › X › Brains), then join." No Share button for that folder.
- **Git:** steps Git is installed (`setup:check`) · Where the repo lives (today's three radios and fields) · The repo opens from this computer (token field when `needsToken`) · Check the brain · Share, and send the join link. Same calls and words as today.

- [ ] **Step 1: Failing tests:** the choice shows no field; each way shows no word of the other but the one link; every result of both share calls; a wait on `/sync` survives closing and opens on the same way; the warning stands before the button; a folder outside OneDrive needs two presses; a team brain under another folder name is seen. Today's `ShareDialog` tests pass after one click on "Share through git".
- [ ] **Step 2–4:** fail, implement, pass. **Step 5: Commit** `Brain folder guides: sharing`.

### Task 4: Joining: the choice, the guides and the card

**Files:**
- Create: `src/renderer/components/brain/join/JoinChoice.tsx`, `JoinTeams.tsx`, `JoinGit.tsx`, tests
- Modify: `BrainJoinScreen.tsx`, `store.ts` (`{ kind: 'brain-join'; link?: string; folder?: string; way?: 'teams' | 'git'; via?; from? }`), `useTeamBrains.ts`, `JoinCard.tsx`, `BrainsBand.tsx`, `TaskNav.tsx`, `GetStartedScreen.tsx`, `BrainNewScreen.tsx`, `settings/BrainsSection.tsx`, `test-helpers/fakeApi.ts`

**Behaviour:**
- `TeamBrain.brain` becomes `{ way: 'git'; name; joinLink } | { way: 'teams'; name; folder }`. `useTeamBrains` asks `brain:teams:look` once per mount beside `brain:discover`; a git brain wins when both are found. A look that fails hides nothing.
- A link opens the git guide, the card the guide of its way, "Join a shared brain" (Settings, Get started, the create page) the choice. "I have a link or a repo address instead" changes over from Teams.
- **Teams guide:** one found brain is picked by itself, several are radios. Not ready: "OneDrive is still bringing the folder's files. Shellie goes on when they are here." Project not in Shellie: Add project, and the guide goes on when it is added. Already have one: the sentence of Task 3. Joining shows "N of M" from `brain:joinProgress`, and "A first download can take a while." After a join inside first-run setup the next step follows as today.
- **Git guide:** today's `BrainJoinScreen` parts as steps: Git is installed · Sign in · The project is in Shellie · Join.

- [ ] **Step 1: Failing tests** for each line above, plus: the card of a Teams brain opens at the first step not done; a brain that arrives while the guide waits moves it on; today's `BrainJoinScreen` tests pass with the link route unchanged.
- [ ] **Step 2–4:** fail, implement, pass. **Step 5: Commit** `Brain folder guides: joining`.

### Task 5: Status, held brains and settings

**Files:**
- Create: `src/renderer/components/brain/FolderStatus.tsx`, test
- Modify: `SharedStatus.tsx`, `sourcesModel.ts`, `SharingControls.tsx`, `BrainHealth.tsx` (`ScrubForm`), `src/shared/brainShare.ts`

**Behaviour** (one status at a time, with its button):

| State | Words | Button |
|---|---|---|
| just sent | Sent to the Teams folder 14:32 · OneDrive uploads it from there | |
| `noOneDrive` | OneDrive isn't running · changes will go when it does | Open OneDrive |
| `noFolder` | Can't find the Teams folder | Choose it again |
| `waiting` | Waiting for a file from Anna, since 11:05 | |
| `dirtySince` over 15 min | "<page>" is in the way of a colleague's change · Shellie updates when it is saved | |
| `missing` | Files are gone from the Teams folder | Fill the folder again (asks first) |
| held, `scrub` | Nothing is sent until you remove the secret again | Remove it · I can't name it any more |

- "Choose it again" takes a folder through `brain:teams:inspect` and a new channel `'brain:relinkFolder': { args: [brainId, folder]; result: void }`, which refuses a folder whose id is not the brain's.
- "I can't name it any more" opens a confirm: "Shellie could not finish removing a secret. Changes that wait may still hold it, and what is sent to the Teams folder cannot be taken back." with "I checked what waits. Send it" → `brain:releaseHold`.
- After a scrub, its `note` is shown. A repeated scrub that ended a hold says "Done. Nothing that waits holds it any more." instead of "No file held that value".
- Settings: "Shared through a Teams folder, kept by X"; Stop sharing says the folder stays, and to delete it in Teams to end it for everyone.

- [ ] **Step 1: Failing tests** for every row, the order when several hold, `relinkFolder` in main (right id, wrong id, no marker), and both confirms (nothing happens before the second press).
- [ ] **Step 2–4:** fail, implement, pass. **Step 5: Commit** `Brain folder guides: status`.

### Task 6: In the app, docs

**Files:** `docs/changes/<date>-brain-folder-guides.md`, `docs/telemetry.md`, the spec (its calls that changed)

- [ ] **Step 1:** `brain.guide` telemetry: `way` (`teams|git`), `kind` (`share|join`), `step` (its id), `outcome` (`opened|done|left`), so the owner sees where people stop. Test and docs.
- [ ] **Step 2:** Full `npm test`, typecheck, lint.
- [ ] **Step 3: App check** with two data folders and a plain folder standing in for Teams (recipe: the step 2a change note): the choice, share, join from the card, a colleague's page arriving, OneDrive "stopped", the folder moved away and chosen again. Screenshots of each at 960 × 600 and 1440 × 900, dark and light, read for cut-off text.
- [ ] **Step 4:** Change note, with what was never seen for real. **Commit** `Brain folder guides: docs and app check`.

## After the plan

The two-laptop test with the owner on a real Teams channel (one Windows) comes before this is released to everyone. Until it has passed, the choice shows Teams only with the setting `teamsSharing` (default off, Settings › Appearance, "Try sharing a brain through Teams"); Task 3 adds it, and joining and the card follow it too. It goes away after the test.
