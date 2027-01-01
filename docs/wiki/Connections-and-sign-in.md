Shellie needs a sign-in to read your work items, download code and open pull requests. This page shows how to sign in to GitHub and Azure DevOps, which permissions Shellie asks for and why, and what to do when your company blocks it.

Coding agents have their own sign-in. That is on [Coding agents](Coding-agents).

## Which sign-in to use

| Your code is on | Use |
| --- | --- |
| GitHub | **Sign in with GitHub**. A token is possible when that does not work. |
| Azure DevOps | A personal access token. This is a long password that you make yourself, with only the permissions you tick. |

You can connect several organizations and accounts. Each project uses one.

Shellie works with github.com and with Azure DevOps in the cloud (`dev.azure.com` and `visualstudio.com`). GitHub Enterprise Server and Azure DevOps Server, on a company's own machines, do not work.

## Sign in to GitHub

1. Press **Sign in with GitHub**. Shellie shows a code.
2. Press **Copy code and open GitHub**. Your browser opens.
3. Paste the code on the GitHub page.
4. Press **Authorize** on GitHub.
5. Go back to Shellie. It goes on by itself.

The code works for a limited time. If you see **This code ran out.**, press **Get a new code**.

Shellie asks GitHub for these permissions:

| Permission | Why |
| --- | --- |
| `repo` | Read issues, download, push and open pull requests |
| `project` | Move issues on a board |
| `read:org` | List your organizations |
| `workflow` | Push tasks that change GitHub Actions workflow files |

GitHub gives these for all repositories that your account can reach, not for one. Shellie changes something there only for what you start or turn on.

## Make a GitHub token

Use this only when the sign-in above does not work for you. It takes about two minutes.

It must be a **classic** token. Shellie refuses a fine-grained token, because those cannot reach every Projects board.

1. On the sign-in page, choose **Can’t sign in this way? Use a token, with steps**.
2. Press **Open GitHub**. The page to make a classic token opens, with the permissions ticked.
3. Fill in:
   - **Note**: Shellie
   - **Expiration**: the latest date your company allows
4. Check that `repo`, `project` and `read:org` are ticked. Tick `workflow` only when your tasks change workflow files. The table above says what each is for.
5. Press **Generate token** and copy it. GitHub shows it only once.
6. Paste it in Shellie under **Personal access token** and press **Check**.

If your organization uses single sign-on, you also have to authorize the token for it. See [below](#your-company-wants-its-own-sign-in).

## Make an Azure DevOps token

1. In Shellie, fill in your organization, for example `https://dev.azure.com/your-org`.
2. Press **Open Azure DevOps**. The page with your personal access tokens opens.
3. Press **+ New Token** and fill in:
   - **Name**: Shellie
   - **Organization**: your organization. Do not choose "All accessible organizations": the token would reach more than Shellie needs.
   - **Expiration**: the latest date your company allows
4. Tick these permissions.

   | Scope | Tick | Why |
   | --- | --- | --- |
   | Work Items | Read & write | Read items and move them on |
   | Code | Read & write | Download, push and open pull requests |
   | Project and Team | Read | List your projects |
   | Wiki | Read | Read the team's wiki into the brain |
   | Build | Read | For the bot that repairs builds |

5. Press **Create** and copy the token. Azure DevOps shows it only once.
6. Paste it in Shellie and press **Check**.

The bot that keeps your team's wiki up to date needs **Wiki: Read & write**. Tick that only if you want to use this [bot](Built-in-bots). You can change the token later.

### What Check tells you

| Mark | Means |
| --- | --- |
| ✓ | This works |
| ✗ | This permission is missing. Edit the token on the same page, tick it, save, then press **Check**. |
| ? | Shellie could not find out |

Azure DevOps does not say which permissions a token has. Shellie can therefore only try to read. It says so: "can read; writing is not checked". It does not check **Build** at all. If you forget one of these, you notice later, when a push or a bot fails.

If you are sure that the token is right, press **Use it anyway**.

## When your organization blocks Shellie

### The organization has to approve Shellie

Many GitHub organizations allow only apps that an owner approved. Shellie then says that the organization has not approved it yet. Until then GitHub hides its repositories from Shellie.

1. Press **Open my apps on GitHub**.
2. Choose **Shellie** in the list.
3. Find your organization and press **Request access**, then **Request approval from owners**.
4. Wait until an owner says yes. Tell them about it: they decide on GitHub.
5. Back in Shellie, press **Check again**. It can take a minute after the approval.

Meanwhile, **Choose from my own** lets you go on with your own repositories.

**If you are the owner**: you find the request on GitHub, in your organization's settings under **Third-party access**. The permissions you allow are those in [Sign in to GitHub](#sign-in-to-github).

### Your company wants its own sign-in

Some organizations use single sign-on: you have to sign in with your company account as well.

- **With Sign in with GitHub**: press **Go on with GitHub**, and sign in with your company account in the browser. Shellie checks again when you come back. If nothing changes, press **Check again**.
- **With a token**: Shellie shows an address where you authorize the token for the organization. Open it, authorize the token, then press **Check**.

If you are in more than 30 organizations, Shellie does not check each of them. Paste the address of the repository you need.

## Where your sign-in is kept

- It stays on your computer, encrypted with the secure storage of your operating system. If that storage is not available, Shellie does not save the sign-in.
- Shellie never shows a token again after you saved it.
- It is not in the brain. Colleagues who join your project use their own sign-in.

See [Privacy and security](Privacy-and-security).

## See and repair a connection

Open **Settings › Projects**. Each project shows its account and how it is:

| Status | Means | What to do |
| --- | --- | --- |
| **Connected as** and your name | It works | Nothing |
| **Sign-in rejected** | The token expired or was taken back, or your sign-in ended | Press **Fix sign-in** |
| **Cannot be reached** | No answer from the server | Check your network, then press **Try again** |
| **Not verified yet** | Shellie did not check it yet | Press **Try again** |

**Fix sign-in** repairs every project of that account whose sign-in was rejected. Sign-ins that still work are left alone. If you sign in with another account, Shellie asks first, and changes only this project.

In the project's own settings you find **Verify**, **Update token** and, for GitHub, the board.

### Tokens that expire

You cannot renew an expired token: make a new one. Shellie does not warn you before a token expires, so put the date in your calendar.

## When it does not work

| What you see | What to do |
| --- | --- |
| **Azure DevOps does not accept this token.** | It may have expired, or it is for another organization. Make a new one. |
| **GitHub does not accept this token.** | It may have expired. Make a new one. |
| **This is a fine-grained token.** | Make a classic token, as above. |
| The token cannot write work items | Edit the token and set **Work Items** to **Read & write**. |
| The token cannot create pull requests | Edit the token and set **Code** to **Read & write**. |
| Git could not sign in, with **Update token** beside it | Press **Update token** and give a new one. Then try again. |
| Git could not sign in, without that button | Git uses its own sign-in for this repository. Run the command Shellie shows once in a terminal and sign in there. Then try again. |
| GitHub's request limit is reached | Wait until the time in the message. |

## See also

- [Add a project](Add-a-project)
- [Join your team](Join-your-team)
- [Privacy and security](Privacy-and-security)
- [Troubleshooting](Troubleshooting)
