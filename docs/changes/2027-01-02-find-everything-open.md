# New task finds every open work item

Part 1 of `docs/superpowers/specs/2027-01-02-start-anything-design.md`. The owner, 2027-01-02: "Can we work on starting a task when it
isnt on a sprint yet? Maybe its not even on the backlog? I feel like this is something that should be first class citizen".

## What changed

- The list of work items in New task has **Everything open**: also what is on no sprint and given to nobody. Resolved items on
  Azure DevOps are in it, as they wait for somebody.
- **Open issues** of a GitHub project also has the issues that are not on its board.
- A number finds its item whichever list is on, and comes first. For a closed one it says "#412 is closed."
- Nothing found: **Search everything open** looks further with the same text, in New task and on the Sprint page.

## How it works

- `items.search` has the scope `all`, at most 50, newest change first. The scope `open` stays for the Issues page and the page after
  adding a project, which show what they did.
- Azure DevOps is asked for 50 (`$top`): it refuses a query without a limit that matches more than 20 000 items.
- What a type of the project calls finished ("Accepted") is left out for that type, by its state's category. Read once in ten minutes.
- GitHub is read per repository, not through its search, whose 30 requests a minute are shared with the bots. A repository without
  issues is passed over. When none of them can be seen, that is said: the token lost its access.
- `items.byNumber` (`workItems:byNumber`) also gives closed items. Shellie will use it to pick the item of finished work.

## Verified

Unit tests, and on both real test projects on 2027-01-02 (`src/main/trackers/realSearch.test.ts`): an item on no sprint, given to nobody
and on no board was found by title and by number, and was closed again.

## Known gaps

- GitHub's list runs some seconds behind a new issue: 7 when measured. Its number works at once.
- A GitHub project with thousands of open issues is read at each search, as it was without a board: the 1,000 per repository that
  changed last.
- When one GitHub repository fails for another reason than being gone, a number is not looked up in the others either.
- The screens were tested, not looked at in the running app.
