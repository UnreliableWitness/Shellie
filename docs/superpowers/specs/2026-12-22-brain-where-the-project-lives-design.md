# A shared brain where the project lives, and moving it

2026-12-22. Asked by the owner: share a brain on the environment its project lives on, with Shellie creating the repo there (Azure DevOps or GitHub), and move a shared brain from GitHub to Azure DevOps and back.

Two releases, in this order: **1. Share where the project lives**, **2. Move a shared brain**. Each gets its own plan. Lines marked **(call)** are Claude's proposals; the rest is the owner's or follows from it.

## Why

Teammates have to be on the project's environment anyway. A brain that lives there needs no other account, invitation or folder, so it is the easiest place to share it. A team that already shares a brain elsewhere should be able to get there without everyone starting over.

## Today

- Homes (`BrainSharing.home`): `customer` (the project's Azure DevOps project), `company` (the brain home), `repo` (an address), `folder` (Teams, off by default).
- Azure DevOps: Shellie creates the repo (`AdoClient.createRepository`), and teammates see "Your team has a brain" (`discoverCustomerBrains`). A company brain home, when set up, is preselected instead.
- GitHub: `shareBrain` refuses the `customer` home for a GitHub project. The person makes an empty repo and pastes its address. Discovery returns nothing.
- There is no move. The Teams design (`2026-12-17-brain-in-teams-folder-design.md`, "Moving a brain from a git repo") describes one that was never built.

## Goals

- Sharing takes a name and one press when the project's sign-in may create a repo; teammates find the brain by themselves.
- The keeper moves a brain between git homes; teammates' Shellies follow without joining again.
- Nobody's unsent work is lost, and a move that stops halfway goes on or leaves the brain as it was.

## Non-goals

- Moving the project itself (work items, code), or changing which project a brain belongs to.
- Moving to or from a Teams folder. The follow mechanism should not rule it out.
- Shellie creating repos on hosts other than Azure DevOps and github.com. Those keep the pasted address.
- Taking the old history along, or deleting, archiving or changing access to the old repo.
- Merging two brains.

## Anti-goals

- A public repo. A person given access without someone having pressed for it.
- A token for one host reaching another.
- A forced push or a rebase.
- Two live homes: nothing new is sent to the old repo after a move, apart from what older Shellies do.

## Approaches

1. **Shellie follows the move (picked by the owner, 2026-12-22).** A note in the old repo tells every teammate's Shellie to switch. Most work: the switch must survive stopping halfway.
2. Share again and everyone joins again. Quick, but each teammate archives and joins, and unsent work and their settings stay behind.
3. Keep both repos in sync. No set moment to switch, but clashes come from two sides, removed text must be removed twice, and it never ends.

History: a **fresh start** (the owner, 2026-12-22). The new home gets the brain as it is that day, as one commit. Older history, with everything since removed, stays in the old repo.

# Release 1: share where the project lives

## The Share guide

"Where the repo lives" becomes:

```
Where it lives
(•) With the project      github.com/acme          Shellie makes a private repo
( ) Somewhere else
      ( ) Company brain home (acme-internal)
      ( ) A repo I made (GitHub or another git host)

Name  [ harbor-goods-brain ]
Everyone with access to the project in Azure DevOps can read it.   <- Azure DevOps
People you give access can read it.                                <- GitHub
```

- **With the project** is the default for both, also when a company brain home is set up. That reverses today's default, so the line on who can read it is always in view. **(call)**
- On GitHub an organization can let every member read all its repos. When GitHub tells Shellie that it does, the line reads "Everyone in acme can read it"; when it doesn't tell, "People you give access can read it, and anyone acme lets read all its repos". It informs and never blocks. **(call)**
- The Teams choice before this guide is unchanged.
- The name is prefilled from the brain's name. For GitHub it is turned into what GitHub allows, and the result shows before the press. A taken name is refused with a sentence and the field stays.
- If the project's sign-in may not create repos, the guide says so and who can change it ("Your account can't create repos in acme. Ask an owner, or use a repo someone made for you."), with a button to the address way. Nothing is left behind.
- As today, sync and the secrets check run before anything is created.

## Creating it on GitHub

- Under the owner of the project's connection, with that connection's token (its `repo` scope is enough). An organization uses the organization's endpoint; a person's own account uses the user's. When the owner is another person's account, GitHub cannot create there: the guide offers the address way.
- Always private and without a first commit. If a private repo is refused, it fails; it never falls back to public or internal.
- The repo gets the topic `shellie-brain`, by which teammates find it. GitHub treats topic names as public even on a private repo, so it never holds a name. A failed topic does not fail the share: the join link works.
- The home is recorded as `customer` with the GitHub address. Everything that reads `customer` as "Azure DevOps" (`joinLink`, the "delete it in Azure DevOps" sentence, telemetry, sign-in) is checked for this. The join link is the address form (`shellie://join?url=`), which older Shellies understand too.
- Git signs in with the project connection's token, as `createGitAuth` already does for the owner.

## Giving people access on GitHub

An Azure DevOps repo normally inherits the project's access, so there is no such step there. On GitHub, after the share, the guide shows:

```
Who can use this brain
From the repositories of this project
[x] Team  developers            can write to shop-api, shop-web
[x] Anna  (anna-k)              can write to shop-api
[ ] Bert  (bert-v)              can only read shop-web
People outside the organization get an invitation from GitHub.
[ Give access to 2 ]   Not now
```

- Teams and direct collaborators of the project's repositories that are added in Shellie, once each. Ticked: those who can write to one of them. Not ticked: read only. People who already have access through the organization or a ticked team are shown as such. **(call)**
- Access given is write, because members send their own changes. The list says so.
- Only a press gives access. Each row says whether it worked; one failing does not stop the others, and the failed ones can be tried again.
- When GitHub does not let this account list or add people, the guide says that and links to the repo's access page.
- The step can be opened again later from the brain's sharing line, by the keeper. **(call)**

## Finding it

- `brain:discover` for a GitHub project lists the owner's repos (names and topics come in one listing), and reads `brain/origin.json` only of those with the topic. What the card, the nav and Get started do with the result is unchanged.
- **Which project a GitHub brain belongs to.** A GitHub connection's project name is its board's title, which can be renamed or absent. So `origin.json` gets the board's number as an optional field. A brain matches when the owner is the same and the numbers are the same. When either side has no number, it is offered on the owner alone, and the card names the brain so the person can tell. Join uses the same rule. Azure DevOps matching stays as it is. **(call)**
- A brain in a hand-made repo is not found this way; its join link stays the way.
- Joining from the card signs in with the project's connection, not the search through git and `gh`. An invitation that waits is accepted in the join guide as today.

# Release 2: move a shared brain

## What the keeper sees

**Move this brain** on the sharing controls, for the keeper of a brain in a git home. The guide:

1. **Where to.** The same choices as Share, without the present home. "Somewhere else" also lists the other projects connected in Shellie, Azure DevOps and GitHub, so a brain of an Azure DevOps project can go to GitHub with Shellie creating the repo, and back. **(call)** Share gets the same list then.
   Such a home is recorded with its own address and kind of host, not as the brain's own project nor as the company brain home. Git signs in with a connection in that organization or under that owner; without one, with a token typed for this brain, kept encrypted as for a pasted address today. The "one brain home" limit does not apply to it.
2. **Who comes along.** The members, with the sentence that everyone should update Shellie first, and that history before today stays in the old repo.
3. **Check.** Pull, sync if needed, secrets, as for Share. The whole tree is checked, because the new home can have other readers.
4. **Move.** Progress as for Share. For GitHub, the access step follows, with the present members named first where Shellie knows their login.

Afterwards the sharing line says "Moved to acme/Shop on 22 Dec · 3 of 5 have followed", with who has not, the new join link, and **Stop looking in the old repo**.

## The move, step by step

1. Send and pull until the brain equals the old home. A held brain, a running job or an unreachable home stops the move here with its reason.
2. Create the new repo. Build the start commit from the tree at the old home's commit **O**: no parent, share files made anew (same keeper), recorded commit ids reset as at a share. The brain's own branch does not move yet. Push it to the new repo as `main`; call it **S**.
3. Commit the note to the old home and push it. **This is the point of no return.** If a colleague pushed meanwhile, merge theirs, and push the note on top; their change is then carried over as late work (below). S is not remade, so nothing is ever force-pushed.
4. Switch this brain to the new home, as every member's does (below).

What has been done is kept on the brain's record, in user data. Until the note is known to be on the server, a failure undoes: the brain goes on in the old home, and the message names the leftover repo that can be deleted. When a push's outcome is unknown (the connection dropped), Shellie reads the old home to find out before deciding. From the note on, a restart goes on forwards and never back.

## The note

`brain/moved.json` in the old repo: format, new address (and organization, project and repo id for Azure DevOps), O, S, when, and by whom. The same commit raises `templatesVersion` in the old `brain/shared.json` beyond any real version. Older Shellies then hold their AI jobs and say "A colleague's Shellie is newer: update Shellie", which they already do (`shellieOutdated`). The commit subject is one of Shellie's person-free ones.

Neither the note nor the raised version may reach the new home, or stay in a local record: a switched brain takes `shared.json` from the new home whole, not through the merge in which the highest version wins.

## How a teammate's Shellie follows

At each pull, right after the fetch and before anything is merged or copied into the local record, Shellie looks for the note in the fetched commit.

1. **May it go there by itself?** Yes when the new home is in an organization or under an owner this person has connected in Shellie, or in their brain home. Otherwise the brain says "This brain moved to github.com/acme. Follow it?" and waits for one press. This is so that write access to the old repo alone cannot send a person's unsent work to an unknown place. **(call)**
2. **Sign-in** is found for the new address from scratch. A token typed for the old repo is never tried on another.
3. **The new home is checked** before anything local changes: it opens, S is the first commit of its `main`, and `origin.json` names the same project.
4. **Work to bring along**, in two parts that are never mixed:
   - *What the old server has beyond the last look* (see Late work). This Shellie does that look itself, exactly as the keeper's does, and records it.
   - *What the old server never received*: after merging the old server's latest by the present rules, the difference between this brain and the old server. It goes onto the new home as one commit, by a three-way merge with the old server's latest as the base, under the present rules for clashes. No difference means no commit.

   `origin.json`, `members.json`, `shared.json` and the note are left out of both. `state.json` is **not**: it records which sources were processed, and without it they would be paid for again. It merges by its present rules; commit ids in it and in the long reads that point into the old history are cleared, as at a share.
5. **Switch**: the remote, the sharing record and the branch, then add the person to the new `members.json` and push. The secrets check runs before that push as before any other.

The person sees "This brain moved to acme/Shop. You're all set." once. Settings, reading state and the brain's folder stay.

- **Waiting (no access, or not confirmed yet):** the brain stays as it is and sends nothing to either home. It says "This brain moved to acme/Shop, and you can't open it yet. Ask Dries for access." with Sign in and Try again, and tries again at each sync. An invitation can be accepted here. Reading, adding and asking questions go on; jobs that write pages wait until it has followed, so no AI money goes into a copy the team has left. This is a state of its own: the raised version in the old home is recognised as part of the move and never shows as "update Shellie" on an up-to-date Shellie, also when an older Shellie had already merged it. **(call)**
- **Held for a possible secret:** it does not switch until that is settled, as the hold is about the unsent work. The status says both.
- **A job running:** it waits for the next pull.
- **Archived:** it follows when it is restored.
- **Moved twice:** notes are followed one after the other.
- **Stopped halfway:** the old branch is kept under a private ref until the first push to the new home has worked. Every start finishes or repeats the switch.

Joining: an old join link, address or card leads to the new home through the note. Discovery leaves out repos that hold one.

## Late work from older Shellies

An older Shellie keeps sending what is added by hand to the old repo. The keeper's Shellie looks there once a day and at Sync now:

- Changes on the old server since the last look, without the files left out above, go onto the new home as outside edits: what clashes is kept as a source note. The usual secrets check applies.
- **The last look** is a commit of the old home, O at first, written in the new home in the same commit as what was carried. Every Shellie that looks (the keeper's daily, a teammate's once while following) starts from there and moves it on.
- When two look at once, the second push is refused. That Shellie drops its look and starts again from the new position; it does not merge the two. So nothing is carried twice, a new keeper goes on from there, and work is not lost when nobody looks any more: the last one to follow still brings it.
- It ends when every member of the old list has joined the new one, or when the keeper presses Stop looking in the old repo. The confirmation names who has not followed.
- When the old repo is gone or closed, it says so once and offers to stop.

A new keeper needs access to the old repo for this. Without it, they see the same line and the same way to stop.

## Two remotes, two sign-ins

During a follow and for the daily look, one brain folder talks to two servers. Today `repoBrainEnv` and `connectionIdForBrain` choose by folder alone. They must choose by folder **and** address, so that each host only gets its own token. This has its own tests.

## History

History starts at the move and its last line says "Earlier history is in <old home>", with a link.

# Both releases

- **Telemetry:** `brain.share` and `brain.sync` get `host` (`azure`, `github`, `other`). New: `brain.access` (how many given, how many failed), `brain.move` (from and to host, outcome, step where it stopped) and `brain.follow` (outcome, had unsent work). Never a name, address or login. `docs/telemetry.md` changes with it.
- **Wording:** no "remote", "branch" or "commit" on screen.
- Every shell and path goes through what exists (`Platform`, `GitClient`); it must work on Windows.

## Checks

- Tests with local bare repos as in `share.test.ts`: every step of the move failing and restarting; a colleague pushing between S and the note; a member who is behind, ahead, both, held, without access; late work carried once, also after that member follows and after the page changed in the new home; two looks at once; a processed source not processed again; a member whose older Shellie had merged the note; two moves; the token of one host never offered to the other; an older Shellie's rules on the raised version.
- For real, before each release: Azure DevOps test project `unreliablewitness/Shellie` and GitHub owner `UnreliableWitness`. Release 1: share and find on both. Release 2: GitHub to Azure DevOps and back, with two dev apps as two people, one with unsent work. Test repos are private and named as such.
- What needs a second account (organization teams, invitations, no access) is listed in the change note as unseen when it could not be tried.

## Left to the builder

File and type names, the note's exact fields, how progress is recorded, where the access list's calls live, exact words beyond those quoted, and how the guide components are shared between Share and Move.
