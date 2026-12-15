# Azure facts in the brain (step 1 of the technical landscape)

Date: 2026-12-12. Status: design, waiting for the owner's approval.

## Intent and why

The brain knows what a project should do (wiki, dropped files, dreams) but not how the deployed system is set up. Agents answering from it make mistakes on technicalities, for example not knowing that Easy Auth sits in front of a container app on dev. The owner wants high detail in the brain about every resource involved, as the truth to reason over: what is built, what is wrong, what is in scope.

In the owner's projects most resources are created by a command-line deploy program run from Azure DevOps pipelines (some Bicep/ARM too). That program cannot be read off like a declaration, so the facts come from Azure itself.

This is step 1 of four. Later steps, each with its own design:

2. The repositories, read functionally (owner agreed the order 2026-12-12): Shellie lists the code's entry points without AI (routes, endpoints, handlers, jobs, tables, switches, roles, tests), an agent writes "as built" pages citing file and line at a commit, updated per merge, kept apart from the feature pages that say what was intended. "Defined in" (which code defines each Azure resource, and where the two disagree) is one part of it.
3. A Sources view of the brain: every channel into it with status, progress and its settings (mock: https://claude.ai/artifact/4kz2SY2MMtaRfw5E8nKpuq, not yet approved).
4. The map, drawn from these facts (the system map removed in PR #507 is redone on this base).
5. Feature pages linked to resources.

For step 2 (owner, 2026-12-12): the repositories to read are mostly the ones linked to the project, but projects also build on "base solutions" that are not linked to the project and are needed for deeper insight. Step 2's design has to say how a brain gets those.

The owner's rule (2026-12-12): more complete data in the brain comes first. A business analyst bot that uses the brain and the implementation was an example of what the data makes possible; it is not planned here.

## Goals

- For every environment of a project, the brain holds one file per Azure resource with its real configuration, read from Azure with no AI.
- The facts stay current by themselves and say when they were read.
- Every agent that answers from the brain (Ask, the task's Context, dreams, bots) finds and uses these facts for technical questions.
- A change in Azure shows up as a readable change in the brain's history.

## Non-goals

- The map, "defined in", feature-to-resource links, the business analyst bot (steps 2 to 4).
- Writing anything to Azure. Read-only, always.
- Other clouds, on-premises systems.
- Secret values, Key Vault secret names or values, logs, metrics, cost data.
- Reading the repositories. Step 1 gives no agent repository access.

## Anti-goals

- A secret lands in a brain, above all a shared one.
- A file states something that was not read from Azure. Step 1 infers nothing.
- Old facts read as current: an environment whose read failed must say so.
- A read that changes every file each day, so real changes drown in noise.

## Constraints

- Brains are git repositories of markdown; shared brains sync through a remote. `sources/` is never edited by skills or people; `sources/wiki/` is already Shellie's refreshed copy of the Azure DevOps wiki (`src/main/brain/mirror.ts`). The Azure read follows that model.
- Shellie does not use `az` anywhere today. Spawning it goes through the `Platform` interface (on Windows `az` is `az.cmd`).
- The reader's Azure rights decide what can be read. The owner has Reader on all environments. Some facts are not open to Reader (App Service application settings need a list action); those are reported as "not readable with your rights", never guessed.
- A shared brain's automatic work runs on the keeper's machine only (`automatic` in the brain scheduler).
- Skills text changes mean a new skills version (v17) through the existing update offer.
- New telemetry events go in `docs/telemetry.md`; resource, subscription and resource-group names are never sent.

## Approaches

Three ways to get the facts were considered.

- **A. Read Azure itself (chosen by the owner, 2026-12-12).** Exact, catches portal changes, no AI cost. Needs Reader rights per environment; the owner can read all of them.
- **B. An agent reads the deploy program, Bicep and pipelines.** No Azure access needed and it knows where things are defined, but the facts are inferred, which is the kind of mistake this work is meant to remove. Kept for step 2 as a second layer, not as the source.
- **C. The deploy program reports what it ensured.** Exact without Azure rights, but every project must change its tool and it misses defaults and portal changes. Dropped.

## Design

### Choosing what to read

A brain gets an Azure section in its settings. The person adds environments; each has a name (free text, suggestions dev, QA, production), a subscription and one or more resource groups, picked from lists Shellie reads through `az` (the person can also type a name). Saved in the brain as `brain/azure.json`, so colleagues of a shared brain get the same choice. (Claude's call: in the brain rather than in the machine's settings, because the files it produces are shared too.)

When `az` is missing or not signed in, the section says so in plain words with the way to fix it, and `az` joins the setup list (`src/main/setup/`).

### Reading

For each environment, with the signed-in `az`, read-only:

1. List every resource in the chosen resource groups.
2. **Generic read:** get each resource's full properties. Every resource gets a file, whatever its type.
3. **Deep read** for types where the important facts live in child resources or separate calls. First set (Claude's call; the builder confirms calls and versions against real Azure):
   - Container Apps: sign-in (`authConfigs`, this is where Easy Auth lives), ingress, containers and images, environment variable names, scale rules, the environment they run in.
   - App Service and Functions: sign-in (`authsettingsV2`), site config, setting names when readable.
   - Service Bus: queues, topics, subscriptions.
   - SQL: databases, firewall rules.
   - Storage: containers, queues, public access.
   - Key Vault: access model and network rules only.
   - API Management: APIs and backends.
4. **Identity and access:** managed identities and the role assignments on each resource, so "who may call what" is a read fact.

After a read Shellie lists the resource types that only got the generic read, so the next deep readers are chosen from what the projects really use.

A resource whose read fails keeps its previous file and is named in the result. An environment that could not be read at all keeps its files and is marked as not refreshed.

### What is written

`sources/azure/<environment>/<type>-<name>.md`, one per resource, written by Shellie:

- A header: resource id, type, environment, resource group, location, tags.
- A readable summary from the deep reader (sign-in, ingress, identity, settings, talks to), in the shape shown to the owner:

  ```
  ca-orders-api · Container App · dev · rg-orders-dev
  Sign-in     Easy Auth on, Entra ID, unauthenticated requests → 401
  Ingress     external, port 8080, HTTPS only
  Identity    system-assigned; reads kv-orders-dev, pulls from acrorders
  Settings    ORDERS_DB, SERVICEBUS__NS
  ```

- The full properties below it, as read, for the detail no summary covers.

`sources/azure/<environment>/overview.md` lists the environment's resources by type, when it was read and by whom (the person's display name is not written; "read on 2026-12-12" only), and what could not be read.

Rules that keep the history meaningful:

- The read time lives only in the overview. A resource file changes only when a fact changed.
- Fields that change without anyone changing anything (timestamps, etags, provisioning state, latest revision names) are left out. The builder keeps the list.
- A resource that is gone has its file removed; git history keeps it.
- One commit per read, `Brain: Azure read`, and only when something changed.

### Secrets

- Values Azure marks as secret (Container Apps secrets, Key Vault references) are never read into a file; the name and the fact that it is a secret are.
- Plain setting values are kept, because hostnames, queue names and feature switches are the technical detail the owner asked for, but each value first goes through the brain's secret scan (`findSecrets`); a hit, or anything shaped like a connection string or key, is written as the name only. (Owner agreed 2026-12-12; the alternative was names only, everywhere.)
- The brain's existing scrub covers these files like any other source.
- The "full properties" block follows the same rules as the summary: it is the read with secret-marked values and scan hits replaced by the name only, never the literal response.
- Every environment, production included, is written to the same brain and shared with it as read (owner, 2026-12-12: "same brain for everything"). No per-environment "keep on this computer" switch and no masking of IP addresses, tenant, subscription or principal ids.

### Keeping it current

- "Read now" in the Azure section.
- By itself once a day while the app is open, from the brain scheduler, only when `az` is signed in and nothing else runs for the brain; on a shared brain only on the keeper's machine. A failed read is retried after an hour, like the wiki mirror.
- After a read, Activity shows what changed in plain words ("dev: sign-in turned off on ca-orders-api; 1 new resource").

### How agents use it

- `index.md` (rebuilt by Shellie) gains an Azure section: each environment with its overview file, resource count and read date.
- Skills v17: for how something is deployed or configured, read `sources/azure/` first; it outranks wiki pages on configuration, and a wiki page that disagrees with it is a finding. Answers cite the resource file and its read date. The `ask` skill's "sources only for a quote" rule gets this exception.
- The task's Context section mentions the Azure facts when the brain has them, so a task's agent knows to look.

No new screen in step 1 beyond the settings section: the files are browsed in the brain's existing source views. The map (step 3) is the screen.

## Claude's calls after the builder check

- **No AI run after a read.** A changed Azure read does not queue `/sync` (unlike the wiki mirror), and `sources/azure/` is exempt from `/sync`'s diff, Health's "not captured" list and the check, so there is no daily agent cost and no wiki pages restating the facts. Agents read the files directly.
- **A weaker read never removes or downgrades facts.** On a shared brain anyone may press "Read now" with their own `az` account. A resource file is removed only when the listing of its resource group succeeded and the resource is not in it. A fact that this reader may not read keeps its last read value, with a line saying when it was last read; it is never replaced by "not readable". An environment the reader cannot list is left untouched and marked as not refreshed.
- **How far the summary derives.** Only what Azure states. Role assignments: those on the resource and those inherited from its resource group, each with its scope; subscription-level ones are left out. A target outside the chosen resource groups is shown by its name from the resource id. Principal ids are resolved to names only when they are managed identities among the resources read; no directory (Entra) reads. "Identity … reads, pulls from" comes from role assignments and explicit references (a Key Vault reference, a registry on a container). The "Talks to" line of the example is dropped from step 1: deriving it from setting values is inference and belongs to step 2.
- **"Outranks wiki pages"** covers both the brain's own `wiki/` pages and the `sources/wiki/` mirror. In step 1 a disagreement is said in the answer (skills text only); feeding it to Settle is later work.

## Verification

- Unit tests with recorded `az` output for each deep reader, the secret rules, the "only changed files change" rule and removal.
- A real read of the `shellie-telemetry` resource group for the plumbing.
- Before calling it done: the owner runs it once on a real project with a container app behind Easy Auth and checks the dev file says so. (Lesson from the removed map: a stand-in proves the plumbing only.)
- Windows: `az.cmd` spawn checked on a Windows machine or stated as not run.

## Left to the builder

- Exact `az` calls and API versions; whether to use `az rest`, `az resource` or Resource Graph (the last needs an extension, so prefer not).
- The list of volatile fields.
- File naming for long or clashing resource names.
- Size caps per file and per environment.
- Wording of the settings section and the Activity lines.
