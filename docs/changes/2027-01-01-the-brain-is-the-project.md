# The brain is the project: adding one, from the first start to the first task

Release A of `docs/superpowers/specs/2027-01-01-the-brain-is-the-project-design.md` (plan:
`docs/superpowers/plans/2027-01-01-brain-is-the-project-a.md`). A project on GitHub is no longer one main repository. It is one or
several repositories of one owner, and its brain says which.

## What it does

- **One place to add a project.** The end of the project menu in the left bar, and a button in the left bar while there is none.
  My work and a project's pages show the first question themselves while there is no project.
- **The first question is whether your team uses Shellie already.** Yes: paste the link a colleague sent, or let Shellie look for
  projects that are shared with you. No: choose repositories. The same field takes the address of a repository.
- **Choose repositories** lists what your sign-in reaches, per owner. Tick one or several, search, paste a link, sign in with
  another account, or use a folder you have. A project drawn on the right shows what you get.
- **Your team may have it already.** A repository that is in a shared brain says so, and its project is offered before a second one
  is made, whichever of its repositories you picked.
- **Your own project can give way to the team's.** Its tasks, hours and costs stay, its brain is archived and can be restored.
- **Set up** makes the project and its brain and downloads the repositories with what is needed on this computer beside it: Git,
  a coding agent of your choice, a name for commits, and your yes to the commands of each repository. It asks only what it cannot
  find out. You can leave half way: My work and the project's Home then say that it is not finished and lead back to it.
- **Ready** offers three open issues to start with.
- **Adding a repository later** to a GitHub project starts from the same list.
- **One sign-in.** The GitHub sign-in made while choosing, looking or opening a link is used for the join and for its project, and
  is still there after Back.
- A GitHub project made by an earlier version is a project with one repository. Nothing has to be moved.

## How it works

- `Connection.github.startsWith` holds the repositories a project was made with until its brain's project page does.
- `src/main/projects/FetchQueue.ts` downloads in the background, three at a time, keeps what is not finished in
  `project-fetches.json`, and starts that again after a restart. A download goes to a temporary folder first.
- `src/shared/addProject.ts` holds the shapes of `addProject:*`; the pages are in `src/renderer/components/addProject/`, the drawing
  in `components/projectMap/`.
- `src/main/brain/share/heldSignIn.ts`: a join uses the sign-in stored for brains, else the one just made. That one is stored,
  encrypted, only once a brain that signs in with it is joined. Until then it is in memory, and a page that does not add a
  project drops it (`keepsSignIn`). It never goes to the window or to Azure DevOps.
- The sign-in just made is used for the joined project before a stored one when it reaches the owner, and Set up names the account.
- Add project waits for the answer whether the team has one of the repositories; after ten seconds it need not.
- `onboarding.setUpLeft` in the settings holds the projects whose Set up was left half way.

## Verified

- Tests for every task, and the whole suite.
- Every screen at 960 × 600 in dark and 1440 × 900 in light, beside the canvas.
- The real app on macOS against a **stand-in for GitHub** with made-up accounts: first start to first task; without Git; without
  an agent, an install that works and one that fails (pretend installs); a slow and a broken download; sharing, and joining from the
  second repository, from a link and from "Find my team's project"; an own project with a task that gives way, and its brain
  restored; adding a repository; a project with the data of v1.254.0 opened, shared and joined.
- A fresh reader used the app as three people. What stopped or confused them most was fixed and walked again.

## Known gaps

- Not walked against the real GitHub: single sign-on pages, slow answers and large organizations are covered by tests only.
- Not run by hand on Windows. The installs of Git and the agents were not run for real.
- A typed token is asked again at the join; only the sign-in goes along.
- The steps of the join still look as before. They follow in release B, with Invite and a link that works without Shellie installed.
  Azure DevOps follows in release C.
