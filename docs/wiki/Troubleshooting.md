Find what you see on the screen in the tables below. Most messages in Shellie also say what to do; this page adds why. For a longer explanation, follow the link to the page about that part.

## Start and sign in

| You see | Why | What to do |
| --- | --- | --- |
| **Installed, but Shellie can't find it yet.** | You installed a tool while Shellie was running | Restart Shellie |
| A card **Move Shellie to Applications to get updates** | On a Mac, Shellie runs from the disk image, where it cannot update itself | Press **Move** |
| GitHub still says no after an organization approved Shellie | GitHub needs a moment | Wait a minute, then check again. See [Connections and sign-in](Connections-and-sign-in) |
| A sign-in that worked is refused | The token expired, or someone withdrew it | Make a new one and press **Fix sign-in** |
| **Encryption is not available on this machine; the secret was not saved** | The system's secure storage cannot be used. Shellie never saves a secret as plain text instead | Unlock or repair it, then save again |
| **This is not a link Shellie knows.** | The link is cut off, or is not a link to a repository or a brain | Copy the whole link again |
| **You already have a brain for this project** | Your own brain is in the way of the team's | Archive yours, then join again. See [Share a brain](Share-a-brain) |

## Tasks and terminals

| You see | Why | What to do |
| --- | --- | --- |
| The setup commands did not run | Commands that come with a project run only after you accept them on this computer | Press **Review** under [Needs you](My-work-and-Needs-you) |
| **.shellie.yml could not be read: …** | An unknown key, or a value of the wrong kind | Correct the key it names. See [Repository setup](Repository-setup) |
| No task starts, because the brain's settings for the repository cannot be read | Shellie does not fall back to the file then | Correct the repository's page in the brain |
| **apm is not installed, skipped** | The repository uses agent packages and APM is missing | Install APM, or turn agent packages off |
| **This task's run link expired** | The key in this tab is no longer valid, for instance from an earlier start of Shellie | Close the agent's tab and open a new one |
| **shellie run works in an agent tab that Shellie started** | You ran the command in another terminal | Use an agent tab of the task |
| **running scripts is disabled on this system** | A PowerShell policy on your computer | Ask the person who manages your computer |
| The button to send a comment to the agent is off | Only agent tabs take comments | Open an agent with **+** |
| A finished task's folder is still there | A program still has a file open in it | Close the dev server and the editor, then press **Retry now** on the task's page |

To find the program that holds a file: on Windows, open Resource Monitor, **CPU**, **Associated Handles**, and search for the folder. On macOS, run `lsof +D <folder>`.

## Finish and pull requests

| You see | Why | What to do |
| --- | --- | --- |
| **Pull request not created: target branch … no longer exists on origin** | The branch the task started from was deleted or renamed | Press **Finish without PR** and make the pull request in the tracker |
| The pull request tick is off, with a reason about `origin` | The repository's `origin` and its project do not belong together | Link the repository to the right project, or push and make the pull request by hand |
| **A stored secret appears in this branch's changes** | A commit adds a value that you keep under [Secrets](Secrets) | Take it out, also of earlier commits. If it was pushed, replace the secret |
| **Nothing was removed, since that would lose …** | New work appeared after you opened Finish | Commit and push it, or discard it on purpose |

## Cost and limits

| You see | Why | What to do |
| --- | --- | --- |
| **AI usage capture is off: …** or **Shellie cannot take commands from this tab: its local port is used by another program.** | Another program uses the port on which agents report to Shellie (4319 unless you changed it) | Close that program, or choose another port under [Settings](Settings), **This computer** |
| Sessions of Codex are not counted | Codex before 0.153 does not report each request | Update Codex. Earlier sessions stay uncounted |
| A model is not priced | It is not in Shellie's price table | Add a price of your own. See [AI cost](AI-cost) |
| Bots, dreams or jobs of the brain do not start | A daily limit, today's share of a budget, or your plan is used up | Wait, or change the limit. See [Budgets and limits](Budgets-and-limits) |
| **The server refused the key.** | The key of your company's cost server is wrong or was changed | Ask for the key and connect again |

## The brain

| You see | Why | What to do |
| --- | --- | --- |
| **No text layer and no images; needs OCR** | The PDF is a scan | Run text recognition on it and add it again |
| A file is refused because it looks like it holds a secret | Shellie found text in the shape of a password or key | Take it out of the file and add it again |
| **A colleague's Shellie is newer** | The shared brain was updated by a newer version | Update Shellie |
| **This is git 2.x. Shellie needs 2.33 or newer.** | Sharing through a Teams folder needs a newer git | Update git |

## Bots and dreams

| You see | Why | What to do |
| --- | --- | --- |
| **Needs your OK** | The bot is new here, or what it may do has changed | Open it, read what it may do, and allow it |
| A model was switched off for bots because another model answered | The agent did not use the model you chose. Bots on other models go on | Choose a model your account has for the bot, then turn it on again |
| Bots were switched off because the sign-in may not comment | The token or account lacks that right | Give it the right, then turn bots on. See [Connections and sign-in](Connections-and-sign-in) |
| The Implementer does not run on a repository because it is public | Anyone could give it work there | Nothing. It works on private repositories only |
| **Keeps failing** on dreaming | A dream failed several times | Read the reason, then press **Dream now** |
| **Update this brain's skills to learn ways of working.** | The brain was made by an older version | Press **Update skills** |

## When Shellie itself fails

A file named `<name>.corrupt-<number>` in Shellie's data folder means that Shellie could not read one of its files and started with an empty one. Keep that file: it may hold what you miss. See [Data on disk](Data-on-disk).

## Ask for help

[Open an issue](https://github.com/UnreliableWitness/Shellie/issues/new/choose) with what you did, what you saw and your version of Shellie. Issues are public. Leave out names of customers, tokens, and crash dumps, which can hold secrets. Report a weak spot in the security privately, as [SECURITY.md](https://github.com/UnreliableWitness/Shellie/blob/main/SECURITY.md) says.

## See also

- [Settings](Settings)
- [Privacy and security](Privacy-and-security)
- [Repository setup](Repository-setup)
