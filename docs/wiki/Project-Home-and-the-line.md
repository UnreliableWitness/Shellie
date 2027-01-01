**Home** is the page of one project. It shows what goes on there: the line, the sprint, the brains, the repositories and the bots. Open it to see where work stands and who or what it waits for.

Nothing is set up on this page. Use **Project settings** at the top for that. **New task** starts a task in this project.

## Open it

Press **Home** under the project's name in the navigation, or press Ctrl+Shift+H on Windows or Cmd+Shift+H on macOS. To go to another project, press the project's name and pick one, or press Ctrl+Shift+O on Windows or Cmd+Shift+O on macOS for the next project.

Under the title are five facts: the sprint, the open tasks and how many wait for you, the AI cost this month, the brains, and dreams. Press one to go there. The open tasks lead to the first one that waits for you.

## The line

The line is a project's work from item to merged. The band **From item to merged** shows how many work items are in each stage.

```mermaid
flowchart LR
    A["To size"] --> B["Sized"] --> C["Being built"] --> D["In review"] --> E["Merged"]
```

| Stage | What is in it |
| --- | --- |
| **To size** | Open work items that the Triage bot has not sized |
| **Sized** | Items that Triage is done with |
| **Being built** | Items with an open task. With a Triage bot, also sized items that the tracker says are in progress |
| **In review** | Items with an open pull request |
| **Merged** | Items whose pull request was merged in the last 30 days |

**To size** and **Sized** are only there when the project has a Triage bot. See [Built-in bots](Built-in-bots).

### Read the list

1. Press a stage to see its items. Press it again to go back to the first list.
2. Press an item to open its task, the bot's run or the item in the tracker.
3. Press **Pull request** to open the pull request.

Without a stage picked, the list shows what is being built and in review. If there is none, it shows what was merged last. It starts with six rows; **Show all** shows the rest.

Each row says who builds it: **Implementer** (the bot) or **a person**. It also says:

- **What it took**: person hours, agent hours and AI cost since the work began. The hours are never added together.
- **Where a person stepped in** on a bot's work: questions answered, tried again, taken over, steered, or changes asked. See [Implementer](Implementer).
- **What it waits for**, with **Look** when it waits for you.

The foot of the band counts how many merged items the bot built, and on how many of those a person stepped in. That tells you how far the project can run with fewer people.

### How Shellie picks the stage

An open pull request counts first, then an open task, then a merged pull request, then the state in the tracker. Shellie links a pull request to a work item by the number in the branch name, such as `feature/412-login-redirect`. Keep that number when you choose a branch name of your own.

A pull request that was closed without a merge takes the item out of **In review**.

### What the line does not show

- Hours and cost are those of **this computer**. Work by a colleague shows without figures.
- A row says "or more" when a request had no known price.
- Open items count when they were made in the last 90 days.
- A **+** behind a number means there are more than Shellie asked the tracker for.
- The answer of the tracker is kept for five minutes, so a change may take that long to show.

## The other bands

| Band | What you do there |
| --- | --- |
| **Sprint** | See how far the sprint is and **Start** one of your items. **Open sprint** shows all. On a GitHub project without sprints this is **Issues**. |
| **Brains** | **Ask** a question, **Browse**, **Drop a file** to add a source, or make a new brain |
| **Repositories** | See the project's repositories, their open tasks and if setup is ready. Press one for its settings. **Add repository** adds one. **See how they fit together** opens the brain's view of them. |
| **Bots** | See what each bot did here in the last seven days. **All bots** opens the Bots page. |

For a repository, **setup ready** means Shellie knows what to run for a new task. **Shellie's defaults** means nobody has said so yet. See [Repository setup](Repository-setup).

## When something looks wrong

- **Not everything could be read from the tracker.** The rest of the line is still right. Check your token's rights in [Connections and sign-in](Connections-and-sign-in).
- **The line could not be read.** Press **Try again**.
- **An item stays in the wrong stage.** Check that the branch name has the item's number.
- **Not connected.** Press **Update token**.

## See also

- [Sprint](Sprint)
- [Built-in bots](Built-in-bots)
- [Implementer](Implementer)
- [Project definition](Project-definition)
