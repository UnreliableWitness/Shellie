This page lists what Shellie keeps on your computer and what it puts in your repositories. You need it when you make a backup, clean up, or look into a problem.

## Where the data folder is

| System | Data folder |
| --- | --- |
| Windows | `%APPDATA%\Shellie` |
| macOS | `~/Library/Application Support/Shellie` |

On Windows the installed app keeps one part elsewhere: `%LOCALAPPDATA%\Shellie\terminal-host`.

Quit Shellie before you change anything in this folder. Terminals can run on after you quit, so choose **Stop them** when Shellie asks.

Most files are plain JSON. Shellie writes a file under a temporary name first and then renames it. When one of its main JSON files cannot be read at start, Shellie keeps it as `<name>.corrupt-<number>` and starts with an empty one. So do not delete a `.corrupt-` file before you know what was in it.

## Settings and sign-ins

"Encrypted" means that the token, key or secret value inside is encrypted with your system's secure storage (Electron's `safeStorage`). Names, addresses and other fields in the same file are readable.

| File | What it holds | Encrypted |
| --- | --- | --- |
| `settings.json` | Your settings | No |
| `state.json` | Repositories and tasks | No |
| `connections.json` | Your Azure DevOps and GitHub connections | The tokens |
| `secrets.json` | The secrets of your repositories | The values |
| `secrets-reveals.log` | When a secret was shown: time, name, environment. Never the value | No |
| `brain-home.json` | The Azure DevOps organization and project for shared brains | The token |
| `brain-repo-tokens.json` | Tokens typed for a shared brain's repository | The tokens |
| `github-sign-in.json` | The GitHub sign-in for shared brains | The token |
| `confluence-sites.json` | Your Confluence sign-ins | The tokens |
| `cost-server.json` | The cost server's address, your email and the key | The key |
| `reader.json` | The phone reader's address and key | The key |
| `codex-trust.json` | Folders you trusted in a task's Codex | No |
| `install-id` | A random id of this installation. Shared brains use it to know which computer does the automatic work | No |
| `telemetry-id` | A random id for anonymous app telemetry | No |

Encrypted values can be read by your account on this computer. After you move the folder to another computer, expect to sign in again and to enter secrets again.

## Brains

| File or folder | What it holds |
| --- | --- |
| `brains.json` | The list of your brains, where they are and their options |
| `brains/<id>` | A brain itself: a git folder of Markdown. This is the default place; a brain can be in another folder |
| `brains-joining` | Clones of brains you are about to join. Leftovers are removed at start |
| `brain-asks.json` | Your questions and the answers |
| `brain-runs` | A log of each brain's jobs, kept for 90 days |
| `brain-work` | Working files for a brain that is shared through a Teams folder |
| `ways.json`, `lessons.json` | What waits before it goes into a brain: ways of working to learn from finished work, and lessons waiting for your yes or no |
| `live-designs` | Steps for the live view that nobody has kept yet |
| `project-left-out.json` | Repositories you left out of a project on this computer |
| `project-fetches.json` | Repositories that are still being fetched |
| `github-wikis` | Clones of GitHub wikis that Shellie reads |

## Tasks and projects

| File or folder | What it holds |
| --- | --- |
| `workspaces/<project>/repos` | Repositories that Shellie fetched for a project |
| `workspaces/<project>/local` | Files git does not track, such as env files, that Shellie keeps for those repositories |
| `workspaces/<project>/tasks/<task>` | A project's tasks: the worktrees, and `.shellie/task.md` |
| `scratch` | Tasks without a repository and without a project |
| `review` | Your review comments, one file per task |

**`workspaces` holds your work.** A worktree in it can have files that you never committed. Remove a task with **Finish** in Shellie, not by hand.

## Bots, dreams and cost

| File or folder | What it holds |
| --- | --- |
| `bots.json` | What bots did on this computer |
| `bots/builds.json` | The builds of the Implementer |
| `bots/<project>` | The folder bots run in, with logs in `logs`. `audit.json` holds the Security auditor's findings and your answers, which are nowhere else |
| `builds` | Working folders of the Implementer's agents. A build's folder is removed when it ends |
| `dreams.json`, `dreams` | Dreams, and the worktrees they work in |
| `usage/records-<month>.jsonl` | Usage per task |
| `usage/ledger` | The cost ledger: every AI request with its price |
| `usage/time.json` | Person hours and agent hours per task |
| `usage/runs` | Hours of agents that ran without a tab |
| `usage/billable.json` | Sessions you marked as not billable |
| `usage/budget.json` | What was used of your budgets |
| `usage/copilot` | What Copilot CLI writes about its use, one file per task |
| `usage/home.json`, `usage/pulse.json` | The last answers of the trackers, to show something at once |

Keep the whole `usage` folder if you invoice from it. Shellie can read some usage again from the agents' own records, but only as long as those exist.

## Files for agents, terminals and problems

| File or folder | What it holds |
| --- | --- |
| `bin` | The `shellie` command that agents call |
| `opencode`, `claude` | Settings and instructions Shellie gives OpenCode and Claude Code |
| `model-test` | The folder used when you test a model |
| `terminal-host` | The terminal host: a copy of its program, its log, and usage kept while Shellie was closed. On an installed Windows app it is in `%LOCALAPPDATA%` |
| `diagnostics/stalls` | Profiles made when Shellie stood still, at most 20 |
| `Crashpad` | Crash dumps. They stay on your computer |
| `drop-log.txt` | Only when you start Shellie with `SHELLIE_DROP_LOG=1`: one line per drop on a brain, without file names |
| `migrated-from-miac.json` | Says that data of the app's earlier name was taken over |

Other folders, such as `Cache` and `Local Storage`, belong to Chromium. `Local Storage` also holds screen choices, such as the width of the side bar.

**Crash dumps can hold pieces of memory, such as terminal output and secrets.** Look before you share one.

## What is safe to delete

Quit Shellie first, and stop its terminals.

| You can delete | What happens |
| --- | --- |
| `bin`, `opencode/shellie-attention.js` | Written again at the next start |
| `usage/home.json`, `usage/pulse.json` | Read again from your tracker |
| `diagnostics`, `drop-log.txt`, the dumps in `Crashpad` | Nothing, but you lose the evidence of a problem |

Leave everything else. In particular, do not delete `state.json`, `connections.json`, `secrets.json`, `brains`, `bots`, `workspaces` or `usage` unless you have a backup or want to start over.

## What Shellie puts in a repository

| What | Where | In git? |
| --- | --- | --- |
| A task's worktree, when the repository belongs to a project | `workspaces/<project>/tasks/<task>/<repository>` in the data folder | Git knows it as a worktree |
| A task's worktree, when it does not | `<repository>.worktrees/<task>`, next to your repository | Same |
| The task's branch | In your repository | Yes |
| `.shellie/task.md` | The task folder, or the worktree. It holds the work item for the agents | No |
| Other files in `.shellie/` | The worktree: a brain's answer, a request for a pull request description, rules of agent packages | No |
| The line `.shellie/` | `.git/info/exclude`, so that git does not see that folder | No, this file is only on your computer |
| Files you asked to copy | The worktree. Stored secrets are left out of copied settings files | As in your repository |
| Worktrees of bots and dreams | The data folder. Your repository lists them in `git worktree list` | Git knows them as worktrees |
| `.shellie.yml` | The root, only when you choose **Create .shellie.yml** | You commit it |

Bots that look at pull requests on GitHub also keep marks in the remote repository, as refs under `refs/shellie/bots/`. They stop two computers from doing the same work.

## What Shellie puts elsewhere

For a task with Codex, Shellie writes `shellie-<task>.config.toml` in your Codex folder. It removes the file when the task ends. The terminal of a brain on Codex has one too, `shellie-brain-<brain>.config.toml`, until you remove the brain. Your own `config.toml` is read and not changed.

For short jobs Shellie makes folders named `shellie-…` in the system's temporary folder.

## Use another data folder

This is for development only. Set `SHELLIE_USER_DATA` to an absolute path and run `npm start`. The installed app ignores it. See [Build and test](Build-and-test).

## See also

- [Privacy and security](Privacy-and-security)
- [Secrets](Secrets)
- [Troubleshooting](Troubleshooting)
- [Architecture](Architecture)
