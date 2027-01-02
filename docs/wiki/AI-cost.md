Shellie records every request the coding agents on your computer make to a model, gives it a price in euros, and links it to the work it was for. Use it to see what a task, a bot or a whole customer cost, and to export the figures you invoice from. Shellie does not make the invoice.

## See what the work cost

1. Open **AI and cost**: type it in **Go to or run** at the top of the left bar. The tab **What it cost** opens.
2. Pick a period: **This week**, this month (shown by its name), **Last month**, the current sprint (when it has dates), or **Dates** for your own **From** and **To**.
3. Pick **Group by**: **Customer**, **Project**, **Work item** or **Task**. Open a row to see the level below it.
4. Leave **Billable only** on for invoicing. Turn it off to see everything.

Shellie takes the customer from the connection: the Azure DevOps organization or the GitHub owner.

![The tab What it cost of AI and cost: the report for January, grouped by customer, with a total of 84.27 euros, 61 person hours, 67.3 agent hours and 3,120 requests. Below it a line that splits the cost over people's tasks, bots, dreams and the brain, and a row per customer. Three export buttons stand at the top right.](https://raw.githubusercontent.com/UnreliableWitness/Shellie/main/docs/screenshots/cost.png)

### What the figures mean

| Figure | Meaning |
| --- | --- |
| **Total** | All requests in the period and filters, at list price |
| **Time** | Person hours and agent hours, with the hours nobody attended |
| **Requests** | Calls to a model. One prompt usually makes many |
| **Not priced** | Requests to a model without a price. They count as €0 |
| **Not linked to a task** | Use that belongs to no customer, such as an agent you started outside Shellie. It is in the total, but in no customer's row |

Person hours are the time someone was active in the task: Shellie in front, the task on screen, the computer not idle. Agent hours are the time each agent worked, so two agents at once count twice. Shellie never adds the two together. OpenCode's hours are an estimate. A task's hours are only known while the task still exists; a dash means not measured.

## Kinds of work

| Kind | What is in it | Billable |
| --- | --- | --- |
| **People’s tasks** | Agents in tasks that a person started, and a build of the Implementer while a person had it | Yes |
| **Bots** | Runs that a bot made by itself on a work item, pull request or failed build, and the Implementer's builds | Yes, except tries, questions to a bot and builds nobody used |
| **Dreams** | Looking back at finished work | Yes, under the project |
| **Brain** | The brain's own jobs | Never |
| **Other AI use** | Agents started outside a task | It belongs to no customer |

To leave a session out of the bill, open the task's **Usage** tab and turn off **Bill** in its row.

![The Usage tab of a task: a ring with the billable total of 3.42 euros split over three models, tokens by type, time of the person and the agents, cost in the last six hours, and a list of three sessions that each have a Bill switch.](https://raw.githubusercontent.com/UnreliableWitness/Shellie/main/docs/screenshots/usage.png)

## How requests are counted

Shellie reads what each agent writes down on your computer, about every 30 seconds. Each request is counted once.

| Agent | Where Shellie reads it | What is not counted |
| --- | --- | --- |
| Claude Code | Its session transcripts, also of sessions outside Shellie | Sessions whose transcript was gone before Shellie read it |
| GitHub Copilot CLI | A file per task that Shellie asks it to write | Copilot started outside a Shellie task |
| OpenCode | Its local database, also of sessions outside Shellie | Answers that did not finish |
| Codex | Its session files, also of sessions outside Shellie | Sessions of a Codex older than version 0.153 |

Input, output, cache read and cache write tokens are counted apart, because each has its own price. Only this computer is read. To bring a team's figures together, connect a [cost server](Cost-server).

### When a task gets its work item later

The cost and hours of a task count for the work item it has now. When you [give it one later](Tasks), or another one, what it cost before moves along, also from earlier months. An export of those months that you make again then differs from the one you have. Shellie says so, with the amount, before you do it. A connected cost server gets the change too.

## How a request gets its price

Shellie has one built-in table of the providers' official list prices, in US dollars per million tokens. It is on **AI and cost** › **Prices**, under **List prices**, with the date it was last checked in full. Some models cost more above a number of input tokens, or in a fast mode; the table has those prices too.

The dollar price becomes euros at the rate beside **1 USD = … EUR**. The default is 0.92. It is a fixed number: Shellie does not fetch exchange rates. When you change it and choose **Save rate**, the requests of this calendar month get the new rate. Earlier months keep theirs.

### A model without a price

A request to a model Shellie does not know is kept, but counts as €0 until you give the model a price.

1. Choose **Set prices** beside **Not priced**, or open **AI and cost** › **Prices**.
2. Under **Your own prices**, fill in input, output, cache read and cache write in dollars per million tokens, and choose **Save price**. You can also take the prices of a related model with **Same as …**, or choose **Free (€0)**.

All earlier requests of that model get the price too. When a later version of Shellie has an official price for the model, that one applies and yours is removed.

## Export

The three buttons save a CSV file for the period and filters on screen. Each file adds up to the page.

| Button | A line per | Columns, in order |
| --- | --- | --- |
| **Export summary** | Task, bot and dream | customer, project, work item, task, requests, cost EUR, not priced, kind, person hours, Claude Code hours, Copilot CLI hours, OpenCode est. hours, bot hours, dream hours, brain hours, unattended hours, Codex hours |
| **Export every request** | Request | date, customer, project, work item, title, task, tool, model, input tokens, output tokens, cache read tokens, cache write tokens, rate, cost EUR, billable, kind, bot or dream, session, developer |
| **Export work items** | Work item | customer, project, work item, title, type, person hours, Claude Code hours, Copilot CLI hours, OpenCode est. hours, booked hours, estimate hours, estimate source, cost EUR people, cost EUR bots, cost EUR dreams, cost EUR brain, cost EUR other, cost EUR total, requests, bot runs, tasks, bot hours, dream hours, brain hours, unattended hours, Codex hours, invoice text |

**invoice text** is [what the customer reads](Finish-and-pull-requests) about the work: the texts of the tasks that finished in the period, oldest first. A text that nobody has read is not in the file. Above the report Shellie says how many there are. Press **Show them** to read them there, and then **Looks right**, **Write it** or **No text**.

Work of January that finished in February has its hours on January's file and its text on February's.

The summary and the work items end with the lines "Not linked to a task" and "Total". Leave those out when you sum a column yourself.

One task has its own file: **Export usage (CSV)** on the **Usage** tab.

Nothing about cost is written to Azure DevOps or GitHub.

## Why it differs from the provider's bill

The total is not the provider's invoice, and Shellie adds no markup. The two can differ because:

- Shellie uses list prices. It does not know your subscription, discount or contract.
- Credits that come with a Copilot seat are not subtracted.
- The exchange rate is fixed.
- Use on other computers, and Copilot outside Shellie, is not counted.
- Requests without a price count as €0.

## When something is missing

| What you see | What to do |
| --- | --- |
| A number beside **Not priced** | Set a price for the model |
| "Codex sessions not counted" | Update Codex to 0.153 or later. Its earlier sessions stay uncounted |
| A customer's row lacks work you expected | Turn **Billable only** off, and look at **Not linked to a task** |
| A message that AI usage capture is off | Another program uses the port. Pick another one in **Settings** › **User** › **This computer** |

## See also

- [Budgets and limits](Budgets-and-limits)
- [Cost server](Cost-server)
- [Week and time](Week-and-time)
- [Privacy and security](Privacy-and-security)
