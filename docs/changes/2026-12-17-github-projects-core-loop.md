# Connect a GitHub project

Step 2 of GitHub projects, second half (`docs/superpowers/specs/2026-12-16-github-projects-design.md`; plan `docs/superpowers/plans/2026-12-17-github-projects-step-2-core-loop.md`, Tasks 9 to 13). The provider itself came in the first half (`docs/changes/2026-12-17-github-provider.md`, #544). With this change a person can connect a GitHub project and run the task loop on it: pick an issue, start, open a pull request that closes the issue, see its chips, finish, and have the AI cost recorded per repository.

## How it works

Connecting (`src/main/github/`, `src/renderer/components/connect/`):

- The GitHub card on the connect screen is open, in Settings and in Get started. Get started's connect step is now "Connect your project" and names both.
- Signing in has two ways:
  - "Sign in with GitHub" runs the device flow of Shellie's OAuth App with the scopes `repo project workflow read:org`. The person copies a code and approves on github.com. The token stays in the main process until the connection is saved.
  - "Or paste a token" takes a classic token. A fine-grained token is refused, because it cannot reach every Projects board.
- Then the person picks the owner (themselves or one of their organizations) and a board, or no board.
- A board without a Status field, or no board at all, means start does not move issues.
- A missing scope, a single sign-on organization and a rejected token each get their own sentence. Single sign-on and missing scopes do not mark the token as rejected.
- Settings › Projects lists a GitHub project with its owner and board, and offers Update token. The project's Connection page also offers Change board. A token that cannot reach the project's owner is refused on Update token. A board that is already connected cannot be connected twice.
- The token is stored per project. Two boards of one owner keep two tokens.

The task loop:

- The New task picker lists the project's open issues ("Open issues", "Assigned to me"), as `repo#number`. An issue whose repository is not added offers "Add its repository" instead. Typing an issue number by hand is not offered for GitHub, so every task knows its issue's repository.
- The Sprint page becomes "Issues" for a GitHub project (also in the navigation). It has no estimate columns and no sprint switcher, and says sprints come later.
- Start moves the board's Status to "In Progress", or to the option chosen in Settings, and assigns the issue. An issue that is not on the board yet is added first. The Settings picker lists the board's options except Done.
- Add repo links a GitHub remote to the project of the same owner. When two projects share the owner it asks which. With no GitHub project it links to the project it was opened from, as before.
- Finish creates a draft pull request. Its description ends with `Closes <owner>/<repo>#<n>`, so merging closes the issue. The chips work as for Azure DevOps.
- A GitHub cost record names the repository as GitHub names it (read from the remote, not the folder). The ledger's first pass waits for those reads, at most 10 seconds each.

## Small differences for Azure DevOps

- Get started's connect step is "Connect your project", and Settings › Projects reads "Azure DevOps and GitHub".
- The connect screen no longer says that writing time back stays off: that feature was removed in step 1.
- Add repo shows "Linked to project <name>" for a GitHub-hosted repository added from an Azure DevOps project. It was linked the same way before, only without the label. The old "Shellie links it once GitHub support lands" note is gone.
- External links to `https://github.com/...` are allowed.
- `connection.saved` telemetry has `provider` and `way`. `workItems.search` has `screen`.

## Verified

- `npm run typecheck`, `npm run lint`, `npm test`.
- A review per task, one of Tasks 9 to 11 together, and scoped reviews of every fix.
- The real app on real GitHub (the test twin `UnreliableWitness/shellie-test`, board 3), with a pasted classic token. Checked:
  - Connecting from Get started.
  - Add repo, with one project and with two projects of one owner.
  - The picker and the Issues page, in both themes and at 960 by 600.
  - Start: moving and assigning, an issue already in progress, an override, and a project with no board.
  - `task.md` for an issue.
  - Git pushing with the project's token.
  - Finish's pull request with the `Closes` line, and Finish again finding it.
  - The chips through ready, conflict and closed.
  - The cost record (`https://github.com/UnreliableWitness`, `shellie-test`).
  - Home, Bots and the brain for a GitHub project.
  - A wrong token, a fine-grained token, being offline, Update token and Change board.
  - The device flow up to the code and the GitHub page.
  - A restart.
- The real app on the Azure DevOps test project, in the same run, 13 checks: nothing changed beyond the wording above.

## Known gaps

- The device flow was never approved to the end on github.com: that needs a person at a browser.
- The "unanswered comments" chip was not seen for real: the test has one GitHub account, and a thread whose last comment is your own counts as answered.
- An organization owner, single sign-on and a missing `read:org` were not seen for real: the test twin is a personal account.
- After "Add its repository" the person lands in the repository's Settings, not back at the issue.
- Not in this step: sprints, Week and Home from the board (step 3); bots, the wiki and estimates for GitHub (step 4 and later).
