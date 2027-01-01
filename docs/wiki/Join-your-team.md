Join a project that your team already has in Shellie. You get its repositories, its settings and its [brain](The-brain), the shared memory of the project. Do this instead of adding the same code yourself.

Joining changes nothing for your team.

## What you need

- Access to the project's repositories, on GitHub or in Azure DevOps.
- Access to the repository that holds the brain. Your colleague can write to it and can give you access.
- A link, or for GitHub only your sign-in.

## Join with a link

The link starts with `shellie://join`. A colleague finds it in Shellie, in the settings of the project's brain.

1. Click the link, or paste it in Shellie. On a new Shellie, paste it on the **Yes** card of the first screen. Later, choose **Add project** and paste it there.
2. Sign in, if Shellie asks. For GitHub you press **Sign in with GitHub**. For Azure DevOps you make a token. [Connections and sign-in](Connections-and-sign-in) explains both.
3. Look at what the project holds. Shellie shows its repositories, all ticked. Untick one that you do not want on this computer.
4. Press **Set up**, or **Join** when the brain does not describe its project yet. Shellie gets the brain and downloads the repositories. You can leave the page: it goes on.
5. Answer what is left, such as which coding agent you use.

The link holds no password or token. Somebody without access to the brain's repository cannot open the project with it.

## Join without a link

These steps are for projects whose brain is shared on GitHub.

1. Choose **Find my team’s project**.
2. Sign in with GitHub, if you have not yet.
3. Under **Your team’s projects**, press **Join** beside yours.

If Shellie says that it did not find your team's project, press **Copy message** and send it to a colleague. It asks for the link. For a project in Azure DevOps, use the link. Without one, [connect the project](Add-a-project#a-project-in-azure-devops) first: Shellie then looks for the team's brain in its repositories and offers **Join**.

## What you get, and what stays off

| | |
| --- | --- |
| The brain | You read the same pages as your team, and what you add reaches them |
| Repositories | The ticked ones are downloaded, or your own clones are used |
| Settings in the brain | They apply to you too |
| Setup commands | **Not accepted yet.** Shellie asks you first on your own computer, because they run there |
| Bots | **Nothing is switched on.** You decide which [bots](Bots) run on your computer |
| Secrets | Not shared. Each person has their own. See [Secrets](Secrets) |
| Your sign-in | Stays on your computer |

## If you already have a project for the same code

Shellie asks **Switch to your team’s project?** and shows what happens:

| | |
| --- | --- |
| Stays | Your tasks, your hours and your costs |
| Changes | The project's name, and any extra repositories of the team. Your tasks use the team's brain from then on. |
| Archived | Your own brain. You can restore it. |

Choose **Keep my own** to leave everything as it is.

## When it does not work

### On GitHub

| What happens | What to do |
| --- | --- |
| You were invited, but did not answer yet | Press **Accept and continue**. |
| Your account has no access | Press **Copy my account name** and send it to the owner of the brain. They invite you on GitHub. Then press **Check again**. |
| Your account can only read | Ask the owner for write access, then join again. A shared brain needs it, because your Shellie adds to it. |
| Your company wants its own sign-in | Press **Authorize on GitHub** and sign in with your company account. |
| The organization has not approved Shellie | An owner of the organization has to. See [Connections and sign-in](Connections-and-sign-in#when-your-organization-blocks-shellie). |
| You are signed in with the wrong account | Switch accounts on github.com in your browser first. Then choose **Use another account**. |

### In Azure DevOps

| What happens | What to do |
| --- | --- |
| **Azure DevOps refused this token.** | Make a new token with the permissions in [Connections and sign-in](Connections-and-sign-in#make-an-azure-devops-token). Check that you made it for the right organization. |
| You don't have access to this brain | Ask the person Shellie names. They keep the brain. |

### For both

| What you see | What to do |
| --- | --- |
| **The project changed since you looked. Look again.** | A colleague changed it meanwhile. Press **Look again** and check the list. |
| Add the project in Shellie first | This brain does not say which project it belongs to. Press **Add project**, add it, then join again. |
| **This repo holds no shared brain** | The address is that of a code repository. Ask for the Shellie link. |
| Getting the repositories fails | Press **Try again**. What is already there is kept. |

## See also

- [Share a brain](Share-a-brain)
- [Connections and sign-in](Connections-and-sign-in)
- [Project definition](Project-definition)
- [The brain](The-brain)
