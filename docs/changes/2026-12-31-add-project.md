# Add project: from a repository to a project in one page

The owner, 2026-12-31: adding a git repository as a project "doesnt work at all. Please rework this entirely". And: "Teach
the user how to get a pat as well so they get it right?" Spec: `docs/superpowers/specs/2026-12-31-add-project-design.md`;
plan: `docs/superpowers/plans/2026-12-31-add-project-a.md`. This is release A: GitHub. Azure DevOps follows on the same page.

## What was wrong

A GitHub project was an owner, not a repository. A second repository of the same owner was refused, the brain and the
download were separate pages, and a rejected token had to be replaced project by project.

## How it works now

- **Add project** (`AddProjectScreen`) lists the repositories each stored GitHub sign-in reaches, last pushed first. Search,
  or paste a link, click once, and choose Add project. Shellie makes the project, makes its brain and downloads the
  repository, with a line for each. It ends on the project's Home.
- **A project can be one repository** (`github.repository` on a connection). Its issues and pull requests are that
  repository's. Projects saved before this keep working as they were: the field is optional.
- **A team's brain is offered first.** A new one is made only when there is none, or when asked.
- **Nothing of a repository added by its link runs before a yes** (`Repo.asksFirst`). The page shows what a task would
  start with. "Use this" accepts it on this computer and writes it to the brain. Who leaves the page finds it under Needs you.
- **The token guide** (`TokenGuide`) stands wherever a tracker's token is asked: the steps, what to tick and why, and Check,
  which says per permission what the token can do before it is saved. A token is never shown back.
- **Settings › Projects** is one list with each project's account and state. "Fix sign-in" repairs every rejected project
  of the same account in one go. A sign-in that works is never replaced. Another account takes over one project, after a question.
- `.slnx` solutions now also give `dotnet restore` as a setup command.

## Checked

By tests, and in the real app on macOS with the GitHub test account, on a separate data folder at 960 × 600 in dark and
light: a refused token, the list, search, a pasted link, a link no sign-in reaches, a project already there, a repository
without commands, one whose commands wait (Use this wrote them to the brain), an empty repository, the project's own issues,
and the projects after a restart.

## Not checked

- Windows.
- "Sign in with GitHub" to the end in this flow (it needs a person at the browser), an organization with single sign-on, and
  one that blocks tokens.
- A real Azure DevOps token through Check, and the guide's labels beside the real token pages. They follow Microsoft's and
  GitHub's guides as read on 2026-12-31.
- A team's brain found for a project made this way, on a real second account.

## Known gaps

- Azure DevOps still has its own page; Add project leads there with the organization filled in. Get started is unchanged too.
- Two projects of one owner cannot have the same name.
- Azure DevOps does not tell whether a token may write. The line says "can read; writing is not checked".
- When an older Shellie saves the projects and drops that one is a repository, a newer one does not take that back from
  the brain. The project then shows the owner's issues; adding it again puts it right.
- Nothing warns a week before a GitHub token ends.
- On an Azure DevOps project, Update token no longer replaces the token of the organization's projects that still work.
