# The project in the brain, step 4: `.shellie.yml` into the brain (short design)

Date: 2026-12-21. Status: scope and approach chosen by the owner, 2026-12-21; design waiting for approval. Parent design:
`2026-12-20-project-in-the-brain-design.md` (sections "`.shellie.yml` into the brain", "Who may change what runs on
everyone's computer", "The project folder"). Step 3: `2026-12-21-project-step-3-task-folders-design.md`.

## Intent

Nothing about Shellie should live in a repository: "we don't want Shellie knowledge to leak into the repos". The last
Shellie file in a repository is `.shellie.yml`. Step 4 moves its settings onto the repository's page in the brain, once,
with a person accepting it, and then Shellie reads the page. Because a brain page changes without a pull request and
syncs to every member, the commands it holds must not run on a computer until a person there says yes. This is also
what a factory will need: commands someone approved.

## Decided by the owner

- (2026-12-20) Commands from the brain need a person: agents only propose changes to project and repository pages; each
  computer asks once when a repository's commands change, showing the old and the new; until the person says yes, the
  old ones are used. A factory runs only commands a named person approved (not in this step).
- (2026-12-21) **Only commands that come from the brain are asked for (A).** A repository that still reads its
  `.shellie.yml` runs its commands as today, without asking: a change to that file goes through a reviewed pull request.
- (2026-12-21) **The settings become fields on the repository page (approach 1)**, saved and merged like the page's
  other fields. Not a second file in the brain.
- Out of this step: kinds for sign-ins; the factory's named-person rule.

## What the code taught

- `.shellie.yml` is read from the repository's main checkout on every call (`src/main/services/ShellieConfig.ts`,
  `loadShellieFile`), strict schema in `src/shared/shellieYml.ts`: `base`, `branch`, `copy`, `copyAgentConfig`,
  `setup`, `run`, `apm`, `review.collapse`. No `setup:` with a `package-lock.json` means `npm ci`.
- The effective config is `loadEffectiveConfig` (`src/main/services/effectiveConfig.ts`, merge in
  `src/shared/repoConfig.ts`): per field the local override (`Repo.overrides`, Settings › Repository) wins over the
  file, the file over defaults; each field reports its source. About a dozen readers use it: task setup, `shellie run`,
  `shellie use`, New task's checkboxes, quick start, run commands in the palette, the PR target of tasks, bots and
  dreams, `copy` readers (secrets status, worktree clean-up, task-folder deny rules, the removal question).
- Nothing asks before a repository's commands run today. The only approvals are for UAT and Production.
- Repository pages (`wiki/shellie-repo-*.md`, `src/shared/projectPages.ts`) keep keys they do not know; the save is a
  three-way merge per field (`src/main/brain/project/accept.ts`). Agents are denied writing them.
- Per-computer state that is remembered "while it still matches" already exists on the repository record
  (`acceptedRemote`). An accepted set of commands fits beside it.
- `copy` copies files from the repository's main checkout. A Shellie-owned clone is a fresh clone: it has no `.env`.

## Approaches

1. **Fields on the repository page (chosen).** One project model; the page's save, merge, Health and deny rules cover
   the settings for free.
2. A settings file per repository in the brain in today's YAML shape. Easier move, but a second form beside the pages,
   outside the page's save and merge. Rejected by the owner's one-model rule.

## The design

### The settings on the page

- The repository page gains the settings as front matter fields, camelCase, not clashing with the fields it has
  (`defaultBranch` stays the repository's default; the branch tasks start from is its own field). Names are the
  builder's call; the set is: base branch, branch name template, copy list, copy agent config, setup commands, run
  commands (name to command), agent packages (apm), review collapse.
- A page "has settings" when any of these fields is present. From then on Shellie reads the page for that repository
  and never the file. A page without them: Shellie reads `.shellie.yml` as today.
- The local override in Settings › Repository stays and still wins on this computer, per field, as today. Its source
  label reads "this computer"; the page's reads "the project".
- The shared settings are edited on the repository's card in the Project view, with the page's save and merge. Settings
  › Repository shows them read-only with a link there, beside the local override it edits as today.

### The move

- On a repository's card in the Project view, when the repository's `.shellie.yml` exists and its page has no settings:
  "Move .shellie.yml into the project", showing the fields it would write (and the defaults it would not). Accept
  writes them with the page's save (one commit, made as the person). This also accepts those commands on this
  computer (the person saw them).
- After the move, while the file is still in the repository, the card says: "Shellie no longer reads .shellie.yml in
  <repo>. You can delete it in a pull request." Shellie does not delete it or open that pull request.
- A `.shellie.yml` that changes after the move (someone edited it anyway) is not read. The card shows "The
  repository's .shellie.yml differs from the project" with "Show the difference", and a person may copy a field over
  by hand on the card. Nothing is applied by itself.
- A `.shellie.yml` that does not parse cannot be moved: the card names the error.
- Agents still never write these pages; a dream's or bot's proposal touching them is refused as today.

### The yes per computer

- The commands are: setup commands, run commands, agent packages. The rest (base, branch, copy, collapse) is not asked
  for.
- Each computer stores, on the repository record, the last commands it accepted for that repository (the commands
  themselves, so the old ones can still be used) and when.
- When the page's commands differ from the accepted ones, the repository needs a yes:
  - the Project view's "This computer" card shows a line "<repo>'s commands changed. Review." Review shows the old and
    the new side by side with Accept;
  - New task for that repository shows the same line with Review;
  - until accepted, setup, `shellie run`, `shellie use`, quick start and the palette use the accepted (old) commands;
  - a computer that never accepted any commands for that repository (a new colleague, a new clone) has no old ones:
    setup's commands, run tabs and apm wait, the task starts with its terminals and the line says why. Nothing runs
    until a person accepts.
- **Nothing changed, nothing asked:** when the page's commands equal what this computer ran from the repository's own
  `.shellie.yml` before the move (same file content), they count as accepted without a prompt. So a whole team moving
  one repository sees no prompt except where the file and the page really differ.
- An agent cannot accept. `shellie use` and `shellie run` on a repository that waits for a yes answer with one sentence
  ("<repo>'s commands changed in the project. A person must accept them in Shellie first.") and exit 1, and the person
  gets the Review line.
- The local override is this computer's own choice and needs no yes.

### Copied files

- `copy` lists files that are never in git (`.env`, local settings). They never go in the brain.
- For a repository in a person's own folder, Shellie copies from that folder as today.
- For a Shellie-owned clone, each computer keeps the files in the project folder
  (`<data>/workspaces/<project>/local/<repo>/<entry>`) and copies from there. The computer check shows a line per
  missing file: "<repo> needs <entry>: choose the file", which copies the chosen file there. A task starts without a
  missing file and says so, as a missing copy source does today.
- The removal question and the task-folder deny rules read the copy list from wherever the settings come from.

## Non-goals

- Asking for commands from a `.shellie.yml` still in a repository (owner's A).
- Deleting `.shellie.yml` from repositories or opening that pull request.
- Kinds for sign-ins; the factory's named-person rule; any secret in the brain.
- A history of accepted commands beyond the last one.

## Anti-goals

- A command from the brain that runs on a computer where no person accepted it.
- A prompt when nothing changed.
- A Shellie file written into a repository.

## Checking it

- Unit tests: the move (fields written, defaults left out, unparsable file refused); the effective config per source
  (override, page, file, defaults); the accepted-commands comparison and the "nothing changed" rule; each reader using
  the accepted commands while a yes waits; `shellie use`/`shellie run` refusal; copy source per repository kind.
- A walk on two data folders sharing one brain: move on the first (no prompt there), the second sees no prompt when its
  file matches and a Review when it does not; change a command on the first, the second asks once and keeps the old
  ones until Accept; a fresh third data folder (join) runs nothing until Accept; a clone's missing `.env` asked for and
  copied.

## Settled after the builder check (Claude's calls)

- **Unattended runs never run commands nobody accepted.** Bots and dreams that start a task or a worktree for a
  repository waiting for a yes (or never accepted on this computer) skip that repository's run and show "Waits for
  someone to accept <repo>'s commands" as the reason on the bot or dream, without counting it as a failure or backing
  off. They go on by themselves once a person accepts.
- **"Nothing changed" compares with this computer's current `.shellie.yml`, once.** Only when this computer has no
  accepted commands for the repository yet, and only the three command fields: if the page's setup, run and apm equal
  those in the repository's `.shellie.yml` on this computer at that moment, they are accepted without a prompt (that
  file came through a reviewed pull request). Every later change asks.
- **Shellie's own defaults are not commands from the brain.** `npm ci` when there is a `package-lock.json` and no setup,
  and apm's own file when the page names none, run as they do today without a yes. The yes covers what the page says.
- **The local files folder is for every Shellie-owned clone**, moved or not: `<data>/workspaces/<project>/local/<repo>/`
  mirrors the paths of the `copy` entries (a file or a folder; "choose the file" or "choose the folder"). Agent config
  files (`copyAgentConfig`) for a clone come from the same folder when present. A repository in a person's own folder
  copies from that folder as today.
- **Saving new commands on the card accepts them on that computer**, as the move does (the person wrote or saw them).
- **A local override of setup or run hides the Review line for that field**: the override wins and is this computer's
  own choice.

## Left to the builder

- Field names on the page and their order in the card.
- How the accepted commands are compared (exact text per command, order kept).
- The look of Review (old and new side by side), at 960 × 600, light and dark.
- Wording, in the app's plain style.
