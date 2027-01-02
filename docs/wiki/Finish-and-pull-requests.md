**Finish** ends a task: it checks that nothing gets lost, can open a pull request, books your time and cleans up the folder and branch. Use it when the work is ready for review, or after the pull request is merged.

## Finish a task

1. Open the task menu and press **Finish task**, or use the check mark on the task in the navigation.
2. Read **Safety checks**. Press **Commit…** or **Push** for what is not safe yet.
3. Look at **AI usage** and set **Time to book**.
4. If the task has no work item, choose one under **Work item**, or **No work item**. See below.
5. Read the text under **For the invoice**.
6. Under **Clean up**, tick **Create a draft pull request into …** if you want one, and check its description.
7. Press **Finish and clean up**.

The pull request opens in your browser. The task moves to **Done**.

You can also finish without a pull request now, or keep the task open until the review is over. When Shellie sees that the pull request is merged, it says so on the task and under **Needs you**.

## Safety checks

| Check | What you can do |
| --- | --- |
| Uncommitted changes | **Commit…** opens a terminal with `git add -A && git commit` |
| Commits that are not pushed | **Push**, or tick the pull request, which pushes them |
| Terminals still running | They close at Finish, unless you untick that |

If something would be lost, the button turns into **Discard changes and clean up**. Press it only when you want to lose that work. If an agent makes new changes while the page is open, Finish stops and shows them.

Before a push, Shellie looks for your stored secret values in the commits. If it finds one, or cannot check, it does not push. Take the value out of the branch. You can tick **Push anyway?** if you are sure it is no problem.

## A task without a work item

Finish asks once what the work was for, because the hours and cost of a task without a work item count for the project only. On GitHub it says issue.

| Choice | What happens |
| --- | --- |
| **Pick one** | The task gets an item that is there. Type a number to find one that is closed; it stays closed |
| **Make one** | An agent drafts the title and the text from what was done. You check it, and the item is made when you finish |
| **No work item** | The task finishes without one. You can still give it one later, on its page |

The item comes first, so the pull request has its title and link. If the tracker refuses, Finish stops before anything is removed. You can then choose **No work item** and go on. See [Tasks](Tasks) for doing this at another moment.

Finish does not ask for a task that belongs to no project, that came from a dream, or that the Implementer works in.

## For the invoice

Each task of a project has one or two sentences that tell the customer what was done, without technical words. Shellie drafts them when Finish opens, from the work item, what you and the agents said, and the changes. It says what was done, not what was only asked for.

- Change the text as you like, or press **Write again** for a new draft. Shellie asks before it replaces your words.
- Finish does not wait for a draft. When you are faster, the text lands on the finished task, which then says that nobody has read it. Open the task and press **Looks right**, or change it.
- Empty the field when this task needs no text. Shellie then does not write one by itself.
- **Language** is for the whole project. It is kept in the project's brain, so colleagues who share the brain have it too. Until someone chooses, it is your computer's language.

The draft's cost counts for the task. To write the texts yourself, turn off **Text for the invoice** in **Settings**, **Coding agents**. Shellie cannot read conversations in Codex and Copilot, so a draft leaves out what was only said there.

## The pull request

Shellie makes a **draft** pull request from the task's branch into the branch it started from. The title is the work item's number and title, and the work item is linked. If the branch has an open pull request already, Shellie links that one to the task and does not make another.

It asks for your choice each time and remembers it per repository.

### The description

When you tick the pull request, **What changed and why** is written for you. You can edit it, press **Write again**, or **Skip** it. The list of commits follows your text.

1. Shellie first asks the agent in your task, which knows the work. That works for a Claude Code or OpenCode tab that answered in the last hour and waits at an empty prompt.
2. Otherwise Claude Code writes it in the background, or OpenCode when Claude Code is not installed. A note says why the tab was not asked.

The cost of this counts for the task. Choose the model for the background run under **Settings**, **Coding agents**, **PR description model**: **Sonnet** (the default) or **Haiku (cheaper)**.

To have descriptions in your team's style, put a file `.shellie-pr.md` with your style guide at the root of the repository.

### When no pull request is possible

The option is off when Shellie cannot open one, and the reason stands beside it:

- the repository has no connection,
- `origin` is not on Azure Repos or GitHub,
- `origin` belongs to another organization or owner than the connection.

You can still push and make the pull request yourself.

## Time to book

The slider goes between three marks:

| Mark | Means |
| --- | --- |
| **measured** | Your own time in the task |
| **you + agents** | Time in which you or an agent worked. Time in which both did counts once. |
| **wall clock (work hrs)** | The time the task was open, within your working hours |

It starts at **measured**. Move the slider or type a time, such as `3h 30m` or `3.5`. What you book shows on Week and Sprint. It is not written to the tracker. See [Week and time](Week-and-time).

## Clean up

| Option | At first |
| --- | --- |
| Close the terminals | On |
| **Remove worktree folder** | On |
| **Delete local branch** | On |
| **Capture task.md into the brain** | Off |
| **Dream about this task** | On, or as you left it last time in this project |

The last two are there when the project has a brain. The dream looks back at the task's sessions for what the brain should keep. See [Dreams](Dreams).

Only the local branch is deleted. The one on the server stays.

## Several repositories

With more than one repository, each has a row of its own. Per row you tick **Create a draft pull request into …** or **Push the branch**. A repository without changes is removed without a push.

Each pull request names the others. If one fails, Finish stops before the clean up and nothing is removed. Press **Retry**: what already worked is not done twice.

A checkout that is on another branch than the task's is kept as it is.

## A task without a repository

There is nothing to push or review. Finish closes the terminals. **Delete the folder** is off at first, because the folder may hold the only copy of your notes.

## After Finish

The page of a finished task shows how long it took, the commits, the state of the pull request, the AI cost and the time you booked. Press **Reopen** to go on with it. See [Tasks](Tasks).

## When something goes wrong

| You see | Do this |
| --- | --- |
| **Pull request not created: …** | Read the reason. Then press **Retry**, or **Finish without PR**. |
| The target branch no longer exists on origin | The branch the task started from was deleted. Press **Finish without PR** after a push, and make the pull request in the tracker. |
| **Not pushed: …** with help to sign in | Git could not sign in. Follow the help, or see [Connections and sign-in](Connections-and-sign-in). |
| **Time could not be loaded** | Press **Retry**, or **Finish without booking time** |
| Finish is off and a bot is named | The Implementer is at work on this task. Press **See what it does**. |
| The task is done but its folder is still there | A program holds files in it, often a dev server or an editor. Close it. Shellie tries again every few minutes; **Retry now** on the task's page does it at once. |

## See also

- [Changes and review](Changes-and-review)
- [Week and time](Week-and-time)
- [Dreams](Dreams)
- [Implementer](Implementer)
