# Joining a brain on GitHub: sign in inside Shellie

2026-12-04. Asked by the owner: teammates find it hard to join a brain shared in a private GitHub repo; they fail to
sign in to GitHub. Make the flow support them.

## Why

A teammate's machine often has no GitHub login at all (Maxime, 2026-12-04: git not signed in, GitHub CLI without an
account). Joining then ends on a bare token field and a paragraph of advice. The ways out are all outside Shellie and
all hard: `gh auth login` in a terminal (its one-time code was taken for an MFA prompt), or a hand-made token, for
which the advice names a fine-grained token, a kind that cannot open a repo under another person's account. Git
Credential Manager's window is switched off since v1.153.0 because it looped. And GitHub answers "not found" for a
wrong account, an invitation not yet accepted and a mistyped address alike, so Shellie cannot say which it is.

## Goals

- A teammate with nothing set up joins a GitHub brain with a button, a code and their browser. No terminal, no
  GitHub CLI, no hand-made token.
- When signing in is not the problem, Shellie says what is: which account they are, that it has no access, or that an
  invitation waits, and lets them accept it in place.
- Every code the person meets is explained where they meet it.

## Non-goals

- Hosts other than github.com (GitHub Enterprise, GitLab): they keep the token step.
- An account picker, or several GitHub accounts signed in to Shellie at once.
- Inviting teammates from Shellie (the owner invites on GitHub).
- The button in the Share dialog. A machine already signed in through Shellie does share with that sign-in, since
  the search is the same; only the button is left out.

## Anti-goals

- A token in the renderer, on a command line, in a log or in telemetry.
- A second prompt loop: nothing here opens a window by itself; the browser opens only on the person's click.
- Making it worse for a machine that works today: git as it is and the GitHub CLI are still tried first, silently.

## Approaches

1. **Sign in with GitHub inside Shellie (chosen by the owner).** GitHub's device flow: Shellie shows a code, the
   person approves in their browser, Shellie holds the token and can ask GitHub who they are and what they may see.
   Needs a GitHub OAuth app registered once by the owner.
2. Guide the person through `gh auth login` in a Shellie terminal. No app to register, but needs the GitHub CLI
   installed, and gives no diagnosis.
3. Git Credential Manager's window behind a button. Least work; Windows only, the window that looped, no diagnosis.

## Design

### The GitHub app

An **OAuth app** (not a GitHub App: its user tokens only see repos the app is installed on), device flow enabled,
registered by the owner. Its client id is not a secret: a constant in `src/shared/`, with `SHELLIE_GITHUB_CLIENT_ID`
overriding it for tests and dev. Scope asked: `repo` (GitHub has no narrower scope that can push to a private repo;
the consent page says "full control of private repositories", and the join screen says in a line why).
Such a token has no expiry date; it ends when the person revokes the app on GitHub, when it goes unused for a
year, or when the same person signs in more than ten times (GitHub drops the oldest). Shellie cannot revoke it (that
needs the client secret, which the app does not have): signing out forgets it on this machine only.

**While the constant is empty** (the app is not registered yet) the button is not shown and joining is as today, so
this can merge before the client id exists. *(Claude's call.)*

### Main: `src/main/brain/share/githubSignIn.ts`

- `GithubDeviceFlow` (takes `fetch`, a clock and a sleep, for tests):
  - `start()`: `POST https://github.com/login/device/code` → `{ userCode, verificationUri, expiresAt, interval }`.
  - polling `POST https://github.com/login/oauth/access_token` at the interval; `authorization_pending` goes on,
    `slow_down` adds five seconds, `expired_token` and `access_denied` end it with words for the person; `cancel()`
    stops it. One flow at a time; starting a new one cancels the old.
  - on a token: `GET https://api.github.com/user` for the login, then the sign-in is saved.
- `GithubSignInStore`: the machine's one GitHub sign-in, `{ host: 'github.com', user, token }`, the token encrypted
  with safeStorage in `github-sign-in.json` (as `RepoTokenStore` does). `get`, `set`, `clear`.
- `diagnose(repo)` with the saved token. It runs whenever Shellie's own sign-in is the one in play: when nothing
  opens the repo, and also when Shellie's sign-in does open it (`git ls-remote` succeeds on read access alone, so
  only this catches an account that cannot push). It does not run for git as it is or a GitHub CLI account.
  *(Claude's call.)*
  - `GET /repos/{owner}/{name}`: 200 with `permissions.push` → `ok`; 200 without → `readOnly`, which blocks Join.
  - 404 → `GET /user/repository_invitations`; one for this repo → `invited` (its id and who invited); none →
    `noAccess`.
  - 403: with an `X-GitHub-SSO` header → `sso` ("authorize Shellie for the organization's single sign-on", with
    the header's link); a rate limit → `failed` with GitHub's words; a body naming OAuth app access restrictions →
    `appRestricted` ("an owner of <org> must approve Shellie"); any other → `noAccess`. What the restriction's body
    looks like is to be checked against a real organization; until seen, it falls to `noAccess`.
  - 401 → the sign-in is cleared, `signedOut`.
  - `ok` while git still fails: git's own message is shown (`cantReach`), as today.
- `acceptInvitation(id)`: `PATCH /user/repository_invitations/{id}`.

### The sign-in search (`findSignIn`)

A third silent step, after git as it is and the GitHub CLI accounts, for github.com over https: Shellie's own
sign-in. It is recorded on the brain as `signIn: { kind: 'shellie', user }` (a new member of `BrainRepoSignIn`);
`signInEnv` reads the token from `GithubSignInStore`, so syncs sign in the same way and one sign-in serves every
brain on the machine. The machine has one sign-in: `user` on a brain is for display, and after "Use another
account" every such brain signs in with the new account (one it cannot open shows "Can't sign in"). *(Claude's
call.)* `tried` gains "Shellie's GitHub sign-in as <user>". When a sync of such a brain fails on access, main asks `GET /user` once: a 401 means the sign-in ended (the
store is cleared, the brain's sharing line says so with **Sign in again**, which runs the same flow); anything else
means the account lost access to this repo, said in those words, and the store is kept. *(Claude's call.)*

### IPC

- `brain:githubSignIn:start` → `{ userCode, verificationUri }`; main opens the browser at `verificationUri`.
- event `brain:githubSignIn` → `{ state: 'waiting' | 'done' | 'expired' | 'denied' | 'failed', user?, message? }`.
- `brain:githubSignIn:cancel`, `brain:githubSignIn:signOut`.
- `brain:previewJoin` on a github.com repo nothing opens returns, beside `needsToken`, `github: { user: string |
  null, problem?: 'noAccess' | 'invited' | 'readOnly', invitationId?, inviter? }`.
- `brain:githubSignIn:acceptInvitation(id)`.

The token never crosses to the renderer.

### The join screen (`BrainJoinScreen`), for a github.com repo nothing opens

Not signed in:

```
Join a brain
You need to sign in to GitHub to open unreliablewitness/brain.

[ Sign in with GitHub ]
Shellie asks GitHub for access to your repositories, to read and add to this brain.

Other ways: enter a token
```

After the click (browser opened by main):

```
1. Copy this code:   AB12-CD34   [Copy]
2. Paste it on the GitHub page that opened.   [Open the page again]
GitHub may first ask you to sign in, and may email you a code to check it is you. That is GitHub, not Shellie.
Waiting for GitHub…                                        [Cancel]
```

On `done` the preview is asked again by itself. Then one of:

- it opens: the brain's name and **Join**, as today, with "Signed in to GitHub as maxime-x".
- `invited`: "<inviter> invited maxime-x to this repo." **[Accept and continue]**
- `noAccess`: "You are signed in as maxime-x, and that account cannot see unreliablewitness/brain. Ask its owner to
  invite maxime-x, or check the address." **[Copy my account name]** **[Check again]** **[Use another account]**
- `readOnly`: "maxime-x can read this repo but not add to it. Ask its owner for write access." **[Check again]**

"Use another account" forgets the sign-in on this machine and starts again; its text says to switch account on
github.com in the browser first, since GitHub's page uses whichever account the browser is signed in to. It is the
only place to sign out; the brain's sharing line shows "signed in as maxime-x (Shellie)".

"Other ways: enter a token" opens the token field of today. Its advice changes to: a classic token with the `repo`
scope; a fine-grained token only works when the repo's owner is you or an organization. The "Tried: …" list stays
there. Leaving the screen cancels a waiting flow.

Other hosts and Azure DevOps links: unchanged.

### Telemetry

`brain.githubSignIn` with outcome (`done`, `expired`, `denied`, `failed`, `cancelled`) and
`brain.joinProblem` with the problem kind. No account or repo names. `docs/telemetry.md` updated.

## Left to the builder

File and component names, the exact words, CSS, how the waiting state animates (reuse the share bar), test layout.

## Verification

Unit tests: the device flow's states with a fake `fetch`, the store, `diagnose`, the search order with the new step,
the join screen's states. Against real GitHub from a dev app on this Mac once the client id exists, with git's own
login switched off: sign in, a repo with no access, an invitation accepted in place, join, a sync. Windows is not
available here and stays unverified.

## Known limits

- An organization that restricts third-party OAuth apps hides its repos from Shellie's sign-in until an owner
  approves the app; shown as `appRestricted` when GitHub says so, else as `noAccess`.
- A waiting invitation to an organization (not to the repo) is not seen: listing those needs a wider scope. It
  shows as `noAccess`.
- `repo` is a broad scope. The alternative (a GitHub App installed per repo) puts the burden on every brain owner.
- A mistyped address still looks like `noAccess`; the message says to check the address.
