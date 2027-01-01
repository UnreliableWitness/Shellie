A project is what your team works on: one or several GitHub repositories of one owner, or one Azure DevOps project, together with its [brain](The-brain) and its [bots](Bots). Add one when nobody in your team uses Shellie for that code yet. If somebody does, [join their project](Join-your-team) instead.

Adding a project changes nothing on GitHub or in Azure DevOps, and only you see it until you share it.

## Where to start

Choose **Add project** in one of these places:

- at the end of the project menu in the left bar
- **Settings › Projects**
- the command palette

On a new Shellie, the first screen asks the same question. See [Install and first start](Install-and-first-start).

The page asks: **Is your team already using Shellie for it?** You can also paste an address there. Shellie looks at what it is:

| You paste | Shellie opens |
| --- | --- |
| A Shellie link (it starts with `shellie://`) | The page to join that project |
| The address of a GitHub repository | The list of repositories, with that one looked up |
| The address of an Azure DevOps project | The Azure DevOps page, with your organization filled in |

Code on another host does not work: Shellie works with GitHub and Azure DevOps only.

## A project on GitHub

### 1. Sign in

If Shellie has no GitHub sign-in yet, it asks **Where is your code?** Press **Sign in with GitHub**. The steps are in [Connections and sign-in](Connections-and-sign-in#sign-in-to-github). Signing in downloads nothing.

### 2. Choose repositories

You see the repositories your account can reach, grouped by owner, with the last changed first. Archived repositories are left out.

1. Tick the repositories that belong to the project. One is fine. They are all equal: there is no main one.
2. Say for each one what it is for:

   | Choice | What agents do with it |
   | --- | --- |
   | **We change this code** | Tasks change it |
   | **Only to read** | Tasks read it and never change it |
   | **Example to copy from** | Tasks copy its way of doing things |

3. Give the project a name. Shellie fills in the name of the first repository.
4. Press **Add project**.

Some rules:

- All repositories of a project have one owner.
- At least one must be code you change.
- A repository can be in one project only.
- Two projects of one owner cannot have the same name.

**More choices** holds the rest:

| Option | Default | What it does |
| --- | --- | --- |
| **Account** | Your sign-in | Shown when you have several GitHub accounts in Shellie |
| **Board** | **No board** | A GitHub Projects board of the owner. Shellie can move issues on it. The board needs a Status field for that. |
| **Use a folder I already have…** | Off | Uses your own clone instead of a new download |
| **Move the issue to In Progress on the board** | On, when you chose a board | Happens when you start a task from an issue |
| **Assign the issue to me** | On | Happens when you start a task from an issue |

Shellie also looks whether your team already has a project with this repository. If it does, you see **Join** with the project's name. You can choose **Start a separate project anyway**, but your team will not see that one.

### 3. Set up

Shellie makes the project's brain and downloads the repositories, three at a time. You can leave the page: the downloads go on, and they start again if you quit Shellie half way.

Meanwhile Shellie asks only what it does not know yet:

- **Git**, when it is not installed.
- **Which coding agent should do the work?** One is enough. Choose **Decide later** if you do not know yet. See [Coding agents](Coding-agents).
- **Your name and email for commits**, when git has none.
- **May every task start with these commands?** Shellie read in your repository what a new checkout needs, such as installing packages. The commands do not run until you say yes. **Yes, use these** keeps them in the brain. You can also **Change** them or choose **Not now**. See [Repository setup](Repository-setup).

Press **Go to your first task** when at least one repository that you change is here, or **Look around first**.

### 4. Your first task

Shellie shows up to three open issues, small ones first. Press **Start** beside one. You can also type what should be done first and press **Start task**. Shellie then makes no issue on GitHub.

From here you can also choose **Share with your team**. See [Share a brain](Share-a-brain).

If you stop before the end, **My work** and the project's Home show that the setup is not finished. **Go on** brings you back.

## A project in Azure DevOps

Azure DevOps projects take a different path, in separate steps.

1. On **Add project**, paste the address of your project, or choose **Azure DevOps** where Shellie asks where your code is.
2. Fill in your organization, for example `https://dev.azure.com/your-org`. An address that ends in `visualstudio.com` works too.
3. Make a token and paste it. [Connections and sign-in](Connections-and-sign-in#make-an-azure-devops-token) shows each step. Shellie asks for a token here, also when it already has one for this organization.
4. Press **Check**. Shellie says who you are signed in as.
5. Under **Projects to show**, tick your projects. Each one becomes a project in Shellie. If your token may not list projects, type the name.
6. Choose what happens when you start a task: **Move the work item to In Progress** and **Assign it to me**. Both are on.
7. Press **Continue**.
8. Make a brain for the project, or join one that your team shares.
9. Add a repository, as described below.

## Add a repository to a project later

**In a GitHub project** you get the same list of repositories as before. Your choice goes into the brain, so everybody who shares it gets the repository too. Tick **Only on this computer** under **More choices** if you do not want that.

**In an Azure DevOps project** you choose a folder on your computer that holds a clone:

1. Press **Browse…** and choose the folder.
2. Check **What Shellie found**: the remote, the base branch, scripts and environment files. If it finds secrets, it offers to import them. See [Secrets](Secrets).
3. Choose where the settings go. With a brain that describes the project, **Add it to the project, for everyone** is ticked. This also accepts the commands on the page for this computer. Colleagues are asked on theirs. Without one, choose between **Write .shellie.yml to the repository** and **Keep these defaults in Shellie only**.
4. Press **Add repository**.

## Limits

- The list shows at most 1000 repositories per sign-in. Paste the address of one that is not in it.
- A project cannot mix GitHub and Azure DevOps, or repositories of two owners.
- A repository that holds a brain is not code. The list marks it as a brain and offers **Join**.

## When it does not work

| What you see | What to do |
| --- | --- |
| **This is not a link Shellie knows.** | Paste the full address of the repository or project, or the Shellie link a colleague sent you. |
| An organization's repositories are missing | The organization may have to approve Shellie, or it wants your company sign-in. See [Connections and sign-in](Connections-and-sign-in#when-your-organization-blocks-shellie). |
| A warning that your account may only read | You can add the repository, but you cannot push to it. Ask its owner for write access. |
| A note that issues are off | The repository has no issues on GitHub. Start tasks with your own text, or turn issues on in the repository's settings on GitHub. |
| **… is still empty** | The repository has no commit yet. Press **Make the first commit**: Shellie adds a `README.md` with the project's name, sends it with your sign-in and goes on. If the server refuses it, Shellie says how to do it in the browser. Then press **Try again**. |
| A download fails | Press **Try again**. If you have a clone, choose **Use a folder I have**. |
| The check for your team's project takes long | Press **Add it without looking**. |

## See also

- [Join your team](Join-your-team)
- [Connections and sign-in](Connections-and-sign-in)
- [Repository setup](Repository-setup)
- [Project definition](Project-definition)
