The live view is still being tried, and Shellie keeps it out of sight: no page or menu links to it. You open it by typing its name, as below. It can still change or go away.

It is one picture of your project: what runs, the code it is made from, and the work that goes on. Use it to see what stands out now, or to show someone how the project fits together.

## Open it

1. Press Ctrl+Shift+P (Cmd+Shift+P on a Mac), or click **Go to or run**.
2. Type `Live view` in full. It appears only when the whole name is there.
3. Press Enter.

It shows the project you are in.

## What you need

| To see | You need |
| --- | --- |
| The picture at all | A graphics card and driver with WebGPU |
| Code and work | The project's repositories on this computer |
| What runs | A [brain](The-brain) that has read an Azure environment and its traffic: see [Brain sources](Brain-sources) |
| What goes on now | **Read its traffic** turned on for that environment |
| Which code a service is made from | Someone who said so under **Services and their code** |

Without the last three you still get the code and the work.

## Move around

| Do this | To |
| --- | --- |
| Drag, or the arrow keys | Move |
| Scroll, or `+` and `-` | Zoom |
| Double-click | Fly nearer to that place |
| `0` or **Show all** | See everything |

## What runs

At first you see the services of one environment and the systems they use. A service is an app of the project that runs there. A system is a database, a queue or an outside party. Come nearer to a service to see its routes, and nearer still for its code, down to a line.

- A line is a service that calls another one, or that uses a system.
- A dot on a line stands for a call. A red one failed.
- The higher a service floats, the more it is asked.
- Amber is slow: half a second or more, or twice what is usual.
- Red is at least three failures, 5% or more of the calls, and twice as many as usual.

If you have more than one environment, choose it in the heading.

**What stands out** lists what fails or is slow, what is silent, and the busiest path. Press one to go there.

### How fresh the figures are

The figures are of 10 minutes that ended 5 minutes ago, because Application Insights gets its data late. They are not kept. "Usually" is a day's average over the last week. So this is not an alarm: keep your own monitoring for that.

## The work

Press **Show the work** to see what people and bots did. **Show what runs** goes back. Without a known environment you see the work at once.

- Each block is code of the default branch, as last fetched.
- What floats above the code is on a branch: green of a bot, blue of a person, amber when it waits.
- A pulse is a pull request that was opened, a change that was merged, a check that failed, or a tag.
- **Play 5 days** plays back the last five days. **Now** returns.
- **Follow the bot** keeps the picture at what a bot is writing now.

Colleagues are never told apart: you see "you", colleagues and bots.

## Name the steps of your app

An agent can name the steps of what your app does, such as Order and Pay, and say which services do each. They appear as a row above the services.

1. Press **Design this view**, then **Start**.
2. Look at the result. Only you see it. **Show how it was** lets you compare.
3. Press **Keep it** or **Throw it away**.

What you keep goes into the brain, so colleagues who share it see it too. **Design again** makes a new one, and you can say what should be different. **Take it off** removes it.

The agent gives only names and an order. Every figure is measured. A request that goes through two services of a step counts twice, and the line between two steps is their order, not a measured flow.

This is a [brain job](The-brain). It uses tokens and counts as brain work.

## Limits

- It shows at most 6 repositories, 24 services and 24 systems. The question mark in the heading says what is left out.
- It shows checks that failed, not those that passed.
- Branches are only there at **Now**. Where they stood before is not kept.
- The picture itself uses no AI. What it reads for the picture is not stored in the brain or sent to anyone.

## When it does not work

| What you see | What to do |
| --- | --- |
| "This computer cannot draw the live view: its graphics card or driver has no WebGPU." | Update the graphics driver, or use another computer. |
| "The graphics card stopped drawing. Open the live view again to go on." | Go to another page and back. |
| "What is usual, as the brain knows it. What goes on now is not read here." | Press **Read its traffic**. |
| "Nobody said yet which code runs in …" | Press **Say which code runs where**. |
| "The brain's skills are older: update them first." | Press **Update skills** in the brain's settings. |

## See also

- [Brain sources](Brain-sources)
- [Project definition](Project-definition)
- [Project Home and the line](Project-Home-and-the-line)
