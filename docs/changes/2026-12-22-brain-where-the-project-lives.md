# A brain is shared where its project lives, on GitHub too

A brain of a GitHub project can now live with that project, as an Azure DevOps one could. Shellie makes a private repo for it, teammates find it by themselves, and the keeper gives the project's people access. The Share guide starts with "With the project" for both. This is release 1 of the design `docs/superpowers/specs/2026-12-22-brain-where-the-project-lives-design.md` (plan `docs/superpowers/plans/2026-12-22-brain-where-the-project-lives-1-share.md`). Release 2, moving a shared brain, is not built.

## Why

The owner asked to share a brain on the environment its project lives on, with Shellie making the repo there. Teammates have to be there anyway, so they need no other account, invitation or folder. Before this, a GitHub project's person had to make an empty repo and paste its address, and teammates had to be sent the link.

## What a person sees

- **Where it lives.** "With the project" is picked first, also when a company brain home is set up. "Somewhere else" holds the company brain home and a repo of the person's own.
- **The name** is turned into one GitHub takes, shown before the press ("It will be called …"). A taken name is refused and stays in the field.
- **Who can read it** is said under the name. Azure DevOps: everyone with access to the project. GitHub: everyone in the organization when GitHub says its members read all repos, otherwise the people you give access.
- **No right to create repos:** the guide says who can change that, and "Use a repo someone made" opens the address field.
- **Who can use this brain** (GitHub, after the share, and later from the keeper's "Give people access"): the teams and direct collaborators of the project's repositories in Shellie. Those who can write are ticked, those who only read are not. Access given is write. Each row says whether it worked, and the failed ones can be tried again.
- **Teammates** see "Your team has a brain" for a GitHub project too. A repo that the project's account may only read says so and offers a sign-in.

## How it works

- **Creating** (`src/main/trackers/github/brainRepo.ts`): one POST under the connection's owner, always private, without a first commit, never retried. A private repo that is refused fails the share. When the answer does not tell whether the repo was made, the message says it may have been. The repo gets the topic `shellie-brain`; a failed topic does not fail the share. GitHub cannot create in another person's account, so that offers the address way.
- **The record** is home `customer` with the GitHub address. `sharedOnGithub` tells it from Azure DevOps where that matters: the join link is the address form (`shellie://join?url=`, which older Shellies read too), and the delete sentence says GitHub. Git signs in with the project connection's token.
- **Finding it:** the owner's repos are listed (for another person's account, those the person collaborates on), and `brain/origin.json` is read only of those with the topic. `origin.json` now carries the board's number. The same owner and number is a match; when either side has no number, the brain is offered on the owner alone (`share/projectMatch.ts`), unless it is of another project here or is on this computer already. "None found" is looked up again when a page that shows the offer opens more than five minutes later. Every git home of a GitHub brain records the board.
- **Joining** uses the project connection's token first. An account that may only read the repo is passed over for one that may write (`git push --dry-run`, which sends nothing). A join by the computer's own git records that, so syncs do not hand it the project's token; so does a share to a repo someone made, which also passes over a sign-in that may only read.
- **No sign-in windows:** a brain on GitHub synced with the project's token never lets Git Credential Manager ask, so an expired token opens no window at each sync on Windows (`createBrainGitAuth`).
- **Access** (`trackers/github/brainAccess.ts`, channels `brain:readers`, `brain:access`, `brain:giveAccess`): keeper only, and only ids of a list read anew are given access. Someone who can already write, also through a team or the organization, gets no call, and nobody's right is lowered. When GitHub refuses a list, the screen says that it may not be complete.
- **Telemetry:** `brain.share` and a git home's `brain.sync` carry `host` (`azure`, `github`, `other`); `brain.share` has the outcome `cannotCreate`; new `brain.access` (`given`, `invited`, `failed`). Never a name, address, login or repo name; a failed share or join has them redacted from its message.

## Rulings (Claude's, for the owner to check)

- "With the project" is the default also with a company brain home, so who can read the brain is always in view.
- The line on who can read informs and never blocks.
- People who only read a project repo are listed but not ticked.
- A GitHub brain is offered on the owner alone when there is no board number; the card names the brain.
- `given` counts people who had access already and were not sent again; someone with a waiting invitation counts as `invited`.

## Verified

- The automated tests, typecheck and lint. GitHub is faked in the tests.
- Two read-only checks on real GitHub: the write check (`git push --dry-run`) lets a writer through and is refused for a reader; collaborators carry the rights the code reads, a repo one may not write to or administer refuses the lists (403, 404), and an organization that does not tell its setting leaves it empty. The lists of teams and invitations were empty there, so their contents are not confirmed.
- The running app on macOS, two copies with their own data folders, on `unreliablewitness/Shellie` and under `UnreliableWitness` (before the last fixes of the final review):
  - Share on both hosts. On GitHub the repo was private, with the topic and the board's number; a taken name was refused in plain words and that repo was left alone.
  - The second copy found both brains, joined them, and changes went both ways. No token was in the data folders or the logs.
  - The guide at 960 × 600 and in a large window, in light and dark. On the test project nobody else is on the repositories, so the list of people was looked at with made-up rows.

## Known gaps

- Organization teams, invitations and "no access" were not tried on real GitHub.
- A brain in a hand-made repo is not found by itself; its join link is the way.
- Shellie keeps one live brain per GitHub project, so after switching a project to another board, archive the old brain first.
- With two projects of one owner and different sign-ins, the preview can look fine and the join then refuse.
- A brain shared to a hand-made repo before this change, through the computer's own git, still syncs with the project's token when there is one, which may be refused.
- A GitHub project is offered no brain that is already here for another project, but one that may be of two projects is offered for both, and the join, which cannot tell which, then asks for the project to be added first.
- When GitHub refuses the project's sign-in outright and the computer's own git may only read, the join is accepted all the same, and nothing that person adds can be sent.
- Leaving the page while access is being given hides that press's results. The list read next time shows who has it.
- Sharing to a hand-made repo that the person may only read asks for a token, also for an ssh address, where a token does not help, and also when the real problem is that the repo is not empty.
- A public empty repo asks for a token when git has no sign-in for it on the computer.
