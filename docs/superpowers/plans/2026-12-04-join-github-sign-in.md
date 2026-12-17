# Join a brain: sign in to GitHub inside Shellie — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A teammate with no GitHub login on the machine joins a GitHub brain with a button, a code and their browser, and is told what is wrong when signing in is not the problem.

**Architecture:** Main runs GitHub's OAuth device flow and keeps one encrypted GitHub sign-in per machine; `findSignIn` tries it as a third silent step and records it on the brain as `{ kind: 'shellie', user }`. After a sign-in main asks GitHub's REST API what the account may do with the repo and the join screen shows that. The token never reaches the renderer.

**Tech Stack:** Electron main (TypeScript, `fetch`), zod, React, Vitest. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-04-join-github-sign-in-design.md`

## Global Constraints

- Only `github.com` over https. Other hosts and Azure DevOps links behave as today.
- Client id: `GITHUB_CLIENT_ID` in `src/shared/githubApp.ts`, `process.env.SHELLIE_GITHUB_CLIENT_ID` overrides it in main. Empty: no button, no third step, joining as today. It ships empty until the owner sends an OAuth App id (`Ov23…`); the id received so far (`Iv23…`) is a GitHub App's and is not used.
- Scope asked: `repo`.
- No token in the renderer, on a command line, in a log or in telemetry. No account or repo name in telemetry.
- Nothing opens the browser except the person's click.
- git as it is and the GitHub CLI are tried first, as today.
- Formatting is oxfmt (`npm run lint` checks it). Checks: `npm run typecheck`, `npm run lint`, touched tests with `npx vitest run <file>`.
- Change note `docs/changes/2026-12-04-join-github-sign-in.md`; `docs/telemetry.md` kept in sync.

## Review Focus

1. The person closes the browser tab or never approves: the flow ends as `expired` at `expiresAt`, the screen offers the button again (Task 1).
2. GitHub or the network fails mid-poll (a thrown `fetch`, a 5xx): polling goes on until expiry, one failure does not end it (Task 1).
3. The person leaves the join screen while waiting: the flow is cancelled, a token arriving later is not saved (Tasks 1, 5).
4. Token encryption is not available on the machine: the sign-in fails with the store's words, nothing is written in clear (Task 2).
5. The repo address in the link has other letter case than GitHub's (`Owner/Brain`): the invitation is still matched (Task 3).

---

### Task 1: The device flow

**Files:** Create `src/shared/githubApp.ts`, `src/main/brain/share/githubDeviceFlow.ts`, `src/main/brain/share/githubDeviceFlow.test.ts`.

**Interfaces — produces:**

```ts
// src/shared/githubApp.ts
export const GITHUB_CLIENT_ID = '';
export const GITHUB_HOST = 'github.com';
export type GithubSignInState =
  | { state: 'waiting'; userCode: string; verificationUri: string }
  | { state: 'done'; user: string }
  | { state: 'expired' | 'denied' | 'cancelled' }
  | { state: 'failed'; message: string };

// githubDeviceFlow.ts
export type FlowDeps = {
  clientId: string;
  fetch: typeof fetch;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};
export class GithubDeviceFlow {
  constructor(d: FlowDeps);
  /** Asks a code; resolves once GitHub gave one. `finished` settles with the token, or the end state. Cancels a running flow. */
  start(): Promise<{
    userCode: string;
    verificationUri: string;
    finished: Promise<{ token: string } | { state: 'expired' | 'denied' | 'cancelled' } | { state: 'failed'; message: string }>;
  }>;
  cancel(): void;
}
```

Requests: `POST https://github.com/login/device/code` and `POST https://github.com/login/oauth/access_token`, both `Accept: application/json`, form body; the second with `grant_type=urn:ietf:params:oauth:grant-type:device_code`. Poll at `interval` seconds; `authorization_pending` goes on; `slow_down` adds 5 s; `expired_token` or `now() >= expiresAt` → `expired`; `access_denied` → `denied`; `device_flow_disabled`/`incorrect_client_credentials` → `failed` with "Shellie's GitHub sign-in is not set up"; a thrown fetch or non-JSON answer while polling goes on.

- [ ] Tests (fake fetch, fake clock, `sleep` advancing the clock): `gives the code and the page`, `polls until GitHub gives a token`, `slow_down waits five seconds longer` (assert the sleep lengths `[5000, 10000]`), `ends as expired at expiresAt`, `ends as denied`, `a failed poll does not end it`, `cancel ends it as cancelled and a later token is dropped`, `a second start cancels the first`, `a refused client id fails with words`.
- [ ] Run, see them fail; implement; run, pass; commit.

### Task 2: The machine's sign-in, and what GitHub says about a repo

**Files:** Create `src/main/brain/share/githubSignIn.ts`, `githubSignIn.test.ts`.

**Interfaces — produces:**

```ts
export class GithubSignInStore {            // `github-sign-in.json`, token encrypted as RepoTokenStore does
  constructor(filePath: string, crypto: TokenCrypto);
  load(): Promise<{ recovered: boolean; backup?: string }>;
  user(): string | null;                    // no decrypt
  token(): Promise<string | null>;
  set(user: string, token: string): Promise<void>;   // throws TokenUnavailableError when encryption is unavailable
  clear(): Promise<void>;
}
export type RepoProblem =
  | { kind: 'ok' }
  | { kind: 'readOnly' }
  | { kind: 'invited'; invitationId: number; inviter: string }
  | { kind: 'noAccess' }
  | { kind: 'sso'; url: string | null }
  | { kind: 'appRestricted' }
  | { kind: 'signedOut' }
  | { kind: 'failed'; message: string };
export type GithubApi = {
  login(token: string): Promise<string | null>;                    // GET /user; null on 401
  diagnose(token: string, repo: { owner: string; name: string }): Promise<RepoProblem>;
  accept(token: string, invitationId: number): Promise<void>;      // PATCH /user/repository_invitations/{id}
};
export function githubApi(fetchFn?: typeof fetch): GithubApi;
```

`diagnose` as the spec's "Main" section: 200 → `permissions.push` ? `ok` : `readOnly`; 404 → invitations (`per_page=100`), match `repository.full_name` to `owner/name` case-insensitively; 403 with `x-github-sso` → `sso` (url from `url=` in the header); 403/429 with `x-ratelimit-remaining: 0` → `failed`; 403 whose body message matches `/OAuth App access restrictions/i` → `appRestricted`; other 403 → `noAccess`; 401 → `signedOut`; a thrown fetch → `failed`. Headers: `Authorization: Bearer`, `Accept: application/vnd.github+json`, `User-Agent: Shellie`.

- [ ] Tests: store round trip, `set` refused without encryption and nothing written, `clear`; one test per `diagnose` branch above including `matches an invitation whatever the letter case`; `accept` sends the PATCH.
- [ ] Fail, implement, pass, commit.

### Task 3: The third step of the sign-in search

**Files:** Modify `src/shared/brain.ts` (`BrainRepoSignInSchema` gains `{ kind: 'shellie', user }`), `src/main/brain/share/repoSignIn.ts`, `repoSignIn.test.ts`, `src/renderer/components/brain/SharingControls.tsx` (line: ", signed in as <user> (Shellie)").

**Interfaces:** `RepoSignInDeps` gains `github?: { user(): string | null; token(): Promise<string | null> }`. In `findSignIn`, after the GitHub CLI accounts, when `repo.host === 'github.com'` and `github.user()` is set: push `Shellie's GitHub sign-in as <user>` on `tried`, probe with `tokenEnv`; opens → `{ signIn: { kind: 'shellie', user }, env, heads }`. `NeedsToken` gains `shellieUser?: string` (the account that was tried). `signInEnv` reads `github.token()` for kind `shellie`.

- [ ] Tests: `Shellie's sign-in opens what git and the GitHub CLI cannot`, `it is not tried for another host`, `it is tried last`, `needsToken names the Shellie account that could not open it`, `a shellie brain's env carries the stored token`, every probe still carries `GCM_INTERACTIVE=never`.
- [ ] Fail, implement, pass, commit.

### Task 4: Join preview carries the diagnosis; IPC

**Files:** Modify `src/shared/brainShare.ts`, `src/shared/ipc.ts`, `src/main/brain/share/join.ts`, `join.test.ts`, `src/main/brain/brainHandlers.ts`, `src/main.ts`, `src/preload.ts` if channels are listed there, handler tests' harness.

**Interfaces — produces:**

```ts
// JoinPreview gains
github?: {
  /** False while GITHUB_CLIENT_ID is empty: no button. */
  available: boolean;
  user: string | null;
  problem?: Exclude<RepoProblem, { kind: 'ok' } | { kind: 'signedOut' }>;   // type moved to shared/githubApp.ts
};
// IPC
'brain:githubSignIn:start': { args: []; result: { userCode: string; verificationUri: string } };
'brain:githubSignIn:cancel': { args: []; result: void };
'brain:githubSignIn:signOut': { args: []; result: void };
'brain:githubSignIn:openPage': { args: []; result: void };          // the running flow's page again
'brain:githubSignIn:acceptInvitation': { args: [invitationId: number]; result: void };
// event
'brain:githubSignIn': GithubSignInState;
```

`JoinDeps` gains `github?: { available: boolean; store: GithubSignInStore; api: GithubApi }`. `inspectOwnRepo` for a github.com https repo: on `needsToken`, when a Shellie user is stored run `diagnose` and put the problem on the preview (`signedOut` → clear the store, `user: null`); when `found.signIn.kind === 'shellie'` run `diagnose` and, on `readOnly`, return `needsToken: true` with that problem (Join is blocked). `ok` while git failed keeps git's message. `start` handler: flow.start(), `openExternal(verificationUri)`, broadcast `waiting`; on `finished` with a token: `api.login` → `store.set` → broadcast `done`; else broadcast the end state. Telemetry `brain.githubSignIn` `{ outcome }` and `brain.joinProblem` `{ problem }` once per preview that has one.

- [ ] Tests (join.test.ts, fakes for store and api): `a stored account without access is named with noAccess`, `a waiting invitation is on the preview`, `a read-only account does not reach Join`, `a dead sign-in is cleared and the button comes back`, `no github block for another host`, `available is false without a client id`; handler test: `start opens the page and done follows a token`, `a cancelled flow saves nothing`.
- [ ] Fail, implement, wire in `main.ts` (store file in userData, loaded with the other stores; `github` into `repoSignIn` deps), pass, typecheck, commit.

### Task 5: The join screen

**Files:** Create `src/renderer/components/brain/GithubSignIn.tsx` (+ test); modify `src/renderer/screens/BrainJoinScreen.tsx`, `BrainJoinScreen.test.tsx`, the brain CSS file the join screen uses.

Behaviour and words: the spec's "The join screen" section, verbatim where it gives text. `GithubSignIn` props: `{ repoLabel: string; github: NonNullable<JoinPreview['github']>; onChanged: () => void }` (`onChanged` re-asks the preview). It subscribes to `brain:githubSignIn`; `done` → `onChanged()`; unmount while waiting → `brain:githubSignIn:cancel`. Code shown with the existing `CopyField`. "Other ways: enter a token" toggles today's token form, whose advice becomes: "a classic token with the repo scope (a fine-grained token only works when the repo's owner is you or an organization)". When `github` is absent or `available` is false the screen is exactly today's.

- [ ] Tests: `shows the button when nothing opens a GitHub repo`, `shows the code and what GitHub may ask after the click`, `asks the preview again when the sign-in is done`, `names the account and offers to copy it when it has no access`, `accepts a waiting invitation and continues`, `says read-only`, `expired offers the button again`, `leaving while waiting cancels`, `the token field is behind Other ways`, `without the app the screen is today's`.
- [ ] Fail, implement, pass, commit.

### Task 6: A sync that can no longer sign in

**Files:** Modify `src/main/brain/share/BrainSync.ts` (or where `unauthorized` is set), its test, `src/shared/brain.ts` (`BrainSharing.signInEnded?: boolean`), `src/renderer/components/brain/SharedStatus.tsx`, `SharingControls.tsx`.

When a brain with `signIn.kind === 'shellie'` goes `unauthorized`: `api.login(token)` once; null → `store.clear()`, `signInEnded: true`; else `signInEnded: false`. `SharedStatus`: ended → "Your GitHub sign-in ended" with **Sign in again** (the `GithubSignIn` flow in a small dialog; `done` → `brain:syncNow`); not ended → "<user> can no longer open this repo". A later good sync clears the flag.

- [ ] Tests: `an ended sign-in is cleared and flagged`, `lost access keeps the sign-in`, `a good sync clears the flag`, the two status lines.
- [ ] Fail, implement, pass, commit.

### Task 7: Docs and the whole check

- [ ] `docs/telemetry.md`: the two events. `docs/changes/2026-12-04-join-github-sign-in.md`: what changed, calls made without the owner, verified, known gaps (from the spec's Known limits; client id empty until an OAuth App id arrives; Windows unverified).
- [ ] `npm run typecheck`, `npm run lint`, `npx vitest run src/main/brain/share src/renderer/screens/BrainJoinScreen.test.tsx src/renderer/components/brain`.
- [ ] Dev app with `SHELLIE_USER_DATA` on a scratch folder and `SHELLIE_GITHUB_CLIENT_ID` set, own CDP port: the join screen for a github.com repo nothing opens shows the button and, after the click, a real code from GitHub. A full sign-in and join only with an OAuth App id.
- [ ] Commit.
