# The first commit in an empty repository

Design: `docs/superpowers/specs/2027-01-01-first-commit-design.md`.

## What it does

- A new project with an empty repository no longer stops at "Push a first commit, then try again." The row says "orders-api is
  still empty" and has **Make the first commit**.
- On the click Shellie makes one commit with a `README.md` that holds the project's name, sends it with your sign-in, downloads
  the repository and goes on with setting up.
- When somebody pushed in the meantime, nothing is made: Shellie downloads what is there. It never forces a push.
- When your sign-in may not write, or the server refuses the commit, the row says so and how to make it in the browser.
- The same button is on the brain's Project screen and on the page after joining a shared brain.

## How it works

- `src/main/projects/firstCommit.ts` looks at the server (`ls-remote`), makes the commit in a temporary bare repository and pushes
  it. A refused push is followed by another look.
- `FetchQueue.firstCommit` runs it as the first step (`first-commit`) of an ordinary fetch, so Stop, one at a time per
  repository and the removal of temporary folders hold for it too. The step is not kept in `project-fetches.json`: after a
  restart Shellie only downloads.
- The commit is on the branch the brain's page names, else on `main`. It is by the name and email git has on this computer,
  else by `Shellie <shellie@localhost>`. It is not signed, and the person's git hooks do not run.
- "Let Shellie keep it" on a folder of your own does not offer it: that folder may hold commits that were never pushed.
- Telemetry: `project.firstCommit` with its outcome.

## Verified

- Tests first, with real git against local bare repositories: one commit with the README, the branch the page names, no name in
  git, signing and hooks switched on, somebody who pushed before the click and between the look and the push, a server that
  refuses, and nothing left behind.
- The real app on macOS at 960×600, dark and light, with two empty local repositories in place of GitHub's: one got its commit,
  downloaded and was "here" by itself; the other refused the push and said how to do it in the browser. The brain's Project
  screen showed the same after that, in dark.

## Known gaps

- Not run against the real GitHub or Azure DevOps. What they say when a sign-in may not write is taken from their known messages,
  in tests.
- Not run by hand on Windows; CI runs the tests there.
- Somebody who pushes another branch in the moment between the look and the push keeps it, and Shellie's commit stands beside it.
- A server that takes only signed commits refuses this one. The browser is the way there.
