Share a [brain](The-brain) when more than one person works on the project. Everyone then has the same pages, ways of working and project settings, and everyone adds to them. Each person keeps a full copy on their own computer.

There are two ways.

| | Through git | Through Teams |
| --- | --- | --- |
| Where it lives | A repository on GitHub, Azure DevOps or another git host | A folder in a Teams channel |
| Who can use it | People with access to that repository | Everyone in the channel, guests included |
| What each person needs | An account on that host | The OneDrive app, and git 2.33 or newer |
| Ready to use | Yes | Off by default. New, and not yet tried on many computers |

Use git unless your colleagues cannot.

## Share through git

1. Open the brain and press **Share with colleagues**.
2. At **Where it lives**, choose one:
   - **With the project**: Shellie makes a repository in your Azure DevOps project, or a private one on GitHub.
   - **Somewhere else**: your company's own place for brains, or an empty private repository that you made.
3. Press **Continue**. Under your choice you see who will be able to read the brain.
4. Press **Share**.
5. Copy the join link and send it to your colleagues.

Before anything is sent, Shellie brings the brain up to date and looks for possible secrets. If it finds any, it lists the files and sends nothing. **Scrub them** replaces the values and then shares. Everything in **Sources** goes along, so remove what colleagues should not see first.

### Give people access

The link holds no password. A colleague also needs access to the repository.

- **Azure DevOps**: everyone with access to the project can read the brain.
- **GitHub**: after sharing, Shellie lists the people and teams of the project's repositories. Tick who should get the brain and press **Give access to**. People outside the organization get an invitation from GitHub. Later you find this as **Give people access** in the brain's settings.
- **Your own repository**: give access on its host.

### Keep brains at your company

Do you work in a customer's Azure DevOps, and should the brain stay out of it? Open **Settings**, the project, **Sharing**, and fill in **Company brain home** with a project in your own organization and a token. Then choose it under **Somewhere else** when you share. It counts for all your projects.

## Join a brain

1. Open the link your colleague sent. If it does not open Shellie, copy it and paste it where Shellie asks for it: see [Join your team](Join-your-team).
2. Sign in, if Shellie asks for it.
3. Check the project and tick the repositories you want on this computer.
4. Press **Set up**.

Shellie then adds the project, downloads the brain and fetches the repositories. An older brain that does not describe its project shows **Join** instead, and you add the project yourself first.

**You have your own project for the same code?** Shellie asks whether to switch. Your tasks, hours and costs stay. Your own brain is archived, and you can restore it.

## Share or join through Teams

First turn it on: **Settings**, the project, **Sharing**, **Share a brain through Teams**. Each person who shares or joins this way does that.

To share:

1. In Teams, open the channel, go to **Files** (or **Shared**) and choose **Add shortcut to OneDrive**.
2. In Shellie press **Share with colleagues**, then **Share through Teams**.
3. Choose the channel's folder and press **Use this folder**.
4. Press the share button. Shellie makes a folder in it whose name starts with "Shellie brain".
5. Press **Copy the text** and paste it in the channel.

To join, add the same shortcut to OneDrive, then choose **Join through Teams**. Shellie finds the brain in the folder.

Everyone in the channel can read and change the brain, customers and guests included. Choose a channel that fits what is in it.

## How it stays the same for everyone

Shellie gets changes before jobs and every 15 minutes, and sends yours a moment after you make them. The line at the top of the brain says how it goes, for instance **Shared · up to date**.

You never see a git conflict. Changes in different places are put together. When two people changed the same place, Shellie follows fixed rules. If the work of a job is lost that way, the job runs again on the new pages, and the brain says **Ran a capture again**.

Each time before it sends, Shellie looks for possible secrets in what is new. If it finds one, it holds everything until you fix it.

## The keeper

One person is the keeper: at first, who shared it. The keeper's computer does the work that runs by itself, such as the weekly digest and following the wiki. So nothing is done twice. It also means that this work waits while the keeper's Shellie is closed.

These are in **Settings**, the project, **Brains**:

| Button | Who | What it does |
| --- | --- | --- |
| **Hand over** | Keeper | Makes a colleague who joined the keeper. |
| **Stop sharing** | Keeper | Makes the brain yours alone again. The repository or Teams folder stays, and so do the copies of colleagues. |
| **Take over** | Member | Makes you the keeper. This works once the keeper's Shellie sent nothing for 14 days. |
| **Leave** | Member | Stops the brain on your computer. Your copy is archived or deleted. Colleagues keep theirs. |

To end a shared brain for everyone, delete the repository on its host or the folder in Teams.

## When it does not work

| What you see | What to do |
| --- | --- |
| "Held: possible secret in …" | Open **Health** on the **Add** tab and scrub the value. See [Brain sources](Brain-sources). |
| "Can't reach …" | Check your network. Your changes wait and go later. |
| "Can't sign in to …" | Your token ended or lost its rights. Renew it: see [Connections and sign-in](Connections-and-sign-in). |
| "Your GitHub sign-in ended" | Press **Sign in again**. |
| "A colleague's Shellie is newer: update Shellie." | Update Shellie. |
| "You don't have access to this brain" | Ask the keeper to give you access to the repository. |
| "You already have a brain for this project" | Archive your own brain first, then join. |
| "OneDrive isn't running" | Start OneDrive. Your changes go when it runs. |
| "Can't find the Teams folder" | Check the shortcut in OneDrive, then press **Choose it again**. |
| "Files are gone from the Teams folder" | If someone emptied it by mistake, press **Fill the folder again**. If someone signed out of OneDrive a moment ago, wait for it instead. |

## See also

- [Join your team](Join-your-team)
- [Project definition](Project-definition)
- [The brain](The-brain)
- [Privacy and security](Privacy-and-security)
