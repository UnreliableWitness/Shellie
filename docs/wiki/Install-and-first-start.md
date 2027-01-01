Install Shellie on your computer, and get from the first screen to a project. You need this page once per computer. Shellie is free and open source.

## What you need

- **Windows**, or a **Mac with Apple Silicon**. Macs with an Intel processor are not supported.
- **Git**, with your name and email set.
- **At least one coding agent**: Claude Code, GitHub Copilot CLI, OpenCode or Codex, with your own account. See [Coding agents](Coding-agents).
- A **GitHub** or **Azure DevOps** account that can reach your team's code.

Git and the agents do not have to be there yet. Shellie checks what is missing and can install most of it for you.

## Install on Windows

1. Download [Shellie-Setup.exe](https://github.com/UnreliableWitness/Shellie/releases/latest/download/Shellie-Setup.exe).
2. Run it.

Windows SmartScreen may warn you. The installer is signed, but SmartScreen also counts how many people have installed an app. Check that the publisher is the one the [README](https://github.com/UnreliableWitness/Shellie/blob/main/README.md) names, then choose **More info**, then **Run anyway**.

## Install on macOS

1. Download [Shellie.dmg](https://github.com/UnreliableWitness/Shellie/releases/latest/download/Shellie.dmg).
2. Open it and drag Shellie to **Applications**.
3. Start Shellie from **Applications**.

Do start it from there. Shellie can update itself only in that folder. If it runs from somewhere else, it shows a card, **Move Shellie to Applications to get updates**.

## The first screen

A new Shellie opens on **Welcome to Shellie** and asks one question: **Is your team already using Shellie?**

| Your answer | What to do | More |
| --- | --- | --- |
| **Yes**, and you have a link | Paste it in the field on the **Yes** card, then press **Join** | [Join your team](Join-your-team) |
| **Yes**, without a link | Choose **Find my team’s project**. This works for projects on GitHub. | [Join your team](Join-your-team) |
| **No, or not yet** | Press **Choose repositories** | [Add a project](Add-a-project) |
| You want to look first | Choose **see how a task goes**, a short tour | [How Shellie works](How-Shellie-works) |
| You want to do it later | Choose **skip this for now**. Shellie opens [My work](My-work-and-Needs-you). | |

Are you not sure? Ask a colleague first. If your team already has a project, joining it gives you its [brain](The-brain) and its settings. A second project for the same code does not.

Shellie opens on this screen until you have a repository or skip it. After that it opens on **My work**.

### If you stop half way

Nothing is lost. **My work** shows a band that leads back to what is not finished. To see the steps again later, open **Settings › About** and find **Get started**.

With an Azure DevOps project, **Get started** shows a list of steps: **This computer**, **Connect your project**, **A brain for your project**, **Add a repository** and **Your first task**. None of them is required. You can take them in any order, or choose **Skip for now**.

## Check this computer

Shellie checks your computer while you answer the first question. To see the result, open **Settings › This computer**.

| What | Needed? | Why |
| --- | --- | --- |
| Git | Yes | Every task has its own branch and folder |
| Your name and email in git | Yes | They are on every commit |
| A coding agent | Yes, one is enough | It does the work in a task |
| Node.js | No | The setup commands of some repositories use it, and so does the install of some agents |
| Azure CLI | Only when a brain has Azure environments | Shellie reads what runs there |
| Your projects' sign-ins | Per project. The page lists them under **Optional** | See [Connections and sign-in](Connections-and-sign-in) |

When nothing is missing, the page says **Everything Shellie needs is here.** Otherwise each line offers what helps, such as **Install**, **Sign in** or **Update token**. **Set up everything** runs several of these one after another, and shows them to you first.

### What an install runs

Shellie uses the normal installers, in a panel where you can follow them.

| | macOS | Windows |
| --- | --- | --- |
| Git | Apple's command line tools | winget |
| Node.js | Homebrew | winget |
| Claude Code | Anthropic's install script, or Homebrew | Anthropic's install script, or winget |
| GitHub Copilot CLI | Homebrew or npm | winget or npm |
| OpenCode | Homebrew or npm | npm |
| Codex | Homebrew or npm | npm |

Choose **Other ways** to pick another one. If Shellie has no way that works on your computer, it gives you **Open download page**.

## Updates

Shellie looks for a new version 30 seconds after it starts, and then every 10 minutes. It downloads the update in the background and then shows a card with **Restart and update**. If you do nothing, the update installs the next time Shellie starts. Your terminals keep running when you restart for an update.

## When it does not work

| What you see | What to do |
| --- | --- |
| **Installed, but Shellie can't find it yet.** | Quit Shellie and open it again. It then sees programs that were installed while it ran. |
| **Finish Apple's installer window, then Check again.** | macOS opened its own window to install git. Finish it, then press **Check again**. |
| **Shellie can't install this by itself on this computer.** | Press **Open download page** and install it by hand. Then press **Check again**. On a company computer you may have to ask your IT department. |
| The install of GitHub Copilot CLI with npm fails | It needs Node.js 22 or later. Update Node.js, or choose another way. |
| No updates on a Mac | Shellie does not run from **Applications**. Move it there and start it again. |

More in [Troubleshooting](Troubleshooting).

## See also

- [Add a project](Add-a-project)
- [Join your team](Join-your-team)
- [Coding agents](Coding-agents)
- [Settings](Settings)
