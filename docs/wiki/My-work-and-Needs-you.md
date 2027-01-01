**My work** is the page Shellie opens on. It shows what waits for you, your open tasks and your pull requests, across every project you have connected. Open it at the start of the day, or when you want to know what to do next.

![The page with a Needs you list of five rows at the top (one task, three reviews and one dream), then the open tasks with their state, time today and cost, the pull requests below, and on the right the AI cost of this month, the time of today and a list of places](https://raw.githubusercontent.com/UnreliableWitness/Shellie/main/docs/screenshots/home.png)

The picture comes from an earlier version, in which this page was called Home and the button on the dream row read differently. Today **Home** is the page of one project. See [Project Home and the line](Project-Home-and-the-line).

## Use the page

1. Press **My work** in the navigation. It has no key of its own; you can also find it with Ctrl+Shift+P on Windows or Cmd+Shift+P on macOS.
2. Work down **Needs you**. Each row has one button that takes you to the place where you can act.
3. Go on with a task in **My tasks**, or start one from **Up next**.
4. Press **Refresh** when you want the newest state from your trackers now. The header says when the page was last updated.

The header also has a chip per project. It shows if the project is connected. Press it to open that project's Home.

## Needs you

**Needs you** is the one list of things that wait for a person. The title shows how many there are. When the list is empty it says **Nothing needs you**.

A row says what kind of thing it is, what it is about, what it holds up when it holds something up, and how long it has waited. Things that hold up work come first.

| What waits | Button |
| --- | --- |
| The tracker refused your token | **Update the token** |
| AI use is not being measured | **Open settings** |
| An agent asks to run a command with UAT or Production secrets | **Look** |
| Commands that came with the project wait for your yes on this computer | **Review** |
| A task waits for you, or something in it is broken | **Open** |
| A task's pull request is merged | **Finish** |
| A pull request waits for your review | **Open** |
| Two sources in the brain disagree | **Settle** |
| A dream has results to look at | **Look** |
| The brain has a question for you | **Answer** |
| This computer misses something a project needs | **Fix** |
| A bot waits for you | **Open** |
| A daily limit is reached | **Look** |
| A monthly budget is used up | **Go on this month**, or **Look** when your company set the budget |
| An answer from the brain is ready | **Show** |
| There is something to read in a brain | **Read** |
| A new version of Shellie has notes | **Show** |
| A repository's settings are still in its `.shellie.yml` | **Look** |
| A service runs and the brain does not know its repository | **Say it** |
| Kept dream proposals are on a branch without a task | **Open** |

Until you accept the commands of a project, nothing runs them on your computer. A new task still opens, but without its setup commands.

### Long lists

With nine rows or more, the rows of your other projects fold into one line per project, with the number of things in it. Rows that hold up work are never folded.

Rows of bots are shown only for the project you have in front. Switch project to see those of another.

Some rows have a × to put them away. Most do not: they go when the thing itself is done.

### In the navigation

When you are on another page, the foot of the task list shows the first three things that need you, and how many more there are. Tasks are left out there, because the task list itself already marks them.

## The rest of the page

- **Today's budgets**: how much of each budget is left today. See [Budgets and limits](Budgets-and-limits).
- **The line** of the project you have in front. See [Project Home and the line](Project-Home-and-the-line).
- **My tasks**: your open tasks, newest first, with their state, time today and cost so far.
- **Up next**: up to five work items of your current sprint that are assigned to you, not started and without a task. Press **Start** to begin one.
- **My pull requests**: the ones you opened, with their votes. Badges show a draft or conflicts. A click opens your browser. **Team reviews** shows the other open ones.
- **AI cost · this month**: the billable AI cost of this calendar month on this computer. It counts tasks, bot runs and dreams. It leaves out the brain's own jobs, use you marked as not billable, and anything you do with an agent outside Shellie. **Open Cost** shows the details.
- **Time · today**: your own time, and the agents' time beside it. The two are never added. **Open Week** shows the week.
- **Places**: links to the other pages.

Now and then the page makes one offer, such as giving the project a brain. Press **Not now** and that offer does not come back.

## Notifications

When an agent waits for you, your computer shows a message, also when Shellie is in the background. Click it to go to that terminal. See [Terminals](Terminals).

## When something looks wrong

- **A project's chip says it is not connected.** The token or sign-in no longer works, or there is no network. Look for **Update the token** in the list, or see [Connections and sign-in](Connections-and-sign-in).
- **A pull request is missing.** The list covers the projects connected in Shellie. Press **Refresh** first.
- **A cost looks too low.** Only use on this computer, inside Shellie, is counted here.

## See also

- [Project Home and the line](Project-Home-and-the-line)
- [Tasks](Tasks)
- [Bots](Bots)
- [Budgets and limits](Budgets-and-limits)
