# Brain jobs say why they failed; the relate pass on Haiku

Date: 2026-12-21. Branch `UnreliableWitness/relate-pass-fails`. The owner's decisions of 2026-12-21, after every brain job (relate, write, ontology, tidy) failed for days on the owner's Windows computer because Claude Code was not signed in there. The Project view said "The pass did not finish. Run it again." Running it again could never help.

## What it is for

1. "Work out how these repositories relate" runs on Haiku, fixed, on Claude Code. On OpenCode the brain's own OpenCode model stays.
2. One plain reason for every failed brain job, with a fix where there is one.
3. Found while looking: a Claude Code relate pass with several repositories could not start on Windows at all, its command line was too long.

## What a person sees

- A failed brain job says why in one sentence, never the raw error:
  - "Claude Code is not signed in on this computer." / "OpenCode is not signed in to its model provider on this computer." with "Sign in on This computer".
  - "Claude Code is not installed on this computer." with "Install on This computer".
  - "Claude Code has reached its usage limit. Try again later." (OpenCode: "The model OpenCode runs on has reached its usage limit. Try again later.")
  - A model that is not offered. A relate pass on Claude Code: "Claude Code on this computer does not offer Haiku, which this pass runs on." with no fix (its model is fixed, so no setting helps). Another Claude Code job: "The model this job runs on is not offered by Claude Code on this computer. Pick another in the brain's settings." with "Open the brain’s settings". OpenCode: "OpenCode on this computer could not use the model this job runs on: it may not be signed in to that model's provider, or it may not offer the model." with "Sign in on This computer" and "Open the brain’s settings".
  - "The agent did not answer in time."
  - Anything else: "The agent stopped before it answered." and, outside Activity, "The details are in Activity." A job that failed before its agent ran says "The job could not start.", one whose answer Shellie did not keep "Shellie did not keep what the agent wrote.", one failed after it ended (it clashed with a colleague's change too often) "The job did not finish."
- Where: Activity's job rows (the raw error under Details), the Project view's line under "Work out how these repositories relate", Health's tidy line ("The last tidy did not finish." and the reason), the long reads list ("The last try failed." and the reason, with Show in Activity), a long read's out-of-date line, a source's wait reason (with "The details are in Activity." for `other`), and a failed settle on the Settle view. The long reads list and a long read's page have the fix buttons too. The fix opens This computer; its Back and Continue both go back to where the person came from.
- A failed settle is shown where it ran as on any other screen. A colleague's Shellie, reading the shared `brain/conflicts.json`, says where it ran: "Claude Code was not signed in on the computer that ran it.", with no fix.
- The relate pass's own refusals (the answer could not be read, the brain or a folder changed, a secret) are shown as before.
- Before a job: when the setup check's last report says the brain's agent is not installed or signed out, one quiet line with the same sentence and fix shows under the relate button, in Run now, and beside Tidy now. The job can still be asked for: the report can be stale.
- Activity names the model a relate pass ran on ("· Haiku"). The Project view names no model for jobs, so its line says nothing new.

## How it works

- `src/main/brain/jobReason.ts` is the one classifier. `brainJobReason(e)` reads the error the runner caught: its message, and in an `ExitError`'s output only the program's own lines (Claude Code's error result lines with their `api_error_status`, OpenCode's `error` events). What the agent wrote as it worked is never read, so a page about logins is no sign-in problem. Order: not installed (a spawn that failed with `ENOENT`, exit 127, the shell's "not recognized", or Shellie's own "Claude Code (claude) / OpenCode (opencode) was not found"; a file that is gone during the run is not a missing program), timed out, model not offered, not signed in, out of usage, other. Matching is loose and case-blind. Out of usage is only a usage, session, weekly or 5-hour limit, a rate limit or a 429. A context limit ("Context limit reached") and a credit balance that is too low are `other`: waiting does not help them, and no real Claude Code wording for the credit balance is recorded in the repository to give it its own sentence.
- The runner (`src/main/brain/jobs.ts`) sets `BrainJob.reason` on every failed job: the classifier for a failure in the agent's run (`failedIn: 'agent'`), `other` for one before or after it and for `fail()`. The raw `error` stays as it was, for Activity.
- A Claude Code run that is not signed in exits 1 with nothing on stderr, so the runner's message was "exited with code 1". Now the result line's error is the raw error (`claudeFailure`). `opencodeFailure` keeps the output on the error, so a later "Model not found" event counts.
- `BrainJob.modelFixed` says the job's rights fixed its model; the words use it and `job.model` for a model that is not offered.
- A settle that failed keeps `failure` in its record in `brain/conflicts.json`: the reason, the agent, where it failed and the install that ran it, never a sentence. `error` holds "The settle did not finish." for an older Shellie. `listConflicts` marks a failure another install ran as `elsewhere`, and the Settle view words it. An old record with a sentence in `error` still shows that sentence.
- The window turns a reason into words with `jobReasonWords` (`src/shared/brainJobReason.ts`) and never matches sentences. `JobFailure` and `AgentSetupLine` (`src/renderer/components/brain/JobFailure.tsx`) render the sentence and the fix. The fix opens This computer (the agent's line there has its Sign in or Install) or the brain's project settings.
- An ontology batch that failed for a reason other than `other` no longer marks its pages "could not tag" (`failedOnItsPages`): signed out was not caught before.
- Haiku: a job's rights (`JobRights`) can name `claudeModel`. The relate hook's rights name `haiku`, so a pass resumed after the daily budget or asked again from Activity runs on Haiku too. The runner sets `job.model` to it on Claude Code only.
- The command line: `relateClaudeFlags` now gives only `--add-dir` per folder. The secret-file rules (18 per path form per folder) are `permissions.deny` in `relateClaudeSettings`, which the runner writes to `settings.json` in a new `shellie-job-*` folder in the temporary folder, passes with `--settings` and removes after the run, failed or not. Folders of that name older than a day (from a run Shellie was killed during) are removed before the next such run starts. Before: 296 arguments and about 16,000 characters for 4 repositories, 24,000 for 6, past the 8,191 a `.cmd` shim passes on Windows. A test compares the rule set with a list written out from what the flags made for one Windows folder; 20 repositories now give a command line under 2,000 characters.
- Telemetry: `brain.job` has `reason` on a failed job (the kind only). `brain.screen.action` has `job-reason-fix`. `docs/telemetry.md` is in step.

## The real wording

- Claude Code 2.1.352, run with an empty `CLAUDE_CONFIG_DIR` and no key or token in the environment: exit code 1, nothing on stderr, the result line `{"type":"result","subtype":"success","is_error":true,"result":"Not logged in · Please run /login","terminal_reason":"api_error",…}`; the assistant line before it carries `"error":"authentication_failed"`.
- OpenCode 1.19.3, `opencode run --format json -m anthropic/nope-model`: exit code 1, an error event "Unexpected server error. Check server logs for details." and, when it gets out before the process ends, a second one "Model not found: anthropic/nope-model.". With no credentials at all OpenCode printed only the first; its log said `ProviderModelNotFoundError: Model not found`. So an OpenCode that is not signed in to a provider looks like a model not offered, which is the sentence it then shows.
- Out of usage: Claude Code's "Claude AI usage limit reached|<time>" and `api_error_status: 429` (from `tools/agents/claude.mjs` and the ontology tests); OpenCode prints nothing and does not exit (`docs/changes/2026-12-05-bots-first-real-run.md`, "Free usage limit reached" only in its log).
- Windows PowerShell 5.1, which Shellie starts, says "is not recognized as the name of a cmdlet" and ends with `CommandNotFoundException`, which `programMissing` already matched. PowerShell 7's "as a name" is matched too now.

## What was verified

- Unit tests with the real wording: `jobReason.test.ts`, the runner (`jobs.test.ts`: reasons, the model from the rights, the settings file present during the run and gone after, also after a failure), the relate pass (`relate.test.ts`: Haiku, the rule set before and after, 20 repositories), settle, ontology, telemetry, and the window (Activity, Project view, Health, long reads, wait reasons).
- `npm run typecheck`, `npm run lint`, the full `npm test`, and again with `init.defaultbranch` set to `master`.
- Not run in the app, and not on Windows.

## Known gaps

- OpenCode out of usage: a brain job still waits for its time limit (10 minutes, 20 for a long read) and then says "The agent did not answer in time." The bots end a quiet run after four minutes; brain jobs do not yet.
- OpenCode with no credentials at all often prints only "Unexpected server error", which reads as `other`: its real cause is only in OpenCode's log.
- The line before a job is not on the long reads list's Write, the Add view's composer or the Ontology view: they do not know the brain's agent without more wiring.
- The fix opens the This computer page; it does not start the sign-in there by itself.
- Not seen in a real run: Claude Code honouring the `--settings` deny rules of a relate pass (a folder with a `.env`, watching for the refusal), on macOS or Windows. The bots saw `--settings` allow rules honoured (2.1.337); deny rules come from the same flag. `--add-dir` stays on the command line (one per folder).
- Not seen for real: Claude Code refusing Haiku (a managed `availableModels`, or Bedrock or Vertex without a Haiku mapping), and its usage-limit wordings other than the recorded "Claude AI usage limit reached".
