# The project in the brain, step 1

Step 1 of four of "the project in the brain" (design `docs/superpowers/specs/2026-12-20-project-in-the-brain-design.md`; plan `docs/superpowers/plans/2026-12-20-project-in-the-brain-step-1.md`). A brain now describes its project: the tracker, every repository, what each is for and how they relate. Nothing moves on disk and nothing acts on these pages yet. They are shown, checked in Health and edited in a Project view. Join and preflight, task folders and `.shellie.yml` come in steps 2 to 4. The names that changed since the design was approved are listed in the design, section "Names as built".

## How it works

The module and the pages:

- A managed module `ontology/shellie-project.yaml` ships beside `core.yaml`, with templates version 20. It declares two kinds, `shellieProject` and `shellieRepository`, the field `role` (`work`, `reference`, `sample`) and five relations: `callsRepository`, `dependsOnRepository`, `usesRepositoryAsReference`, `showsHowToUseRepository` and `livesInRepository` (from any page).
- The kinds are known by `type:` in the front matter only, never by a file name. A brain's own page called `wiki/project.md` or `wiki/repo-api.md` stays its own.
- The pages are `wiki/shellie-project.md` (one per brain) and `wiki/shellie-repo-<owner>-<name>.md` (one per repository). The page name is the slug of the repository's whole path, without the host, so `acme/api` and `other/api` never share a page, on any computer. A page that already exists keeps its path.
- The facts are front matter fields and the text below is for people and agents. The project page holds the name, the tracker, the sign-ins by name and the bots. A repository page holds the address, role, default branch, needs and the four relations. A token is never stored.
- Own modules: Shellie's module is loaded first. A kind or relation of a brain's own module with the same name gets a Health finding on the brain's file, and Shellie's definition wins. An own module that already sits at `ontology/shellie-project.yaml` is moved to `ontology/brain.yaml` (or `brain-2.yaml` and on) when skills are updated or merged. It then syncs as one file.

The fixed form (`src/shared/projectPages.ts`):

- Shellie's own schema checks the fields, not the ontology language. Reading a page gives a list of problems, each in plain words. `FIELD_WORDS` is the one map from a front matter key to the words a person reads ("default branch", "sign-ins", "Calls", "Depends on", "Uses as reference", "Shows how to use").
- `needs` is a declaration: a tool name and a version range. Nothing is run.
- An address is checked by `checkAddress`. A password, a user name on https, a token, a query and a fragment are refused. Only a known token prefix counts as a token (`ghp_`, `github_pat_`, `glpat-` and so on, and an Azure DevOps token in its current 84-character form). Only the clean form is stored.
- Repository identity (`src/shared/remoteIdentity.ts`): a local repository is matched to its page by its remote, with https, ssh, scp and Azure DevOps `_git` forms read as one. The same repository in two projects gets a clone each.

Who may write the pages:

- Agents are denied by path (Claude Code and OpenCode: the module and both page names) and by a check after every job run, which looks at the `type:` of what the run touched. A refused run is put back as a whole and fails with a sentence.
- Dreams' brain proposals and the Brain keeper's and custom bots' proposals refuse Shellie's pages with "Shellie's project and repository pages are changed in the Project view." Nothing is written.
- Tagging and tidy leave these pages alone.
- A Shellie older than the brain holds its jobs. This was already so for shared brains. A brain that only lives on this computer is now held in the same way, with its own sentence.

Health:

- A page that does not fit its form shows under "Doesn't fit the ontology", one finding per problem. A second project page, Shellie's type at another path, Shellie's name without its type, a relation to a page that does not exist or is not a repository page, a tracker that differs from the brain's connection, and two pages for the same repository are found too.
- Validate's own findings about `role` and the four relations are dropped on these pages, so one fault is one finding. They are told apart by a new `about` field on the issue, not by wording.
- Below version 20 the project check does not run.

The proposal and the save (`src/main/brain/project/`):

- The proposal is made by code and never stored. For the project page it takes the name from the brain, the tracker and sign-ins from the connection. For each repository this computer has and the brain has no page for, it reads the remote (`git remote get-url origin`, eight at a time, 10 seconds each). A repository added by the person is proposed as `work`. One Shellie found is proposed with no role.
- Save is three-way. Each item carries a base: the facts, and the summary, the view showed. A field only a colleague changed keeps their value. A field only the person changed is written. A field both changed to different values refuses the save with a sentence and writes nothing. Lists compare as sets.
- A save builds every page before writing any, refuses a page that is not where it was when the view opened, and makes one commit with its own files and the rebuilt `index.md`. It does not count towards an ontology proposal.
- Merge rule on sync (`share/merge.ts`): the same three-way per key, lists as sets with removals staying removed, `needs` by tool name. Two different repositories at one path are never blended: the server's page stays and ours is written under its own name, or kept as a note. A page whose address cannot be read stays the server's.

The screens:

- The Project view (a tab of the brain): a card for the project and one per repository, each saved on its own ("Add to the brain" for a proposed page, "Save changes"). It edits role, the line on what the repository is for, default branch, needs and relations. A relation can point only at a repository already in the brain. The project card is read only. Repositories with the same name are told apart by their address.
- "Load again" after a refusal keeps what the person changed, takes the rest from the new view and makes the new view the base. A relation a colleague removed does not come back. A relation to a repository that was deleted is left out and the card says so.
- "Leave out" on a proposed repository folds the card and keeps the choice on this computer, by identity. "Propose again" undoes it. A left-out repository is not counted by the chip.
- Settings, "Project in the brain": the project and every repository read only, in every state (there, broken, proposed), with "Open the page" and "Open the Project view". A failed read says so and offers Try again.
- The chip "Describe the project" shows in the brain when the project page or a repository page is only proposed. It asks once when the brain opens and hands its read to the Project view.

The relations pass, on request:

- "Work out how these repositories relate" on the Project view starts an agent job of its own kind, `relate`. It is never queued by itself and counts against the daily cap. It is refused on a shared brain another computer keeps, with a sentence naming that computer.
- The agent only reads: the brain and the repositories on this computer (Claude Code: `--tools Read,Glob,Grep` with `--strict-mcp-config` and `--add-dir` per folder; OpenCode: its own inline permission, nothing edited, no command, `external_directory` limited to the given folders). It answers with its suggestions as JSON: per repository a proposed role (when missing), a one-line summary, needs and relations, each with a reason. Shellie's own code writes `brain/project-relations.json` from that answer, with its own clock, and commits it alone with its own subject.
- The check after the run: in the brain, what a job may write (its output paths, the suggestions file, a module file that was clean) is put back and the answer refused, as the other jobs' guards do. So a person's hand edit of a wiki page during a pass is set aside (stashed, recoverable) like with other jobs, and the sentence shown is "A page of the brain changed during the pass. Run it again." A change outside those paths, or a git setting Shellie's sync or Teams code wrote meanwhile, is left alone. In a repository folder (the person's) nothing is ever stashed, put back or written (`--no-optional-locks`): a fingerprint of git's porcelain v2 status of the tracked files (submodules included) and a hash of git's settings file (found through git, so a linked worktree works), before and after, only detects a change; no file's content is read, and a part that cannot be read is a constant marker, and the answer is refused ("Run it again"). A change the person made there during the pass costs one rerun, not their work. Untracked files are not compared (a build or an editor makes them; the agent has no tool that writes).
- The answer is checked for secrets whole, before it is read. Only the form's known keys are kept before the schema. Every refusal is a fixed sentence that never repeats what the agent wrote or names a key or a path. A good file is cleaned to the repositories given.
- The suggestions are laid on the cards as unsaved choices, with their reasons. Saving a card removes what it used from the file in the same commit. Dismiss and Dismiss all remove them. Two passes on two computers merge by the newer one.
- The box says what the pass reads and what the last one cost.

Telemetry: `brain.project` (`saved`, `relateAsked`, `suggested`, `suggestionsUsed`, `suggestionsDismissed`), `brain.job` kind `relate`, and the `brain.screen.action` values `project`, `project-save`, `project-open-page`, `project-leave-out`, `project-propose-again`, `project-relate`, `project-suggestions-dismiss`, `project-suggestions-dismiss-all` and `project-suggestion-line`. Only counts. Never a page, repository, address, folder or sign-in name. `docs/telemetry.md` lists them as the code has them (checked on 2026-12-20).

## Verified

- Tests per part, written with the work: the module's round trip through the sentence view, the form and its sentences (more than 30 messages checked for plain words), address cleaning, page names, Health, the proposal and the save against real git, the merge rule with two real clones, the agents' deny rules, the after-run guard, dreams' and bots' refusals, the Project view, Settings and the chip, and the relations pass with a stand-in agent (a valid file, an agent that edits a page, an off-form file, the cap).
- Last full `npm test` on a quiet machine, before the last two small fixes: 10915 passed, 0 failed. The relations pass came after it. Its full run had 2 failures (a skill count and a race in a test's stand-in), both fixed, and only the touched files were run again (25 files, 721 passed). `npm run typecheck` and `npm run lint` were clean at each task.
- On loaded machines some tasks ran only their own files.
- App walk: see the pull request.

## Rulings (made without the owner)

Each with what it costs if wrong.

- **One pull request, one templates version.** The module, the deny rules and the relations skill all ship in version 20. If any part ships later it needs version 21.
- **Kinds `shellieProject` and `shellieRepository`.** A brain may have its own `project` kind. Cost: odd type values in the pages. The screens say Project and Repository.
- **Relation names with `Repository` in them** (`callsRepository` and so on). Existing pages and own modules use the short names. Cost: longer keys.
- **Page names `wiki/shellie-project.md` and `wiki/shellie-repo-*.md`.** A brain's own `project.md` and `repo-*.md` must stay editable. Cost: the design's names change.
- **The page name is the slug of the identity's whole path, always.** Two computers that each knew only their own repository must not both claim `repo-api`. Cost: longer file names. A name over 80 characters is cut and given a hash.
- **Kinds matched by `type:` only, with no file pattern.** Cost: a page with the right name and no type is not read. Health says so.
- **Own module at the managed path moves to `brain.yaml`.** On a clash with `brain.yaml` it goes to `brain-2.yaml`. If wrong, a person finds a module under another name, with nothing lost.
- **Shellie's modules load first.** A brain module that redefines a core name now loses to core, where one that sorted before `core` used to win. Cost: for such a brain a Health finding moves from `core.yaml` to the module.
- **Addresses are rebuilt from parsed parts and checked, not pattern-matched.** Tokens are recognised by known prefix only. Cost: an old-style Azure DevOps token in a path is not recognised.
- **A save refuses an address that had credentials, instead of cleaning it.** Cost: the person must write it clean.
- **Save is three-way against the view's base, and both changing one field refuses.** Cost: a sentence and "Load again" where last-writer-wins would have gone through.
- **Save per card.** "Proposals are per page". Cost: no single Save for everything.
- **Relations only to repositories in the brain.** A page cannot point at one that does not exist. Cost: a new repository must be added before it is chosen.
- **The project card is read only.** The design says the tracker is not edited by hand in step 1. Cost: sign-ins and bots are edited on the page.
- **A saved edit stays until the next view arrives; "Load again" is offered with every refusal.** It is harmless where it does not apply.
- **The chip shows only for proposed pages, not broken ones.** A broken page is in Health.
- **Leave out is kept per computer, by identity.** Cost: a colleague who is not asked the same sees the chip.
- **Settings picks the first non-archived brain of the connection.**
- **Dreams, the Brain keeper and custom bots refuse Shellie's pages as a whole proposal.** Cost: a person must drop that proposal and add the rest. The Wiki keeper is not touched.
- **On refusal the whole job output is set aside.** The next job must not commit half a refused run as an outside edit. Cost: a hand edit to one of these pages made while a job runs is set aside too (stashed, recoverable) and the job is refused.
- **Local brains are held when older than the Shellie too.** It has its own sentence instead of rewording the shared one.
- **A job kind `relate`, not an ontology target.** The ontology's pass, record and back-fill must stay out of it. Cost: one more kind in the switches.
- **Brain `.claude/settings.json` does not deny `brain/project-relations.json`.** Claude Code settings are per folder, not per job, as with the ontology proposal's file. The check after the run keeps the job to that file. Cost: another job's stray write to it stays uncommitted until the next relations run puts it back.
- **The cost shown is the last relate run's, from the run log matched to the ledger.** "No figure yet" when there is none.
- **A suggested line is laid in only when the line is empty.** Otherwise it is offered with "Use this line", never replacing a colleague's.
- **A run that leaves only `read: false` lines removes the file** and says "The agent found nothing to suggest."
- **`log.md` is tolerated in the check after a relations run**, as the ontology proposal does.
- **Below version 20 the project check and the Project view's save are off.** `brain:project:get` still answers, with `ready: false`.
- **A proposed card keeps the path the view showed when that path is free and is a name its repository can get (plain or hashed).** Two repositories with one path on two hosts are named together in the view; each card must still be savable alone. Cost: which of the two gets the plain name depends on which was saved first, not only on the identity.
- **Two pages for one repository refuse its save with "Another page is for this repository. Keep one of them first."** Which page to keep is a person's choice. A page whose address cannot be read, at a name a clone here gets, is that clone's broken page: the clone is not proposed again under a hashed name.

## Task 8's review (the relations pass)

- The relate agent only reads. Shellie writes the suggestions file from the answer; the agent cannot write it.
- The answer is checked for secrets (`findSecrets`) and refused whole on a hit; the refusal names the kind of secret, never the value.
- Other jobs cannot plant the file: any change to it by another job is stashed before that job's commit, and the view trusts only the committed file from Shellie's own subjects.
- Never run with a real agent: only with a stand-in in tests.

## Final review fixes

- A refused answer never repeats what the agent wrote or names a key: fixed sentences, unknown keys dropped before the schema, the secret check on the raw answer too.
- The repository folders are only compared before and after, never stashed or restored, and their `.git/config` is never rewritten. In the brain only what a job may write is put back.
- A card proposed beside another repository with the same path on another host is savable alone. Two pages for one repository say so plainly. A broken page claims its clone.
- No file path, key or type name in Health's project sentences or in the pass's refusals. The relation words have one source (`FIELD_WORDS`).

## Fixes after the app walk

- Health never counts Shellie's own pages as something to tidy; their problems show once, under the project check, titled "The project page" or by the repository page's title.
- A page Shellie cannot read is one card, "A repository page that cannot be read" (with the repository's name when its address can still be read), never offered as a relation choice. At a name a clone here gets, it is that clone's page and the clone is not proposed again.
- A refused or failed relations pass shows its sentence under the button.
- The Project view is read again when the window comes back and the view shown is older than 30 seconds; an older read that lands after a newer one is ignored (a hand edit in another app sends no change event); cards being edited keep their edit and base.
- Wording: refusals about a colleague's change name the field as the card labels it and say "Choose Load again"; a relation to a repository with no page says which relation and what to do; the GitHub board by its title when the connection knows it; "The top of the page is broken at line …"; "This folder has no git address."; Settings says "Project in the brain" once; a job refused for these pages says they are changed in the Project view, with no path; a new page's title keeps the address's capitals, else the folder's name; "A repository can be chosen here once it is in the brain." only when there is nothing to choose; the Ontology list shows Shellie's kinds as "Project" and "Repository" (built in), the module's names unchanged.
- "Dismiss all" asks once in place (Yes / No).
- A new page's title is the repository's own name from its address (its last part, capitals kept), never the folder's name.
- Two pages for one repository say so on both cards from the start ("Another page is for this repository. Keep one of them first."), each with Open the page.
- The relations pass skips repositories left out on this computer: the view (and Activity's Try again) sends their identities, and they are neither read nor suggested for.

## Known gaps

- An older Shellie on a version 20 brain: shared brains hold its jobs, but it counts the project and repository kinds as the brain's own, which suppresses its first automatic ontology proposal. After a merge it may start a back-fill with a tag clash. Its agents do not have the new deny rules.
- The brain terminal has no check after a run. An agent there is denied by path only.
- A page at Shellie's page names without the type passes the type guard. The path rule still denies the agent.
- OpenCode's glob against Windows paths (`wiki\shellie-repo-x.md` against `wiki/shellie-repo-*.md`) was not tried for real. The same goes for how OpenCode merges inline permission with the brain's `opencode.json` on an older Shellie. The after-run check would still catch a change by type, after the tokens are spent.
- An old-style 52-character Azure DevOps token inside a path is not recognised.
- An unsaved edit on the Project view is lost when the person leaves the brain screen. The Ontology view does the same.
- The relations pass was never run with a real Claude Code or OpenCode. Not tried for real: `--tools Read,Glob,Grep` and the read rules together with `--add-dir`, and OpenCode's inline `edit` and `external_directory`. A repository folder is only compared before and after (tracked files' status and `.git/config`), never put back: the agent has no tool that writes, and a change the person makes there during the pass refuses the answer and costs a rerun. An untracked file the run wrote there would not be seen. The brain's `.git/config` is not compared after a relate run, as for every other job.
- After two repositories that met at one path are split on sync (ours goes to its own name), our other pages' relations that named that path now name the server's repository. Rare: the same path on two hosts, proposed on two computers before a sync.
- History shows another author's direct commits as "You edited pages by hand".
- The Project view can scroll as a whole with an empty band at the bottom. Not a clear one-line fix without the app at hand; not changed.
- A job refused for these pages still offers "Continue in terminal" (its sentence says the pages are changed in the Project view).
- Health shows only form problems for Shellie's own pages: a broken link in such a page's text is not reported.
- An edit to a tracked file that was already changed before the pass is not seen by the folder fingerprint (status only, no contents).
- A refused pass can leave files the agent wrote, untracked, in a repository folder: Shellie no longer touches those folders.
- Health refreshes only when the brain is opened again.
- Health's "Edited outside the brain" list and "Open its kind" on a repository page's finding are not in plain words yet.
- Settings does not show that a repository was left out.
- The suggestions file is trusted by its commit subject (`fromShellie`): a hand commit with Shellie's subject is trusted too. It still passes the schema and the secret check, and a person accepts each card.
- Opening a brain reads the remote of every repository of the connection, eight at a time. On Windows each is a synchronous process start. A cache is not built. "Open the Project view" from Settings reads three times.
- A dev build that shares the default data folder can lock the installed app out of a brain it updated.
- A folder path with `@` in it is treated as not on this computer by the relations pass.
- 960 × 600 was not looked at. The header now has eight tabs and the relations table has five columns.
- Long lists on a card are not folded.
- The save returns a note when `index.md` has a change that is not committed, so the new pages are not listed yet.
- Not run on Windows. Not run in the app as a whole by the builders: see the pull request for the walk.
- Nothing acts on these pages yet. The tracker, sign-ins, bots and needs are not used for joining, preflight or tasks.
