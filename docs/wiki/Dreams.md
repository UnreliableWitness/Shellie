Dreaming is Shellie looking back at finished work, to keep what is worth keeping. A dream is one such look. Use it so that you do not have to tell your agents the same thing twice.

## Rule, way of working, dream: the difference

The **dream** is the look back. A **way of working** and a **rule** are things that can come out of it.

An example, made up. You work on a web shop. In two tasks you told the agent: "First run the migration on a copy of the database, then change the code."

1. **The dream.** When the tasks are done, Shellie reads the sessions back and sees that you asked for the same thing twice.
2. **The way of working.** It writes in the brain: "When you change a database table: 1. write the migration, 2. run it on a copy, 3. change the code." Agents in every repository of the project now get this as an idea when their task is about a table. They may do it better, and then say why.
3. **The rule.** After a while you are sure, and press **Make it a rule**. Agents that Shellie briefs now have to follow it. And because it is about the code of one repository, the next dream proposes a rule file for that repository, as a pull request. Once you merge it, every agent that works there reads it, also outside Shellie.

| | Dream | Way of working | Rule |
| --- | --- | --- | --- |
| What it is | A look at finished work | Steps that went well here | What an agent must follow |
| Where it is | On the brain's **Dreams** tab, until you answer | A page in the brain | A pinned way in the brain, and often a rule or skill file in one repository |
| Agents | do not see it | get it as an idea | follow it |

A dream can also conclude a third thing: **something to know**, such as a decision or a page that is out of date. That goes into the brain.

## Two ways to dream

**At the end of a task.** When you finish a task, tick **Dream about this task**. Shellie looks back at its sessions and proposes ways of working and things to know. This works without the switch below.

**While you are away.** Shellie reads the sessions of a repository together and proposes better rules, skills and pages. This is off until you switch it on. The rest of this page is about this one.

## Switch it on

You need a brain for the project, because that is where the results go. Dreaming uses the brain's agent, model and daily limit. Dreams cannot run on Codex: a brain on Codex needs a second model on Claude Code or OpenCode for them.

1. Open the brain, go to the tab **Dreams** and press **Set up dreaming**.
2. Check **What it runs on**. Change it in the brain's settings if needed.
3. Under **When it dreams**, say after how many minutes without keyboard or mouse a dream may start. The default is 10.
4. Tick the repositories. For each, choose the folders or files that a dream may change, such as `AGENTS.md`. A folder named `.apm` is filled in for you when there is one.
5. Tick **Also propose brain updates** if a dream may propose changes to the brain's pages.
6. Read the sentence that says what you switch on. Tick **I have read this and want dreaming on.** and press **Switch on dreaming**.

What was said in those sessions goes to the model named in that sentence. A later change that sends or allows more asks you again.

## When a dream runs

A dream starts by itself when all of this is true:

- you were away for the minutes you chose,
- the computer is on mains power,
- none of your agents is working, and no other dream runs,
- at least half of the brain's limit for today is left, and your budget has room,
- there is something new to read.

To start one at once, press **Dream now** beside a repository. Then being away, mains power and working agents do not matter. The daily limit still does. A dream that started by itself stops at 80% of that limit, so that something is left for you.

A dream reads up to 20 tasks and may take up to 30 minutes for a run. It reads sessions of Claude Code and OpenCode, and not those of other agents. When you come back while it runs, it finishes by itself.

## Look at what it found

What waits shows as a number on the brain's **Dreams** tab, and in [Needs you](My-work-and-Needs-you). There are three kinds: **Something to know**, **Ways of working** and **Rules for a repository**. You see one proposal at a time.

![The Dreams tab of a brain. Two buttons choose between one way of working and two rules for a repository. The chosen proposal is a new way, When a screen needs a map, with three steps, how it ends well, and the buttons Keep it, Change the words first and Leave it out. At the bottom it says that dreaming is on, with Change setup and Switch off.](https://raw.githubusercontent.com/UnreliableWitness/Shellie/main/docs/screenshots/dream.png)

Each proposal says why it is there, **Where it comes from** (your own words in an earlier task, a merged commit, or a way you pinned) and **What it changes**.

1. Press **Keep it** or **Leave it out**.
2. Is it nearly right? Write in the box below what should be different. The agent changes the proposal, and you can undo that.
3. At the end, send what you kept: **Create the pull request** for a repository, or put it in the brain.

To see a dream as a whole, press **See the whole dream**. There you can also choose **Open as a task**, to work on the proposals yourself, or **Discard dream**.

What you leave out is remembered, so that it is not proposed again without new evidence.

A repository has one open result at a time. Shellie dreams about it again after you answered.

## What a dream proposes for a repository

- **A correction** of a rule, skill or agent file that the sessions show to be wrong, out of date or not followed.
- **A new rule or skill**, but only from a [way of working](Ways-of-working) that you made a rule. Something it only saw in sessions is first offered as a way.

One dream makes at most three of these, and at most five for the brain. A second run then checks each proposal and removes what does not hold. So "nothing to propose" is a normal result.

## What a dream cannot do

- The agent has no commands and no internet.
- It works on a branch of its own in a folder of its own, not in your checkout. What it changes outside the folders you allowed is put back.
- It never changes OpenCode's configuration, the settings files of Claude Code, or hooks.
- It pushes nothing. That happens when you send it.

## When it does not dream

The cell **Now** on the **Dreams** tab says what it waits for.

| You see | What to do |
| --- | --- |
| **Waiting until you are away** | Nothing, or press **Dream now**. |
| **Nothing new to dream about** | Nothing. It starts after new work. |
| **Waiting: the brain has too little of today's limit left** | Wait until tomorrow, or raise the brain's limit. |
| **Waiting for a model: the brain's settings name none** | Choose a model in the brain's settings. |
| Its dream waits for your review | Answer it first. |
| Keeps failing | Read the reason. Shellie tries again after one hour and then after six. After three failures it waits for new work or **Dream now**. |
| **Dreaming switched itself off** | Another model answered than you chose. The dream was thrown away. Check the model and switch it on again. |
| A folder is a link | Allow the folder it leads to instead. |

The **Journal** at the bottom lists past dreams, what came of them and how many tokens they used.

## See also

- [Ways of working](Ways-of-working)
- [The brain](The-brain)
- [Budgets and limits](Budgets-and-limits)
- [Privacy and security](Privacy-and-security)
