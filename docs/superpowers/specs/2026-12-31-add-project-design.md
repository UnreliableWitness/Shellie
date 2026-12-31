# Add a project by picking its repository

Status: waiting for the owner's approval (2026-12-31).

## Why

The owner tried to add a git repository as a project in Settings › Projects: "it doesnt work at all. Please rework this
entirely its the worst". Asked whether one repository is the whole project: "Whole project". Of two ways to keep the
sign-in they chose the first (see Approaches).

What is wrong today:

- The card "GitHub" does nothing that can be seen. It only changes what "Add project…", elsewhere on the page, opens.
- That page never asks for a repository. It asks for an owner and a board. Without a board the project is named after
  the owner, and an owner can have only one such project. So two repositories of one person cannot be two projects.
- A brain and the repository follow on two more pages, and the repository has to be a folder that is there already.

**Goal:** from "Add project" to the project's Home by picking one repository and pressing one button, when signed in.

**Not goals:** splitting an existing project into several; accounts as a thing of their own; GitLab or other hosts;
creating a repository on GitHub; changes to how a team's project is joined by link.

**It fails when** a click seems to do nothing, a person has to know what a board or an owner is to go on, or a project
that works today stops working.

## Approaches

1. **A project remembers its repository and keeps its own copy of the sign-in (chosen by the owner).** Smallest change
   underneath; existing projects stay as they are. A new project copies a sign-in that is there. A rejected sign-in is
   fixed once for all projects of that account.
2. **Accounts as a list of their own, projects point at one.** Tidier with many accounts, but every connection on every
   computer has to be converted and going back a version is risky, for almost nothing a person sees.
3. **A nicer page in front of today's setup.** Dropped: the second repository of an owner would still be refused.

## The page

"Add project" is one page, for GitHub and Azure DevOps. It takes the place of the connect page.

```
Add project
[ Search your repositories, or paste a link…              ]
  GitHub · UnreliableWitness
    kwito             private
    nat-en-droog      private
    Laponia           public
    shellie-test      already a project    Open
  Azure DevOps · contoso
    Webshop

  Not in the list?  Sign in to GitHub · Sign in to Azure DevOps
```

After a click on one, the list folds to that line and the rest shows:

```
Add project
  kwito · github.com/UnreliableWitness/kwito             Change
  Name  [ kwito            ]
  > More choices
                                             [ Add project ]
```

- **The list** has the repositories every stored GitHub sign-in can reach (own, shared with the person, of their
  organizations), latest pushed first, and the projects of every stored Azure DevOps organization. Archived
  repositories are left out. What one account answers shows at once; an account that fails has one line with "Fix
  sign-in" or "Try again", and never hides the others.
- **A pasted link** picks at once: a GitHub repository (https or ssh, with or without `.git`), an Azure DevOps project
  or repository. When no stored sign-in reaches it, the page asks for that sign-in there and then. Any other link says
  "Shellie works with GitHub and Azure DevOps."
- **With no sign-in yet** the page starts with the box and two buttons, "Sign in to GitHub" and "Sign in to Azure
  DevOps". They open today's sign-in and token fields in place. Azure DevOps asks for the organization too, unless the
  link named it.
- **More choices**, folded, with today's values: a board (GitHub; "None" unless picked), "Use a folder I already have"
  instead of a download, and what happens on task start.
- **An Azure DevOps project** shows its repositories with ticks after it is picked, as one project often has several.
  The one from the link, or the only one, is ticked. None ticked is allowed.

**Add project** then does three things, each with a line that ticks: *Project added*, *Brain made*, *Downloading kwito…
40%*. As soon as the first two are done "Open project" works; the download goes on by itself and the project's Home
shows it, as after a join. When all is done the page goes to Home by itself.

- **The team has a brain for it already:** after the first line the page asks "Your team has a brain for kwito", with
  Join as the main button and "Make a new one" as a link. That is the search that exists.
- **The repository is on this computer already** and in no project: it is used where it is, nothing is downloaded, and
  the page says so. In another project: it says which one, with "Open". It is not moved.
- **Something fails:** the line says what and offers "Try again". What was done stays. A project without its brain gets
  the offer that Home has; a failed download has Try again on Home as well.
- **An empty repository** cannot be downloaded as there is nothing in it. The project is added all the same and the line
  says "kwito is empty. Push a first commit, then try again."

**The repository's setup:** it goes into the brain as a repository the team works on, without commands. Tasks use
Shellie's defaults, as for "Keep these defaults in Shellie only" today. What Shellie proposes beyond those stays on the
repository's card, where a person says yes, because nobody has seen the commands yet.

## Settings › Projects

The tracker cards go. What is left is the list and one button:

```
Projects                                         [ Add project ]

kwito             GitHub · UnreliableWitness            Connected
MIAC              Azure DevOps · unreliablewitness      Sign-in rejected   [ Fix sign-in ]
```

- A name opens the project's settings, as today. The line says why a project does not work, with the button that helps:
  "Fix sign-in" for a rejected one, "Try again" for one that cannot be reached.
- **Fix sign-in** opens the sign-in in that row. A new one goes to every project of the same account (GitHub) or
  organization (Azure DevOps, as today) that it can reach. The row says for how many: "Fixes 3 projects".
- With no projects: "No projects yet" and the button. Someone who chose to work without one reads "You work without a
  project. Tasks start blank on a branch."
- Every other place that opens the connect page opens this one. A board is changed, or added later, in
  the project's own settings.

## Get started

The page takes the place of Connect. The strip becomes *This computer, Project, Brain, Repositories, First task*. The
brain keeps its own step here, with its question (the owner's choice of 2026-12-28), so the page does not make one.
Repositories is done once a download is on its way, so it is mostly skipped. "Work without a project" is a link under
the page and does what "No tracker" does today.

## What changes underneath

- **`github.repository`** (its name), optional, on a connection. With it the project is that repository's: "one project
  per owner and board" becomes one per owner and repository, or per owner and board for those without. Names of projects
  may be the same; a list shows the account beside them.
- **Several repositories stay possible.** "Add repository" on Home still adds one of the same owner. The field says what
  the project was made from; which issues, pull requests and builds it shows comes from its repositories, as today.
- **Linking a repository** to a project by its remote prefers the project made from it, then asks as today.
- **The brain says it too:** `tracker.repository` on the project's page and `repository` in `origin.json`. A project
  and a brain that both name one match only when it is the same. When one side names none, today's comparison holds.
- **Sign-ins stay per project**, encrypted, and are copied in main. No token is sent to the window.
- **Reused:** the GitHub sign-in, the token check, the fetch queue, making a brain, the search for a team's brain.
- **An older Shellie** drops the field when it saves. The project then acts as one without a board: it keeps working with
  its repositories. It is not asked to do more.

## Order

- **Release A:** the field, the page for GitHub, Settings › Projects with Fix sign-in. For Azure DevOps the page goes on
  to today's form.
- **Release B:** Azure DevOps on the page, and Get started.

Each release removes what it replaces.

## How it is checked

- Tests first for each rule above, the two projects of one owner in particular: their issues, brains and joins stay
  apart.
- The app walked on the GitHub test account at 960 × 600 and larger, light and dark: signed out, signed in, a pasted
  link, a second repository of the same owner, a repository already here, a cut connection, a rejected sign-in.
- Existing projects on both trackers opened before and after, with their tasks, sprint and cost unchanged.

## Left to the builder

Component and channel names, how lists are cached, exact spacing, telemetry names (no repository or owner names in it).
