# The brain is the project

Status: approved by the owner on 2027-01-01, with the drawn paths. Changes `2026-12-31-add-project-design.md` (v1.254.0) and builds on
`2026-12-20-project-in-the-brain-design.md`.

## Why

The owner, 2027-01-01, asked to think project setup through once more, with an existing brain, a new one, and one or
several repositories. Then: "Yes the brain IS the project. Onboarding a new teammate on a project would impuls that they
need to do no setup at all because the brain has the repos and knowledge of all the dependencies right?"

What stands in the way, read in the code of 2027-01-01:

- **A project made by Add project is tied to one repository** (`github.repository`). A colleague who starts from another
  repository of the same project is not shown the team's brain (`matchProject` answers `no`) and makes a second project.
- **A brain's own link, pasted in Add project, is taken for code.**
- **A second repository is harder than the first.** Add repository wants a folder that is there; Add project downloads.
- **The brain does not know what must be installed** until someone presses "Work out how these repositories relate". A
  new page has an empty `needs`, so the check of a teammate's computer finds nothing missing and a task fails later.
- **A new brain is on one computer** until someone shares it. Nothing on the way says so.

## Goals

- A project is its brain: a list of equal repositories, each with a role (work, look things up, example). None is main.
- Whatever a person picks first (a brain, or any repository of the project), they end in the same project.
- **A teammate does three things:** open the link, sign in, say yes to the commands. Shellie does or names the rest.
- One repository, alone, stays as quick as in v1.254.0.

**Not goals:** the same repository in two projects on one computer; issues and pull requests of a GitHub repository of
another owner; merging two brains; installing every tool by itself; secrets in the brain; finding a brain by itself when
it is shared through Teams or a repository someone made by hand (its link is the way).

**It fails when** a team gets a second brain without being told of the first, anything a repository or a brain brings
runs before a yes, or a project that works today changes.

## Approaches

1. **The brain is the project (chosen by the owner).** What a project is, is read from the brain's pages.
2. Keep a main repository and repair the gaps. Less work; renaming or replacing that one stays awkward, and `api` or
   `web` has no right answer.
3. Always start from a brain. Purest; someone with one small repository has to understand brains first.

## The paths, drawn

The owner, 2027-01-01: "I need the onboarding for new and existing projects/brains to be visually supported with clear
and UX optimized paths." The screens are on the canvas https://claude.ai/artifact/MgZgiXicgRVoTN8MRS6SYA and go before
the text sketches below where the two differ.

- **One question to start:** "Does your team already use Shellie for this project?" Yes (or a link) or new. A wrong
  answer does no harm: the recognition below brings the person to the team's project all the same.
- **Three steps each way:** new is Choose, Set up, Ready; joining is Sign in, Set up, Ready. The steps stand at the top.
- **The map of the project** is beside every step: the brain in the middle, the repositories around it, all equal. It is
  drawn by the app from what is really there: a repository is grey with a dotted line until it is on this computer. It
  has the same facts in words beside it, and goes away below the width where both fit.
- **What needs the person comes first** and is the only thing with a coloured edge. The rest is one list.
- **Each screen has one blue button.** Ready ends in a first task; sharing and looking around come second.
- **Flat, like the icons (the owner's choice, 2027-01-01,** over 3D blocks made with Gemini). Map and pictures are SVG on
  the bots' graphite tile with the "Syntax" colours of `assets/ART.md`, the same tiles in both themes. The brain is the
  Brain keeper's symbol; a repository to work on is a branch, one to look things up in is a page, a person is a bust.
  The two pictures on the first screen are small maps: you walking into a full one, and one repository with room beside
  it. Everything else uses the app's own tokens, text sizes and controls; nothing new is added to `tokens.css`.
- Get started and Add project open the same first screen; with a project open, Add project starts on the same question.

## Where you start

The owner, 2027-01-01: "I feel like the entry point for adding a project should be super clear as well? Also if you
start from a new Shellie install what is the experience?" Until now the button was in Settings › Projects, the switcher
showed only from two projects on, and a new install still led to the pages from before v1.254.0.

**One clear place: the project's name in the left bar.** It is always there, also with one project. Its menu lists the
projects and ends in "+ Add project". Without a project the same spot is a button, "Add your first project". My work and
Home show the first question while there is no project, in place of "Add a project in Settings". "Go to or run" has "Add
project". The button in Settings stays.

**A new install:**

1. Welcome: one line on what Shellie is, then the question.
2. Choose: sign in and pick the repositories, or open a colleague's link.
3. Set up: this computer is checked in the background from the first start. Only what is missing shows, such as Git or a
   coding agent, in the same list as the downloads and the commands. "This computer" is no step of its own any more; its
   page stays for who wants to see everything.
4. Ready: the first task.

What blocks a step is said at that step: without Git nothing can be downloaded, so that line comes before the downloads.
"Skip for now" stays, and My work then keeps the question. Who is half way in the steps of before keeps them. The join
page itself changes in release B.

## Add project: what did you pick?

The page, its list and its sign-ins stay. After a click or a pasted link it finds out what that is:

| It is | The page does |
| --- | --- |
| a brain | goes to the join, which reads the project from it |
| a repository of a project on this computer | says which, with Open |
| a repository a shared brain of that owner works on (role work) | "web belongs to Webshop", with Join first and "Start a new project anyway" as a link |
| any other repository | the form below |

A repository a brain only looks things up in, or has as an example, does not belong to that project: the page names the
brain under the form and goes on. When several brains work on it, each is named with its own Join.

**A person who already has a project of their own for it.** Today the join is refused, because a project holds one
brain. Now the page asks: "You have a project api with a brain of your own. Use the team's brain instead? Yours is
archived, and you can restore it." Tasks, hours and cost stay where they are, as the project on this computer stays and
only its brain changes. The name becomes the team's. Nothing of the own brain is sent to the team. A second own project
(`web` beside `api`) is left alone and named: its repository stays there until the person removes that project, and then
Fetch brings it.

Brains are marked as such in the list. When a brain cannot be read, the page says "Shellie could not look for a brain
your team has" with Try again, and lets the person go on.

```
New project
  Repositories   api     work on it            x
                 web     work on it            x
                 + Add another
  Name           [ api            ]
  > More choices                          [ Add project ]

  Is this part of a project you have?   Webshop · Kwito
```

- All repositories of one project are of one owner, as the project has one sign-in: "+ Add another" lists that owner's.
- One repository is the normal case and needs no more clicks than today. "+ Add another" opens the same list.
- "Is this part of a project you have?" shows only with projects of the same owner here. A click adds it there instead.
- The name starts as the first repository's. Changing it, or the repositories, later changes nothing else.
- All repositories go into the brain in one save and download three at a time, each with its own line and Try again.
- **Commands:** one card for all of them, a line per repository, with one "Use these" and Change per repository. What a
  person did not see is not accepted. This card also takes the place of one card per repository after a join.

**When it is done** the page says once: "Only you have this project. Share it with your team", leading to the existing
Share guide. Nothing is shared without that press. Needs you does not repeat it; Home keeps its own offer.

## Adding a repository later

"Add repository" in a project opens the same list and link box, and downloads. "Use a folder I already have" is under
it. It goes into the brain with its role, for everyone. Colleagues see it as today: not here yet, with Fetch. Adding it
on this computer only stays possible, as a tick under More choices.

## A teammate

```
Webshop                                         from a colleague's link
  ✓ Signed in to GitHub as anna
  ✓ Brain
  ◌ Downloading   api 40% · web · docs ✓
  ! Commands      npm ci (api), npm ci (web)                 [ Use these ]  Look
  ! Node 22       this computer has 18                       [ Install ]
  ! .env of api   ask a colleague for the file               [ Choose file ]
  ✓ Claude Code
                                                 [ Open project ]
```

This is the join that exists, ending in the check of this computer that exists, as one list on one page. What is new:

- **The brain knows the tools without an agent.** When a repository is added or downloaded, Shellie reads the versions
  its own files name (`package.json` engines, `.nvmrc`, `.node-version`, `global.json`, a target framework,
  `.python-version`, `go.mod`) and puts them in `needs`. It reads, it runs
  nothing. It writes only when a person adds the repository. Afterwards, and for projects that exist today, what the
  files say beside an empty or a different `needs` is a line on the repository's card with "Use this". So nobody's value
  is overwritten, a cleared one stays cleared, and a teammate's download writes nothing into the brain.
- **The relations** between repositories still come from the agent pass, which costs AI. It is offered once when a
  project gets its second repository, and does not start by itself.
- **Install** is there for the tools Shellie can install today; others get their install page.
- **Invite** on the project's Home, for a shared brain, copies the link with two lines of text. For a brain that is not
  shared it opens the Share guide. A newcomer also needs access to the brain and the code. Today Shellie can give access
  to the brain only, and only to people who have the code already. The owner said yes (2027-01-01) to more: on GitHub, Invite also takes a
  GitHub name and gives access to the brain and the repositories, after showing exactly which and with what right, where
  the person who invites may do so. Otherwise, and on Azure DevOps, it says who can.

What stays the teammate's own, and why: the sign-in (it is theirs), the yes to commands (they run on their computer),
files with secrets (never in the brain), and a company's own install rules.

## What changes underneath

- **Same project?** A brain gets an id of its own, in its project page and `origin.json`; the project here remembers
  it. Two sides with an id are the same only when the ids are. Without one (a brain from before), a shared brain fits a
  project here when it has a role-work page for one of its repositories; else the rules of today.
- **`github.repository` stays in the files** as the repository the project began with, and new projects write it too, so
  v1.254.0 and older behave as they do now with a newer brain. From this release it decides nothing here beyond telling
  two records of one owner apart when saving.
- **A project here without a brain** (made before, or the brain failed) knows its repositories from this computer's own
  list, as today.
- **"Already connected"** is asked per repository: one that is in a project here cannot start another. Two projects of
  one owner keep different names.
- **Linking a repository found on disk** goes to the project whose brain works on it; to none when there are several. Without one: the owner's
  only project that lists no repositories at all, else none.
- **Starting a task** stays as it is: an issue in its own repository, else the default of this computer's settings, else
  the last used. A new issue asks which repository when there is more than one.
- **Issues, pull requests and builds** stay as they are: those of every repository of the project.

## Order

- **Release A, one project whatever you pick:** the recognition, several repositories, adding one later, one commands
  card, sameness by the brain, the drawn path for a new project with its first screen, the one place to add a project, and
  a new install that starts with the question. GitHub.
- **Release B, the teammate:** needs from files, Set up as one list with the map, Invite. GitHub and Azure DevOps, as the join has both.
- **Release C:** Azure DevOps on the Add project page, and the rest of Get started (was release B of the earlier design).

## How it is checked

- Tests first for each row of the table and each rule underneath.
- Two copies of the app with their own data on the GitHub test account: one starts from `api`, the other from `web`, and
  they end in one project. A brain's link pasted. A project made by v1.254.0 opened, shared and joined. Someone with a project and
  brain of their own joins, with their tasks, hours and cost unchanged, and restores the old brain.
- A fresh copy joins by link and starts a task; every click is counted and compared with the three things above.
- The same on Azure DevOps for release B. By hand on Windows before "no setup" is claimed there.

## Calls made while writing, for the owner to check

- Sharing is offered, never done by itself.
- Joining the team's brain archives the person's own; it is not merged.
- A project's repositories are of one owner.
- Only a repository the team works on makes two people end in one project; one they look things up in does not.
- Tool versions are written when a repository is added; for what exists today they are proposed.
- The agent pass for relations is offered, not started, because it costs AI.
- One yes may cover several repositories, when all their commands are on the screen.
- The teammate release comes before Azure DevOps on the page.
- The first screen asks one question, and comes in release A instead of with the rest of Get started.
- A new install shows what the computer lacks at Set up, and no longer as a step before everything else.

## Left to the builder

Names of components and channels, caching of the brains' page lists, exact spacing and texts, telemetry names.
