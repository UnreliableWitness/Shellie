Shellie measures the time that you and your agents work on each task. The **Week** page shows it per day, so you can fill in your timesheet. It covers every project on this computer.

![A week from Monday to Sunday as seven columns. Monday to Friday hold coloured blocks, one per task, each with its hours and title, and a total above each day; the weekend says none](https://raw.githubusercontent.com/UnreliableWitness/Shellie/main/docs/screenshots/week.png)

## Fill in your timesheet

1. Press Ctrl+Shift+W on Windows or Cmd+Shift+W on macOS, or press **Open Week** on My work.
2. Choose the week with the arrows. **This week** brings you back.
3. Press **Timesheet**. You see one row per work item, with the hours per day.
4. Press **Copy hours** and paste them in your timesheet, or press **Export CSV**.

The copy has a column per day. The CSV has one line per work item and day, with measured hours, booked hours and AI cost. Shellie does not send hours to your tracker or to a timesheet system.

## The two views

**Days** shows a column per day with a card per task. The taller the card, the more time.

- **Per task** gives one card per task a day.
- **As worked** gives a card for each stretch of work, in the order you worked. A pause of up to 30 minutes stays in the same stretch.
- Click a card to copy the number and title of its task.
- Under the columns is a table with the hours per task and day.

**Timesheet** adds three columns:

| Column | Means |
| --- | --- |
| **Measured** | What Shellie saw this week: you, and agents that worked without you. Time in which both worked counts once. |
| **Booked** | What you chose at Finish. It is the whole time of the task, counted in the week you finished it. |
| **AI cost** | The billable AI cost of this week |

Booked says **not yet** for a task that is still open.

Hours are rounded to a quarter of an hour. In **Days** each number is rounded on its own, so they may not add up. In **Timesheet** the totals add the rounded hours. Hover a number in **Days** for the exact time.

A lighter, striped card is time you booked for a task without measured time that week.

## How time is measured

**Your time** counts when all of this is true:

- the task is open on your screen,
- Shellie's window is in front,
- you used the keyboard or mouse in the last five minutes.

After a longer pause, Shellie stops counting from the moment you stopped. Time in your editor, your browser or a meeting does not count as your time in the task. Add it when you book.

**Agent time** counts while an agent works, also when you are away. Each agent is measured on its own. OpenCode's time is an estimate from what its terminal shows, and is marked **est.**

Person hours and agent hours are two figures. On cost reports they stand side by side and are never added into one. Only the measured time on Week takes them together, with overlap counted once, because it answers how long the work went on.

## The time of one task

Open the task's **Usage** tab. The **Time** card shows:

- **You in Shellie**,
- **Agents alone**: the time agents worked while you did not,
- **Rest of the wall clock**: the rest of the time the task was open, within your working hours,
- the time of each agent, the estimate of the work item, and what you booked.

**Export time (CSV)** saves these figures.

## Book time

You book when you finish a task. Shellie proposes your measured time and you can change it. See [Finish and pull requests](Finish-and-pull-requests). After you reopen a task, the next Finish starts from what you booked before plus what was measured since.

## Settings

Go to **Settings**, then **Time**.

| Setting | Default | What it does |
| --- | --- | --- |
| **Working hours** | 09:00 to 17:00 | Wall clock time counts within these hours only |
| **Working days** | Monday to Friday | The days that count for wall clock time |
| **Idle minutes** | 5 | How long without input before your time stops. 1 to 60. |

Working hours do not limit your measured time or that of agents. Work in the evening counts.

## When something looks wrong

- **No time measured in this week.** Nothing was worked on in Shellie, or the work was on another computer. Time stays on the computer where it was measured.
- **The hours are too low.** You worked outside Shellie. Book the right time at Finish.
- **A day has far more booked than measured.** Booked time of a whole task stands on the day you finished it.

## See also

- [Finish and pull requests](Finish-and-pull-requests)
- [AI cost](AI-cost)
- [Sprint](Sprint)
