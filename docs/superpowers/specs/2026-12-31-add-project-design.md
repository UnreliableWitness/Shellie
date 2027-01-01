# Add a project by picking its repository

Status: approved by the owner, 2026-12-31.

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
- **An empty repository** has nothing to work on yet. The download has to notice that itself (git reports success). The
  project is added all the same, and the line says "kwito is still empty" with "Make the first commit": Shellie then makes
  one with a README and goes on (since 2027-01-01, see `2027-01-01-first-commit-design.md`).

**The commands wait for a yes.** The repository was never on this computer, so nobody has seen what it runs. When the
download is in, the page (and the Needs you list, for who has left) says it:

```
Each task in kwito starts with:   npm ci        because there is a package-lock.json
                                  [ Use this ]  Change…
```

It shows what Add repository proposes today, or what the repository's own `.shellie.yml` says. "Use this" puts it in the
brain and accepts it on this computer. Until then a task in it starts without running anything and says so. This is
stricter than today for `npm ci` and for a `.shellie.yml`, and holds only for repositories added on this page.

**The download does not wait for the brain.** It starts once the project is there. The project knows its repositories,
so a brain that is made later gets them, and Try again works without one. A brain that is joined and does not list the
repository is the team's: the person is asked before it is added there.

## Getting a token right

The owner, 2026-12-31: "Teach the user how to get a pat as well so they get it right?" The same guide stands wherever a
token is asked: this page, Fix sign-in and the join.

**GitHub:** "Sign in with GitHub" stays the first choice and needs no token. The guide is for "or use a token", which a
company may require.

**Azure DevOps** always needs one:

```
Make a token for contoso                                      about 2 minutes

1  Open the tokens page                       [ Open Azure DevOps ↗ ]
2  Choose + New Token. Fill in:
     Name           Shellie                                    [ Copy ]
     Organization   contoso      not "All accessible organizations"
     Expiration     the latest date your company allows
3  Tick these, and nothing else:
     Work Items         Read & write     to read items and move them on
     Code               Read & write     to download, push and open pull requests
     Project and Team   Read             to list your projects
     Wiki               Read             to read the team's wiki into the brain
     Build              Read             for the bot that repairs builds
4  Choose Create and copy the token. Azure DevOps shows it only once.

Paste it here   [ ••••••••••••••••        ]   [ Check ]
```

- **The organization comes first**, from the link or a field, so that step 1 opens the right page.
- **GitHub's guide** has the same form: a button that opens GitHub's page for a *classic* token with the name and scopes
  filled in, the scopes to compare (`repo`, `project`, `read:org`, `workflow`) with what each is for, and Generate token.
  GitHub does not document that filled-in address, so the list has to be enough without it.
- **Check says what is right and what is not**, one line per permission, before anything is saved:

```
  ✓ Signed in as Dries          ✓ Work Items          ✓ Code
  ✗ Project and Team: Read is missing. Edit the token, tick it, save, then Check again.   [ Open Azure DevOps ↗ ]
```

- What goes wrong most is named in words, each with the way out: a token of another organization; one that expired (an
  expired one cannot be renewed: make a new one); a fine-grained GitHub token; an organization that blocks tokens (ask
  its administrator); single sign-on that still has to be authorised for the token.
- **What cannot be checked is said.** Azure DevOps does not tell a token's permissions, so Shellie tries a read of each.
  Whether it may also *write* shows only when it is used. The line then says "can read; writing is not checked".
- A text that is clearly no token (an address, spaces in it) is refused before it is sent.
- The guide is open for a person's first token and folded after that. A token is never shown back or logged.
- **When a token ends**, the project's line has Fix sign-in, which opens this guide. When GitHub says the end date, the
  line warns a week before.

The steps were read in Microsoft's and GitHub's own guides on 2026-12-31. The labels are compared with the real pages
before release A.

## Settings › Projects

The tracker cards go. What is left is the list and one button:

```
Projects                                         [ Add project ]

kwito             GitHub · UnreliableWitness            Connected
MIAC              Azure DevOps · unreliablewitness      Sign-in rejected   [ Fix sign-in ]
```

- A name opens the project's settings, as today. The line says why a project does not work, with the button that helps:
  "Fix sign-in" for a rejected one, "Try again" for one that cannot be reached.
- **Fix sign-in** opens the sign-in in that row, with the guide. It repairs that project and every other *rejected* one
  of the same account (the GitHub login, or the Azure DevOps organization) that the new sign-in reaches, and then says
  "3 projects fixed". One that cannot be reached is named and skipped. A sign-in that works is never replaced. Signing in
  as somebody else than before repairs only this project, after the page has said so.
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
- **The brain says it too:** `tracker.repository` on the project's page, `repository` in `origin.json` and in the marker
  of a Teams folder. A project and a brain that both name one match only when it is the same.
- **A brain from before this** names no repository, so it could be any of that owner's. For a project made from a
  repository it is offered only when it has a page for that repository. Joining one goes to the project it fits; when
  several fit, the person is asked which.
- **Sign-ins stay per project**, encrypted, and are copied in main. No token is sent to the window.
- **Reused:** the GitHub sign-in, the token check, the fetch queue, making a brain, the search for a team's brain.
- **An older Shellie** drops the field when it saves. The project then acts as one without a board and keeps working with
  its repositories. Back on a newer version the field is taken from the brain's page. "Already connected" is asked only
  of a new project, so two that look the same can still be repaired.

## Order

- **Release A:** the field, the page for GitHub, Settings › Projects with Fix sign-in, the token guide for both, as an
  Azure DevOps token is what is rejected now. To add an Azure DevOps project the page goes on to today's form.
- **Release B:** Azure DevOps on the page, and Get started.

Each release removes what it replaces.

## How it is checked

- Tests first for each rule above, the two projects of one owner in particular: their issues, brains and joins stay
  apart.
- The app walked on the GitHub test account at 960 × 600 and larger, light and dark: signed out, signed in, a pasted
  link, a second repository of the same owner, a repository already here, a cut connection, a rejected sign-in.
- Existing projects on both trackers opened before and after, with their tasks, sprint and cost unchanged.

- The guide followed to the letter on both sites, and with each mistake it names that can be made there.
- A repository whose `.shellie.yml` has a command: nothing of it runs before the yes.

## Calls made while writing, for the owner to check

- Nothing a repository brings runs before a person said yes, `npm ci` included.
- An older team brain is offered only when it knows the repository.
- Fix sign-in repairs rejected projects only, and never swaps an account without saying so.
- A repository that is in another project already is not moved.

## Left to the builder

Component and channel names, how lists are cached, exact spacing, telemetry names (no repository or owner names in it).
