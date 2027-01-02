A task is one piece of work with its own checkout, its own branch and its own terminals. You start one when you begin on a work item, and [finish](Finish-and-pull-requests) it when the pull request is open or merged. Because each task has its own folder, several agents can work at the same time without touching each other's files.

## Start a task

### From a work item, in one press

Press **Start** on a work item on [Sprint](Sprint), on **My work** or on the project's **Home**. Shellie uses your defaults. The arrow next to **Start** lets you pick another agent or a bot.

### With your own choices

1. Press **New task**, or press Ctrl+Shift+N on Windows or Cmd+Shift+N on macOS.
2. Choose what to start from:
   - **Work item**: search by title or paste a number. The list starts with the current sprint. **Everything open** also finds what is on no sprint and what nobody has, the 50 that changed last first. A number finds its item wherever it is. On GitHub the list is **Open issues**, with or without a place on the board.
   - **Enter by hand**: type the id, type and title. Not for GitHub projects.
   - **Blank**: a task without a work item. Leave the name empty and Shellie gives one, such as `rubber-duck` or `heisenbug`.
3. Check the details on the right.
4. Press **Create task**. When it is off, the reason stands beside it.

To start with nothing at all, choose **Start a blank task** in **Go to or run**. The task is made at once with your defaults. When your project has several repositories and no default one, New task opens so that you can choose.

| Field | What it is |
| --- | --- |
| **Repo** | The repository to work in. **No repository yet** gives a folder with terminals and the brain, without a branch, changes or a pull request. |
| **From** | The branch the new branch starts from |
| **Branch** | The name of the new branch. You can change it. |
| **Folder** | Where the checkout goes |
| **Environment** | Whose secrets the task's own terminals get |
| **Setup from …** | The files to copy and the commands to run, each with a tick |
| **When ready** | Which terminals open |

Under **When ready** you choose the tabs: Claude Code, a shell, Copilot CLI, OpenCode or Codex. To change what is ticked at first, go to **Settings**, then **Coding agents**.

## What Shellie does

The setup page shows what the task gets, in four cards: **Code**, **Work item**, **Brain** and **Agents**. Each says how far it is. Press **Show what happens** for every step and the log. You can leave the page; it goes on in the background.

1. Get the newest version of the base branch.
2. Make the branch and the checkout, a git worktree.
3. Update the work item, if your settings say so: move it to in progress, assign it to you.
4. Copy the local files that are not in git, such as `.env.local`, when the repository's setup names them. Local settings of your agents, such as `.mcp.json`, go along too.
5. Write the task file and what the brain knows about the work.
6. Install agent packages, when the repository has an `apm.yml`.
7. Open the terminals. Setup commands such as `npm ci` run in a **Setup** tab, so you can start talking to the agent at once.

If a step fails, the page says so at the top, with the error, and opens the log. Fix the cause and press **Retry from** that step, or **Cancel and remove**.

### The branch and the folder

The branch is named `{type}/{id}-{slug}`, unless the repository's setup says otherwise. The type is `bugfix` for a bug and `feature` for the rest. The slug is the title, cut at 40 characters. Example: `bugfix/412-login-redirect`. A blank task has no number. A name that Shellie gives is never one of another task of yours, and no branch has it, here or on the server when Shellie last fetched.

Shellie does not start on a branch that already exists. Choose another name then.

The checkout goes into Shellie's own data folder, in a folder per project and task. For a repository that belongs to no project it goes beside the repository, in `<repository>.worktrees`. Your own checkout is never used for a task.

## Give a task a work item later

Work often starts before anyone wrote it down. Start a blank task, and give it its work item when you know it, also after it is finished.

1. Press **Give it a work item** beside the task in the task list, or in the task menu. For a finished task the button is on its page. On GitHub it says issue.
2. Choose where it comes from:
   - **Pick one**: search by title or paste a number. An item that is closed already can be picked by its number. It stays closed.
   - **Make one**: an agent drafts the title and the text from what was done in the task. Read it and change what you like; you can also type while it works. The new item is assigned to you.
3. Press **Give it this work item** or **Make it**.

The hours and AI cost of the task so far move along to the item. Its branch and folder keep their name. An agent that is running does not notice; it knows the item when its conversation starts again.

To correct a wrong one, press **Change work item** in the task menu. There you can also take it off. The earlier item keeps the state and the person it has. The work item of a task of the [Implementer](Implementer) cannot be changed.

## What the agent is told

Shellie writes a file, `.shellie/task.md`, in the task's folder. It is kept out of git. It holds:

- the title, branch and base,
- the whole work item, with its description and comments. A very long one is cut, oldest comments first.
- the repositories of the task, and the others of the project,
- what the brain has that fits: ways of working, the closest pages and the index.

| Agent | Gets the task | Goes on in the same conversation later |
| --- | --- | --- |
| Claude Code | Yes | Yes |
| OpenCode | Yes | Yes |
| Codex | Yes | Yes |
| Copilot CLI | No. Its cost is counted, but you tell it about the task yourself. | No |

The agent is told to wait for you. It does not begin by itself. Type what you want it to do.

You can write notes for the task in the same file, where it says so.

## When an agent's plan is used up

Before a **new** task starts, Shellie looks at how much room each agent has. When your default agent has reached its plan's limit, used today's share or used the month's budget, the task starts on the next agent in your order. Shellie says so, and why.

- You set the order under **Who does the work**, on the AI and cost page.
- Only agents that can be given the task take over, so never Copilot CLI.
- An agent you picked by hand is kept.
- If no agent has room, the task still starts, with a warning.
- A running task is never moved to another agent.

See [Budgets and limits](Budgets-and-limits).

## Environments

A task has an environment: **Development**, **Test**, **UAT** or **Production**. It decides which stored secrets go into the Setup, run and shell tabs. Agents never get them. See [Secrets](Secrets).

To change it, open the task menu and press **Switch environment**. The tabs that hold secrets restart; agent tabs keep running.

UAT and Production ask you to confirm first, and a coloured band shows that the task is on one of them. Production goes back to Development after 60 minutes, unless you set another time, and at Finish.

## Several repositories in one task

A task can hold more than one repository of a project, all on the same branch name.

- **You** press **+ Repository** in the task bar and pick one.
- **An agent** runs `shellie use <repository>`.

Each one gets its own checkout, setup and group of tabs. Shellie also finds worktrees that an agent made elsewhere; press **Scan for other repos** in the task menu to look now.

Press the chip with the number of repositories to open a shell in one or to choose **Remove from task**. The checkout and branch then stay on disk. A repository that is only there for reference cannot be added, because it is for reading.

At Finish you choose per repository: a pull request, a push, or nothing.

## The `shellie` command

In agent tabs that Shellie started, agents have a small command. It does not exist in other terminals, and it cannot start a task.

| Command | What it does |
| --- | --- |
| `shellie run <name>` | Runs one of the repository's named commands, with the secrets, in a tab of its own. The agent gets the output with the secret values hidden. |
| `shellie run <name> -- <arguments>` | The same, with extra arguments |
| `shellie run` | Lists the names |
| `shellie use <repository>` | Adds a repository of the project to the task |

You set the named commands in [Repository setup](Repository-setup).

## Reopen a finished task

1. Press **Done** at the foot of the task list and pick the task.
2. Press **Reopen**. The arrow beside it reopens with another agent.

You get the checkout and the tabs back, and Claude Code goes on in the same conversation. If the branch is gone here, Shellie takes it from `origin`, else from its last known commit, else from where it began. The work item is not changed.

A task without a repository cannot be reopened.

## Discard a task

Discard throws the work away. Use [Finish](Finish-and-pull-requests) for work you want to keep.

1. Open the task menu and press **Discard task**.
2. Read what will be lost: commits that are on no remote, and uncommitted files.
3. Press **Discard task**, or **Discard anyway** when something would be lost.

The folder and branch are deleted. Nothing is pushed, no time is booked, no pull request is made and the work item is not changed. The task does not appear under Done. Its AI cost stays counted, since it was spent.

## When something goes wrong

| You see | Do this |
| --- | --- |
| The branch already exists | Choose another branch name, or finish the task that uses it |
| **Fix .shellie.yml first** | The setup file has a mistake. The message above it says where. |
| Setup commands did not run, and a step says they wait | Accept the project's commands. Look for **Review** under **Needs you**. |
| **Worktree folder missing** | The folder was deleted outside Shellie. Discard the task, or finish and reopen it. |
| `shellie run works in an agent tab that Shellie started` | Use it in an agent tab of a task |
| `This task's run link expired` | Close that agent tab and start it again |

## See also

- [Terminals](Terminals)
- [Changes and review](Changes-and-review)
- [Finish and pull requests](Finish-and-pull-requests)
- [Repository setup](Repository-setup)
