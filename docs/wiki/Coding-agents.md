A coding agent is the tool that does the work in a [task](Tasks). Shellie works with four: Claude Code, GitHub Copilot CLI, OpenCode and Codex. This page shows what Shellie can do with each, and how to add one and choose who gets the work.

One agent is enough. You use your own account with its maker. Shellie brings no agent, no subscription and no model.

## What works with which agent

| | Claude Code | Copilot CLI | OpenCode | Codex |
| --- | --- | --- | --- | --- |
| **In a task** | | | | |
| Opens in a tab of the task | Yes | Yes | Yes | Yes |
| Starts with the work item and the [brain](The-brain) | Yes | **No** | Yes | Yes |
| Has a helper that looks things up in the brain | Yes | No | Yes | No, it reads the brain's pages itself |
| Shellie keeps it from your [secret](Secrets) files | Yes | **No** | Yes | Yes (1) |
| You choose its model in Shellie | Yes | No | Yes | Yes |
| Can take over when another agent's budget is used | Yes | No | Yes | Yes |
| Goes on with its conversation after a restart | Yes | No | Yes | Yes |
| [AI cost](AI-cost) is counted | Yes | Yes | Yes | Yes (2) |
| **By itself** | | | | |
| Runs [bots](Bots) | Yes | No | Yes | Yes, from version 0.180.0 |
| Runs the brain and [dreams](Dreams) | Yes | No | Yes | No |
| Builds with the [Implementer](Implementer) | Yes | No | Yes, from version 1.17.20 (3) | No |
| Dreams learn from its conversations | Yes | No | Yes | No |
| Writes the description of a [pull request](Finish-and-pull-requests) | Yes | No | Yes | No |
| **Money** | | | | |
| Paid from this [monthly budget](Budgets-and-limits) | Claude | Copilot | That of its model's provider | OpenAI |

(1) Not when your own start command for Codex says what Codex may do. See [Your own start command](#your-own-start-command).

(2) Not with a Codex from before version 0.153. It does not write down what each request used.

(3) Not in a repository that has an OpenCode plugin of its own, or that names a git address in `opencode.json`.

### What this means for your choice

- **Only Copilot CLI?** You can work in tasks, and the cost is counted. You start each conversation yourself, because it gets no work item and no brain. Bots, the brain's own work and dreams need another agent.
- **Only Codex?** Tasks and bots work. The brain's own work, dreams and the Implementer need Claude Code or OpenCode.
- **Claude Code or OpenCode?** Each of them can do everything in the table, with the limit in note 3 for OpenCode. OpenCode lets you choose the provider of the model.

## Add an agent

1. Open **Settings › Coding agents**.
2. Press **Add** beside the agent.
3. Follow the three steps: **Install**, **Sign in** and **Say what it does**.

Shellie runs the agent's own installer and its own sign-in. It does not see your password. [Install and first start](Install-and-first-start#what-an-install-runs) lists the installers.

| Agent | You sign in with |
| --- | --- |
| Claude Code | A Claude account |
| GitHub Copilot CLI | A GitHub account with a Copilot plan |
| Codex | A ChatGPT account |
| OpenCode | A provider that you choose |

The list shows how each agent is:

| Status | Means |
| --- | --- |
| **Ready** | Installed and signed in |
| **On this computer, sign-in not checked** | Installed. Shellie could not find out whether you are signed in. |
| **Not signed in** | Press **Sign in** |
| **Not on this computer** | Press **Add** |
| **Could not check** | Press **Check again** |

## Choose who gets new tasks

The first time, Shellie picks the first agent it finds, in this order: Claude Code, OpenCode, Copilot CLI, Codex. To change that, press **Change** beside an agent and choose its role:

| Role | Means |
| --- | --- |
| **Goes first** | A new task starts on it |
| **Takes over** | It gets new tasks when the agent before it has nothing left to use |
| **Only when I pick it** | You choose it yourself beside **Start** |

When your agents share the tasks, **Takes over** reads **Shares the tasks**. A new task then goes to the agent that has the most left.

Copilot CLI cannot take over, because it cannot read the work item.

The line at the top of the page says where new tasks go. To put the agents in order, also with a model for each, choose **Who does the work**. At most four agents can be in that order. See [Budgets and limits](Budgets-and-limits).

You can always add a tab with another agent to a task. See [Terminals](Terminals).

### Choose a model

Under **Change** you can pick a **Model** for Claude Code, OpenCode and Codex. Shellie tries it with one short question, and keeps it only when it answers. **Its own choice** leaves it to the agent. Copilot CLI picks its model itself.

A bot has its own model, on the bot's page. The brain has its own too.

## What Codex may do

In a task, Codex works in the task's folders and has no network. Sometimes that is too little, for example to download a package. With a Codex tab in front, press **Codex: Normal** in the bar above it and choose:

| Choice | What Codex may do |
| --- | --- |
| **Normal** | Work in the task's folders. No network, unless your own Codex settings open it. |
| **+ Network** | Downloads and local servers too. Secret files stay closed. |
| **Full access** | Everything you can do on your computer, such as starting Chromium. **Codex can read secret files.** |

Codex restarts and goes on with the same conversation. When it is busy, Shellie asks first. The choice is for this task only and ends when you finish it: a Codex with more than Normal then stops, also when you keep the tabs. The button is amber while Codex has full access.

Use this to change the access of a conversation. `/resume` in Codex itself brings back the access that conversation had before, whatever the button says.

## Your own start command

By default Shellie starts an agent with its normal command. You can give your own for Claude Code, OpenCode and Codex, for example to add an option. Open the settings of the repository and go to **Agents**, then **Agent commands**. Enter the command with only your own options, for example `claude --permission-mode acceptEdits`. Shellie adds what it needs.

Be careful with Codex. An option that says what Codex may do (`--sandbox` or `--profile`) wins from Shellie's. **Codex can then read secret files.** With `--profile` it also starts without the work item and the brain. Such an option is for every task in that repository, and the button above the tab then only shows it. For one task, use [What Codex may do](#what-codex-may-do) instead.

## Limits

- **Keeping an agent from secret files has limits.** For Claude Code, OpenCode and Codex, Shellie closes the files it knows as secret. For Copilot CLI it closes nothing. See [Privacy and security](Privacy-and-security).
- **Copilot CLI says less about what it is doing.** Shellie only notices when it rings the terminal bell. With the others it can show whether the agent works or waits for you.
- **After a restart**, Codex may ask which conversation to go on with, when several ran in one folder.

## When it does not work

| What happens | What to do |
| --- | --- |
| You installed an agent, but Shellie does not see it | Press **Check again**. If that does not help, quit Shellie and open it again. |
| An agent shows **Not signed in** | Press **Sign in**. For OpenCode, add a provider. |
| A model is not kept | It did not answer the test question. Check that your account may use it, or choose another. |
| A bot does not run on Codex | Update Codex to version 0.180.0 or later. |
| The Implementer does not build with OpenCode | Update OpenCode to version 1.17.20 or later. |
| The cost of Codex is missing | Update Codex to version 0.153 or later. |

## See also

- [Install and first start](Install-and-first-start)
- [Budgets and limits](Budgets-and-limits)
- [Bots](Bots)
- [The brain](The-brain)
