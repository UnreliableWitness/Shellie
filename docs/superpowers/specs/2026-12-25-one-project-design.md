# One project, defined by the brain

Date: 2026-12-25. Step 7 of `docs/superpowers/plans/2026-12-25-one-story.md`. Status: approved 2026-12-25 ("1 ok 2 ok 3 yes":
Overview, ask once in Needs you, the graph goes). Built in two releases.

## Why

"The brain is always central" (owner, 2026-12-25). Since 2026-12-22 the brain can define the whole project. The rest of
the app does not say so yet: "Project" is the name of three places, and a repository can be described in three.

| Today | What it is | What is wrong |
| --- | --- | --- |
| The Project page | the sprint, brains, bots and repositories at a glance | is called Project, defines nothing |
| Brain › Project | the parts, their roles and settings, for everyone | is one tab among others |
| Settings › Project | token, default repository, brains, and "Project in the brain", a copy to read | mixes this computer with everyone |
| Settings › Repository | eight settings that may come from the brain, `.shellie.yml` or this computer | an edit counts here only, and says so in small print |
| Add repository | adds a folder on this computer and offers to write `.shellie.yml` | the brain hears of it only when someone opens Brain › Project |

## Goals

- One rule a person can remember: **the brain says what the project is, Settings says what is different on this
  computer.**
- A new colleague or a bot's computer is set up from the brain alone.
- Nothing of Shellie is written into a repository once its project has a brain.

Non-goals: other fields on the pages; settings for a team outside the brain; a project without a brain keeps working as
it does today.

Anti-goal: a command that runs on a computer where nobody said yes to it. That rule of 2026-12-21 stays as it is.

## Approaches

1. **Keep the screens, give each one job, and link them** (recommended). The brain's Project tab already has the forms,
   the merge and the yes per computer.
2. Move the brain's Project tab out, to be the app's Project page. One place less, but the project then no longer looks
   like a part of the brain, and the page people open most gets the forms.
3. Leave the screens and explain them better. Cheapest; the double places stay.

## What a person sees

**The Project page is called Overview**, in its title and wherever a button leads to it. It shows and links; it defines
nothing. Its Repositories band is the list, with "See how they fit together", which opens the map in the brain.

**Settings › Project** keeps what is of this computer: the connection and token, who I am there, the default repository,
work items on start, the brains here, removing the project. "Project in the brain" goes. One line on top says where the
rest is:

    Shellie                                       [Open in the brain]
    The brain says what this project is, for everyone. These settings are for this computer only.

**Settings › Repository**: each of the eight settings shows the project's value and two buttons.

    Setup commands            npm ci
                              From the project
                              [Change for everyone]  [Change on this computer]

    Base branch               develop                      This computer only
                              The project says main        [Use the project's]

On the repository's card in the brain, a value this computer changed says so and links back.

**Add repository** ends with one question when the project has a brain: "Add it to the project, for everyone?" with what
the team does with it (work on it, look things up, an example). It is ticked. With a yes the settings Shellie found go
to the page, and no `.shellie.yml` is offered. Without a brain it works as today.

**One check of this computer.** Settings › This computer lists what Shellie needs, then what each project needs. The
card on Brain › Project shows both for its project, so nobody has to look in two places to know why a task will not run.

**One form to make a brain.** Settings opens the page of the first start instead of holding a copy of the form.

## `.shellie.yml`

The plan said it is read only where the brain has no page. Taken literally that would stop the commands of every
repository that has a page and whose file nobody moved yet. So: such a repository keeps its file, and Needs you asks
once, per repository: "Move web's settings into the project?" with the preview that exists. After the move the file is
not read. "Create .shellie.yml" is offered only in a project without a brain.

## Order of building

| Release | What |
| --- | --- |
| A | Overview, Settings with one job, the buttons both ways, one drawing, one form for a brain |
| B | Add repository into the project, the question to move `.shellie.yml`, one check of this computer |

## How it is checked

- Tests per screen; a person's own value is never written to the brain and the project's never to this computer.
- A walk in the dev app at 960 x 600, both themes, 45 minutes: a colleague joins on an empty data folder and starts a
  task without opening Settings.

## Claude's calls

- The default repository and "work items on start" stay per computer, as they are now.
- Links from old places ("Project in the brain") lead to the brain's Project tab.
- The Settings search finds the eight settings as before.

## For the owner

1. **"Overview" as the name of the app's Project page?** Recommended: yes. "Project" then always means the project
   itself, which the brain defines.
2. **Repositories that still have a `.shellie.yml`: ask, or move by itself?** Recommended: ask once per repository in
   Needs you. By itself is quicker, but it writes to a brain the whole team shares.
3. **Drop the graph of repositories on that page?** Recommended: yes. Nobody opened it in the last 30 days (Shellie's
   own telemetry). Lost with it: the lines that show which repositories are changed together in one task.

## As built, release A

- A setting that is still in `.shellie.yml` or a default also shows the two buttons when the project has a brain, so
  nobody changes only their own computer without choosing to.
- "Create .shellie.yml" is already gone for a project with a brain (planned for release B).
- The page that makes a brain ends on the new brain's Project tab when it was opened outside the first start.

## As built, release B

- Needs you asks only about repositories that have a page in the brain, since the settings need one to go to. One
  without a page is offered on Brain › Project first.
- The checks stay two reads (the computer's and the project's); each screen shows both.
