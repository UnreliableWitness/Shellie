# Azure facts in the brain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A brain holds one file per Azure resource per environment, read from Azure with the signed-in `az`, refreshed daily, and every agent answering from the brain is told to use them.

**Architecture:** A new folder `src/main/brain/azure/` reads Azure through one injectable `az` runner (no SDK, no new dependency), cleans what it read (volatile fields out, secrets by name only), renders markdown and writes it under `sources/azure/<environment>/` in one commit per read. It follows the wiki mirror's model (`src/main/brain/mirror.ts`): Shellie's own refreshed sources, no AI. The choice of environments is `brain/azure.json` in the brain; a section in the brain's settings edits it and shows progress.

**Tech Stack:** TypeScript, Electron main + React renderer, zod, Vitest, the `az` CLI (2.x) spawned through `Platform.toolCommand`.

**Spec:** `docs/superpowers/specs/2026-12-12-azure-facts-in-brain-design.md`

## Global Constraints

- Read-only: the only `az` verbs used are `account list`, `account show`, `group list`, `resource list`, `resource show`, `role assignment list` and `rest --method get`. A test asserts no other verb is ever passed to the runner.
- No Resource Graph (it needs an extension). No Entra directory reads. No repository reads.
- Every spawn of `az` goes through `Platform.toolCommand('az', args)`; no `child_process` call names `az` directly.
- A file states only what Azure returned. No inference; the "Talks to" line is not written.
- Secrets: a value Azure marks as secret, a `findSecrets` hit, or a value shaped like a connection string or key is written as `(secret, name only)`. The same rule applies to the summary and to the full properties block.
- The read time is written only in `overview.md`. A resource file changes only when a fact changed.
- A weaker read never removes or downgrades facts (spec, "Claude's calls after the builder check").
- One commit per read, message `Brain: Azure read`, only when something changed. No `/sync` is queued after it.
- `sources/azure/` is exempt from "not captured" findings and from `/sync`'s diff.
- Skills go to v17. Telemetry events are listed in `docs/telemetry.md`; resource, subscription and resource-group names are never sent.
- Formatting is oxfmt (`npm run lint`), not prettier. Checks: `npm test`, `npm run typecheck`, `npm run lint`.
- The change gets its own note `docs/changes/2026-12-12-azure-facts-in-brain.md`; nothing is added to `CLAUDE.md`.

## Review Focus

1. A resource name with spaces, slashes or mixed case (`Application Insights Smart Detection`, type `microsoft.insights/actiongroups`): one stable, lowercase, path-safe file name; two resources never share a file. (Task 5)
2. `az` signed in but the token expired mid-read: files already written stay, the rest keep their previous content, the result says which environment was not refreshed. (Task 6)
3. A resource group that was deleted or mistyped in `brain/azure.json`: its listing fails, so none of its files are removed. (Task 6)
4. A secret in a plain environment variable (`Password=…` inside a non-secret value): written as name only, in both the summary and the properties block. (Task 3)
5. A large environment (500+ resources): reads run a few at a time, progress is reported, and "Stop" ends it without a half-written commit. (Task 6)

---

### Task 1: The choice of environments (`brain/azure.json`)

**Files:**
- Create: `src/shared/brainAzure.ts`, `src/main/brain/azure/config.ts`
- Test: `src/shared/brainAzure.test.ts`, `src/main/brain/azure/config.test.ts`

**Interfaces:**
- Produces (`src/shared/brainAzure.ts`):
  ```ts
  export const AzureEnvironmentSchema = z.object({
    name: z.string().min(1),            // 'dev', 'QA', 'production', free text
    subscriptionId: z.string().min(1),
    subscriptionName: z.string().default(''),
    resourceGroups: z.array(z.string().min(1)).min(1),
  });
  export type AzureEnvironment = z.infer<typeof AzureEnvironmentSchema>;
  export const AzureConfigSchema = z.object({ environments: z.array(AzureEnvironmentSchema).default([]) });
  export type AzureConfig = z.infer<typeof AzureConfigSchema>;
  /** Folder name of an environment under sources/azure/: lowercase, [a-z0-9-], never empty. */
  export function environmentSlug(name: string): string;
  export type AzureProblem = 'missing' | 'signed-out' | 'forbidden' | 'not-found' | 'failed';
  export type AzureEnvironmentResult = {
    name: string; resources: number; changed: number; added: number; removed: number;
    notRefreshed: AzureProblem | null;      // the whole environment could not be listed
    failed: string[];                        // resource names whose read failed (previous file kept)
    notReadable: string[];                   // 'ca-orders-api: sign-in' facts this reader may not read
    genericOnly: string[];                   // resource types that only got the generic read
  };
  export type AzureReadResult = { ok: boolean; problem: AzureProblem | null; at: string; environments: AzureEnvironmentResult[]; committed: boolean };
  export type AzureProgress = { environment: string; done: number; total: number };
  export type AzureStatus = { az: 'ok' | 'missing' | 'signed-out'; account: string | null; config: AzureConfig; last: AzureReadResult | null; reading: AzureProgress | null };
  ```
- Produces (`config.ts`): `readAzureConfig(brainDir: string): Promise<AzureConfig>` (missing or unparsable file: `{ environments: [] }`), `writeAzureConfig(brainDir: string, config: AzureConfig): Promise<void>` (atomic, `brain/azure.json`, two-space JSON, LF).

- [ ] **Step 1: Write the failing tests.** `environmentSlug('QA') === 'qa'`, `environmentSlug('Prod (EU)') === 'prod-eu'`, `environmentSlug('///') === 'environment'`; two environments whose slugs collide are rejected by a `superRefine` on `AzureConfigSchema`; config round-trips; a missing file reads as empty.
- [ ] **Step 2: Run** `npx vitest run src/shared/brainAzure.test.ts src/main/brain/azure/config.test.ts`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement** both files.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `Azure facts: the choice of environments in brain/azure.json`.

### Task 2: The `az` runner and the read calls

**Files:**
- Create: `src/main/brain/azure/az.ts`
- Test: `src/main/brain/azure/az.test.ts`, fixtures in `src/main/brain/azure/fixtures/*.json` (recorded `az` output, ids and names replaced by made-up ones)

**Interfaces:**
- Produces:
  ```ts
  export type AzRun = (args: string[], signal?: AbortSignal) => Promise<{ code: number; stdout: string; stderr: string }>;
  /** The real runner: Platform.toolCommand('az', [...args, '-o', 'json']) spawned with no window, 60 s timeout. */
  export function azRunner(platform: Platform): AzRun;
  export class AzError extends Error { problem: AzureProblem }
  export type AzResource = { id: string; name: string; type: string; location: string; tags: Record<string, string> };
  export function azAccount(run: AzRun): Promise<{ user: string; tenantId: string } | null>;      // null: signed out
  export function azSubscriptions(run: AzRun): Promise<{ id: string; name: string }[]>;
  export function azGroups(run: AzRun, subscriptionId: string): Promise<string[]>;
  export function azResources(run: AzRun, subscriptionId: string, group: string): Promise<AzResource[]>;
  export function azShow(run: AzRun, id: string, signal?: AbortSignal): Promise<unknown>;        // `resource show --ids`
  export function azGet(run: AzRun, path: string, apiVersion: string, signal?: AbortSignal): Promise<unknown>; // `rest --method get --url https://management.azure.com<path>?api-version=…`
  export type RoleAssignment = { principalId: string; principalType: string; role: string; scope: string };
  export function azRoleAssignments(run: AzRun, scope: string): Promise<RoleAssignment[]>;
  export const READ_ONLY_VERBS: readonly string[];
  ```
- `AzError.problem` mapping, from exit code and stderr: spawn ENOENT or "not recognized"/"command not found" → `missing`; "az login" or `AADSTS` → `signed-out`; `AuthorizationFailed` or HTTP 403 → `forbidden`; `ResourceNotFound`, `ResourceGroupNotFound` or 404 → `not-found`; anything else → `failed`.

- [ ] **Step 1: Write the failing tests** with a fake `AzRun` that records args: each function passes exactly the args above; `azResources` parses the fixture recorded from a real group (a name with spaces and a lowercase type survive unchanged); each stderr sample maps to its `problem`; every recorded call starts with a pair in `READ_ONLY_VERBS` and `rest` always carries `--method get`.
- [ ] **Step 2: Run** `npx vitest run src/main/brain/azure/az.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `azRunner` reuses the spawn helper the setup probes use for `platform.toolCommand` (see `src/main/setup/probes.ts`); do not add a second spawn path.
- [ ] **Step 4: Run** the test. Expected: PASS.
- [ ] **Step 5: Check the real thing once** (this machine has `az` signed in): a scratch script calling `azResources` and `azShow` for resource group `shellie-telemetry`; record the trimmed output as fixtures. Note in the change note that this ran.
- [ ] **Step 6: Commit** `Azure facts: az runner and read calls`.

### Task 3: Cleaning what was read

**Files:**
- Create: `src/main/brain/azure/clean.ts`
- Test: `src/main/brain/azure/clean.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const SECRET_NOTE = '(secret, name only)';
  /** Keys dropped anywhere in the tree: they change without anyone changing anything. */
  export const VOLATILE_KEYS: ReadonlySet<string>;   // etag, provisioningState, systemData, createdTime, changedTime, lastModifiedTime, lastModifiedTimeUtc, latestRevisionName, latestReadyRevisionName, latestRevisionFqdn, runningStatus, eventStreamEndpoint, outboundIpAddresses, possibleOutboundIpAddresses, lastModifiedAt, createdAt
  export function stripVolatile<T>(value: T): T;      // deep, keys sorted so output order is stable
  /** Deep: a string value that is a secret becomes SECRET_NOTE; keys named like a secret holder too. */
  export function redact<T>(value: T): T;
  export function isSecretValue(value: string): boolean;
  ```
- `isSecretValue` is true for a `findSecrets` hit (`src/main/brain/secrets.ts`), for `key=value;` strings containing `AccountKey=`, `SharedAccessKey=`, `Password=`, `pwd=` or `sig=`, and for a base64 or hex run of 40+ characters. `redact` also replaces every value under a key matching `/secret|password|connectionstring|accesskey|sastoken|primarykey|secondarykey/i`, and every Container Apps `secrets[].value`.

- [ ] **Step 1: Write the failing tests**: Review Focus 4 (`Server=x;Password=hunter2secret;` → `SECRET_NOTE`); a hostname, a queue name and `true` are kept; `stripVolatile` removes `etag` three levels down and returns keys sorted; `redact(stripVolatile(x))` of the same input twice is deep-equal (stable output).
- [ ] **Step 2: Run** `npx vitest run src/main/brain/azure/clean.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `Azure facts: volatile fields out, secrets by name only`.

### Task 4: Deep readers and identity

**Files:**
- Create: `src/main/brain/azure/readers/types.ts`, `containerApp.ts`, `site.ts`, `serviceBus.ts`, `sql.ts`, `storage.ts`, `keyVault.ts`, `apim.ts`, `index.ts`; `src/main/brain/azure/identity.ts`
- Test: one `*.test.ts` beside each reader and `identity.test.ts`, with recorded or hand-written fixtures

**Interfaces:**
- Consumes: `AzRun`, `AzResource`, `RoleAssignment`, `azGet`, `azRoleAssignments`, `AzError` (Task 2); `redact`, `stripVolatile` (Task 3).
- Produces (`readers/types.ts`):
  ```ts
  export type SummaryLine = { label: string; text: string };
  export type DeepRead = { extra: Record<string, unknown>; notReadable: string[] };   // notReadable: labels such as 'sign-in', 'settings'
  export type DeepReader = {
    /** ARM type, lowercase: 'microsoft.app/containerapps'. */
    type: string;
    read(run: AzRun, res: AzResource, props: unknown, signal?: AbortSignal): Promise<DeepRead>;
    summary(res: AzResource, props: unknown, extra: Record<string, unknown>): SummaryLine[];
  };
  ```
- Produces (`readers/index.ts`): `readerFor(type: string): DeepReader | null` (case-insensitive).
- Produces (`identity.ts`): `identityLines(res: AzResource, props: unknown, assignments: RoleAssignment[], all: AzResource[]): SummaryLine[]`.

What each reader reads and which summary lines it gives (labels are exact):

| Reader | Extra calls (`azGet` under the resource id) | Summary lines |
|---|---|---|
| containerApp | `/authConfigs` | `Sign-in`, `Ingress`, `Containers`, `Settings` (names; a `secretRef` shown as name + `(secret)`), `Scale`, `Environment` |
| site (`microsoft.web/sites`) | `/config/authsettingsV2`, `/config/web`; settings names only if readable | `Sign-in`, `Runtime`, `Settings` or not readable, `HTTPS` |
| serviceBus (`…/namespaces`) | `/queues`, `/topics`, each topic's `/subscriptions` | `Queues`, `Topics` |
| sql (`…/servers`) | `/databases`, `/firewallRules` | `Databases`, `Firewall` |
| storage (`…/storageaccounts`) | `/blobServices/default/containers`, `/queueServices/default/queues` | `Containers`, `Queues`, `Public access` |
| keyVault (`…/vaults`) | none | `Access model`, `Network` |
| apim (`…/service`) | `/apis`, `/backends` | `APIs`, `Backends` |

API versions: one constant per reader, taken from `az provider show -n <namespace>` at build time (the newest non-preview version) and verified by a real call where this machine's subscription has the type; where it has none, say so in the change note's never-run-for-real list.

`Sign-in` wording, exact: Easy Auth off → `off`; on → `Easy Auth on, <providers>, unauthenticated requests → <401 | sign-in page | allowed>`.

A `forbidden` on an extra call adds its label to `notReadable` and the reader continues; any other error fails the resource.

`identityLines`: `Identity` line `system-assigned` / `user-assigned: <names>` / `none`; then one `May` line per role assignment whose principal is this resource's identity: `<role> on <target name> (<resource | resource group>)`. Assignments are read at the resource-group scope once per group by the caller and passed in; subscription-scope ones are dropped; a target outside `all` is named from the last segment of its id.

- [ ] **Step 1: Write the failing tests** per reader from fixtures: the container app fixture with Easy Auth on gives `Sign-in: Easy Auth on, Entra ID, unauthenticated requests → 401`; with `authConfigs` returning an empty list, `Sign-in: off`; with `authConfigs` forbidden, `notReadable` is `['sign-in']` and no `Sign-in` line is written; `readerFor('Microsoft.App/containerApps')` finds the reader; `identityLines` covers system-assigned with an inherited group-scope assignment and a target outside the read groups.
- [ ] **Step 2: Run** `npx vitest run src/main/brain/azure/readers src/main/brain/azure/identity.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the readers and `identity.ts`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `Azure facts: deep readers and identity`.

### Task 5: Rendering the files

**Files:**
- Create: `src/main/brain/azure/render.ts`
- Test: `src/main/brain/azure/render.test.ts`

**Interfaces:**
- Consumes: `SummaryLine` (Task 4), `AzResource` (Task 2), `AzureEnvironmentResult` (Task 1).
- Produces:
  ```ts
  /** '<short type>-<name>.md', lowercase, [a-z0-9-]; the short type is the ARM type's last segment. */
  export function resourceFileName(res: AzResource): string;
  /** File names for a whole environment: a clash gets '-2', '-3' in id order, so the mapping is stable. */
  export function fileNames(resources: AzResource[]): Map<string, string>;   // resource id -> file name
  export function renderResource(o: { res: AzResource; environment: string; group: string; lines: SummaryLine[]; props: unknown; kept: { label: string; text: string; readOn: string }[] }): string;
  export function renderOverview(o: { environment: AzureEnvironment; at: string; resources: { res: AzResource; file: string }[]; result: AzureEnvironmentResult }): string;
  ```
- `renderResource` shape: frontmatter (`id`, `type`, `environment`, `resource_group`, `location`, `tags`), an `# <name>` heading, the summary as a two-column markdown table (`label | text`), a `## Last read earlier` list for `kept` facts (`<label>: <text> (read on <yyyy-mm-dd>; not readable on the latest read)`), then `## Properties` with the cleaned properties as a fenced `json` block. LF line endings, one trailing newline. No date anywhere unless a `kept` fact has one.
- `renderOverview`: heading `# Azure: <environment name>`, a line `Read on <yyyy-mm-dd HH:mm>` (or `Not refreshed on <date>: <reason in plain words>` above the previous read line), subscription name and resource groups, resources grouped by type as links to their files, then `## Not readable with the reader's rights`, `## Failed on the last read` and `## Only a general read` when non-empty. No person's name.

- [ ] **Step 1: Write the failing tests**: Review Focus 1 (`Application Insights Smart Detection` of type `microsoft.insights/actiongroups` → `actiongroups-application-insights-smart-detection.md`; two resources that slug the same get `-2` on the one whose id sorts later, and the result is the same when the input order is reversed); rendering the same input twice is byte-equal; a resource file contains no ISO timestamp.
- [ ] **Step 2: Run** `npx vitest run src/main/brain/azure/render.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `Azure facts: resource files and the overview`.

### Task 6: The read itself

**Files:**
- Create: `src/main/brain/azure/read.ts`, `src/main/brain/azure/changes.ts`
- Modify: `src/main/brain/brainCommits.ts` (add `export const AZURE_MESSAGE = 'Brain: Azure read';`)
- Test: `src/main/brain/azure/read.test.ts`, `src/main/brain/azure/changes.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 1 to 5; `withBrainGit` (`src/main/brain/gitMutex.ts`), `GitClient`.
- Produces:
  ```ts
  export const AZURE_DIR = 'sources/azure';
  export function readAzure(d: {
    run: AzRun; git: GitClient; brainDir: string; config: AzureConfig; now: () => Date;
    onProgress?: (p: AzureProgress) => void; signal?: AbortSignal; concurrency?: number;   // default 4
  }): Promise<AzureReadResult>;
  /** Plain-words lines for Activity from two versions of an environment's files. */
  export function describeChanges(environment: string, before: Map<string, string>, after: Map<string, string>): string[];
  ```
- Rules `readAzure` enforces:
  - `azAccount` null → `{ ok: false, problem: 'signed-out' }`, nothing touched; `missing` likewise.
  - Per environment: list each group. Any group listing that fails → the environment is `notRefreshed` with that problem, its resource files are untouched, only its `overview.md` gains the "Not refreshed" line.
  - Per resource: `azShow`, the deep reader, identity. A failure keeps the previous file and adds the name to `failed`.
  - A label in a reader's `notReadable` whose line exists in the previous file is carried into `kept` with the date of the last commit that wrote that file; it is never dropped.
  - A file is removed only when every group of its environment listed successfully and no resource maps to it. An environment folder no longer in the config is left alone (the person removes it by hand; say so in the settings section).
  - Files are written only when their content differs. All writes and the commit happen at the end inside `withBrainGit`; an aborted `signal` before that point writes nothing.
  - The commit is made only when `git status --porcelain -- sources/azure` is non-empty; `committed` says which.
- `describeChanges` wording: `<environment>: <n> new resource(s)`, `<environment>: <name> removed`, and for a changed summary line `<environment>: <label> changed on <name>` (for `Sign-in` going to or from `off`: `sign-in turned off on <name>` / `sign-in turned on on <name>`). At most 6 lines, then `and <n> more`.

- [ ] **Step 1: Write the failing tests** with a fake `AzRun` and a temp git repo (see `src/main/brain/test-helpers`): a first read writes files and one commit `Brain: Azure read`; a second identical read commits nothing and changes no file; Review Focus 2 (the runner starts answering `signed-out` after the first environment: that one is written, the second is `notRefreshed: 'signed-out'` with files untouched); Review Focus 3 (one group answers `not-found`: no file of that environment is removed); a resource missing from a successful listing has its file removed; a `forbidden` sign-in read keeps the earlier `Sign-in` text under "Last read earlier"; Review Focus 5 (600 fake resources: never more than 4 runner calls in flight, `onProgress` reaches `done === total`, and aborting the signal midway leaves the working tree clean); `describeChanges` gives `dev: sign-in turned off on ca-orders-api`.
- [ ] **Step 2: Run** `npx vitest run src/main/brain/azure/read.test.ts src/main/brain/azure/changes.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `Azure facts: the read, one commit per change`.

### Task 7: The brain treats these files as its own facts

**Files:**
- Modify: `src/main/brain/check.ts:169`, `src/main/brain/health.ts:183-211` (the `sources/wiki/` exemptions gain `sources/azure/`), `src/main/brain/indexPage.ts` (`renderIndex`, `rebuildIndex`), `src/main/brain/activity.ts` (a commit with subject `AZURE_MESSAGE` is its own kind), `src/shared/brain.ts` (the activity entry kind), `src/main/brain/context.ts` (`contextSection`), `src/main/brain/templates.ts` (`TEMPLATES_VERSION = 17` and the skills text), `src/main/brain/pictures.ts` only if its source listing would treat `sources/azure` files as sources with pictures
- Test: the matching `*.test.ts` files

**Interfaces:**
- Consumes: `AZURE_DIR`, `AZURE_MESSAGE` (Task 6).
- Produces: `renderIndex(title, intro, pages, azure?: { name: string; overview: string; resources: number; readOn: string | null }[])`; activity entry kind `'azure'` with `lines: string[]` from `describeChanges`.

Exact text to add:
- `index.md`, after the pages, when the brain has Azure facts: a section `## Azure (read from Azure, not written by anyone)` with one line per environment: `- [<name>](sources/azure/<slug>/overview.md): <n> resources, read on <yyyy-mm-dd>`.
- Skills (the shared rules block and the `ask` skill, both agents): "For how something is deployed or configured (sign-in, ingress, identities, settings, networking), read `sources/azure/` first: start at the environment's `overview.md`, then the resource's file. These files are read from Azure by Shellie. They outrank any page in `wiki/` or `sources/wiki/` on configuration; when a page disagrees with them, say so in the answer. Cite the resource file and the read date from its environment's `overview.md`. Never edit them, and `/sync` and `/capture` skip `sources/azure/`."
- `contextSection`: when the index has the Azure section, one more sentence: "For how the system is deployed and configured, read the Azure files listed in the index."

- [ ] **Step 1: Write the failing tests**: an uncaptured file under `sources/azure/` gives no `uncaptured` finding and is not in Health's list; `renderIndex` with two environments adds the section and without them is byte-equal to today's output; an activity read over a repo with an `AZURE_MESSAGE` commit yields kind `azure`; the templates test expects version 17 and the sentence above in both agents' `ask` text; `contextSection` adds its sentence only with the Azure section present.
- [ ] **Step 2: Run** `npx vitest run src/main/brain`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run src/main/brain`. Expected: PASS.
- [ ] **Step 5: Commit** `Azure facts: index, skills v17, Health and Activity know them`.

### Task 8: Handlers, the daily read, the setup list, telemetry

**Files:**
- Modify: `src/main/brain/brainHandlers.ts` (channels, next to `brain:refresh` at 777-812 and 960), `src/main/brain/scheduler.ts`, the IPC channel list and preload/api typing it uses (`src/renderer/api.ts` and the shared channel types beside `'brain:refresh'`), `src/shared/setup.ts` + `src/main/setup/probes.ts` (an optional `az` check), `src/main/brain/brainTelemetry.ts`, `docs/telemetry.md`
- Test: `src/main/brain/brainHandlers.test.ts`, `src/main/brain/scheduler.test.ts`, `src/main/setup/probes.test.ts`

**Interfaces:**
- Consumes: `readAzure`, `azRunner`, `azAccount`, `azSubscriptions`, `azGroups`, config functions.
- Produces IPC channels:
  - `brain:azure:status (id) → AzureStatus`
  - `brain:azure:choices (id, subscriptionId | null) → { subscriptions: {id,name}[]; groups: string[] }`
  - `brain:azure:save (id, config: AzureConfig) → AzureStatus` (commits `brain/azure.json` with message `Brain: Azure environments`)
  - `brain:azure:read (id) → AzureReadResult` (one read per brain at a time; a second call returns the running one's promise)
  - `brain:azure:stop (id) → void`
  - event `brain:azure:progress` with `{ id, progress: AzureProgress | null }`
- Scheduler: new deps `azurePass: (id) => Promise<unknown>` and `azurePassRunning: (id) => boolean`. Due when the brain has at least one environment, `automatic(id)` is true, nothing runs for the brain, it is not the launch check, and the last read (ok or not) is older than 24 h, or older than 1 h when it failed (the existing `DAY_MS` / `RETRY_MS`). The last result is kept per brain in the app's own state file beside the brain's other machine-local facts, not in the brain repo.
- Setup: check id `az`, optional (never blocks "ready"), states `ok` (signed in, detail: the account), `missing`, `signed-out`; fix recipes `winget install Microsoft.AzureCLI` / `brew install azure-cli`, and `az login` as a terminal step.
- Telemetry: `brain.azure.read` with `ok`, `problem`, `environments` (count), `resources` (count), `changed` (count), `ms`, `by` (`button` | `scheduler`); `settings.brain` gains action `azure-save`. No names.

- [ ] **Step 1: Write the failing tests**: two `brain:azure:read` calls at once run one read; `brain:azure:save` rejects a config that fails `AzureConfigSchema`; the scheduler queues `azurePass` after 24 h, after 1 h on a failed read, never on the launch check, never for a shared brain this machine does not keep, never while `running(id)`; the `az` probe maps a missing binary and a signed-out account.
- [ ] **Step 2: Run** `npx vitest run src/main/brain/brainHandlers.test.ts src/main/brain/scheduler.test.ts src/main/setup`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement**, and add the events to `docs/telemetry.md`.
- [ ] **Step 4: Run** the same command, then `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `Azure facts: read now, the daily read, az in the setup list`.

### Task 9: The Azure section in the brain's settings

**Files:**
- Create: `src/renderer/screens/settings/BrainAzureSection.tsx`, its test, styles in `src/renderer/styles/brain.css`
- Modify: `src/renderer/screens/settings/BrainsSection.tsx` (mount the section per brain, after the wiki root)

**Interfaces:**
- Consumes: the five channels and the progress event (Task 8), `AzureStatus`, `environmentSlug`.

What it shows, top to bottom:
- When `az` is `missing` or `signed-out`: one sentence ("Azure CLI is not installed on this computer." / "You are not signed in to Azure.") and a button to the setup list. Nothing else.
- Otherwise: "Signed in as <account>", then one row per environment: name, subscription, resource groups, resource count, "read on <date>" or the not-refreshed reason, and Remove. "Add environment" opens an inline form: name (suggestions dev, QA, production), subscription (select from `choices`), resource groups (checkbox list from `choices`, plus a text field to type one).
- "Read now" (primary) with a progress bar and "Reading <environment>: <done> of <total>" while reading, and "Stop".
- After a read, the last result in plain words: counts per environment, "Not readable with your rights: …", "Only a general read: <types>".
- A note under the list: "Read-only. Secrets are kept by name only. Every environment is shared with the brain." and, when an environment was removed, "Its files stay in the brain until you delete the folder sources/azure/<slug>."
- `track('settings.brain', { action: 'azure-save' })` on save.

- [ ] **Step 1: Write the failing test** (React Testing Library, as the neighbouring settings tests do): signed-out shows only the sentence and the button; adding an environment calls `brain:azure:save` with the typed name and ticked groups; a progress event renders "Reading production: 31 of 48"; a result with `notRefreshed: 'forbidden'` shows "You have no access to production."
- [ ] **Step 2: Run** `npx vitest run src/renderer/screens/settings`. Expected: FAIL.
- [ ] **Step 3: Implement**, using the existing settings controls and tokens; no new colours.
- [ ] **Step 4: Run** the test, `npm run typecheck`, `npm run lint`. Expected: PASS.
- [ ] **Step 5: Look at it in the dev app** in dark and light at 960 × 600 (recipe: memory note "Theme polish"; own CDP port), with the real `az` on this machine and the `shellie-telemetry` group as "dev". Take a screenshot of the section and of a resource file opened in the brain.
- [ ] **Step 6: Commit** `Azure facts: the Azure section in a brain's settings`.

### Task 10: The change note and the real check

**Files:**
- Create: `docs/changes/2026-12-12-azure-facts-in-brain.md`

- [ ] **Step 1: Run** `npm test`, `npm run typecheck`, `npm run lint`. Expected: all pass (one existing lint warning).
- [ ] **Step 2: Run a real read** in the dev app against `shellie-telemetry`; confirm one commit, a second read that commits nothing, and that a dev-app Ask ("how is telemetry stored?") cites a file under `sources/azure/`.
- [ ] **Step 3: Write the change note**: the spec it followed, how it works, what was verified, and the known gaps as a never-run-for-real list (a container app behind Easy Auth, every deep reader whose type this subscription does not have, Windows `az.cmd`, the scheduler firing, a shared brain read by two people with different rights).
- [ ] **Step 4: Commit** `Azure facts: change note`.
- [ ] **Step 5: Hand over to the owner** with the one check only they can do: add a real project's dev environment and confirm the container app's file says `Sign-in: Easy Auth on …`.
