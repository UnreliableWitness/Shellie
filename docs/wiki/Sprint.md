The Sprint page shows the work items of a sprint in backlog order, with the time spent against the estimate and a **Start** button on each item. Use it to pick your next piece of work and to see how the sprint stands.

![A sprint with work items nested under two parents. The columns are Title, State, Assigned to, Remaining work, Spent / est. with a bar, and Task. Items with an open task show their cost, one says that the Implementer is done, and the others have a Start button with a menu beside it](https://raw.githubusercontent.com/UnreliableWitness/Shellie/main/docs/screenshots/sprint.png)

## Start an item

1. Press **Sprint** in the navigation, or press Ctrl+Shift+S on Windows or Cmd+Shift+S on macOS.
2. Find your item. Filter by **State** or **Assigned to**, or type in **Filter by ID or text**.
3. Press **Start**. With one repository in the project, Shellie makes the task at once, with your defaults.

To start with another agent, or to start a bot on the item, press the arrow next to **Start**. The menu marks your default agent and says how much room each agent has today.

When the project has several repositories, **Start** opens **New task** with the item filled in. You choose the repository and the agent there. See [Tasks](Tasks).

A task started here never begins on UAT or Production. If one of those is the repository's default, the task starts on Development.

## Read the page

| Column | What it shows |
| --- | --- |
| **Title** | The type, number and title. With a Triage bot also the item's size and risk. |
| **State** | The state in the tracker |
| **Assigned to** | The person in the tracker |
| **Remaining work** | The hours left, as the tracker has them |
| **Spent / est.** | Time spent against the estimate. The bar changes colour past the estimate. |
| **Task** | **Start**, or the state of the task and its AI cost |

Click a row to open the item in the tracker. Hover the time to see what it is made of: what was measured, what the agents did, and if it was booked. A parent includes the time of its children.

The AI cost is that of the whole task, also the part from before this sprint.

### Filters

- **Assigned to** has **Unassigned** too.
- Filters are remembered per project.
- The parents of a match stay in view, so you see where it belongs.
- Totals do not change when you filter.
- **Clear filters** brings everything back. It shows when nothing matches. Esc clears the text field.

**Collapse all** and **Expand all** fold the children.

### Another sprint

The title is the name of the sprint. Choose another in the list at the top right, which is there when the project has more than one. With more than one team, the sprints are grouped by team. Shellie remembers your choice per project.

## GitHub projects

On GitHub a work item is an issue. What the page shows depends on your project board:

- **With an iteration field** on the board, the page works as above.
- **Without one**, the page is called **Issues** and lists the open issues. There is no remaining work and no time.

An issue starts in its own repository. If that repository is not in Shellie, the row shows **Add its repository**.

## Limits

- Time is what Shellie measured or what you booked on this computer. An item without any shows the completed work from Azure DevOps. Shellie does not write its time to the tracker.
- The page reads the tracker again when you come back to the window, at most once a minute. Press **Refresh** to read it now.
- You change states and assignments in the tracker. Starting a task can move the item to in progress and assign it to you. You set that under **Work items on start** in the project's or repository's settings.

## When something looks wrong

| You see | Do this |
| --- | --- |
| **This project has no current sprint.** | Give the sprint dates in the tracker, or start from the list **Assigned to me** below it |
| **No work items match the filters.** | Press **Clear filters** |
| **No work items match** and your text | Press **Search everything open**: New task looks for it outside the sprint too |
| **No work items in this sprint.** | Choose another sprint |
| **Link a repo to this project in Settings to start a task** | [Add a repository](Add-a-project) to the project |

## See also

- [Tasks](Tasks)
- [Project Home and the line](Project-Home-and-the-line)
- [Week and time](Week-and-time)
- [Connections and sign-in](Connections-and-sign-in)
