# A blank task starts without a name

Part 2 of `docs/superpowers/specs/2027-01-02-start-anything-design.md`. The owner, 2027-01-02: "You should also be able to add a blank
task without entering a name and so shellie would just hand out a nerdy name itself".

## What changed

- On **Blank** in New task the name can stay empty. The field shows in grey what Shellie will call the task, such as `heisenbug`, and the
  branch and folder follow it.
- **Start a blank task** in "Go to or run" makes one at once with the defaults of Start. With several repositories and no default
  one, or none, New task opens on Blank.
- New task stays on Blank when another repository is chosen. It jumped to Work item.

## How it works

- The names are a fixed list, `src/shared/taskNames.ts`. No agent is asked. Once all are used a number follows: `heisenbug-2`.
- `tasks:proposeName` gives one that no task has, done ones too, and whose branch is not here or on origin: colleagues get names
  from the same list. It reserves nothing.
- `CreateTaskInput.proposed` says that the name is Shellie's. Main looks again when the task is made, takes another name when it is
  gone, and makes the branch again from the repository's template. A branch typed by hand is never changed.

## Verified

Unit tests. In the dev app on macOS with a repository without a project, two tasks were made from New task without typing a name, and one by the command, which was called twice at the same moment.

## Known gaps

- A colleague's branch is only seen once it was fetched. Two people can get the same name in between; the second push is then refused.
- The command says nothing while it works, which shows on a slow repository.
- In the dev app the repository had no project. With a project, and on Windows, only the tests ran.
- The task keeps the name. Giving it a work item, with its title, is the next step of the design.
