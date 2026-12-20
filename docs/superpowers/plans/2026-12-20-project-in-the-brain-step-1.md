# The project in the brain, step 1: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A brain describes its project and repositories as pages in a fixed form, proposed by Shellie from what the computer knows and accepted by a person. Nothing moves on disk and nothing acts on the pages yet, except display and Health.

**Architecture:** A second managed ontology module (`ontology/shellie-project.yaml`) names the kinds `project` and `repository` and their relations for agents and the sentence view. The fixed form of `wiki/project.md` and `wiki/repo-<name>.md` is checked by Shellie's own Zod schema. The proposal is computed by code each time it is asked for (the computer's facts minus the brain's pages) and is never stored; accepting writes pages in one commit. Agents are denied these pages.

**Tech Stack:** Electron, React, TypeScript, Zod, the `yaml` package, Vitest. Formatter oxfmt.

**Spec:** `docs/superpowers/specs/2026-12-20-project-in-the-brain-design.md` (sections "The project in the brain", "Settled after the builder check", step 1).

## Global Constraints

- No Shellie file, folder or setting is written into a repository.
- No token or other secret in a page. `signIns` holds names only.
- Agents never edit `ontology/shellie-project.yaml`, `wiki/project.md` or `wiki/repo-*.md`.
- `needs` is a declaration (tool name and version range), never a command.
- No agent runs by itself in this step. Task 8's pass runs only when a person asks.
- An existing brain shows no new Health findings and gets no automatic proposal, tagging or back-fill because the new module exists.
- Names in the module are camelCase so the sentence view reads them (`defaultBranch`, `livesIn`, `dependsOn`, `usesAsReference`, `showsHowToUse`, `calls`, `signIns`).
- The feature is off for a brain whose `templatesVersion` is below 20 (the module is not there yet); the screens then offer "Update skills".
- UI text: plain short sentences, no em-dashes. Telemetry: no page name, repository name or address is sent; keep `docs/telemetry.md` in sync.
- Change note `docs/changes/2026-12-20-project-in-the-brain.md` (Task 9); nothing in CLAUDE.md.
- Commit trailer: `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` and `Claude-Session: https://claude.ai/code/session_0187XrpFnHBtcCY5GbeDwACR`.
- Per task: `npm run typecheck`, `npm run lint`, touched tests (`npx vitest run <files>`). Git tests use `src/main/test-helpers/gitRepo.ts`; brains are scaffolded with `scaffoldBrain` in a temp folder.

## Review Focus

- A brain whose own module already defines `project`, `repository` or one of the relation names: Shellie's definition is used, the brain's module gets one plain finding, and nothing is renamed.
- A brain named "shellie-project": its own module file must not collide with the managed one.
- A repository with no remote, a remote on another host (GitLab, a local path), or two repositories with the same name in two organizations: each gets a sensible page name or a plain "cannot be proposed" reason, never a crash or a clash.
- Two colleagues accepting the same repository page at the same time on a shared brain: one page, no lost fields.
- A page whose front matter was broken by hand: Health says which field and why; the Project view still opens.

---

### Task 1: The managed module

**Files:** `src/main/brain/templates.ts` (+ test), `src/main/brain/share/merge.ts` (+ test), `src/main/brain/ontology/modules.ts` (+ test), `src/main/brain/ontology/accept.ts`, a new `src/main/brain/ontology/sentences.project.test.ts`, every place that tests a module name against `'core'` (`ontology/pass.ts`, `ontology/map.ts`, `takeBack.ts`, `share/merge.ts`, `brainHandlers.ts`), `src/shared/brain.ts`.

**Produces:**
- `SHELLIE_MODULES = ['core', 'shellie-project'] as const` and `isShellieModule(name: string): boolean` in `src/shared/brainOntology.ts`; every `!== 'core'` / `=== 'core'` test on a module name uses it. `hasOwnModule` is false for a brain with only Shellie's modules.
- `templateFiles()` lists `{ path: 'ontology/shellie-project.yaml', managed: true }`; `TEMPLATES_VERSION = 20`.
- `projectReady(brain): boolean` in `src/shared/brain.ts` (`templatesVersion >= 20`), modelled on `ontologyReady`.
- The module: kind `project` (page, `file: project`), kind `repository` (page, `file: repo-*`, field `role` with values `work`, `reference`, `sample`), relations `calls`, `dependsOn`, `usesAsReference`, `showsHowToUse` (repository to repository, many) and `livesIn` (any to repository, many).
- Load order: Shellie's modules first, in `SHELLIE_MODULES` order, then the brain's own by name. A name defined twice is therefore a problem on the brain's module; its text says "<name> is one of Shellie's own kinds. Give yours another name."
- `isSkillsPath` includes the new file; `isOwnModule` excludes it.
- `ownModuleName` maps a brain named `shellie-project` (or `core`) to `brain`.
- SCHEMA.md and the lines in `templates.ts` that say "`ontology/core.yaml` is Shellie's" name both files, and say project and repository pages are proposed to a person, never edited by a job.

- [ ] Tests first: the module round-trips through `toSentences` and back (twin of `sentences.core.test.ts`); a scaffolded brain has no `hasOwnModule`, no pending proposal and no new Health finding; a brain module defining `repository` gets the finding and Shellie's kind is used; merge takes the higher `templatesVersion` side for the new file; `templates.test.ts` expects 20.
- [ ] Implement. Typecheck, lint, tests. Commit.

### Task 2: The fixed form and repository identity

**Files:** Create `src/shared/projectPages.ts`, `src/shared/remoteIdentity.ts` and their tests.

**Produces:**
```ts
export type Need = { tool: string; range: string };            // "node", ">=22"
export type ProjectFacts = {
  name: string;
  tracker:
    | { kind: 'azure-devops'; organization: string; project: string }
    | { kind: 'github'; owner: string; board: number | null };
  signIns: string[];
  bots: string[];
};
export type RepositoryFacts = {
  address: string;                     // as a person would clone it, no credentials
  role: 'work' | 'reference' | 'sample' | null;   // null only in a proposal
  defaultBranch: string;
  needs: Need[];
  calls: string[]; dependsOn: string[]; usesAsReference: string[]; showsHowToUse: string[];  // wiki/repo-x.md paths
};
export function readProjectPage(text: string): { ok: true; facts: ProjectFacts; body: string } | { ok: false; problems: FormProblem[] };
export function readRepositoryPage(text: string): /* same shape with RepositoryFacts */;
export function writeProjectPage(facts: ProjectFacts, o: { summary: string; body: string; today: string }): string;
export function writeRepositoryPage(name: string, facts: RepositoryFacts, o: { summary: string; body: string; today: string }): string;
export type FormProblem = { field: string; message: string };   // plain sentence, names the field
```
- Pages carry the usual front matter too (`title`, `summary`, `sources: []`, `last_updated`, `type`), so the generic page checks raise nothing. Writing an existing page keeps every key and all text this module does not own.
- An address containing credentials (`user:pass@`, a token) is a form problem and is never written.
- `remoteIdentity(url: string): string | null`: one identity for the https, ssh and scp forms of the same repository (lower-cased host and path, no `.git`, Azure DevOps `_git` and `visualstudio.com` forms folded through `parseAzureReposRemote`, GitHub through `parseGithubRemote`, other hosts by host and path); null for a local path or an unreadable URL.
- `repositoryPageName(identity: string, taken: Set<string>): string`: `repo-<last path part>`, lower-cased and slugged; on a clash `repo-<owner>-<name>`; still taken, a short hash suffix.

- [ ] Tests first: round trip of both pages; each broken field gives its problem; credentials refused; identity equal across URL forms and different across organizations; page names with clashes. Implement. Commit.

### Task 3: Agents cannot edit these pages

**Files:** `src/main/brain/templates.ts` (`SETTINGS`, `brainOpencodePermission`, the skills' text), `src/main/brain/ontology/pass.ts` and `hooks.ts` (tagging), `src/main/brain/browse.ts` (`pageType`), `src/shared/brain.ts` (`BRAIN_PAGE_TYPES`, `BACK_OF_BOOK_TYPES`), `src/main/brain/indexPage.ts`, tests.

- Claude Code: deny `Edit`, `Write`, `MultiEdit`, `NotebookEdit` on `ontology/shellie-project.yaml`, `wiki/project.md`, `wiki/repo-*.md`. OpenCode: the same three paths `deny` in the edit map (check how its glob treats `/`; follow the existing `sources/**` entry).
- The tagging pass and its page check leave pages of Shellie's kinds out: they are typed by file name and count as tagged.
- Capture, sync, tidy and settle skills get one line: these pages are changed only by a person through Shellie.
- `pageType` knows `project` and `repository`; both are kept out of the book's chapters and listed in the index under their own heading.

- [ ] Tests first: both permission sets deny the three paths; a tagging batch on a brain with repository pages neither lists nor fails on them; the index lists them. Implement. Commit.

### Task 4: Health

**Files:** Create `src/main/brain/projectCheck.ts` (+ test); modify `src/main/brain/health.ts`, the `brainHealth` call sites in `src/main/brain/brainHandlers.ts`, `src/renderer/components/brain/findingWords.ts` only if the heading needs it.

**Produces:** `projectCheck(pages, facts: { connection: Pick<Connection, 'provider' | 'organizationUrl' | 'project' | 'github'> | null }): OntologyIssue[]`, merged into `ontologyCheck`'s issues so they show under the existing heading with no new renderer section.
- A project or repository page that does not fit the form: one issue per problem, on that page, with the problem's sentence.
- More than one project page, or a repository page whose relation names a page that is not a repository: an issue.
- The project page's tracker differs from the brain's connection: "This page says the project is <x>, but this brain belongs to <y>."
- Two repository pages with the same identity: an issue on the second.
- No issue when a brain has no project page at all.

- [ ] Tests first, one per finding and the no-page case. Implement. Commit.

### Task 5: The proposal, made by code

**Files:** Create `src/main/brain/project/propose.ts`, `accept.ts` (+ tests); modify `src/shared/ipc.ts`, `src/main/brain/brainHandlers.ts`, `src/main/brain/brainCommits.ts` (History subject), `docs/telemetry.md`.

**Produces:**
```ts
export type ProjectView = {
  ready: boolean;                                   // projectReady(brain)
  project: { state: 'there' | 'proposed' | 'broken'; facts: ProjectFacts | null; path: string };
  repositories: {
    name: string; path: string;                     // wiki/repo-x.md
    state: 'there' | 'proposed' | 'broken';
    facts: RepositoryFacts | null; summary: string;
    here: 'added' | 'discovered' | 'not-here';      // what this computer has
    problems: FormProblem[];
  }[];
  notProposed: { folder: string; reason: string }[]; // no remote, unreadable remote
};
// IPC
'brain:project:get': (brainId) => ProjectView
'brain:project:save': (brainId, { project?: ProjectFacts; repositories: { name: string; facts: RepositoryFacts; summary: string }[] }) => { saved: string[] }
```
- `propose`: the project page from the brain's connection (`signIns` = the tracker's name; `bots` = the brain's bot pages); one repository per repo of that connection on this computer whose identity has no page yet (`role` `work` when the person added it, null when Shellie discovered it; `defaultBranch` from the repo record; `needs` empty). Remotes are read with a 10 s timeout each, in parallel.
- `save` (inside `withBrainGit`): refuses a role of null, an address with credentials and a relation to a page that neither exists nor is in the same save. It reads each target page as it is now and writes only Shellie's own keys, so a colleague's text or fields added meanwhile stay; a page that appeared since the view was made is merged the same way. One commit as the person: "Brain: project pages". History shows "described the project".
- Shared brain: two colleagues saving the same new page clash on sync. Add a merge rule for `wiki/project.md` and `wiki/repo-*.md` in `share/merge.ts`: front matter keys are merged per key (ours for keys only we changed, theirs otherwise), bodies by the existing page rule.
- Telemetry `brain.project`: `saved` with counts only (repositories by role, how many were proposed, how many edited).

- [ ] Tests first: propose on a scaffolded brain with three repos (one discovered, one without remote); nothing proposed for a repository that already has a page under another URL form; save writes the pages and one commit; save over a page changed meanwhile keeps the other change; the merge rule; refused cases. Implement. Commit.

### Task 6: The Project view

**Files:** Create `src/renderer/components/brain/project/BrainProject.tsx` (+ test, styles in the brain styles with tokens only); modify `src/renderer/screens/BrainScreen.tsx` (a "Project" view beside Ontology), `src/renderer/test-helpers/`.

- Shows the project (name, tracker, sign-ins, bots) and one card per repository: name, address, role, default branch, needs, relations, and whether it is on this computer.
- A proposed page is marked "Not in the brain yet". Each repository has a role choice (Work, Reference, Sample, each with one line saying what it means), a one-line "what it is for", needs as rows (tool, version), and relations chosen from the other repositories. "Add to the brain" saves what is chosen; pages already there get "Save changes" when edited.
- A broken page shows its problems and "Open the page".
- Not ready: "This brain's skills are older than this view needs." with the existing Update skills action.
- Repositories that could not be proposed are listed with their reason.
- Light and dark, 960 by 600.

- [ ] Component tests first: proposed and existing pages, the role must be chosen before saving, a broken page, not ready, save calls the IPC with the chosen facts. Implement. Commit.

### Task 7: Settings and the offer

**Files:** `src/renderer/screens/settings/ProjectScope.tsx`, a new `src/renderer/screens/settings/project/ProjectPagesCategory.tsx` (+ test), the brain's header or Home's existing place for brain offers.

- Settings › project gets "Project in the brain": the project and its repositories read-only (name, role, address), each with "Open the page" (`openInBrain`), and "Open the Project view". Without a brain: one sentence and the existing way to create or join one.
- When a ready brain has no project page, or this computer has repositories the brain lacks, the brain's header shows one quiet chip "Describe the project" that opens the Project view. No dialog and no notification.

- [ ] Tests first. Implement. Commit.

### Task 8: "Work out how these repositories relate" (on request)

**Files:** `src/main/brain/ontology/pass.ts` or a new `src/main/brain/project/relate.ts`, `src/main/brain/jobs.ts` (a new target), a hook modelled on `ontology/hooks.ts`, `src/main/brain/templates.ts` (a skill and an OpenCode command, in the same version 20), `src/main/brain/share/merge.ts`, IPC, the Project view, tests.

- A button in the Project view with a line on what it reads (each repository's README, manifest files and top-level folders, from the folders on this computer) and what such a pass cost before on this brain, from the ledger; none yet: "No figure yet."
- The agent may write only `brain/project-relations.json`: per repository a proposed role (when missing), a one-line summary, needs and relations, each with a short reason. The hook puts back anything else the run touched and refuses a file that does not fit its schema.
- The Project view shows the suggestions on the cards as unsaved choices with their reasons; the person saves through Task 5's `save`, which then removes the file in the same commit. Dismiss removes it.
- Refused, with the existing sentence, on a computer that does not keep a shared brain. Counts against the daily cap like other passes; never queued by itself.

- [ ] Tests with a stand-in agent: a valid file shows as suggestions; an agent that edits a page is put back and refused; dismiss; the cap. Implement. Commit.

### Task 9: Change note and design

- [ ] `docs/changes/2026-12-20-project-in-the-brain.md`: spec, how it works, verified, rulings, gaps. In the design add "What step 1 left for step 2". `docs/telemetry.md` checked. Commit.
