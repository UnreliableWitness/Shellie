Shellie comes with eight bots that you can add with one click. This page says for each one what it reads, what it writes and what it needs. Read [Bots](Bots) first for how to allow a bot, let it practise and stop it.

## Overview

| Bot | Starts on | Writes |
| --- | --- | --- |
| Triage | A new work item | One comment and three tags |
| [Implementer](Implementer) | A triaged, small work item | Questions, tags and the change itself |
| Brain keeper | A closed work item | One proposal or one question for the brain |
| [Security auditor](Security-auditor) | A schedule | Findings, for one person |
| Scope guard | A new work item | One comment and a tag |
| CI fixer | A failed build | A fix that waits for you |
| Pull request reviewer | A pull request and each new version | A summary and comments on lines |
| Wiki keeper | A merged pull request | One change in the project's wiki |

On GitHub, read "issue" for "work item" and "label" for "tag".

A bot handles what was made after you added it, not your whole backlog. To run one on an older item, use **Try it now**, or start Triage or the Implementer from the [Sprint](Sprint).

Scope guard, CI fixer, Pull request reviewer and Wiki keeper are ordinary bots with a ready-made job. Your team can change what they read, write and do, as with [a bot of your own](Make-your-own-bot). For Triage, the Implementer, the Brain keeper and the Security auditor you can change the job's text, but not what they read and write.

## Triage

Triage reads a new work item against the brain and the code and says how big and how risky it is, and what is missing.

- **Reads:** the brain, the repositories, work items.
- **Writes:** one comment, and the tags `triaged`, one of `size-s`, `size-m`, `size-l`, and one of `risk-low`, `risk-medium`, `risk-high`.
- **Sizes:** S is a few hours in one place. M is a day or two, or touches a few places. L is more, or needs a plan first.
- **Does not:** change a field, the state or the person it is assigned to. A size or risk tag that a person set stays.

The Implementer needs these tags, so add Triage first.

## Implementer

The Implementer takes small, low-risk bugs and tasks that were triaged, asks when something is not clear, and builds the rest in a task of its own. It is the only bot that has a terminal. It has [its own page](Implementer).

## Brain keeper

The Brain keeper reads a closed work item and asks whether the brain should learn from it.

- **Starts on:** a work item that was closed after you added the bot, with a merged pull request or a real discussion (at least four comments by two people).
- **Reads:** the brain, the repositories, work items, pull requests.
- **Writes:** one proposal to change a page, or one question, and the tag `brain-checked`. The brain changes only when a person accepts.

A proposal waits under **Needs you** on the **Bots** page and on the brain's **Dreams** tab. Press **Accept**, **Edit first** or **Decline**. Any colleague may answer; the first answer counts. If the page changed in the meantime, the proposal no longer fits and you can only decline it.

The Brain keeper keeps the brain. The Wiki keeper, below, keeps the wiki in Azure DevOps or GitHub.

## Security auditor

The Security auditor goes through the code part by part, looks for weak spots and shows them to one person, on one computer. It has [its own page](Security-auditor).

## Scope guard

The Scope guard compares a new work item with what the brain says the project is and is not.

- **Reads:** the brain and work items.
- **Writes:** one comment, and one of the tags `scope-in`, `scope-out` or `scope-unclear`.
- **Needs:** a brain that says what was agreed. Without that it can only say that it is unclear.

It gives its view. It does not close or refuse anything.

## CI fixer

The CI fixer reads why a build failed and makes a fix.

- **Starts on:** a failed build of the main branch, or of a pull request of someone in the team.
- **Reads:** the build's log, the repositories, the brain.
- **Writes:** one commit, which waits on your computer. For a pull request you push it to that branch; for the main branch you press **Open a pull request**. Or press **Discard**.
- **Limits:** at most two fixes a day for one branch. When the branch moved since the build, the fix no longer fits and cannot be pushed.
- **Never changes:** the pipeline, hooks, an agent's settings or a file that starts programs by itself.
- **Needs on Azure DevOps:** a token with **Build (Read)** and **Project and Team (Read)**.

Shellie does not run the fix before you see it, because this bot cannot run commands. Read it before you push.

## Pull request reviewer

The Pull request reviewer reads a pull request and points at the lines a person should look at.

- **Starts on:** an open pull request that is not a draft. It waits until nobody pushed for 10 minutes. After a first review it waits longer before it looks again: 30 minutes, then 2 hours.
- **Reads:** pull requests, the repositories, the brain, work items.
- **Writes:** one summary and up to ten comments on lines. For a later version, up to three comments.
- **Does not:** approve, reject or vote. A person still has to review.

## Wiki keeper

The Wiki keeper looks whether a merged pull request made a page of the project's wiki untrue.

- **Reads:** the pull request, the wiki, the repositories, the brain.
- **Writes:** one change to one page, or one new page, in the wiki itself. Your wiki keeps the earlier version.
- **Needs on Azure DevOps:** a token with **Wiki (Read & write)** and **Code (Read & write)**.
- **Needs on GitHub:** a repository that has a wiki.

While it practises it saves nothing. You can save a good change yourself from the page of its run.

## When a bot finds nothing to do

- The item is older than the bot. Use **Try it now**.
- The repository is not in Shellie on this computer. The CI fixer, the Pull request reviewer and the Wiki keeper need it.
- The token may not read or write what the bot needs. See [Connections and sign-in](Connections-and-sign-in).
- It failed on this item before. A bot tries an item once more and then leaves it. Open the run and press **Try again**.

## See also

- [Bots](Bots)
- [Implementer](Implementer)
- [Security auditor](Security-auditor)
- [Make your own bot](Make-your-own-bot)
