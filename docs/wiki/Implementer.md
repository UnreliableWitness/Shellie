The Implementer is the bot that writes code. It takes a small work item, asks when something is not clear, builds the change in a [task](Tasks) of its own and leaves the pull request for you to open. Use it for the small bugs and chores that keep waiting.

## What it needs

- [Triage](Built-in-bots#triage), because it chooses items by their size and risk tags.
- A brain, and every repository that the project works on in Shellie on this computer.
- **Private** repositories, and on Azure DevOps a private project. In a public one, anyone could give it work, so it does not run there.
- Your yes to the repository's setup commands on this computer; see [Repository setup](Repository-setup).
- Claude Code or OpenCode to build.

| Agent | Checks and asks | Builds |
| --- | --- | --- |
| Claude Code | yes | yes |
| OpenCode, from version 1.17.20 | yes | yes, but not in a repository that brings its own OpenCode plugin or names a git address in its `opencode.json` |
| Codex | yes | no, because a bot on Codex cannot run commands |

Building has its own yes, apart from the one for checking. Read it: it gives the bot more than any other bot has (see [What it may do](#what-it-may-do)).

## What it takes, and what it leaves

It takes a bug, task or issue that

- was made after you added the bot,
- was triaged as size S or M, without a high risk,
- nobody has started, and no colleague has.

It leaves features, large items and risky items to a person. It also leaves an item when a comment says that a person will do it.

You can give it an item yourself: open the menu beside the start button in the [Sprint](Sprint) and choose the Implementer. Then size, risk and type do not matter. The item must still be open, and nobody may be working on it.

## How it works

```mermaid
flowchart LR
    A["It checks"] -->|not clear| Q["It asks<br/>on the item"]
    Q -->|you answer| A
    A -->|clear| B["It builds"]
    B --> C["Shellie checks"]
    C --> D["A fresh agent<br/>reviews"]
    C -->|tests fail| B
    D -->|must fix| B
    D -->|fine| E["You open the<br/>pull request"]
```

1. **It checks.** It reads the item, the brain and the code.
2. **It asks.** It puts up to five questions in one comment on the item. Each says why it matters and what it will do if nobody minds. Reply there. It reads your answer once nobody has written for five minutes. After three rounds without a clear answer it leaves the item to you.
3. **It finds out what is going on.** Before it changes anything it looks for the cause and makes a plan.
4. **It builds**, in a task with its own branch and folder.
5. **Shellie checks.** Shellie itself looks whether everything is committed and runs the tests.
6. **A fresh agent reviews.** It did not write the change, and compares it with what was asked.
7. **You open the pull request**, with **Open the pull request**.

Steps 4 to 6 happen at most three times. Does it still not work? Then the bot is **Stuck**: it says why in a comment on the item and waits for you.

The page of the build shows each step while it happens: what it found, what it tried, the tests and the review. Your open decisions also show in [Needs you](My-work-and-Needs-you).

## Take over and hand back

You can step in at any time.

- **Take over** stops the bot and opens its conversation in a terminal. You talk to the same agent, with everything it knows. The bot waits.
- **Hand back** lets the bot go on. In **Anything else it should know?** you can add a line. The build is then *steered*: it goes on with what you said and changed.
- **Keep it** makes the task yours for good. The bot does not come back to it.

When you take over a build that was still going, nothing else is built on this computer while you have it. So hand it back or keep it when you are done.

Other buttons:

- **Stop** halts the build until you press **Go on**. Nothing else is built on this computer meanwhile.
- **Try again** gives a stuck build three new rounds. It reads the answers on the item first.
- **Let it go** gives the item up. The task is removed only when there is no work in it.

## Hand over more

These are off until you switch them on, on the bot's **Overview**, and only for your computer.

| Option | What it does |
| --- | --- |
| **Pull requests by itself** | It opens pull requests of one kind of work (a type and a size, such as a small bug). You can choose this once the last five of that kind were merged, at least four of them without a change asked. One that is closed without merging, or taken over, switches it off for that kind. |
| **Comments on its pull requests** | It changes its own pull requests after comments of your team, and answers. It waits until nobody wrote for ten minutes. After 2 rounds it says that a person is needed. |
| **The log of the running app** | Before it builds, another agent may read errors in Application Insights, for the Azure environments you choose. It can only read, at most ten times in ten minutes. What it reads goes to your AI provider. Shellie takes out mail addresses, long numbers and secrets first, but a name can slip through. |

On GitHub it follows comments only of people who may push to the repository. On Azure DevOps, only of people who pushed in the last 90 days.

A fourth option, **Tidy up the change before the review**, holds for the whole team. The agent then goes over its own change once more. When the tests fail after that, Shellie puts the version from before back.

Merging always stays with a person.

## Test it on finished work

Under **Test on finished items**, press **Test it**. The Implementer then checks the last five finished items that had one pull request, and a second agent holds its approach beside what was really merged. You read both and judge. Use this before you let it go live, and again after you changed its job.

While it practises, it builds at most once a day and changes nothing on the item.

## What it may do

While it checks an item, it cannot run commands or use the web. While it builds, it can do much more:

- run any command in the folder of its task, without asking,
- reach what you can reach from this computer, such as an API or a development environment,
- use the MCP servers of your own sessions, also those that can change something or send a message.

It is told to change nothing in production, but that is an instruction and not a lock. It works on your computer with your rights. Allow it only where you would let an agent work without asking you each time.

It is told never to merge or push, and Shellie blocks the usual ways to do that. This is not a locked room: a command it runs can reach the rest of your computer, files with passwords included. It builds one item at a time.

## Limits

- Building and reviewing use at most 20 000 000 tokens a day for each project on this computer. You can change that, from 1 000 000 to 200 000 000. It is apart from the limit of the other bots. When it is reached, the build waits and goes on tomorrow.
- Like other bots, it waits for your agents to be idle, for mains power and for your budget, unless you changed that.
- It can be wrong. The tests and the review catch a lot, not everything. Read the change before you open the pull request.

## When it does not build

| You see | What to do |
| --- | --- |
| A repository is not on this computer | Add it to Shellie. |
| The setup commands wait for your yes | Accept them in the settings of that repository. |
| A repository is public, or Shellie cannot tell | It does not run there. |
| It needs your OK for building first | Give it on the bot's page. |
| It has no model that can build | Choose Claude Code or OpenCode. |
| Its tokens for building are used up for today | Wait until tomorrow, or change the limit. |
| The setup of a repository failed | Shellie builds nothing there for an hour. After a second failure in a row it waits until you correct the setup or press **Try again**. |

## See also

- [Bots](Bots)
- [Ways of working](Ways-of-working)
- [Finish and pull requests](Finish-and-pull-requests)
- [Repository setup](Repository-setup)
