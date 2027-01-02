Settings has three parts: **User** for you on this computer, **Project** for one project, and **Repository** for one repository. Open it with **Settings** in the left bar. To find a setting, type in **Search settings**.

Almost everything here is for this computer only. What a team shares is in the [brain](The-brain). Changes save themselves unless there is a save button. The gear beside a setting has **Reset**.

Some things people look for here are on another page: budgets, limits, prices and the cost server are in **AI and cost**. The search takes you there.

## User

### Projects

| Setting | What it does |
| --- | --- |
| **Your projects** | Your projects with their account and state. **Add project** adds one. **Fix sign-in** and **Try again** appear when one does not work. Click a name for its settings |

### Coding agents

| Setting | Default | What it does |
| --- | --- | --- |
| Agents on this computer | Found by Shellie | Which agents a task opens, their order and model |
| **A shell in each new task** | On | Opens a plain terminal too |
| **PR description model** | Sonnet | The model that drafts a pull request description when the task's own agent cannot be asked, and the text for the invoice. Haiku is cheaper |
| **Text for the invoice** | On | Finish drafts what the customer reads about the task. When off, you write it or ask for a draft |
| **When Shellie quits with terminals running** | Ask | Ask, keep them running, or stop them |

### This computer

| Setting | Default | What it does |
| --- | --- | --- |
| **Setup check** | | Checks the programs Shellie needs. **Check again** repeats it |
| **Default editor** | Automatic | Visual Studio for .NET solutions when installed, else VS Code |
| **Secrets** | | **Open secrets** opens the [Secrets](Secrets) page |
| **Advanced: usage receiver port** | 4319 | The local port that receives usage from agents, 1024 to 65535. Needs **Save settings** |

### Time

| Setting | Default | What it does |
| --- | --- | --- |
| Working hours | 09:00 to 17:00 | Used for time figures |
| Working days | Monday to Friday | The same |
| Idle minutes | 5 (1 to 60) | After this long without activity, your time stops counting |

### Appearance

| Setting | Default | Choices |
| --- | --- | --- |
| **Theme** | System | System, Light, Dark |
| **Look** | Calm | Calm: graphite, with one blue. Loud: the same, with a band of colour behind each page's title. Classic: the greys from before. Each works in light and dark |
| **Splash at start** | On | On, off |

### Notifications

| Setting | Default | What it does |
| --- | --- | --- |
| **When an agent finishes** | On | Tells you when an agent ends its turn. An agent that waits for you always tells you |
| **Reading tips** | On | Says what there is to read in a brain |

### About

| Setting | Default | What it does |
| --- | --- | --- |
| **Version** | | The version you run |
| **Send anonymous usage data** | On | See [Privacy and security](Privacy-and-security) |
| **Get started** | | Opens the first steps again |

## Project

Shown when you have a project. **Open in the brain** goes to what the project shares with everyone; **Make a brain** shows when there is none.

### Connection

| Setting | What it does |
| --- | --- |
| Status | Whether the sign-in works. **Verify** checks it now |
| Owner and board | GitHub only. **Change board** picks another board |
| Token | **Update token** replaces it |
| Who I am there | Your name in the tracker, used to find your work |

### Repositories

| Setting | Default | What it does |
| --- | --- | --- |
| Default repository | The first one added | The repository a new task starts with |

### Work items on start

On GitHub this is called **Issues on start**.

| Setting | Default |
| --- | --- |
| Move to In Progress | On |
| Assign to me (if unassigned) | On |
| In Progress state for each type of work item | Default |

### Brains

A card for each brain, with **New brain**, a way to join a shared one, **Update skills**, **Archive** and **Delete**. The switches on a card:

| Setting | Default |
| --- | --- |
| **Add the brain's index to task.md when a task starts** | On |
| **Give the task's agent read access to the brain folder** | On |
| **Run /sync after a wiki refresh that changed pages** | Off |
| **Write a weekly digest on Mondays while the app is open** | Off |
| **Write long reads in the background, at most two a day** | Off |
| **Send long reads and letters to my phone** | Off. Shown when a phone is connected |

### Sharing

These apply to all your projects.

| Setting | Default | What it does |
| --- | --- | --- |
| Company brain home | None | The Azure DevOps organization and project where new shared brains go |
| Read on your phone | Not connected | Sends reading, encrypted, to a reading site that you or your company runs |
| Share a brain through Teams | Off | Lets you share a brain in a Teams or OneDrive folder. See [Share a brain](Share-a-brain) |

### Dreaming

Shows whether Shellie looks back at finished work in this project. It is off until you turn it on in **Dreams**; **Open Dreams** goes there. See [Dreams](Dreams).

### Danger zone

**Remove project** takes the project out of Shellie on this computer. Your repositories stay, without a project, and its brains are archived.

## Repository

The top shows where the settings come from, with **Open .shellie.yml** or **Create .shellie.yml**, and **Reveal folder**. When the project's brain holds the settings, **Change for everyone** goes there, **Change on this computer** changes it for you only, and **Use the project’s** takes that back. See [Repository setup](Repository-setup).

### General

| Setting | Default |
| --- | --- |
| Base branch | The repository's default branch |
| Branch name pattern | `{type}/{id}-{slug}` |
| Project | The project it was added to |

### Secrets & env

| Setting | Default | What it does |
| --- | --- | --- |
| Secrets | None | **Manage secrets** and **Import…**. See [Secrets](Secrets) |
| Default environment | Development | Development or Test |
| **Files copied into each worktree** | None | Files and folders from your main checkout, each with its state |
| **Copy agent config** | On | Copies untracked agent settings too |

### Setup

| Setting | Default |
| --- | --- |
| Setup commands | `npm ci` when there is a `package-lock.json` |
| **Agent packages** | Automatic (from the task’s tabs) |

### Agents

| Setting | Default | What it does |
| --- | --- | --- |
| Agent commands | Empty | Your own start command for Claude Code, OpenCode or Codex in this repository |

Your own command can change what an agent may do. Read the notes on that page before you change it.

### Run

| Setting | Default | What it does |
| --- | --- | --- |
| Run commands | None | Named commands for the terminal menu and `shellie run` |

### Work items on start

Follows the project. **Override** sets it for this repository, **Reset to project default** takes that back.

### Editor

| Setting | Default |
| --- | --- |
| Editor for this repo | Default (your own default editor) |

### Changes

| Setting | Default | What it does |
| --- | --- | --- |
| **Generated files** | None | Patterns of files that start folded in **Changes** |

### Danger zone

**Remove repository** takes it out of Shellie. A folder of your own stays where it is. A copy that Shellie made and keeps itself is deleted, with any work in it that you did not push.

## Settings without a screen

Two settings are only in `settings.json` in Shellie's data folder. Quit Shellie before you edit it. See [Data on disk](Data-on-disk).

| Key | Default | What it does |
| --- | --- | --- |
| `autoUpdate` | on | `false` turns automatic updates off |
| `secrets.productionMinutes` | 60 | How long a task may stay on Production, 5 to 480 |

## See also

- [Repository setup](Repository-setup)
- [Budgets and limits](Budgets-and-limits)
- [Connections and sign-in](Connections-and-sign-in)
- [Coding agents](Coding-agents)
