# Joining a brain on GitHub: sign in inside Shellie

Asked for: teammates find it hard to join a brain shared in a private GitHub repo; they fail to sign in to GitHub.
A teammate (2026-12-04) had no GitHub login on his machine at all: git not signed in, the GitHub CLI without an
account. Joining ended on a bare token field; `gh auth login` in a terminal showed a one-time code he took for an MFA
prompt he had never set up. Spec `docs/superpowers/specs/2026-12-04-join-github-sign-in-design.md`, plan
`docs/superpowers/plans/2026-12-04-join-github-sign-in.md`.

## What changed

- **Sign in with GitHub on the join page** (`GithubSignIn.tsx`, `BrainJoinScreen.tsx`). For a github.com repo nothing
  on the machine opens, the page shows a button instead of the token field. Shellie asks GitHub a short code
  (GitHub's device flow, `share/githubDeviceFlow.ts`), opens GitHub's page in the browser, shows the code with Copy,
  and says that GitHub may also ask to sign in and may email a code of its own. When the person has approved, the
  page looks at the repo again by itself. The token field is still there, behind "Other ways: enter a token".
- **What stops the account is said** (`githubApi().diagnose`, `joinGithubInfo` in `share/githubSignIn.ts`): git says
  "not found" for a wrong account, an unaccepted invitation and a wrong address alike, so main asks GitHub's API.
  The page then says "signed in as X, and that account cannot see owner/repo" (with Copy my account name, Check
  again, Use another account), "Y invited X" with **Accept and continue**, "X can read but not add" (caught before
  Join: `git ls-remote` opens for a read-only account, the first push would not), single sign-on to authorize, or an
  organization that has to approve the app.
- **One GitHub sign-in per machine** (`GithubSignInStore`, `github-sign-in.json`, the token encrypted with
  safeStorage). It is the third, silent step of the sign-in search (`findSignIn`): git as it is, the GitHub CLI's
  accounts, then this. A brain joined with it records `signIn: { kind: 'shellie', user }` and syncs with it; the
  sharing line says "signed in as X (Shellie)". Share uses it too when it is there (no button in the Share dialog).
- **A sign-in that ended** (`BrainSync` dep `signInEnded`, `BrainSharing.signInEnded`): when such a brain is refused,
  main asks GitHub who the sign-in is. No answer: the sign-in is forgotten, the brain's status says "Your GitHub
  sign-in ended" with **Sign in again** (the same flow in a panel under the header; a sync follows).
- **The token advice** names a classic token with the `repo` scope: a fine-grained token cannot open a repo under
  another person's account.
- **The GitHub app**: an OAuth App of the owner, device flow on; its client id (not a secret) is `GITHUB_CLIENT_ID`
  in `src/shared/githubApp.ts`, `SHELLIE_GITHUB_CLIENT_ID` overrides it. With an empty id nothing of this is offered.
  Scope `repo`: GitHub has no narrower grant that can push to a private repo; the page says so.
- IPC: `brain:githubSignIn:start|cancel|openPage|signOut|acceptInvitation`, event `brain:githubSignIn`. The token
  never reaches the renderer, a command line, a log or telemetry. Only `https://github.com/` pages are opened, and
  only on the person's click.
- Telemetry: `brain.githubSignIn` and `brain.joinProblem` (`docs/telemetry.md`).

## After the review

- A sign-in that is gone is the reason whatever git says: without it such a brain syncs as git is on the machine,
  and another account there is answered "repository not found" ("Can't reach"), so `signInEnded` is asked for an
  unreachable server too, an ended sign-in shows as "Your GitHub sign-in ended", and only a sync the server took
  clears the note.
- A cancel while GitHub is still asked for a code stops the sign-in (no browser opens, nothing is saved), from main
  and when the page is left.
- After approving, accepting an invitation or Check again, the block says "Looking at the repo…" until main
  answers, instead of showing its buttons again.
- GitHub's API gets fifteen seconds to answer.

## Decided without the owner

- One sign-in per machine; "Use another account" on the join page replaces it for every brain that uses it.
- Sign-out is only on the join page ("Use another account"); Shellie cannot revoke the grant on GitHub (that needs
  the client secret), it forgets the token on this machine.
- A read-only account is stopped before Join, only when Shellie's own sign-in is the one in play.
- "Sign in again" is a panel under the brain's header, not on the Settings sharing line.
- When GitHub's API says the account can open the repo and git still cannot, the page says so and offers Check again.

## Verified

- Unit tests: the device flow's states (pending, slow down, expired, denied, a failed poll, cancel, a second start),
  the store, each answer of `diagnose`, the search order with the new step, what a preview says, the controller
  behind the IPC, the join page's states, the sync flag and the status line. `npm run typecheck`, `npm run lint`.
- In a dev app on macOS (scratch data, mock keychain) with the real client id: the join page of a github.com repo
  nothing opens shows the button; a click gets a real code from GitHub and shows the code step; Cancel brings the
  button back.

## Not verified

- A sign-in carried to its end (approving on GitHub), and so: joining with it, a sync with it, the account
  messages against real GitHub (no access, an invitation accepted in place, read only), "Sign in again" on a brain.
  The owner approving in the browser is the first real run.

## Known gaps

- Windows is not verified.
- An account that lost the repo while its sign-in is good shows as "Can't reach" (git answers "not found", not an
  auth failure); "X can no longer open this repo" shows only for a real refusal.
- A waiting invitation to an organization (not to the repo) is not seen: listing those needs a wider scope.
- What GitHub answers for an organization that restricts OAuth apps was not seen for real; unrecognized, it shows
  as no access.
- GitHub drops a token unused for a year, and the oldest when one person signs in more than ten times.
- A mistyped address still reads as no access; the text says to check the address.
- Left from the review: a decrypt failure of the stored token forgets the sign-in; a failed "who is this" call right
  after approving drops the token (the flow is done again); a renamed or moved repo shows "GitHub says X can open
  this repo, but git could not"; the single sign-on link is not checked to be a GitHub page (it goes through the
  window's link rules); invitations are read up to 100; `joinGithubInfo`'s call in `inspectOwnRepo` has no test of
  its own.
- After "Sign in again" as another account, the brain's sharing line keeps the old account's name.
