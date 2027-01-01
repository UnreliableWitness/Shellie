A monthly budget says what you want to pay a provider in a month. A daily limit says how much a brain or bot may use in a day. Both hold back work that Shellie starts by itself. They never stop a task you start. A brain's daily limit also stops your questions once all of it is used.

All of it is on **AI and cost**, in the tabs **Budgets**, **Limits** and **Who does the work**.

## Set a monthly budget

1. Open **AI and cost** › **Budgets**.
2. Type an amount in euros beside a budget. It saves itself. Leave it empty for no budget, which is the default.
3. Choose **More** to change when the month starts and what you are warned about.

There are four budgets:

| Budget | What is paid from it |
| --- | --- |
| **Claude** | Claude Code, and OpenCode with Anthropic |
| **Copilot** | Copilot CLI, and OpenCode with GitHub Copilot, also for Claude models |
| **OpenAI** | Codex, and OpenCode with OpenAI |
| **Other** | OpenCode with any other provider |

All use on this computer that Shellie can count is in it, also outside Shellie. See [AI cost](AI-cost) for what is counted.

| Option under **More** | Default |
| --- | --- |
| **Month starts on day** | 1 (you can pick 1 to 28) |
| **Spread over the month** | On |
| **Warn at 80%** | On |
| **Warn when the month is on pace to go over** | On |
| **Warn when it, or today’s share, is used** | On |

If your company connected a [cost server](Cost-server), the amounts and start days can come from there. You then see "Set by your cost server" and cannot change them. The warnings stay yours.

### Today's share

With **Spread over the month** on, Shellie divides what was left this morning over the days left, today included. That is today's share.

An example: a budget of €300 with €180 used before today and 12 days left gives €120 / 12 = €10 for today.

| State | What waits | Until |
| --- | --- | --- |
| Today's share is used | Bots, dreams and the brain's own jobs that are paid from this budget | Tomorrow |
| The month is used up | The same | The next budget month |

The foot of the left bar shows a bar for each budget that has an amount. Click it to open **Budgets**.

Shellie warns that a month is on pace to go over only after the first days, when there is enough use to say so.

### Let work go on after the month is used up

Open **AI and cost** › **Limits**. Under **Unattended work**, choose **Go on this month**. Choose **Stop unattended work** to take that back. You cannot do this for a budget that your company set.

## Set daily limits

Unattended work is what Shellie does without a person: bots, dreams and the brain's own jobs. Each part has a limit for a day on this computer. When it is reached, that part stops until midnight.

1. Open **AI and cost** › **Limits**.
2. In **Unattended work, each day on this computer**, choose euros or tokens beside **Show in**.
3. Type the new amount under **Daily limit**.

A limit stays in the unit you typed it in. The other unit is shown as "about", from your average price over the last four weeks.

| What it holds | Default a day |
| --- | --- |
| A brain: its jobs, your questions and the project's dreams | 500,000 tokens |
| The bots of one project together | 500,000 tokens |
| The bots of all projects together | 1,000,000 tokens |
| The Implementer's builds | 20,000,000 tokens (1,000,000 to 200,000,000) |
| The Security auditor | 5,000,000 tokens |
| One bot | No limit of its own |

Good to know:

- The brain's own jobs and dreams stop at 80% of the brain's limit. The rest is kept for your questions and for what you start yourself. A dream starts by itself only while less than half of the limit is used.
- A brain's limit in tokens leaves out cached text: what the agent read before and reads again at each step, at about a tenth of the price. In euros it is counted. The limits of bots count it in both.
- The Implementer's builds and the Security auditor do not count against the limit of the other bots.
- The bots of a project can go without a limit. They then take all new work, up to the limit for the bots of all projects.
- A limit in euros needs a model with a price. Without one, use tokens.

## Choose who does the work

On **Who does the work** you pick the agent and model that goes first, for tasks, for each brain and for each bot, and which one takes over when a budget or plan is used. The Implementer has one model and no second. The lit card does the next piece of work.

For tasks you choose between two ways:

- **In this order** (default): the first card that has room.
- **Most left goes first**: the agent with the most left.

A second model for a brain or bot is only for work it starts by itself. What you start, dreams and pictures stay on the first.

**Try used up** on a budget shows what would happen if it were used. It changes nothing.

## Your plan's own limits

A subscription with Anthropic or OpenAI has limits of its own, for instance per five hours or per week. When Claude Code or Codex writes down that one is reached, Shellie shows "At its plan’s limit until" with the time. Unattended work on that agent waits, also when your budget has room. A new task can start on another agent.

Shellie sees this only after the agent wrote it down. It does not read Copilot's limits.

## What budgets do not do

- They do not stop a task you start, or an agent in an open tab.
- They do not change anything at the provider. Set a spending limit there if you need a hard stop.
- They count one computer. If you work on two, each has its own budget and counts only its own use.
- Use without a price counts as €0, so it does not fill a budget. Set a price first.
- The figures are list prices. See [why they differ from the bill](AI-cost).

## When bots or the brain stand still

1. Open **AI and cost** › **Limits**.
2. Look for a budget that is used up, and for a row where **Used today** has reached **Daily limit**.
3. Raise the limit or the budget, choose **Go on this month**, or wait for the next day.
4. Nothing used up? See [Troubleshooting](Troubleshooting).

## See also

- [AI cost](AI-cost)
- [Bots](Bots)
- [Dreams](Dreams)
- [Coding agents](Coding-agents)
