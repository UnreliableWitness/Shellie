Each task has its own terminals: the agents, a shell, and the commands of the repository. They are real terminals, running the real tools. This page explains the tabs, how you see that an agent waits for you, and what happens when you close Shellie.

## The tabs of a task

On the left are the terminals. With several repositories in the task they are grouped per repository. On the right are the views of the task:

| Tab | What it shows |
| --- | --- |
| **Bot** | What a bot does in this task. Only there when a bot works on it. |
| **Changes** | The changed files. See [Changes and review](Changes-and-review). |
| **Usage** | What the task cost, and its time. See [AI cost](AI-cost). |
| **Docs** | The Markdown files in the task's checkout. Open it from the task menu. |
| **Brain** | The project's brain |

Press Ctrl+1 to Ctrl+9 on Windows, or Cmd+1 to Cmd+9 on macOS, to go to a terminal. See [Keyboard shortcuts](Keyboard-shortcuts).

## Open a terminal

1. Press **+** at the end of the tabs.
2. Choose Claude Code, Shell, Copilot CLI, OpenCode, Codex or **Brain terminal**.
3. With several repositories, choose the one to open it in.

The same menu lists `Run <name>` for each named command of the repository, such as the dev server. You set these in [Repository setup](Repository-setup).

A **Brain terminal** runs in the brain's folder, for work on the brain itself. Closing its tab only takes it out of view.

You can have several tabs of the same agent in one task.

## The task menu

The menu at the right end of the task bar shows the branch, how far it is ahead and behind, and the environment. From there you can:

- open the work item, the folder, your editor or a Visual Studio solution,
- [give the task a work item](Tasks), or change it,
- copy the path of the checkout,
- switch the environment,
- look for other repositories, or add a worktree by hand,
- finish or discard the task.

**Focus mode** hides the rest of the window. Press Ctrl+Shift+F or Cmd+Shift+F, or double-click the empty part of the tab row.

## See who waits for you

A tab shows a mark when its agent needs you, and so does the task in the navigation:

| Mark | Means |
| --- | --- |
| **Needs permission** | The agent asks if it may do something |
| **Has a question** | The agent asks you something |
| **Waiting for you** | It waits, without saying for what |
| **Finished** | The agent is done with its turn |

Your computer also shows a message. Click it to go to the tab. You get one message per terminal until you look at it, and none for the tab you are looking at.

To stop the messages for a finished turn, go to **Settings**, then **Notifications**, and turn off **Notify when an agent finishes its turn**. An agent that waits for you always tells you.

How much Shellie knows depends on the agent. Claude Code, OpenCode and Codex say what they wait for. Copilot CLI only rings the terminal's bell, so Shellie can say that it wants attention but not why.

## Copy and paste

| | Windows | macOS |
| --- | --- | --- |
| Copy the selection | Ctrl+C or Ctrl+Shift+C | Cmd+C |
| Paste | Ctrl+V or Ctrl+Shift+V | Cmd+V |
| Interrupt the program | Ctrl+C with nothing selected | Ctrl+C |

On Windows, Ctrl+C copies when there is a selection and interrupts when there is none. After a copy the selection is gone, so a second Ctrl+C interrupts.

## When a program ends

A bar in the tab says that the process ended, and with which code. You can press:

- **Resume session** to go on in the same conversation (Claude Code and Codex),
- **Restart** to start it again,
- **Close** to close the tab,
- **Start without project config** for OpenCode, when the repository's own OpenCode settings keep it from starting.

## When you quit Shellie

Terminals run outside the window, so an agent can go on while Shellie is closed. When you quit with terminals running, Shellie asks: **Keep running** or **Stop them**. Tick **Don't ask again** to keep your answer.

Kept terminals are picked up again at the next start. A restart to update Shellie always keeps them.

To change your answer, go to **Settings**, then **Coding agents**, then **When Shellie quits with terminals running**:

| Choice | What happens |
| --- | --- |
| **Ask** | Shellie asks each time. This is the default. |
| **Keep them running** | They go on in the background |
| **Stop them** | They stop |

Restarting or shutting down your computer does stop them. Claude Code and shell tabs start again when you next open them.

## When something goes wrong

- **The agent's program is not found.** Install it and sign in, then look at **Settings**, **Coding agents**. See [Coding agents](Coding-agents).
- **The tab is paused.** A stored Production value showed up in the agent's output. Read the notice, then go on or stop the tab. See [Secrets](Secrets).
- **The cost shows a warning sign.** Shellie does not see this task's AI use. Open the **Usage** tab to see why.

## See also

- [Tasks](Tasks)
- [Coding agents](Coding-agents)
- [Keyboard shortcuts](Keyboard-shortcuts)
- [Secrets](Secrets)
