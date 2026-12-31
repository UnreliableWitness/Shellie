# What OpenCode writes without a person is held to one set of rules

When Shellie starts OpenCode by itself and the run may write, a small plugin of Shellie's looks at every file that one of OpenCode's own writing tools would change. This holds for brain jobs that write, dreams (the run, the asks about it, its check and the test of a model) and the bots.

Ask, pull request texts and the jobs that only answer write nothing and have no guard. The Implementer has its own (`opencodeGuard.ts`). A person's own tabs and terminals are not part of this.

## How it works

- **One set of rules**: the guard (`src/main/agents/opencodeWriteGuard.ts`) is given the permission rules of the run itself and reads them as OpenCode does. There is no second list.
- **Every file that OpenCode's own writing tools name**: to write, edit, add, change or delete, and both names when a patch moves a file. Links are followed, and a name counts in any letter case. A patch that cannot be read is refused, and one refused file refuses the whole patch.
- **Folders**: a run writes in its own folder, and outside it only where its rules say so, such as the data folder of a dream.
- **What the agent is told**: one short sentence, without the rules.
- **It has to be there**: the run starts with everything closed for writing, and the guard opens that as it loads. It also leaves a file for Shellie then. A run without that file is ended at its first step and fails with "OpenCode ran without Shellie’s guard, so it was ended".
- **Where it is**: in a temporary folder of the run, named in the run's own configuration and removed after it. The check for plugins of a repository looks at the repository only, so it does not see this one.
- **Only the tools of the job**: brain jobs, Ask and pull request texts start with every tool closed, and Shellie opens those the work needs (`onlyTools` in `opencodeUnattended.ts`), as for dreams and bots. The servers (MCP) and tools a person added to their own OpenCode are not offered. On Claude Code these runs have a fixed list of tools and no servers.
- **Agent of its own**: every run is an agent of Shellie's own, so its rules come after what the person's settings say. The command names that agent, so it holds beside a plugin with a default agent of its own. The rules stand on it only, as OpenCode answers a refusal with every rule there is for the tool.
- **Real paths**: a bot is told where its answer goes by the path as it is on the disk, as a dream is.
- **Dreams**: on both agents a dream does not write `.husky` and the settings files in `.claude`, at any depth, in any letter case. What it writes there all the same is put back, as for the other closed names.
- **The end of a run**: OpenCode runs in a group of its own processes, and a stop, the time limit and the guard end the whole group. On Windows the tree of processes is ended.
- **Shared with the Implementer**: how a path is looked up and how a patch is read are the same text in both guards (`GUARD_PATHS`). So a build refuses a patch that cannot be read too.

## What to know

- A name that differs from a closed one in letter case only is refused on every system, also where the disk sees two files.
- The `edit` rules in the configuration stay as they were.
- **What a person closes in their own OpenCode settings stays closed**, in every run without a person: brain jobs, Ask, pull request texts, dreams and bots. Before each run Shellie asks OpenCode for them (`opencode debug config`, started as the run is), so files, variables, agents and a company's settings count as in the run itself. The question starts the person's plugins, as the run does, and no servers. Of what OpenCode answers, only the rules for every agent and those for the person's default agent are kept (`opencodePerson.ts`). That is `default_agent`, or `build` when they name none.
  - **Places and commands**: a `deny` or `ask` for certain files, folders, searches or commands closes them. An `ask` closes, as nobody is there to answer. A closed folder stays closed whole, also when the person opens a file in it.
  - **Lists**: when everything is closed but some places (`"*": "deny"`, then `"docs/**": "allow"`), a run has those places only. For commands in brain jobs an `ask` for everything above such a list counts for the default agent only.
  - **Whole tools**: `grep`, `glob`, `list`, `skill`, `read` and `bash` stay closed when the person closes them.
  - **An `ask` for a whole tool** closes the reading tools and the skills in brain jobs, Ask and pull request texts, as before. `"*": "ask"` is one too. For `bash` it counts only for the default agent, as before, and for `edit` it does not count.
  - **`"edit": "deny"`** counts in brain jobs when it is for the default agent.
  - **Dreams and bots** never went by an `ask` for a whole tool or by `"edit": "deny"`, and still do not.
  - What a person allows never opens what Shellie closes.
  - The data folder of a dream or a bot stays open: it is Shellie's own. A bot that reads copies of repositories holds the person's rules to those copies.
- A run does not start, and says why, when OpenCode cannot read its settings (with the file, when OpenCode names it), when their default agent is not there or cannot be one (OpenCode ends each run then too), when a run that writes is left no file to change, and when a brain job that writes may read nothing.
- A folder `.husky` can no longer be chosen as one a dream may change.

## Verified

- `src/main/agents/opencodeWriteGuard.test.ts`: the rules of each kind of run, links, letter case, patches, and a run whose guard is not there.
- `src/main/agents/unattendedPrompts.test.ts` with the real OpenCode 1.19.3 and Claude Code on macOS: a server and a tool in the person's settings are not offered to any of these runs, and a brain job and Ask still load their skill. What a person closes, with `deny` and with `ask`, for every agent and for the default one, stays closed in each kind of run. Lists, tools closed whole and commands are tried in each kind that writes or answers, and settings that only the login shell knows in Ask.
- `src/main/agents/opencodePerson.test.ts`: what is asked of OpenCode, and which rules count for each tool.
- `src/main/bots/opencodeLimits.test.ts` with the real OpenCode 1.19.3 on macOS and a stand-in for the model: each kind of run moves files with a patch, to places that are open and closed. How to run it is in the file; run it again for a new version.

## Known gaps

- Not run with a real OpenCode on Windows.
- A command that OpenCode runs has a process group of its own on macOS, so a stop does not end it. Only brain jobs run commands, and only git's reading ones.
- A person who closes a whole tool in an unusual form, such as `"edit": {"**": "deny"}` or a `"*"` that stands last under `bash`, may not get the same result as with `"deny"`. Write `"deny"` for the tool.
- OpenCode hides a name with a word such as "secret" in it when it tells its settings. So an `allow` for such a folder or file is not taken over, and it is closed for these runs, also when the rest is open.
