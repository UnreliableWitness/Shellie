The brain says what your project is: its repositories, what each is for, how they fit together and how to set them up. You write it once. A colleague who joins gets the same project, and tasks and bots start from it.

You find it on the **Project** tab of the [brain](The-brain).

## Say which repositories belong to the project

The screen calls each repository a part. The first time, it asks "Which code belongs to …?".

1. Tick the repositories that belong to the project.
2. Say what you do with each one. See the table below.
3. Is one missing? Press **Add a part**.
4. Press the button that adds the parts to the project.

| Choice | What it means |
| --- | --- |
| **We work on it** | Tasks change this part. |
| **We only look things up in it** | Tasks read this part and never change it. |
| **It is an example** | Tasks copy its way of doing things. |

You can change all of this later.

## See and change a part

The tab then shows a map of the parts. Click one to see what it does, what it needs, how it fits with the others, and which pages know something about it. **Start a task on …** starts a task in that repository.

Press **Change** to edit it:

- **What is … for?** One line. Agents read it too.
- **What do you do with it?** The choice from the table above.
- **How does it fit with the other parts?** Choose a sentence and a part.
- What must be installed: a program and a version, such as Node 22 or newer.

| Sentence | Use it when |
| --- | --- |
| gets its data from | It calls the other part. |
| cannot work without | It needs the other part to build or run. |
| looks things up in | It uses the other part as a reference. |
| is an example of how to use | It shows how the other part is used. |

Nothing changes until you save. Your team sees your answers too.

### Let an agent suggest it

Press **Work out how they fit**. An agent reads the README, manifest files and top folders of each part on your computer, and suggests what each is for and how they fit. **What it reads and costs** tells what the last run cost.

Shellie then asks you its suggestions as yes or no questions. Nothing is saved until you save the part.

## What this computer needs

The top of the tab lists what is left to set up on this computer, one card for each thing:

- sign in to Azure DevOps or GitHub
- download a part
- install or update a program
- say yes to a repository's commands
- choose a file that is not in git, such as one with local settings
- set up an agent

**Check again** looks once more. **Show what was checked** lists the rest. Shellie checks only programs it knows. It names the others, and you check those yourself.

Do you not need a part on this computer? Choose **Leave out on this computer**. It stays in the project for everyone else.

### Whose folder

A part can be in a folder of your own, or in a copy that Shellie keeps. **Let Shellie keep it** makes that copy. Your own folder stays as it is. **Use another folder** points Shellie to a different clone. Finish open tasks in the repository first.

## How Shellie runs a repository

Open **How Shellie runs it** under a part. These settings say what Shellie does when a task starts there.

| Setting | What it is |
| --- | --- |
| **Base branch** | The branch a task starts from. |
| **Branch name** | How the branch of a task is named. |
| **Copy files** | Files that are not in git and that each task needs. |
| **Copy agent config** | Whether the settings of your agents go along. |
| **Setup commands** | What runs after the checkout is made, such as installing packages. |
| **Run commands** | Commands with a name, such as the one that starts your app. |
| **Agent packages** | Packages with skills and rules for agents. |
| **Review collapse** | Files that start folded in a review. |

Press **Add settings** or **Edit settings**, and **Save settings** when you are done. [Repository setup](Repository-setup) explains each one.

### The project and `.shellie.yml`

A repository can also hold these settings in a file, `.shellie.yml`. The rule is:

1. What you set on this computer, in **Settings** for that repository, comes first.
2. Then the settings in the project.
3. Shellie reads `.shellie.yml` only when the project has no settings for that repository.

**Move .shellie.yml into the project** copies the file's settings to the brain. After that Shellie no longer reads the file, and you can delete it in a pull request.

### Commands need your yes

A command that comes from the project does not run on your computer until you accept it there. This protects you: everyone who can change a shared brain could otherwise run something on your computer.

1. Shellie says that a repository's commands wait for you, or that they changed. You see this on the **Project** tab, at a new task and on the task's page.
2. Press **Review**. You see the commands in full, beside the ones this computer uses now.
3. Press **Accept**, or **Not now**.

Until you accept, this computer uses the commands you accepted before, or none. When you save commands yourself, you accept them on your own computer. Colleagues are asked on theirs.

Tasks that were open already do not run the new setup by themselves. Shellie names them and says how to run it.

## Good to know

Under the map are the project's **Work items**, the **Accounts you need** and the **Bots that help**. **Change these** edits them. Accounts are names only. Never type a token there.

This list does not turn a bot on or off. You do that on [Bots](Bots).

## The pages behind it

The tab writes ordinary pages in the brain:

- `wiki/shellie-project.md` for the project
- `wiki/shellie-repo-<name>.md` for each repository
- `wiki/shellie-service-<name>.md` and `wiki/shellie-system-<name>.md` for what runs, when you [read its traffic](Brain-sources)

The values at the top of these pages have a fixed form. You can write freely in the text below it. Jobs do not change these pages.

## When it does not work

| What you see | What to do |
| --- | --- |
| A part says **Needs fixing** | Someone edited its page by hand and it no longer fits the form. The part says what is wrong. Open its page and correct it. |
| Saving is refused because the page changed | A colleague saved at the same time. Load it again: your changes are put on top. |
| "This brain's skills are older than this view needs." | Press **Update skills**. |
| A download failed because nobody made a commit yet | Press **Make the first commit**. Shellie adds a `README.md` with the project's name and downloads the part. |
| A download failed | Press **Try again**, or leave the part out on this computer. |
| "… needs …" with a file name | The file is not in git. Ask a colleague for it in a safe way, then choose it here. |

## See also

- [Repository setup](Repository-setup)
- [Share a brain](Share-a-brain)
- [Add a project](Add-a-project)
- [Live view](Live-view)
