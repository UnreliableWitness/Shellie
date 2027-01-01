Each task gets its own checkout of your repository. Repository setup tells Shellie how to make that checkout ready: which branch to start from, which files to copy, what to install, and which commands people and agents can run.

You often need nothing. Without any setup, Shellie branches from the repository's default branch and runs `npm ci` when there is a `package-lock.json`.

## Where settings come from

There are three places. Shellie looks at each setting on its own:

1. **This computer.** What you change in **Settings** › **Repository** for yourself always wins.
2. **The brain.** When the project's brain has settings for the repository, these apply to everyone. `.shellie.yml` is then not read at all.
3. **`.shellie.yml`** in the root of the repository, when the brain has no settings for it.
4. Otherwise Shellie's default.

**Settings** › **Repository** shows beside each setting where its value comes from: **From the project**, **From .shellie.yml**, **This computer only** or **Default**.

Which one should you use? If the project has a [brain](The-brain), keep the settings there: one place for the whole team. Use `.shellie.yml` when there is no brain. The brain's page can take the file over with **Move .shellie.yml into the project**. After that you can delete the file in a commit.

If the brain's settings cannot be read, no task starts. Shellie does not fall back to the file, because that could run other commands than the team agreed on.

## `.shellie.yml`

Choose **Create .shellie.yml** in **Settings** › **Repository**, or write it yourself:

```yaml
base: develop
branch: "{type}/{id}-{slug}"

copy:
  - .env.local
  - certs/dev.pem

copyAgentConfig: true

setup:
  - npm ci
  - npm run build:deps

run:
  dev: npm run dev
  storybook: npm run storybook

apm: [claude, copilot]

review:
  collapse:
    - "**/*.snap"
    - package-lock.json
```

| Key | Type | Default | What it does |
| --- | --- | --- | --- |
| `base` | text | The repository's default branch | The branch new tasks start from |
| `branch` | text | `{type}/{id}-{slug}` | The name of a task's branch. `{type}` is `bugfix` for a Bug and `feature` for the rest, `{id}` is the work item, `{slug}` is its title, shortened. Without a work item, `{id}-` is left out |
| `copy` | text or list | Nothing | Files and folders to copy from your main checkout, such as env files that git does not track. Paths must be inside the repository. What is missing is skipped |
| `copyAgentConfig` | `true` or `false` | `true` | Also copy untracked agent settings: `opencode.json`, `opencode.jsonc`, `.opencode`, `.mcp.json`, `.claude/settings.local.json`, `.vscode/mcp.json` |
| `setup` | text or list | `npm ci` when there is a `package-lock.json` | Commands to run in a new task, in order |
| `run` | names with a command | Nothing | Named commands for people and agents |
| `apm` | `false`, text or list | Follows the task's tabs | For which agents to install agent packages: `claude`, `copilot`, `opencode`, `codex`. `false` installs none |
| `review.collapse` | text or list | Nothing | File patterns that start folded in **Changes** |

An unknown key makes the whole file invalid. Settings then says ".shellie.yml could not be read", and no task starts until you fix it. An older file named `.miac.yml` is still read when there is no `.shellie.yml`.

Do not put passwords in this file or in a command. Use [Secrets](Secrets).

## What happens when a task starts

1. Shellie fetches the base branch, and makes the branch and the worktree.
2. It copies your files and agent settings. Values that you stored as secrets are left out of copied env files.
3. If `node_modules` in your main checkout matches the lock file, it is cloned where the system can do that, and `npm ci` is skipped.
4. It writes the work item to `.shellie/task.md` for the agents. Git ignores that folder.
5. It installs agent packages, when there are any.
6. The terminals open, and the setup commands run in the **Setup** tab.

You can start talking to the agent while setup runs. If a command fails, read its output in the **Setup** tab.

## Commands need your yes

Commands in the brain can be changed by anyone who can change the brain. So setup commands, named commands and agent packages from the brain run on your computer only after you accepted them there.

When something waits, you see a line with **Review**. It shows the new commands beside the ones you use now. Choose **Accept** or **Not now**. Until you accept a change, new tasks and you yourself use the old commands. An agent that asks for a named command is refused. Commands that you set for this computer only need no yes.

The same goes for all commands of a repository that was added by link.

## Named commands

People start a named command from the new terminal menu or from **Go to or run**. Agents use the command line in their tab:

| Command | What it does |
| --- | --- |
| `shellie run` | Lists the names |
| `shellie run dev` | Runs the command `dev` in a tab you can see, and gives the agent its output and exit code |
| `shellie run dev -- --port 4000` | The same, with extra arguments |
| `shellie use <repository>` | Makes a worktree of another repository of the project in this task, and prints its path |

- The command gets the [secrets](Secrets) meant for it. The agent does not: stored values are replaced by `[NAME]` in the output.
- In UAT and Production, each run waits until you approve it.
- The same command does not run twice at once in a task.
- `setup` also works as a name. `test` does not: an agent runs tests directly in its own shell, without secrets.
- Extra arguments are refused when they could change what the command line means. On Windows that includes `&`, `|`, `<`, `>`, `^`, `%`, `!` and `"`.

It works only in an agent tab that Shellie started.

## Agent packages

If the repository has an `apm.yml`, Shellie runs [APM](https://microsoft.github.io/apm/) (`apm install`) in each new task, for the agents the task opens. The `targets:` in `apm.yml` limit that.

In **Settings** › **Repository** › **Setup**, **Agent packages** is **Automatic (from the task’s tabs)**, **Off** or **Choose…**.

If `apm` is missing or an install fails, the task starts without the packages and the setup shows a warning. Tracked files that the install changed go back to how they were committed.

## Other files at the root

| File | Used for |
| --- | --- |
| `.shellie-pr.md` | Your style guide for the pull request description that Shellie drafts. At most about 4,000 characters are used |
| `apm.yml` | Agent packages |
| `package-lock.json` | Whether `npm ci` is the default, and whether `node_modules` can be cloned |

## When it does not work

| What you see | What to do |
| --- | --- |
| ".shellie.yml could not be read" | Fix the key or value it names |
| "… commands wait for someone to accept them in Shellie." | Choose **Review**, read them, **Accept** |
| `Unknown command "x"` | Use one of the listed names, or add it under `run` |
| "Shellie is not running" | Start Shellie. The command needs the app |
| "This task's run link expired; start the agent tab again from Shellie" | Open a new agent tab |
| "apm is not installed, skipped" | Install APM, or set agent packages to **Off** |
| A copied file is missing in the task | Check that it is in your main checkout, and that the path is inside the repository |

## See also

- [Secrets](Secrets)
- [Tasks](Tasks)
- [Project definition](Project-definition)
- [Settings](Settings)
