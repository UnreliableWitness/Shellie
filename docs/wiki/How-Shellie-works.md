This page explains the parts of Shellie and how they fit together. Read it once and the other pages make sense on their own.

## The short version

A **project** has a **brain** that knows what the project is. Work is a **task**, which a person or a **bot** starts from a **work item**. The brain briefs the agent that does the task. What the task cost is counted, and what it taught goes back into the brain. One list, **Needs you**, says where a person has to decide something.

```mermaid
flowchart LR
    W["Work item<br/>or issue"] --> T["Task<br/>own checkout and branch"]
    B[("Brain")] -. briefs .-> T
    T --> P["Pull request"]
    P --> M["Merged"]
    T -. "AI cost and hours" .-> C["Cost report"]
    M -. "dreaming" .-> B
    T -. "a question, a review" .-> N["Needs you"]
```

## The project and its brain

A project is what your team works on: one Azure DevOps project, or one or several GitHub repositories of one owner.

Each project can have a brain: a folder of linked Markdown pages, kept in git. It holds two kinds of things:

- **What the project is**: its repositories, what each is for, and how to set them up. See [Project definition](Project-definition).
- **What is known**: what was agreed, decided and found out, with the sources it rests on. You add documents, mails, your wiki and more, and an agent turns them into pages. See [Brain sources](Brain-sources).

You can share a brain with your team. A colleague who opens the link gets the project with it. See [Join your team](Join-your-team).

## A task

A task is one piece of work with its own checkout, its own branch and its own terminals. Because each task has a checkout of its own (a git worktree), you can have several agents at work at the same time without them touching each other's files.

When you start a task, Shellie:

1. makes the branch and the checkout,
2. writes down the work item for the agent and points it to the brain,
3. opens the agent in a terminal,
4. runs the repository's setup, such as installing packages.

You then work with the agent in its own terminal, look at its changes, send comments back, and finish with a pull request. See [Tasks](Tasks).

## Agents and bots

An **agent** is a coding tool: Claude Code, GitHub Copilot CLI, OpenCode or Codex. Shellie does not replace it. You see the real tool in a real terminal, with your own sign-in. See [Coding agents](Coding-agents).

A **bot** is an agent with one small job that Shellie starts by itself, such as sizing new work items or reading a pull request before a person does. Bots run on your own computer, only after you allow them, and within a limit per day. None of them is allowed to merge. See [Bots](Bots).

## Learning

While your computer is idle, Shellie can look back at finished work. That is called dreaming, and it is off until you turn it on. It leads mostly to **ways of working**: how a kind of work goes well in this project, kept in the brain and given to later tasks as an idea. When a person pins one, it can become a **rule**: a file in the repository that its agents follow, added through a pull request.

See [Dreams](Dreams) and [Ways of working](Ways-of-working).

## Counting

Shellie records the requests your agents make, prices them in euros from a built-in table (you can add a price for a model it does not know), and ties each to the task, work item and project. Hours of people and hours of agents stand beside it and are never added into one figure. You can export it for an invoice; Shellie does not make the invoice. See [AI cost](AI-cost).

## Where a person decides

You start with everything by hand and hand over as much as you want. Whatever you hand over, things that need a decision come to one list: a question from an agent, a change to the brain, a pull request to open. See [My work and Needs you](My-work-and-Needs-you).

## See also

- [Install and first start](Install-and-first-start)
- [The brain](The-brain)
- [Glossary](Glossary)
