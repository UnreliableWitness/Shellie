A bot is an [agent](Coding-agents) with one small job that Shellie starts by itself, such as reading each new pull request. Use bots for work that comes back every day and that you would otherwise forget or do late. This page explains how all bots work; [Built-in bots](Built-in-bots) says what each one does.

![The Bots page of a project. At the top it says that bots are on, on this computer, with the runs and cost of the last 7 days and a Pause all button. Under Needs you, the Brain keeper proposes a change to a page, with Accept, Edit first and Decline. Below it is the table of the project's bots: what each starts on, its agent, its state, its runs and its cost.](https://raw.githubusercontent.com/UnreliableWitness/Shellie/main/docs/screenshots/bots.png)

## What to know first

- **A bot runs on a computer of your team, while Shellie is open there.** There is no server. When every computer is off, no bot runs.
- **It runs in your name.** It uses your agent, your plan and your sign-in to Azure DevOps or GitHub. Its comments say that a bot wrote them.
- **It runs by itself only after you allowed it.** Each colleague does that on their own computer. A try that you start yourself needs no yes.
- **No bot is allowed to merge.** That stays with a person.
- **The project needs a [brain](The-brain).** A bot is a page in the brain (`bots/<id>.md`), so the team shares one set of bots.

## Add your first bot

1. Open **Bots** in the sidebar.
2. Under **Ready to add**, press **Add** at the bot you want. Triage is a good first one: it writes one comment and a few tags. To write your own, press **New bot**; see [Make your own bot](Make-your-own-bot).
3. Open the bot. The card that asks you to allow it says what it may read, what it may write and what it can never do.
4. Under **It runs with**, choose an agent and a model.
5. Tick **I have read what this bot may do in my name.** and press **Allow on this computer**. Your first yes also turns bots on for this project.
6. Let it practise, and judge what it did (see below).
7. Press **Go live for the team**, and then **Go live**.

A colleague who shares the brain sees the bot with the state **Needs your OK**. It does nothing on their computer until they allow it too.

## Practising and live

A new bot starts out **Practising**. It does its real work on real items but posts nothing. You find the result on the page of its run, on the computer that ran it.

- A bot practises at most 5 times a day on one computer.
- Under **Was this right?** choose **Right** or **Off**. The bot's page counts your answers.
- Is a result good enough to use? You can post it from its run page.

**Go live for the team** makes the bot post on every computer that allowed it. **Back to practising** stops that for the whole team in one click.

You can also press **Try it now** on a bot's page, choose an item and see what the bot would say. A try posts nothing and is not billed, but it does count for the daily limit. The Brain keeper and the Security auditor have no try. The [Security auditor](Security-auditor) does not practise either: it posts nothing anyway.

## When a bot runs

Shellie looks for new work at most every five minutes and runs one bot at a time on a computer. Only a build of the [Implementer](Implementer) can go on beside the others. Projects take turns. What a bot starts on depends on the bot: a new work item, a closed work item, a pull request, a merged pull request or a failed build. The Security auditor has a schedule.

Two computers do not do the same item for a live bot: the first one puts a mark on it in the tracker. A practising bot leaves no mark, so two computers can practise on the same item.

You find these settings on the **Bots** page, under **How bots run on this computer**:

| Setting | Default | What it does |
| --- | --- | --- |
| **Agent for bots without their own** | none | The model for bots you chose none for. |
| **Limit of this project's bots** | 500 000 tokens a day | For all bots of this project on this computer. |
| **Limit of all projects together** | 1 000 000 tokens a day | For all bots of all your projects on this computer. |
| **When** | **While Shellie is open and none of my agents is working** | The other choice is **Whenever Shellie is open**. |
| **Only on mains power** | on | A laptop on its battery runs no bots. |

A limit can be in tokens or in euros. Two things have a limit of their own, outside these: what the [Implementer](Implementer) uses to build, and the Security auditor. You can also give one bot a limit of its own. All of them are under **AI and cost**, on the tab **Limits**; see [Budgets and limits](Budgets-and-limits).

A bot also waits when your monthly budget or today's share of it is used, or when your plan's limit is reached. Under **AI and cost** › **Who does the work** you can give a bot a second model that takes over then. What you start yourself stays on the first model.

## Agents

Bots run on Claude Code, OpenCode or Codex, not on Copilot CLI. Shellie tries a model with one short question before it keeps it.

After each run Shellie checks which model answered. Was it another one than you chose? Then the result is thrown away, and that model is switched off for this project's bots on that computer.

## What a bot may and may not do

- It reads only what its page says: the brain, the code, work items, pull requests and so on.
- It has no web and cannot run commands. The one exception is the Implementer while it builds.
- It writes only what its page says. Shellie does the posting, not the agent.
- When someone changes what a bot starts on, reads or writes, every colleague is asked again. A change of only the job's text does not ask again.

Bots read text that other people wrote, such as comments. Treat what a bot says as advice, and read a fix before you push it.

## What a run shows

Open a bot and choose a run. You see what it was about, the model, tokens, cost and how long it took. Below that:

- the comment, fix or change it made or would make,
- **What it rests on**: the pages, files and comments it used,
- **What it opened**: everything it read,
- **Run log**: what the agent wrote and printed.

Shellie keeps the newest 200 runs of each bot, and the logs of the newest 40. The cost of a real run counts for the work item it was for; see [AI cost](AI-cost).

**The team this week**, a link under **The whole team**, lists what the bots of all colleagues did in the last seven days. It is read from the tracker, so a fix that is still on someone's computer does not show.

## Stop bots

| You want to stop | Do this |
| --- | --- |
| All bots of this project here, for now | **Pause all**, and later **Carry on** |
| One bot here | Open it and press **Turn off here** |
| All bots of this project here, for good | **Stop running bots on this computer** |
| All bots of this project, for everyone | **Pause for the whole team…**, and later **Resume the whole team** |
| One bot, for everyone | Open it, go to **What it may do**, press **Remove from the project** |

A pause for the whole team reaches a colleague's computer when its brain next syncs, within about 15 minutes. Tries still work.

## When a bot does nothing

- Read the line at the top of the **Bots** page. It says what the bots wait for.
- **Choose an agent**: the bot has no model on this computer yet.
- **Can't run**: its page in the brain cannot be read, or was made by a newer Shellie. Update Shellie, or correct the page.
- After two failures in a row of a model, the project's bots on that model wait an hour; after five, that model is switched off for them. Failures of the tracker or your sign-in count for all bots of the project. Open the last run, read why, and turn them on again.
- Most bots that read code need the repository in Shellie on that computer.

## See also

- [Built-in bots](Built-in-bots)
- [Implementer](Implementer)
- [Make your own bot](Make-your-own-bot)
- [Budgets and limits](Budgets-and-limits)
