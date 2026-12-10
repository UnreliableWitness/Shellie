# App telemetry

Shellie sends anonymous usage, error and performance data to Azure Application Insights (resource `shellie-app`, resource group `shellie-telemetry`) so we can see which features are used, what breaks, and what is slow.

This is separate from the AI usage capture (the OTLP receiver on 127.0.0.1:4319 that prices Claude Code and Copilot usage). App telemetry uses its own small client (`src/main/telemetry/AppInsightsClient.ts`) that posts JSON to the App Insights ingestion endpoint; it does not use OpenTelemetry.

## Turning it off

- Settings > Appearance > **Send anonymous usage and error data** (on by default). Turning it off takes effect at once: queued items are dropped and nothing more is sent.
- Environment variable `SHELLIE_TELEMETRY=0` disables it for a launch.
- Builds without the `APPINSIGHTS_CONNECTION_STRING` environment variable at build time (all local builds, `npm start`) send nothing. CI injects it from the repo variable of the same name.

## Sent with every item

| Field | Example |
| --- | --- |
| App version | `1.0.0` |
| OS and OS version | `win32`, `10.0.26100` |
| CPU architecture | `x64` |
| Electron version | `44.7.2` |
| Packaged build | `true` |
| Install id | random UUID created on first launch, stored in `<userData>/telemetry-id` |
| Session id | random UUID per launch |

## Usage events

| Name | Properties / measurements |
| --- | --- |
| Screen views (page views) | `sprint`, `project`, `brain`, `task`, `new-task`, `setup`, `finish`, `settings`, `home`, `add-repo`, `connect`, `get-started`, `agents`, `brain-new`, `secrets`, `secrets-import`, `dreams` (the Dreams screen), `dream-setup` (Let Shellie dream), `dream` (a dream result; never which repo), `week`, `cost` (the Cost page) |
| `app.started` | splash on/off; counts of repos, open tasks, connections; whether the usage receiver listens; boot step timings (see Performance) |
| `app.quit` | session length in minutes |
| `home.refreshed` | the Home page's data was rebuilt; number of connections, number that failed; duration in ms |
| `home.failed` | a connection failed in a Home rebuild; `kind` (`unauthorized`, `unreachable`, `token`: the stored token could not be decrypted (since 2026-11-25, #380; before, it was `unreachable`), `timeout`, `step`) |
| `home.clicked` | a click on Home, or on the Cost page for `stats-period`, `budget-month` and `budget-settings`; `band` (`task`, `up-next`, `team-review`, `my-pr`, `stats-period`, `budget-month`, `budget-settings`, `needs-shellie`, `needs-task`, `needs-review`, `needs-dream`, `needs-brain`, `needs-news` (a row's button in Needs you, by its kind), `place-sprint`, `place-week`, `place-dreams`, `place-bots`, `place-brain`, `place-project`, `place-secrets`, `place-settings`, `place-get-started` (a row of Home's Places list; never a name), `place-cost` (Open Cost), `place-week` also for Open Week) |
| `project.open` | the Project page was opened, or (since 2026-11-26) another project was made the active one without opening its page; `from` (`switcher`: a project picked in the switcher, `home`: Home's chips and its Places list, `palette`: the command palette, `key`: the Next project key; `nav` and `crumb` until 2026-11-23, when the nav item and the header went) |
| `week.copy` | Week's timesheet hours were copied |
| `week.export` | Week's timesheet was exported as CSV |
| `cost.report` | the Cost page's report was read; `groupBy` (`customer`, `project`, `workItem`, `task`) |
| `cost.period` | a period was picked on the Cost page; `period` (`week`, `month`, `lastMonth`, `sprint`, `dates`) |
| `cost.export` | the report was exported as CSV; `kind` (`summary`, `requests`) |
| `project.fact` | a fact in the Project page's head was clicked; `fact` (`sprint`, `tasks`, `cost`, `brains`, `dreams`) |
| `project.graph` | a click in the Project page's repositories graph; `target` (`node`: a repository, opening its settings, `edge`: a line, listing the tasks it stands for) |
| `brain.screen.action` | a button or drop on a Brain page; `action` (`refresh`, `lint`, `digest`, `ask`, `drop` (files dropped or chosen: on the Add view's composer, or waiting for their type and note on a task's Brain tab), `add` (on a task's Brain tab the waiting files sent in; on the Add view the composer's Add, with `text` (boolean), `files` (count), `note` (boolean), `ownNotes` (count), `model` (`haiku`, `sonnet`, `opus`, or `opencode` for any OpenCode model) and `overridden` (Capture with differed from the brain's model)), `paste-markdown` (rich text pasted into the composer turned into Markdown), `paste-plain` (Paste as plain text after that), `editor-view` (Write, Split or Preview chosen), `discard` (a composer draft discarded), `settle-open` (the Settle view opened, with `from`: `add`, `health`, `read`), `settle` (a conflict settled, with `kind` (`contradiction`, `scope-change`), `choice` (`a`, `b`, `both`, `neither`, `accept`, `keep`, `write`), `suggested` (the agent's suggestion was chosen), `why` and `answered` (booleans)), `park` (a conflict parked to ask someone), `copy-question`, `answer` (someone's answer added), `skip`, `recheck` (lint asked to describe an older finding in full); never the question, claims, why, answers or who was asked, `paste`, `tidy` (a tidy started by hand in Health: Tidy now, Update skills and tidy, Try again), `tidy-take-back` (Take back in Health or History), `tidy-retry` (Try again on what Shellie left as it is), `resume`, `retry`, `stop-job` (Stop on a job's row), `continue`, `capture` (a source captured from Waiting to capture (Capture all counts once) or from an uncaptured finding on Health), `verify` (Mark verified on a wiki page), `remove-source`, `scrub` (a value redacted across the brain; never the value), `lessons-option` (the Finish option ticked), `open-page` (a page or source opened from a card, a search hit, a chip, a link or a dot in the graph; with `origin`: `sky` when opened on the Explore view), `search` (a search of 2+ characters ran; never the text), `back` (back or forward), `continue-reading` (Continue reading on a book's front page), `reads-open` (the list of long reads opened), `read-open` (a long read or a letter opened, with `kind`: `read`, `letter`), `read-write` (a long read asked for, with `target`: `chapter`, `topic`; never the chapter or the topic), `read-update` (Update on a long read that is out of date), `read-answer` (Show the answer on a long read's question), `read-mark` (Mark as read), `view-read`, `view-ask`, `view-add`, `view-explore`, `view-history` (the Read, Ask, Add, Explore or History view chosen), `sync` (Sync in Run now), `help` (a `?` in Run now or Waiting to capture opened (hover, focus or click)), `option` (an option switched in What runs by itself), `terminal` (Open terminal, or from a task its brain terminal), `close-terminal`, `reevaluate` (Re-evaluate on a source's Pictures panel or on a Health picture finding), `accept-drop` (Fine, I know on a picture that never reached the agent), and from a task: `tab`, `capture-option`, and on its Brain tab `ask-typed`, `ask-suggested`, `ask-follow-up` (a question asked there: typed, one of the three suggestions, a follow-up), `ask-stop`, `ask-new` (New question), `ask-earlier` (an earlier thread opened), `ask-note` (an answer put into Add as a note, not sent), `ask-send` (an answer handed to the task's agent tab, with `ok` and, when not, `reason`: `none`, `busy`, `typing`), `ask-copy`, `terminal-from-tab` (the brain terminal opened from the tab's foot); never the question or the answer); never names, paths or content |
| `budget.alert` | a budget alert fired (main); `vendor` (`claude`, `copilot`), `kind` (`at80`, `forecastOver`, `at100`) |
| `costServer.connected`, `costServer.disconnected` | Settings › Cost server saved or forgot a connection; none (never the address, email or key) |
| `costServer.connectFailed` | Settings › Cost server's test of a connection failed; `kind` (`network`, `auth`, `server`, `rejected`) |
| `costServer.sendFailed` | sending ledger records (or the hourly hello) to the cost server failed; `kind` (as above), `status` (HTTP status, 0 without one) |
| `reader.connect` | Settings › Phone tried to connect to a reader server; `ok`; when it failed, `kind` (`network`, `invite`, `auth`, `busy`, `server`, `rejected`). Never the address, the invitation code or anything of the account |
| `reader.disconnect` | Settings › Phone forgot its connection; `removed` (whether the account on the server was removed too) |
| `reader.push` | a push to the phone reading site that sent or removed something (`ok: true`; measurements `sent`, `removed` (items), `brains` (brains that go to the phone)), or one that failed (`ok: false`; `kind`: as `reader.connect`, or `full`, `conflict`, `local` when a brain's files could not be read; `sent`, `removed` up to then; once per kind until a push works again). Never a title, path, item id or address. The requests themselves are not recorded as dependencies |
| `reading.nudge` | a reading nudge was shown; `kind` (`task`: "Before you start" on a task's setup page or Brain tab, `changed`: the notice that something you read changed, `work`: the notice that a long read for your work was written). Never a title, topic, path, work item id or brain name |
| `reading.listed` | main built the reading list (`reading:get`); no properties; measurements `ms` (the whole list), `workItemsMs` (the work items it matches long reads to), `coldBrains` (brains whose files had to be read, not kept) and `coldMs` (their read times added up). Never a brain name, path or title |
| `reading.open` | a long read or a letter was opened from a nudge or the reading list; `from` (`home`: no longer sent since Needs you (2026-11-29), `notice`, `task`: "Before you start", `list`: the brain's Long reads page), `why` (`work`, `changed`, `next`, `foundations`, `later`), `kind` (`read`, `letter`). Never a title, topic, path, work item id or brain name |
| `ledger.records` | the cost ledger's record counts, at most once per local day; `claudeCode`, `opencode`, `copilotCli` (by tool), `task`, `repo`, `brain`, `dream`, `bot`, `none` (by attribution); counts only, no amounts or names |
| `onboarding.shown` | the Get started page opened; none |
| `onboarding.dismissed` | Skip for now on Get started, or Dismiss on its Home band; `repos`, `connections` (counts) |
| `onboarding.step` | a step of first-run setup was left; `step` (`agents`, `connect`, `repository`, `brain`), `outcome` (`continued`, `skipped`, `back`) |
| `update.ready` | an update finished downloading (Windows); sent again when a newer one downloads while the first waits (#126); none |
| `update.restart`, `update.later` | the choice on the update notice; none |
| `update.move`, `update.moveLater` | the choice on the Move to Applications card (macOS build outside /Applications); none |
| `update.checkFailed` | the first failed update check of a launch (Windows, #126; later failures are only logged); none, not the error text |
| `whatsNew.shown` | Home's Needs you got a version's notes to show after an update (#126); `releases` (count covered), `fetched` (whether GitHub's release notes loaded) |
| `whatsNew.dismissed`, `whatsNew.opened` | × on the What's new row in Needs you, or Show on it; none |
| `task.created` | has a work item; copy files, start Claude, open shell, open Copilot, open OpenCode (booleans); number of setup commands |
| `task.finished` | remove worktree, delete branch, close terminals, has a work item (booleans); task age in hours, number of workspaces finished, pull requests asked for and workspaces dropped |
| `task.discarded` | a ready task was thrown away with Discard task (#124); `blank` (no commits since the base and nothing uncommitted in any workspace); measurements `commitsLost` (commits on the removed branches that no remote has), `workspaces` (worktrees removed), `deferred` (folders left to the background retry) and `ageHours`. Never names or paths |
| `cleanup.deferred` | Finish (or Discard task) could not remove a worktree folder yet and left it to the background retry (#115); the error code only (`EPERM`, `EBUSY`, another fs code, `in-use`, `branch-in-use` (a worktree still has the branch checked out, #379), `git` or `other`), no path |
| `cleanup.done` | a background retry removed a leftover folder (and its branch); the code it first failed with (same values as `cleanup.deferred`, including `branch-in-use`); attempts in all and minutes since Finish |
| `cleanup.gaveUp` | a leftover folder still could not be removed a day after Finish, so the user got one notice (retries go on); the last error code (same values as `cleanup.deferred`, including `branch-in-use`); attempts so far. Also sent, with `reason`, when the retries stop for a branch (#400): `reason: other-worktree` (another worktree that is there has it checked out) or `reason: attempts` (`branch-in-use` 10 times); the code is then `branch-in-use` |
| `workitem.startUpdated` | setup moved the work item to In Progress (`moved`), assigned it (`assigned`), or the update failed (`failed`) |
| `pr.created` | Finish created a draft pull request, or Create pull request on a dream created or linked one; none |
| `pr.linked` | Finish linked an existing active pull request instead of creating one; none |
| `pr.summary` | Finish got a PR's "what changed and why" (#111, from the session since 2026-11-14); `ok`; `source`: `tab` (the task's own agent tab wrote it) or `headless` (a background run); `agent`: `claude` or `opencode`; `reason` for a headless one, why the tab was not used (`no-tab`, `busy`, `stale`: not used in the last hour, `typing`: unsent text in its prompt, `no-reply`, `exited`, `timeout`); `failure` when it failed (`no-base`: the branch's start is unknown, `no-agent`: neither Claude Code nor OpenCode is installed, `timeout`, `empty`, `failed`); measurements `ms` and, when written, `chars`. Never the text, the prompt, the session or the diff |
| `pr.failed` | Finish stopped because the push or pull request failed; `kind` (`git`, or the Azure DevOps error kind: `unauthorized`, `not-found`, `unreachable`, `http`); for Azure DevOps errors also `status` (the HTTP status) and `code` (the `TF…` number in its message), when there is one |
| `setup.finished` | ok; retry; kind of the failed step (`fetch`, `worktree`, `copy`, `task-file`, `command`, `terminals`); duration; step count |
| `setup.retried`, `setup.cancelled` | none |
| `task.reopened` | where the branch came from (`folder`: worktree kept, `branch`, `origin`, `commit`, `base`) |
| `task.reopenCancelled` | none |
| `migration.miac` | first start after the rename from MIAC copied its data folder, or gave up after the third failed attempt; `result` (`ok`, `failed`); `tokens` (`migrated`, `partial`, `refused`, `none`; `none` when the copy gave up); `copied` (number of top-level entries), `ms` |
| `workspace.joined` | a worktree of another repo joined a task; `source` (`log`: found in a Claude session log, `branch`: found by the task branch, `manual`: added by hand) |
| `workspace.removed` | a joined worktree was removed from its task; none |
| `agents.detected` | the agent CLI check ran; `claude`, `copilot`, `opencode` (true when found; never versions or paths) |
| `terminal.opened` | kind (`claude`, `copilot`, `opencode`, `shell`, `run`); opened by setup or by hand |
| `terminal.closed` | kind |
| `terminal.restarted` | kind; after an app relaunch or not (a Claude Code restart resumes its session); `withoutProjectConfig` when OpenCode was started again without the repo's config (#109) |
| `terminal.failed` | an agent tab (`claude`, `copilot`, `opencode`) whose exit needed explaining (#109); `kind`; `reason` (`missing-cli`: the program is not installed or not on PATH, `invalid-config`: OpenCode refused its configuration, `crashed`: a non-zero exit within 30 s of the start, `spawn-failed`: the pty could not start it); `exitCode` (`none` for a spawn failure); measurement `runMs`. Never the terminal output or the config file's name |
| `terminal.exitedEarly` | any other tab (`shell`, `run`) that exited non-zero within 30 s of its start; `kind`, `exitCode`; measurement `runMs` |
| `terminalHost.started` | Shellie started the terminal host (the detached process the terminals run in, so they outlive a restart or update); none |
| `terminalHost.reattached` | at launch, the terminals that kept running while Shellie was away were picked up again; `terminals` (count picked up), `exitedMeanwhile` (how many of them ended while Shellie was away) |
| `terminalHost.connectFailed` | the terminal host could not be reached; `reason`: `noRuntime` (the bundled Node binary is missing or could not be copied to user data), `spawnFailed` (it could not be started), `timeout` (a started host did not answer, or the launch gave up picking up the running terminals), `refused` (picking them up failed with an error) |
| `usage.opened` | via the tab or the task strip |
| `time.booked` | Finish booked time; `closest`: the measure the booked time is closest to (`measured`, `realistic`, `wallClock`), or `custom` when it is more than 5 minutes from all of them |
| `docs.opened` | view (`rendered`, `source`); from (`list`, `link`, `terminal`); the file opened automatically with the tab is not tracked |
| `docs.sessionView` | mode chosen in the Docs file list (`session`: the task's session docs, `all`: every doc in the worktree) |
| `docs.sentTo` | kind of the target terminal (`claude`, `copilot`, `shell`, `run`) |
| `terminal.linkOpened` | type of the clicked terminal link (`md`, `html`, `file`, `url`) |
| `editor.opened` | `editor` (`vscode`, `visualstudio`); `at` (`folder`, or `file` when opened at a line from Changes, Docs or a terminal link) |
| `review.opened` | scope (`all`, `uncommitted`, `commits`); number of files; number of repos |
| `review.fileViewed` | none |
| `review.commentsSent` | number of comments sent |
| `review.commentResolved` | `outdated`: whether the comment was outdated when resolved |
| `review.repoFiltered` | `via`: how the Changes tab was narrowed to one repo or back to all (`chip`, `key`, `breadcrumb`, `commit`, `comment`) |
| `review.repoCollapsed` | `how`: a repo group folded by hand (`manual`) or by itself once every file was viewed (`auto`) |
| `review.fileDiscarded` | `scope`: the Changes scope the file's changes were discarded or the new file deleted in (`all`, `uncommitted`) |
| `pulse.refreshed` | `tasks`: how many tasks have a pulse after the refresh, `errors`: a count of failed checks; measurement `durationMs` |
| `nav.chipClicked` | `kind`: which mark on a task row in the list was clicked: `waits` (the amber dot, opens the PR) or `merged` (the green check, opens Finish); never names |
| `usage.exportCsv` | none |
| `focus.toggled`, `nav.toggled` | on / collapsed |
| `palette.open` | none: the command palette was opened |
| `palette.run` | `command`: the id of the command run from the palette (a fixed string such as `goto.sprint` or `task.changes`, or one ending in an index such as `tasks.open.2`); never a title, so no task, project, repo, brain or file name |
| `settings.changed` | names of the changed settings (not their values) |
| `settings.repoOverride` | `key`: which per-repo setting was overridden (`base`, `branch`, `copy`, `copyAgentConfig`, `setup`, `run`, `apm`, `reviewCollapse`), `reset`: true when it was removed; never the value |
| `settings.copyEntries` | measurements: count per `copy:` entry state (`present`, `missing`, `holdsSecrets`, `notIgnored`, `outside`) and `suggestions`; no names or paths |
| `settings.scope` | the Settings scope tab chosen (`user`, `project` or `repo`), by the tab or the other scope's results link |
| `settings.search` | a Settings search, sent once the box has been still for 1 s; measurement `results`: matching settings in the current scope. Never the query |
| `settings.brain` | `action`: `create`, `update`, `delete`, `update-skills`, `open-folder`, `archive` or `restore`; for an `update` of the brain's agent or OpenCode model, `field` (`agent` or `opencodeModel`, the name only, never the value); never names, paths or wikis |
| `workItems.search` | picker scope (`sprint` or `mine`); whether search text was typed (not the text) |
| `secrets.discovered` | Shellie looked for a repo's secrets (the import page opened); measurements only: `values` found, `secretLike`, `unassigned` (no environment from the file or profile name), `skipped` (names that cannot be environment variables), and the number of values per source kind (`dotenv`, `appsettings`, `launchSettings`, `userSecrets`, `vscode`, `compose`, `localSettings`, `secretsFolder`, `other`). Never a name, value, path or source |
| `secrets.imported` | an import saved values; `environments`: the environments it saved values for, from the fixed four (`development`, `test`, `uat`, `production`, comma-separated); `rewriteWorktreeCopies`; measurements `values`, `worktreesRewritten`, `filesChanged` (main-checkout files the import took the keys out of) |
| `secrets.environmentSwitched` | a running task switched environment; `from`, `to` (the fixed four); `confirmed` (the UAT or Production confirm was given) |
| `secrets.productionExpired` | a task's Production bound passed and it went back to Development (also when the bound passed during setup); none. Finish ending Production is not counted |
| `secrets.leakDetected` | a stored value showed up; `where` (`agent`: in an agent tab's output, once per name per tab; a `shellie run`'s output is masked for the agent and not counted; `diff`: in the Changes of a task, once per task and environment per launch; `push`: Finish refused to push a branch that adds one); `environment`: the gravest environment among the values found (the fixed four); for `agent`, `paused` (a Production value paused the tab) |
| `secrets.runStarted` | an agent's `shellie run` started its tab (after the approve on UAT and Production); `kind` (`run`, `setup`; `test` until #319); `environment` (the fixed four). Never the command's name, line or arguments |
| `secrets.worktreesCleaned` | Clean worktrees ran; `from` (`secrets`: the Secrets page, `task`: the task bar); measurement `count` (tasks cleaned) |
| `repo.added`, `repo.removed`, `repo.connectionLinked`, `connection.saved`, `connection.removed` | counts or linked/unlinked only; `repo.added` also has `wroteConfig` (true when Shellie wrote `.shellie.yml`) |
| `connection.probeFailed` | the Connect page's Test failed: `status`, the HTTP status Azure DevOps answered with (0 when it could not be reached); never the URL, organization or token |
| `repo.inspected` | a folder was inspected for adding: `remote` (`azure-devops`, `github`, `other` or `none`), `lockfile` (`npm`, `pnpm`, `yarn` or `none`), and `linked`, `dotnet`, `devScript`, `apm`, `existingConfig`, `secrets` (whether discovery found a secret-like value) (booleans); never paths, URLs, names or values |
| `brain.created` | a brain was created or an existing brain folder adopted; `wiki` (whether a wiki mirror was chosen), `agent` (`claude` or `opencode`). Never the brain's name, path or project |
| `brain.source.added` | a file or pasted text was added to a brain; `type` (`sow`, `deck`, `doc`, `transcript`, `note`, `task`, `wiki-page`), `format` (`pdf`, `docx`, `pptx`, `xlsx`, `vtt`, `drawio`, `xml`, `md`, `txt`, `other`, or `text` for pasted text), `sizeKb` (`<10`, `10-100`, `100-1000`, `>1000`), `outcome` (`ok`, `unsupported`, `duplicate`, `needs-ocr`, `secret` (refused: it looked like it held a credential), `error`), `images` (pictures stored beside the source: `0`, `1-10`, `>10`), `noted` (whether the person wrote a note about it). Never the file name, the note or the content |
| `brain.job` | a brain's headless skill run finished; `kind` (`capture`, `sync`, `lint`, `tidy` (small findings fixed by an agent, by itself or from Health), `digest`, `retract`, `lessons`, `pictures` (a source's uninterpreted pictures described or marked, automatic after a capture or refresh, from Re-evaluate, or the one-time pass over earlier sources), `settle` (a conflict settled from the Settle view), `write` (a long read written or brought up to date, asked for or by itself)), `outcome` (`ok`, `failed`), `ms` (duration) |
| `brain.refresh` | a brain's wiki mirror was refreshed (the button or the daily refresh); `outcome` (`ok`, `failed`), `pages` (`0`, `1-10`, `11-100`, `>100`), `ms` (duration). Never a page name or URL |
| `brain.deleted` | a brain was removed; `folder` (whether its folder was deleted too) |
| `brain.share` | Share on a brain; `home` (`customer`: the customer's Azure DevOps, `company`: the brain home, `repo`: a repo of the person's own on any git host), `outcome` (`shared`, `secrets` (refused: a file looked like it held a credential), `syncing` (a sync was queued first; Share again after), `needsToken` (nothing on the machine opened the repo; a token was asked for), `failed`). Never the brain's name, the repo name, organization or URL |
| `brain.join` | Join on a shared brain; `via` (`link`: a `shellie://join` link or a pasted repo address, `card`: the "Your team has a brain" card), `outcome` (`joined`, `noConnection` (the customer project is not added in Shellie), `denied` (no access to the repo), `failed`). Never the link, brain, project or organization |
| `brain.githubSignIn` | Shellie's own sign-in to GitHub (the code typed on a GitHub page) ended; `outcome` (`done`, `expired` (the code ran out), `denied` (declined on GitHub), `cancelled`, `failed`). Never the account, the code or the token |
| `brain.joinProblem` | a join preview of a GitHub repo found what stops the signed-in account; `problem` (`noAccess`, `invited` (an invitation waits), `readOnly`, `sso`, `appRestricted`, `failed`). Never the account, the repo or its owner |
| `brain.sync` | a shared brain's pull or push that did something, at most once per pull or push (a pull with nothing new and a push with nothing to send send none); `outcome` (`pushed`, `merged` (colleagues' changes merged in), `held` (a push held for a possible secret), `unreachable`, `unauthorized` (the server refused the sign-in)), `replays` (jobs queued again because a colleague changed the same thing). Never names, paths, URLs or commits |
| `dream.enabled` | a project's dreaming was switched on (Switch on dreaming, or confirming it again); `limit` (`tokens`, `eur`, `none`), `repos` (how many repos dream). Never the project, the model, a repo or a folder |
| `dream.switched_off` | a project's dreaming went from on to off; `by` (`owner`: Switch off, `wrong-model`: a call was answered by another model than the chosen one, `narrowed`: a change that left no limit or no repo to dream about, or a removed repo, a repo linked to another project or a removed project that left none; `test-failed`: a re-test of the dreaming model that failed otherwise; a re-test that another model answered is `wrong-model`). Never the models |
| `dream.test` | the setup's Test of the dreaming model ended; `ok` (whether only that model answered). Never the model or the message |
| `dream.run` | a dream ended; `outcome` (`proposed`, `nothing`, `interrupted` (Stop, suspend or quit), `limit` (the day's limit reached), `wrong-model`, `failed`), `ms` (duration), `proposals` (left for review), `droppedByCheck` (ideas the dream's own check removed), `mode` (`both`, `brain-only`, `repo-only`: what the dream may change), `withCode` (how many of its tasks had merged code to read). Never the model, repo, branch, files or any text of the dream |
| `dream.result` | a dream result was closed; `kept`, `dropped` (proposals), `outcome` (`pr`: Create pull request, `pushed`: Push branch where no pull request can be made, `task`: Change with an agent, `discarded`: Discard dream, or Change with an agent with every proposal dropped, `brain`: the dream closed with only its brain part acted on), `brainProposals` (how many proposals were for the brain), `brainKept` (how many of those were not dropped). Never titles, files, the branch or the pull request |
| `dream.adjust` | an ask for a change to a proposal on a dream's page ended; `outcome` (`changed`: the proposal's files changed, `answered`: only an answer, `failed`, `stopped`). Never the ask, the answer, the proposal, a file or the model |
| `dream.to_brain` | Add to the brain on a dream's page ended; `added`, `skipped` (proposals that no longer applied), `conflicts` (conflicts raised among the added), `outcome` (`added`, `busy`: the brain was in use, `gone`: the brain is archived or missing, `secret`: the dream note held a secret, `failed`). Counts and the outcome only, never a page, a title, the note or the brain |
| `app.health` | every 10 minutes from the end of boot, and on quit; measurements only: `mainRssMb`, `mainHeapMb` (main process), `appMemoryMb` (all processes), `rendererMemoryMb`, `rendererHeapMb` (the renderer's JS heap, read once a minute; left out until it has answered), `gpuMemoryMb`, `cpuPercent` (all processes), `processes`, `loopDelayP50Ms`, `loopDelayP99Ms`, `loopDelayMaxMs` (main's event loop delay since the last report), `terminals` (open terminals), `uptimeMin` |
| `window.unresponsive` | the main window stopped answering (a hung renderer, or a main process too busy to answer it); sent at once, in case the app is then killed; measurements `rendererMemoryMb` (renderer processes, at that moment), `terminals` (open terminals), `rendererHeapMb` (the renderer's last known JS heap, when known), and what led up to it over the last 30 seconds: `windowResizes30s` (times the window changed size), `scaleChanges30s` (times it moved to a screen with other scaling), `terminalOutputKb30s` (output of all terminals, in KB; a size, never the text) |
| `window.responsive` | it answered again; measurement `ms`: how long it hung, and the same as `window.unresponsive` |
| `renderer.longTasks` | the renderer's main thread was busy for 50 ms or more (clicks and typing waited), summed every 10 minutes and when the page hides, sent only when there were any; measurements `count`, `totalMs`, `maxMs`, `over200` (tasks of 200 ms or more) |

## Errors

- Uncaught exceptions in the main process (monitored only: Electron's own handling is unchanged) and unhandled promise rejections.
- Renderer `window.onerror` and `unhandledrejection`. Chromium's harmless "ResizeObserver loop …" notice is filtered out and not reported.
- A failed boot (the splash or the "Shellie could not start" dialog).
- Every IPC call that fails (error type, message, stack and the channel name such as `tasks:create`; never the arguments). A `TokenUnavailableError` for a stored token that could not be decrypted also carries `reason`: the decrypt error's type and message (at most 200 characters; never the token or its ciphertext). Such a token is not decrypted again until it is saved again, so the same error is reported once per connection and launch, not once per call (since 2026-11-25, #380).
- An unexpected setup failure.
- A terminal whose program could not be spawned (`source: terminal`, the tab's kind; the message is scrubbed like every other).
- Every warning or error notice shown in the app (`notice` event: level and message); the same notice again while it is still up is counted on screen and not sent again.
- `process.gone`: a renderer or child process (GPU, utility) that crashed or was killed, with the reason and exit code.
- Every error or warning main logs (`console.error`, `console.warn`): the failures it recovers from, such as a ledger or budget pass that failed, a file it could not save, a scheduled brain refresh that failed. `source: log`, `level` (`error`, `warn`; a warning has severity Warning), `log`: the logged text (a tag such as `[ledger] pass failed`, scrubbed like every message). An Error among the logged values is the exception (its type, message and stack); without one the type is `LoggedError` and the text is the message. Each message is sent at most 3 times and 200 messages at most per launch; an error the app already reported (an IPC failure, a failed boot) is not sent again.

## Performance

- `app.started` measurements: settings load, telemetry init, task/connection load, usage store load, IPC setup, usage receiver start, picking up the terminals that kept running (`reattachMs`), boot to window ready (`readyMs`, also sent as metric `app.startup.readyMs`) and process start to window shown (`visibleMs`, includes the splash's minimum). Since 2026-12-08 the main window loads while the boot steps run, so `windowMs` (the window's creation to its first paint) overlaps them, and there are five more: `entryMs` (process start to the main bundle evaluated), `appReadyMs` (process start to Electron's `ready`), `splashMs` (boot start to the splash painted; absent when it is off or never painted), `loadMs` (the main window's creation to its page loaded) and `gateMs` (boot start to the page's calls being answered).
- Metric `setup.step.<kind>` per setup step in ms (`setup.step.worktree` is worktree creation), with the step status.
- Metrics `setup.copy.files` and `setup.copy.bytes`: how many files and bytes a finished copy step copied from its `copy` entries (agent config files not counted).
- `setup.finished` duration.
- Azure DevOps requests as dependencies: method and API route with ids and project names replaced (`GET _apis/wit/workitems/{id}`), host (`dev.azure.com` or `visualstudio.com`), duration, status code, success.
- Cost server requests as dependencies: method and path (`POST /api/v1/records`, never the query), target `cost-server` (never the server's address), duration, status code, success.
- GitHub release notes requests (What's new) as dependencies, target `api.github.com`.
- Timing summaries, every 10 minutes and on quit, as aggregated metrics (one item per operation and outcome, holding the count, sum, min and max of its samples; in Logs, `customMetrics` columns `valueCount`, `valueSum`, `valueMin`, `valueMax`). Properties `op` and `outcome` (`ok`, `failed`, `timeout`, and for `git.ms` `expected`):
  - `ipc.ms`: every call from the renderer to main, `op` the channel (`tasks:create`, `review:diff`, ...).
  - `git.ms`: every git command Shellie runs, `op` the subcommand and, for `worktree`, `stash`, `remote`, `submodule`, `lfs` and `notes`, its action (`status`, `worktree add`); never arguments, paths or refs. `branch --show-current` is `branch show-current` (since 2026-11-24; before, it was counted in `branch` with `branch -D`), and it is `ok` when the folder it asks about is gone. `worktree remove` is one sample per removal, however many times it retried a folder Windows still held (before 2026-11-24, one per try: up to eight failures for one held folder). Since 2026-12-02 a sample that did not succeed also has `errorClass` (`branch-in-use`, `not-found`, `ebusy`, `timeout`, `other`), from git's stderr or the fs code, never a path or name; `branch` (`branch -D`) refused as `not-found` or `branch-in-use` is outcome `expected`, not `failed`. The status poll's `branch show-current` is `ok` for a folder that is gone, as above, and `branch -D` is no longer run for a branch that is already gone.
  - `usage.receive.ms`: every post to the usage receiver from Claude Code (and the attention and `shellie run` routes), `op` the route (`/v1/logs`, `/v1/metrics`, `/v1/attention`, `/v1/run`, `other`); a refused post is `failed` with the status in `op` (`/v1/logs 400`): AI usage that was not priced.

## Never sent

Work item titles or ids, repo names or paths, branch names, task names, Azure DevOps organization or project names, user names or e-mail addresses, PATs, terminal content, file contents, AI usage records, secret names, values or sources (only counts, source kinds and the four environment names), `shellie run` command names or arguments.

Before anything is sent, main scrubs every message, stack trace and string property: the home folder and any other user folder become `~`, the names and paths of your repos, tasks, branches, work item titles, connection organizations, projects and users become `<redacted>`, URLs become `<url>` and e-mail addresses `<email>`. Messages are capped at 1000 characters, properties at 200.

## Delivery

Items are queued in memory (at most 500; the count of dropped items is reported as metric `telemetry.dropped`) and posted in batches of up to 100 to `<IngestionEndpoint>/v2/track` 15 seconds after the first queued item, when a batch is full, and on quit (the quit waits at most 2 seconds). A failed send is dropped, never retried and never shown to the user.
