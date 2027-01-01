Shellie can keep the passwords, keys and connection strings a repository needs, and give them to your dev server and setup without giving them to the coding agents. Use it when your project has env files or settings with real values in them.

Nothing changes for a repository until you import or add something.

## Move a repository's secrets into Shellie

1. Open **Settings** › **Repository** › **Secrets & env** and choose **Import…**.
2. Shellie shows the values it found and the environment it thinks each is for. Tick what you want, and correct the environment where needed.
3. Check the two options below the list (see [what import changes](#what-import-changes)).
4. Choose **Import**.

To see all secrets, choose **Manage secrets**, or go to **Settings** › **User** › **This computer** › **Secrets** and choose **Open secrets**.

### Where import looks

In the root and up to two folders down, in files up to 1 MB:

- `.env` files, except examples and templates
- `appsettings.json`, `appsettings.<Environment>.json` and `Properties/launchSettings.json`
- .NET user secrets
- `.vscode/launch.json`
- docker-compose files
- `local.settings.json`
- `secrets/` folders

### What import changes

| Option | Effect |
| --- | --- |
| **Rewrite the copies in open tasks' worktrees without the imported keys** | On by default. Open tasks lose the plain values too |
| **Remove the imported keys from the main checkout** | Takes the keys out of your own env files. Only for .env-style files |

Files that git tracks are never changed. A value that is committed in git stays readable in the repository and its history. Remove it there, and replace the password.

After import, the env files that Shellie copies to a new task no longer have the stored values in them.

## Add one by hand

1. On the **Secrets** page, pick a repository or **All repositories**.
2. Choose **+ Add secret**.
3. Give a name (letters, digits and `_`, not starting with a digit) and a value for each environment that needs one.
4. Tick who gets it.

| Given to | What it is | New secret | Imported |
| --- | --- | --- | --- |
| **Setup** | The setup commands of a task | On | On |
| **Dev server** | Named commands, such as `dev` | On | On |
| **Tests** | The tests the Implementer's builds are checked with, and a named command that is the repository's test command | Off | On |
| **Your shell** | The plain terminal in a task | Off | Off |

Agents are not in the list: they never get secrets. Each value is given as an environment variable.

The list shows values as dots, with the last four characters of longer ones. Hold the eye to see a value.

## Environments

There are four: **Development**, **Test**, **UAT** and **Production**. A task uses one at a time.

- A new task starts on the repository's **Default environment**, which can be Development or Test.
- **Switch environment** in the task's menu changes it. Your dev server and shell tabs start again with the other values. Agent tabs keep running.
- UAT and Production ask first, and the task then shows a coloured band with **Back to Development**.
- Production ends by itself after 60 minutes, and when you finish the task.

## How agents use them

An agent that needs the dev server uses `shellie run dev`. The command runs in a tab you can see, with the secrets. The agent gets the output, with each stored value replaced by `[NAME]`. In UAT and Production, you approve each run and see what it will do. See [named commands](Repository-setup).

## What is protected

- **At rest.** Values are encrypted with the key store of your system. If that is not available, Shellie does not save the secret.
- **In agents' environment.** Claude Code, Copilot, OpenCode and Codex tabs start without them.
- **In files.** Claude Code, OpenCode and Codex are told not to open the untracked files that hold secrets.
- **In output.** Shellie watches the output of agents for stored values, hides them and tells you. For a Production value it also pauses typing in that tab. A value that is also in a file git tracks is hidden without a notice.
- **In your branch.** A stored value is flagged in **Changes**, and **Finish** does not push a branch that has one in it.

## What is not protected

This guards against accidents. It does not stop an agent that is set on leaking.

- An agent can change the code or script that a named command runs. That is why UAT and Production show you the command first.
- Copilot has no setting to keep files closed, so it can read env files in the worktree that still hold values.
- Files that git tracks stay readable for every agent.
- Values you did not store in Shellie are not watched, nor are values shorter than 8 characters.
- A program that you start with secrets can do with them what it wants.

Give agents access to systems where a mistake is cheap. Keep Production values out of Shellie if nobody needs them there.

## When it does not work

| What you see | What to do |
| --- | --- |
| "A stored secret appears in this branch's changes" | Take the value out of the branch, also out of its earlier commits. Replace the password if it was pushed before |
| "Shellie could not check this branch for stored secrets" | Try **Finish** again. Shellie does not push what it could not check |
| Your dev server misses a value | Check that the secret is given to **Dev server** and has a value for the task's environment, then start the tab again |
| The status says worktrees still hold old copies | Choose the **Clean** button beside it |
| The wrong value is used | A launch profile of .NET wins over a stored secret. Change or remove it there |

## See also

- [Repository setup](Repository-setup)
- [Privacy and security](Privacy-and-security)
- [Finish and pull requests](Finish-and-pull-requests)
