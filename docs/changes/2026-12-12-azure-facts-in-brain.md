# Brain: Azure facts (step 1 of the technical landscape)

Asked for: agents answering from the brain make mistakes on technicalities (not knowing that Easy Auth sits in
front of a container app on dev). The owner wants every Azure resource of a project in the brain as read, with no
AI, kept current by itself.

Spec: `docs/superpowers/specs/2026-12-12-azure-facts-in-brain-design.md`. Plan:
`docs/superpowers/plans/2026-12-12-azure-facts-in-brain.md`.

## How it works

- **Choosing.** A brain's settings (Settings › Project › Brains) have an Azure section: environments, each a name,
  a subscription and one or more resource groups, picked from what the signed-in `az` can see. Saved in the brain as
  `brain/azure.json` (commit `Brain: Azure environments`), so a shared brain's colleagues get the same choice. When
  `az` is missing or signed out the section says so; `az` is in the setup list.
- **Reading** (`src/main/brain/azure/`). Every call is `Platform.toolCommand('az', [...])`, read-only verbs only
  (`account list/show`, `group list`, `resource list/show`, `role assignment list`, `rest --method get`). Each
  resource gets `az resource show`; Container Apps, App Service and Functions, Service Bus, SQL, Storage, Key Vault
  and API Management get a deep reader with their child calls; role assignments on the resource and its group give
  the Identity line. No Resource Graph, no Entra reads.
- **Writing.** `sources/azure/<environment>/<type>-<name>.md` per resource (header, a summary table, the full
  properties cleaned) and `overview.md` (resources by type, `Read on`, what was not read, the types that only got
  the general read). Volatile fields are dropped so a file only changes when a fact changed; a resource gone from a
  group that listed fine loses its file. One commit `Brain: Azure read`, only when something changed; no `/sync`
  after it. `index.md` gets an Azure section with each environment's overview, count and read date.
- **Current.** Read now in the section; the brain scheduler reads once a day while the app is open (local brain,
  or the keeper's machine of a shared one), retried after an hour when it failed.
- **Agents.** Skills v17: for how something is deployed or configured, read `sources/azure/` first; it outranks wiki
  pages; answers cite the file and its read date. The task's Context mentions the facts when the brain has them.
  `sources/azure/` is exempt from "not captured", from `/sync`'s diff and from Share's sync count.
- **Telemetry.** `brain.azure.read` and the `azure-*` actions of `settings.brain` (`docs/telemetry.md`); no
  environment, subscription, resource group or resource name is ever sent.

## Rulings made during the build

- **App Service setting names are not read.** Azure lists them only with their values, through a POST; reads stay
  GET-only. The site's summary says `Settings: not read (Azure lists them only together with their values)`.
- **Quiet days.** A same-day read with nothing new leaves the overview alone (no commit); a later day rewrites it, so
  at most one small commit per quiet day. `Read on` is the day's first read, or the last one that changed
  something.
- **Secrets fail closed.** A key named like a secret (password, token, connection string, access/account/API keys,
  instrumentation key, ...) is written `(secret, name only)`, and so is every string and number below it except
  `name`, `identity` and reference keys (`secretRef`, `keyVaultUrl`, ...). A name/value pair with a secret name hides
  its value. A value shaped like a key or connection string is hidden wherever it is. Costs some harmless detail
  (numbers like `maxTokens`, `?code=` queries) inside secret-named places.
- **The argument guard.** On Windows `az` is `az.cmd` and cmd.exe parses `& | < > ^ %` and quotes again, and
  names come from a brain's file and from Azure itself. `safeArgs` refuses any argument with such a character, a
  flag where a value goes and a value that starts with `-`; it runs in `json()` and in `azRunner` itself. A resource
  with such a name is listed as failed. The subscription must be a GUID and each resource group must follow Azure's
  own rule, which leaves out non-ASCII letters Azure would allow (a known trade-off: such a group cannot be chosen).
  A Service Bus topic whose name the URL would change is named in the Topics line as `<name> (subscriptions not
  read)`.
- **Names stay as written.** Only `|`, `\`, `<` and line breaks are escaped in the files, so a resource name greps as
  Azure has it. File names are lowercase `[a-z0-9-]`, cut at 80 characters with a hash of the resource id.
- **Merge takes the incoming side** under `sources/azure/` (as for `sources/wiki/`): no `-local.md` copy, and an
  older read can win until the next read.
- **A weaker read never removes facts.** A part this reader may not read keeps its last value with when it was
  read; an environment that cannot be listed keeps its files and is marked not refreshed. A signed-out answer
  mid-read stops calling `az` for that read.
- **The last read result is machine-local** (on the brain record), so colleagues see the overview files, not each
  other's last result.

## Verified

- Unit tests per part: runner and verbs with recorded `az` output (fixtures from the real `shellie-telemetry` read,
  names and ids replaced), the secret rules, each deep reader against hand-written answers in Azure's documented
  shapes, file names, the "only changed files change" rule, removal, index, Activity, Health, scheduler, IPC, the
  settings section. `npm test` (591 files passed, 7 skipped), `npm run typecheck`, `npm run lint` (two old warnings
  in files this change does not touch).
- **The runner for real.** Through `azRunner(createPlatform())` (the login-shell `toolCommand` on macOS):
  `account show`, `account list` and `resource list` / `resource show` of `shellie-telemetry` in the default
  subscription answered. An earlier scratch run during the build had answered AADSTS700082 (refresh token expired);
  it did not come back, with the same `HOME`, no `AZURE_CONFIG_DIR` and the same `az` inside `zsh -l` as in a plain
  shell, so it was the sign-in's state at the time, not the wrapper.
- **The dev app for real** (fresh data folder, mock keychain, driven over CDP): a new brain on the test project,
  environment `dev` = the default subscription + `shellie-telemetry`, Read now. One `Brain: Azure read` commit with
  three files (`workspaces-shellie-logs.md`, `components-shellie-app.md`,
  `actiongroups-application-insights-smart-detection.md`) and `overview.md` with its `Read on` line; `index.md` has
  the Azure section; a second read the same day committed nothing; Health had no finding for the files; History
  says "You read Azure". The Azure section and a resource file (found through the brain's search) seen at 960 × 600
  in dark and light.
- That run found the App Insights component's `InstrumentationKey` written as read (its `ConnectionString` was
  already hidden); `instrumentationkey` is now a secret key name, and the next read rewrote the file with
  `(secret, name only)`.

## Known gaps

Never run for real:

- A container app behind Easy Auth, and every deep reader (Container Apps, App Service and Functions, Service Bus,
  SQL, Storage, Key Vault, API Management): the default subscription has none of these types, so only the general
  read and the Identity line ran against Azure. The owner's check: add a real project's dev environment and confirm
  the container app's file says `Sign-in: Easy Auth on …`.
- Windows: `az.cmd` through PowerShell's `& 'az' ...`.
- The scheduler starting the daily read in a running app (the dev-app check pressed Read now through IPC).
- A shared brain read by two people with different rights (the "weaker read" rules are unit-tested only).
- A real agent answering from the files (Ask, the task's Context, dreams, bots), and skills v17 on OpenCode. No AI
  job was run in the checks.

Functional gaps:

- The Azure files are not in the brain's Read tree. They are reachable through `index.md` and the overview links,
  and through the brain's search; a brain with no pages yet shows no way to `index.md` at all.
- History shows "read Azure" but not the plain-words lines (`dev: 3 new resources`, `sign-in turned off on …`) that
  Activity works out; they are only in the data.
- A read whose changes are only in the properties block (no summary line changed) is told as "checked Azure, nothing
  changed", though a file did change.
- A read that changes something makes two commits: `Brain: Azure read` and then `Brain: index` (the index's read
  date).
- Bots copy only `index.md` into their run, so its Azure links point at files a bot run does not have.
- A brain on skills v16 with Azure files: its `/sync` still diffs `sources/azure/` until the person takes v17.
- Needs git 2.26 or later (pathspec handling in the read's commit).
- A nested resource whose type is outside the read groups is named as part of its parent; link text with `]` renders
  a broken link; deep listings read only their first page and say "and more not listed".
