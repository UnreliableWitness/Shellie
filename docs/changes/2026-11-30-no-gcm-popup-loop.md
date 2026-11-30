# Joining a GitHub brain: no Git Credential Manager sign-in loop

A colleague on Windows joining a brain shared in a GitHub repo got Git Credential Manager's "Connect to GitHub"
window over and over: the browser said "Authentication Succeeded", and Shellie showed the window again.

## Why

Finding a sign-in (`findSignIn` in `brain/share/repoSignIn.ts`) first runs `git ls-remote` with git as it is, then
once per GitHub CLI account, and joining then clones and reads `brain/origin.json`. Only `GIT_TERMINAL_PROMPT=0` was
set, which does not stop GCM's window. So each of those git calls that the signed-in account could not open (a repo
the account has no access to yet answers "not found") opened the window again, before the GitHub CLI's accounts,
which can open it, were reached.

## What changed

- `NO_PROMPT` (`GIT_SSH_COMMAND` in batch mode, `GCM_INTERACTIVE=never`) for every git call while finding a sign-in
  and joining (`findSignIn`, the peek clone, the join clone).
- `tokenEnv` adds `GCM_INTERACTIVE=never`: a call that carries a GitHub CLI or typed token never asks either.
- When nothing opens the repo, the join page says to check access (an invitation to accept on GitHub), sign in with
  `gh auth login`, or enter a token.

## Behaviour change

A machine whose git has never signed in to GitHub, and with no GitHub CLI login, no longer gets GCM's window when
joining; it gets the token field with that hint. Syncs of a brain joined with git as it is are unchanged.

## Verified

- Unit test: every probe of `findSignIn` and every token env carries `GCM_INTERACTIVE=never`. Brain share tests,
  join screen tests, typecheck and lint pass.

## Not verified

- Not run on Windows with GCM; that GCM honours `GCM_INTERACTIVE=never` is from its documentation.
