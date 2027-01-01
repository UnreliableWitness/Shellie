# The first commit in an empty repository

Status: approved by the owner, 2027-01-01. The answers under "Found in the code" were filled in while building.

## Why

A new project often starts with an empty repository. Setting up stopped there: "Push a first commit, then try again."
Shellie can make that commit.

## What the person sees

- The row says "orders-api is still empty", with the main button **Make the first commit**. "Try again" and "Use a folder
  I have" stay.
- On the click Shellie makes one commit with a `README.md` that holds the project's name, sends it with the person's own
  sign-in, downloads the repository and goes on with setting up.
- When the server does not take it, the row says so and how to do it in the browser. Then "Try again" is the main button.

## Rules

- Only on the click, never by itself. A click that is cut off by quitting is not done again at the next start: that only downloads.
- Only when the server has no branch or tag at that moment. Otherwise Shellie just downloads what is there.
- Never a force push. A push that is refused is followed by another look: if somebody pushed meanwhile, that is downloaded.
- The sign-in reaches git through its environment only, as with a download. Git's own words are not shown.

## Found in the code

- **Where else a failed download shows:** the project's Home leads back to Set up with "Go on". The brain's Project screen and the
  page after joining a shared brain use `RepositoryFetch`, so they get the button too. Joining does reach this case.
- **"Let Shellie keep it"** does not get it. The person has a folder of their own there, perhaps with commits that were never
  pushed, and a commit from Shellie would be in their way.
- **Another default branch in the brain's page:** the commit goes on that branch. On `main` the page would name a branch that is
  not there. `main` is for a page that names none.
- **Name and email:** those git has on this computer. When one is missing, the commit is by `Shellie <shellie@localhost>`, as
  in a new brain.
- **Hooks and signing:** the commit is made without the person's hooks and is not signed, so nothing can wait for an answer nobody
  sees. A server that wants signed commits refuses it, and the browser is the way.

## How

`src/main/projects/firstCommit.ts` looks (`ls-remote`), makes the commit in a temporary bare repository beside the final folder
and pushes it. `FetchQueue` runs it as the first step of an ordinary fetch. The window asks with `project:firstCommit`.
A refusal has the reason `no-first-commit`.
