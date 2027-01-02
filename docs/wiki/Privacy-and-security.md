Shellie runs on your computer and has no account or server of its own for your work. This page says what leaves your computer, what is stored, and where the protection ends. Read it before you use Shellie on a customer's code.

## What leaves your computer

| To | What | When |
| --- | --- | --- |
| Azure DevOps or GitHub | Work items, branches, pull requests and comments, with your own sign-in | When you connect a project |
| The provider of each coding agent | Prompts, code and whatever the agent reads | When an agent runs. The agent sends it itself, on your subscription and its terms |
| Git remotes of your repositories | Fetches and pushes | Tasks, and **Finish** |
| Your company's [cost server](Cost-server) | AI requests with tokens, price, task and work item. No prompts, answers, code or paths | Only after you connect one |
| A [shared brain](Share-a-brain) | The pages and sources of that brain | Only when you share it |
| [Brain sources](Brain-sources), such as Confluence or Azure | Read requests, with your sign-in | Only when you add one |
| A phone reading site | Long reads and letters, encrypted before they leave | Only after you connect one |
| GitHub and Electron's update service | A check for a new version, and its download | Regularly, in an installed app |
| Azure Application Insights | Anonymous usage data, see below | In released builds, until you turn it off |

What a [bot](Bots), a [dream](Dreams) or the brain reads also goes to the provider of the agent it runs on. This happens without a person at the keyboard. You switch bots and dreams on yourself. A brain does some work by itself once you have one, such as tidying its pages.

## Anonymous usage data

Shellie sends usage events, errors and timings to find out what breaks and what is slow. With each it sends the version of Shellie, the system and its version, the processor type, the version of Electron, whether it is an installed app, and two random numbers: one for the installation and one for the session.

It does not send names or ids of work items, repositories, branches, tasks, projects, organizations or people, nor email addresses, tokens, terminal or file contents, or anything from your secrets. Error texts are cleaned first: paths, names, links and email addresses are replaced. Cleaning is done by rules, so treat it as careful, not as perfect.

To turn it off, do one of these:

- **Settings** › **User** › **About** › **Send anonymous usage data**. It stops at once, and what was waiting is dropped.
- Start Shellie with the environment variable `SHELLIE_TELEMETRY=0`. This counts for that start only.

A Shellie that you build yourself sends nothing. Every event is listed in [docs/telemetry.md](https://github.com/UnreliableWitness/Shellie/blob/main/docs/telemetry.md).

## What is stored on your computer

All of it is in Shellie's data folder. [Data on disk](Data-on-disk) has the files.

| What | How |
| --- | --- |
| Tokens and keys: connections, cost server, sharing, Confluence | Encrypted with the key store of your system |
| [Secrets](Secrets) of repositories | Encrypted the same way |
| Settings, tasks and time | Plain files |
| AI cost records | Plain files, without prompts or code |
| Brains | Plain Markdown and source files in a folder |
| Crash reports | In the folder `Crashpad`. They never leave your computer by themselves, but can hold secrets. Look before you share one |

When your system has no working key store, Shellie refuses to save a token or secret. It does not fall back to plain text.

Anyone who can use your account on this computer can read the plain files, and can start Shellie as you. Use disk encryption and a screen lock.

## Protections

### Agents and secrets

Agents start without your stored secrets. Claude Code, OpenCode and Codex are told not to open untracked files that hold them. Codex can open them in a task where you gave it [full access](Coding-agents#what-codex-may-do). Shellie hides stored values in agents' output, and does not push a branch that has one in it. See [Secrets](Secrets).

### Work without a person

Most bots, dreams and brain jobs get less than an agent in your own tab. The exception is the [Implementer](Implementer): to build, it runs commands, and a command can reach the rest of your computer.

- Brain jobs run no commands.
- Files that start something by themselves or say what an agent may do stay closed for writing. Examples are `.git`, `.husky`, `.vscode`, `.claude`, `.npmrc` and shell start files.
- A bot does nothing until you switched it on for the project and accepted what it may do.
- [Budgets and limits](Budgets-and-limits) hold how much they use.

### Commands from others

Setup and named commands in a shared brain run on your computer only after you read and accepted them. A change asks again. See [Repository setup](Repository-setup).

### Local connections

The receiver for agents' usage and for `shellie run` listens only on your own computer (127.0.0.1). `shellie run` also needs a key that Shellie gives to one task. It is new at each start of Shellie; an old one works only as long as a terminal that has it runs on.

## What is not protected

- **An agent in your tab works as you.** It can do what its own permissions and your account allow, on the whole computer. Shellie's worktrees keep tasks apart, but they are not a sandbox.
- **An agent set on leaking.** The secret rules guard against accidents. An agent can change a script that later runs with secrets.
- **Copilot and files.** Copilot has no setting to keep files closed.
- **Files in git.** A password that is committed can be read by every agent and everyone with the repository.
- **Text that tells an agent what to do.** Work items, comments, web pages and documents can hold such text. Review what an agent made before you merge.
- **What others do with it.** Shellie has no say over what a provider, tracker or cost server keeps.

Practical advice: give tokens the smallest rights that work, use Development values in tasks, and have a person read each pull request.

## Turn off everything optional

1. Turn off **Send anonymous usage data**.
2. Do not connect a cost server or phone.
3. Do not share a brain, or keep it in a repository of your own company.
4. Leave bots and dreams off.

What is left is your tracker, your git remotes, the agents you start, a brain's own work if you have a brain, and the check for updates.

## Found a weak spot?

Report a weak spot in the security privately, as [SECURITY.md](https://github.com/UnreliableWitness/Shellie/blob/main/SECURITY.md) says.

## See also

- [Secrets](Secrets)
- [Cost server](Cost-server)
- [Data on disk](Data-on-disk)
- [Connections and sign-in](Connections-and-sign-in)
