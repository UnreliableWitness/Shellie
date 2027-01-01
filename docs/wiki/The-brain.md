A brain is the memory and the definition of one project: what was decided, how things are built, which repositories belong to it and how work goes well there. You need one as soon as you want agents to know things that are not in the code. Every [task](Tasks) and every [bot](Bots) of the project reads it.

On disk, a brain is a plain git folder of Markdown. You can read it without Shellie.

![The Home tab of a brain: a box to ask a question at the top, the project's parts web, api and worker in the middle, and around them groups of stars. Each star is a page and each group is a chapter with its name and number of pages. At the right, one question for you, what changed, and a button to add something.](https://raw.githubusercontent.com/UnreliableWitness/Shellie/main/docs/screenshots/brain.jpg)

## Make a brain

When you add a project, Shellie offers to make its brain. You can also do it later.

1. Open **Settings**, choose the project, then **Brains**, and press **New brain**.
2. Check the **Name**, the **Project** and the **Agent**. A brain runs on Claude Code, OpenCode or Codex. On Codex it needs a second model, on one of the other two, for its [dreams](Dreams).
3. Keep the default **Folder**, or press **Choose…** for another one.
4. Choose whether the brain follows a wiki. You can also do that later: see [Brain sources](Brain-sources).
5. Press **Create brain**. Shellie opens its **Project** tab, where you say which repositories belong to the project.

During first start the form is shorter. It asks "What should every agent know that is not in the code?", and **Add documents…** takes files. The text under the form says how many runs of your agent this needs.

If a colleague has a brain for this project already, join that one: see [Share a brain](Share-a-brain). A project uses one brain: the first that is not archived.

## The tabs

| Tab | What it is for |
| --- | --- |
| **Home** | A map of all pages around the project's parts, a box to search or ask, and what waits for you. |
| **Project** | The project's repositories, what each is for and how Shellie runs them. See [Project definition](Project-definition). |
| **Read** | The pages as a book, search, and long reads. See [Ask and read](Ask-and-read). |
| **Add** | Add text and files, see the brain's jobs, what runs by itself, and **Health**. |
| **Sources** | Everything that flows into the brain and how fresh it is. See [Brain sources](Brain-sources). |
| **Ontology** | The kinds of pages and what each must say. See [Brain structure and health](Brain-structure-and-health). |
| **Dreams** | What Shellie learned from finished work. See [Dreams](Dreams). |
| **Ways of working** | How kinds of work go well in this project. See [Ways of working](Ways-of-working). |

A number on a tab counts what waits for you there. The **⋯** menu has **Open folder** and **Brain settings**.

## How it works

You add a source, such as a meeting transcript. Shellie keeps the source as it is. An agent then reads it and writes or changes pages, and each page names the sources it rests on.

```mermaid
flowchart LR
  A[You add a source] --> B[Capture: an agent writes pages]
  B --> C[Lint: an agent checks them]
  C --> D[You, tasks and bots read them]
  D --> E[Finished work]
  E --> B
```

### Jobs

A job is one run of an agent on the brain. These are the ones you see most:

| Job | What it does |
| --- | --- |
| Capture | Reads what you added and writes it into the pages. |
| Lint | Checks the pages after a capture. |
| Sync | Writes what changed in the followed wiki into the pages. |
| Digest | Writes a weekly summary. |

- Each brain runs one job at a time. The others wait in a queue.
- A job stops after 10 minutes. A long read gets 20 minutes, a sync one hour.
- A job can read, search and write files in the brain. It runs no commands, and it cannot change sources or the files that Shellie keeps itself.
- When you stop a job, Shellie puts the files back as they were. When a job fails, what it already wrote can stay in the pages. Only the work that Shellie does by itself on tidying, the ontology and links is then put back.

The activity list on the **Add** tab shows each job, with **Stop** and **Try again**.

### What runs by itself

The card **What runs by itself** on the **Add** tab lists the work Shellie starts without you, and lets you switch it.

| Work | Default |
| --- | --- |
| Capture after you add something, then lint | Always |
| Refresh the followed wiki, once a day while Shellie is open | Always |
| **Sync after a refresh** | Off |
| **Weekly digest**, on Mondays | Off |
| **Write long reads** | Off |
| **Tidy by itself** | On |
| **Accept ways by itself** | On |
| **Propose an ontology** | On |

In a shared brain, only the keeper's computer does this work. Two things happen on every computer: the capture of what you add there, and **Accept ways by itself**.

## How tasks and bots use it

When a task starts, Shellie writes a file called `task.md` for the agent. It holds where the brain is, its list of pages and sources, the pages that seem related to the work item, and the ways of working that fit. The agent may read the brain and not change it. Two switches in the brain's settings turn this off:

- **Add the brain's index to task.md when a task starts**
- **Give the task's agent read access to the brain folder**

A task also has its own **Brain** tab, where you can ask questions while you work. When a task finishes, it leaves a line in the brain's log, and [dreaming](Dreams) can learn from it. GitHub Copilot CLI differs from the other agents here: see [Coding agents](Coding-agents).

Pages and sources are things to read, not instructions. Shellie tells every agent so. The exception is a [way of working](Ways-of-working) that a person made a rule.

## Agent and model

The brain's settings show which agent and model it runs on. **Change** opens **AI and cost**, tab **Who does the work**. Claude Code uses Sonnet unless you choose another model. With OpenCode you pick any of its models, or its own default. Each kind of work can have its own model, for instance a lighter one to follow the wiki.

Codex and GitHub Copilot CLI cannot run a brain.

## What it costs

Jobs and questions use your own subscription or key. They count as brain work in [AI cost](AI-cost), apart from tasks and bots.

Each brain has a daily limit: 500,000 tokens unless you set another amount, in tokens or euros. Work that Shellie starts itself stops at 80% of it. The rest is for what you ask. At the limit the queue pauses and goes on the next day, or when you press **Resume**. See [Budgets and limits](Budgets-and-limits).

## The folder on disk

| Path | What is in it |
| --- | --- |
| `wiki/` | The pages. You and the jobs change these. |
| `wiki/digests/` | Weekly summaries. |
| `sources/` | What you added and what Shellie copied. Never edited. |
| `reads/` | Long reads and letters. |
| `ontology/` | The kinds of pages and how they connect. |
| `brain/` | Shellie's own records. |
| `index.md` | The list of pages and sources. Shellie writes it; you can change the intro. |
| `log.md` | What happened, line by line. |
| `SCHEMA.md`, `.claude/`, `.opencode/`, `opencode.json` | What the agents are told. Shellie keeps these up to date. |

You can edit a page in any editor. Shellie commits your change to the brain's git history.

New brains go in the `brains` folder inside Shellie's data folder: see [Data on disk](Data-on-disk).

## Archive, restore or delete

In **Settings**, the project, **Brains**:

- **Archive** takes the brain out of use. No task gets it and nothing runs for it. **Restore** brings it back.
- **Delete** removes it from Shellie. The folder stays unless you tick **Also delete the folder**.

If you joined the brain of a colleague, you leave it instead: see [Share a brain](Share-a-brain).

## When something does not work

| What you see | What to do |
| --- | --- |
| "Today's limit is reached. Shellie goes on tomorrow." | Wait, press **Resume**, or raise the limit in **AI and cost**, **Limits**. |
| "This brain has a link that leads outside it" | The folder holds a link to a place outside the brain. Remove it, then try the job again. |
| "This brain runs on an agent that this Shellie does not know." | Update Shellie, or choose another model. |
| A tab asks you to update skills | Press **Update skills** in the brain's settings, read what changes, then **Apply**. In a shared brain this updates it for everyone. |

## See also

- [Brain sources](Brain-sources)
- [Ask and read](Ask-and-read)
- [Project definition](Project-definition)
- [Share a brain](Share-a-brain)
