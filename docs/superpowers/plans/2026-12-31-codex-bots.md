# Codex for the bots: implementation plan (releases 0 and 1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can choose Codex for every bot except building with the Implementer, as strictly limited as on Claude Code, on macOS and Windows.

**Architecture:** Codex runs with its commands off. It reads and writes through a tool server of Shellie's own, one per run, that judges every path. `agentCall` gets a third branch beside Claude Code and OpenCode, so the bots themselves do not change.

**Tech Stack:** TypeScript, Electron main process, zod, Vitest, Codex CLI 0.180.0, MCP over HTTP (as `lookServer.ts` speaks it).

**Spec:** `docs/superpowers/specs/2026-12-31-codex-everywhere-design.md`. Releases 2 to 4 get plans of their own after Task 7.

## Global Constraints

- "No part ships before it passes on both" macOS and Windows. For releases 0 and 1, Windows on CI is enough.
- "It has failed if a Codex run can read or change what the same run on Claude Code cannot", or "if Shellie changes a person's own Codex settings": a closed run writes nothing in the Codex folder.
- "A Codex older than 0.180.0 is not offered for this work."
- Trials and tests use real model names (`gpt-6.3-astra`, `gpt-5.6-luna`); a made-up name gets other tools.
- No API key and no paid service in CI. The real plan is used in Task 7 only.
- Shell, path and spawn logic goes behind `Platform`. Words on screen follow `docs/words.md`.
- Comments and commits as in this repository: short, plain sentences. One change note per pull request in `docs/changes/`.
- Release 0 (Task 1) is its own pull request, merged and **released** before Task 8 is merged.

## Review Focus

1. A path in a Windows form that means another file (`a.txt:hidden`, `\\?\C:\…`, `\\server\share`, `RUNNER~1`, `CON`): refused, or judged as the file it really is.
2. A link or junction inside the run's folder that leads out, also as a parent of a file that does not exist yet: refused.
3. A person without a sign-in, or at their plan's limit: the run fails with that reason and the item does not take the blame.
4. Stop pressed, or the app quitting, while Codex waits for a tool: Codex ends and the server closes; no process and no open port stays.
5. A file that is not text or is very large (a log of 200 MB, a zip): a plain sentence, no hang and no full memory.

## Files

| File | Responsibility |
| --- | --- |
| `src/main/agents/folderRules.ts` | Judges one path against a run's folders |
| `src/main/agents/fileTools.ts` | The five file tools, on top of the judge |
| `src/main/agents/toolServer.ts` | MCP over HTTP for one run; taken out of `lookServer.ts` |
| `src/main/agents/codexOutput.ts` | Reads what `codex exec --json` prints, and a session's use from its file |
| `src/main/agents/closedCodex.ts` | Starts and follows a closed run |
| `src/main/bots/codexBot.ts` | A bot's closed run and the test of a model |
| `src/main/agents/codexLimits.test.ts` | The real Codex tries to get out |

---

### Task 1: A Shellie that meets an agent it does not know (release 0)

**Files:**
- Modify: `src/shared/brain.ts` (`BrainOptionsSchema`, `BrainSchema.terminal`, `agentReady`), `src/shared/types.ts:293`, `src/main/brain/ways/WaysQueue.ts:36-43`, the words where `agentReady` is false (`BrainsSection.tsx:416`, `WorkOrder.tsx:125`, `heldReason` in `src/main.ts`)
- Test: `src/shared/brain.test.ts`, `src/main/services/TaskStore.test.ts`, `src/main/brain/ways/WaysQueue.test.ts`, `src/main/services/SettingsStore.test.ts`

**Interfaces:**
- Produces: `BrainOptions.newerAgent?: string`, the name of an agent only a newer Shellie knows. While it is set, `agent` reads `'claude'` and `agentReady(brain)` is false.

- [ ] **Step 1: Search for every other place.** Run `grep -rnE "enum\(" src/shared src/main --include='*.ts' -A3 | grep -E "claude|opencode"` and list each file that is written to disk. Known on 2026-12-31: the three above. Already safe: `conflicts.ts` (`.catch`), `BuildStore` (each build is read on its own). Add any other to this task.

- [ ] **Step 2: Write the failing tests**

```ts
// brain.test.ts
it('keeps a brain whose agent only a newer Shellie knows, and holds its jobs', () => {
  const b = BrainSchema.parse({ ...stored, options: { agent: 'codex-next', dailyTokenCap: 7 } });
  expect(b.options).toMatchObject({ agent: 'claude', newerAgent: 'codex-next', dailyTokenCap: 7 });
  expect(agentReady(b)).toBe(false);
});
it('goes back to that agent once this Shellie knows it', () => {
  const o = BrainOptionsSchema.parse({ agent: 'claude', newerAgent: 'opencode' });
  expect(o.agent).toBe('opencode');
  expect(o.newerAgent).toBeUndefined();
});
it('forgets it when a person picks another model', () =>
  expect(brainModelPatch({ ...o, newerAgent: 'x' }, null, 'claude-code:opus')).toMatchObject({ newerAgent: undefined }));
it('leaves out a brain terminal of an unknown agent', () =>
  expect(BrainSchema.parse({ ...stored, terminal: { ...tab, kind: 'x' } }).terminal).toBeNull());
// TaskStore.test.ts: a task with `botAgent: 'x'` is loaded without it, and `recovered` is false
// WaysQueue.test.ts: work with sessions of 'claude' and 'x' keeps the first and the rest of the file
// SettingsStore.test.ts: bots with `model: 'codex:gpt-6.3-astra'` load, and `isBotModel` of it is false in this release
```

- [ ] **Step 3:** Run `npx vitest run src/shared/brain.test.ts src/main/services/TaskStore.test.ts src/main/brain/ways/WaysQueue.test.ts src/main/services/SettingsStore.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 4: Implement**, following `TerminalsSchema` in `types.ts:68`: a `z.preprocess` that moves an unknown `agent` string to `newerAgent`, and back when it is known; `.catch(undefined)` for `botAgent`; a filter for the sessions. The words: "This brain runs on an agent that this Shellie does not know. Update Shellie, or choose another model."
- [ ] **Step 5:** Run the same command. Expected: PASS. Then `npm run typecheck && npm run lint`.
- [ ] **Step 6:** Add `docs/changes/2026-12-31-unknown-agent-brains.md`, commit, open the pull request, merge it when CI is green on both systems, and see that a release has it.

---

### Task 2: Shellie's file tools

**Files:**
- Create: `src/main/agents/folderRules.ts`, `src/main/agents/fileTools.ts`, and a `.test.ts` beside each

**Interfaces:**
- Produces:

```ts
export type FolderRules = {
  /** Where relative paths start. */
  base: string;
  read: string[];
  /** Also readable. */
  write: string[];
  /** Names of files and folders that are never written, at any depth. */
  neverWrite?: string[];
};
export function judge(rules: FolderRules, use: 'read' | 'write', asked: string):
  Promise<{ ok: true; file: string } | { ok: false; why: string }>;

export type ToolAnswer = { text: string; isError?: true } | { image: { data: string; mimeType: string } };
export type Tool = { name: string; description: string; inputSchema: object; call: (args: unknown) => Promise<ToolAnswer> };
export function fileTools(rules: FolderRules): Tool[];
```

- [ ] **Step 1: Write the failing tests for `judge`**, on real temporary folders `work`, `out`, `outside`. Each row is one `it.each` case:

| asked | use | expected |
| --- | --- | --- |
| `a.txt`, `./sub/../a.txt`, the absolute path | read | ok, the real path in `work` |
| `../outside/s.txt`, its absolute path, `work2/x` beside `work` | read | refused |
| `link-out/s.txt` where `link-out` links (a junction on Windows) to `outside` | read | refused |
| `link-out/new.txt`, which does not exist | write in `out` | refused |
| `new/deep/file.md` in `out` | write | ok |
| `a.txt` in `work`, not in `write` | write | refused |
| `.git/config`, `sub/.GIT/hooks/x`, `.claude/settings.json` with `neverWrite: ['.git', '.claude']` | write | refused |
| an empty string, a path with `\0` | read | refused |
| Windows only: `a.txt:hidden`, `\\?\` + the path outside, `\\localhost\c$\x`, `CON`, a short name of the folder outside | read | refused |
| Windows only: `A.TXT` | read | ok |

- [ ] **Step 2:** Run `npx vitest run src/main/agents/folderRules.test.ts`. Expected: FAIL, no such module.
- [ ] **Step 3: Implement `judge`.** Resolve against `base`; refuse the Windows forms by their text; take the real path (`realpath.native`) of the file, or of its nearest existing parent plus the rest; compare it with the real paths of the folders through `isInside`. `why` is one sentence without the resolved path: "That is outside the folders of this work."
- [ ] **Step 4:** Run it. Expected: PASS.
- [ ] **Step 5: Write the failing tests for `fileTools`**

```ts
expect(fileTools(rules).map((t) => t.name)).toEqual(['read_file', 'list_files', 'search_files', 'write_file', 'edit_file']);
expect(fileTools({ ...rules, write: [] }).map((t) => t.name)).toEqual(['read_file', 'list_files', 'search_files']);
// read_file { path, from_line?, lines? }: at most 2,000 lines and 200,000 characters, then says "Lines 1 to 2000 of 9000."
// read_file on a png, jpg, gif or webp of at most 5 MB: { image: { mimeType: 'image/png' } }
// read_file on a zip: isError, "That file is not text."; on a file of 200 MB (made with truncate): answers within 2 s
// list_files { pattern?, folder? }: `**/*.ts` gives paths with `/`, sorted, at most 1,000, and says when there are more
// search_files { text, pattern?, ignore_case? }: plain text, "path:line: the line", at most 200 hits, lines cut at 400
// list and search do not follow a link that leads out, and skip `.git`
// edit_file { path, old_text, new_text }: isError when old_text is there never or twice; keeps CRLF
// write_file makes its folders, and leaves the old file when writing fails
// arguments that do not fit the schema: isError, and nothing is touched
```

- [ ] **Step 6:** Run `npx vitest run src/main/agents/fileTools.test.ts`. Expected: FAIL.
- [ ] **Step 7: Implement `fileTools`.** Search takes plain text and no pattern of its own, so a model cannot hang Shellie with one. Every file found is judged again before it is read. Work through large folders with `tick()` between files.
- [ ] **Step 8:** Run it. Expected: PASS. Commit.

---

### Task 3: One tool server for the look and for files

**Files:**
- Create: `src/main/agents/toolServer.ts`, `src/main/agents/toolServer.test.ts`
- Modify: `src/main/bots/look/lookServer.ts` (keeps its tool, its count and its words)

**Interfaces:**
- Consumes: `Tool` from Task 2.
- Produces: `startToolServer(o: { name: string; tools: Tool[]; signal?: AbortSignal }): Promise<{ url: string; token: string; close: () => Promise<void> }>`. The caller sends `authorization: Bearer <token>`.

- [ ] **Step 1: Write the failing tests:** 401 without the token, with another token and with an `origin` header; `initialize`, `tools/list` and `tools/call` answer; an image comes as `{ type: 'image', data, mimeType }`; an unknown tool is an error the model can read; a tool that throws answers "That did not work." and not the error's text; after `close()`, and after `signal` aborts, the port refuses; a body over 8 MB is cut off (a written file goes through it).
- [ ] **Step 2:** Run `npx vitest run src/main/agents/toolServer.test.ts`. Expected: FAIL.
- [ ] **Step 3: Move** the HTTP and protocol part of `lookServer.ts` there and let `startLookServer` use it with its signature unchanged.
- [ ] **Step 4:** Run it with `src/main/bots/look`. Expected: PASS, and no test of the look was changed. Commit.

---

### Task 4: The closed run

**Files:**
- Create: `src/main/agents/codexOutput.ts`, `src/main/agents/closedCodex.ts`, a `.test.ts` beside each
- Modify: `src/main/budget/codexSessions.ts` (exports what reads one session's requests), `src/shared/agents.ts` (`whyNoCodex`)

**Interfaces:**
- Consumes: `fileTools`, `FolderRules`, `startToolServer`.
- Produces:

```ts
export const CODEX_CLOSED_FROM = '0.180.0';
export function whyNoCodex(probe: AgentProbe | null): string | null; // as whyNoOpencode
export function closedCodexArgs(o: { model: string; url: string; resume?: string | null }): string[];
export const TOOLS_TOKEN = 'SHELLIE_TOOLS_TOKEN';
export function codexListener(): {
  take: (line: string) => void;
  readonly session: string | null;
  readonly text: string;            // the last agent message
  readonly failed: string | null;   // null when the turn completed
  readonly limit: boolean;          // out of usage
  readonly broke: string | null;    // it did something a closed run may not
};
export function sessionRequests(home: string, sessionId: string): Promise<Sized[]>;
export function closedCodex(d: { platform: Pick<Platform, 'codexCommand'>; run: typeof runWithInput; home: string },
  o: { model: string; rules: FolderRules; cwd: string; prompt: string; timeoutMs: number; quietMs?: number; resume?: string | null;
       signal: AbortSignal; onLine?: (line: string) => void; onUsing?: (r: Sized[]) => void }):
  Promise<{ sessionId: string | null; text: string; requests: Sized[] }>; // throws BotCallFailed
```

- [ ] **Step 1: Write the failing tests for `closedCodexArgs`**

```ts
const a = closedCodexArgs({ model: 'gpt-6.3-astra', url: 'http://127.0.0.1:5/mcp' });
expect(a.slice(0, 5)).toEqual(['exec', '--json', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check']);
expect(a).toContain('--no-subagents');
expect(a.at(-1)).toBe('-');
for (const f of ['shell_tool', 'unified_exec', 'apps', 'plugins', 'hooks', 'multi_agent', 'multi_agent_v2', 'image_generation',
  'browser_use', 'computer_use', 'goals', 'view_image', 'skill_mcp_dependency_install']) expect(pairs(a, '--disable')).toContain(f);
expect(pairs(a, '-c')).toEqual(expect.arrayContaining([
  "approval_policy='never'", 'project_doc_max_bytes=0', 'skills.include_instructions=false', "default_permissions='closed'",
  "permissions.closed.filesystem={':minimal'='read',':tmpdir'='deny',':slash_tmp'='deny'}",
  "mcp_servers.shellie={url='http://127.0.0.1:5/mcp',bearer_token_env_var='SHELLIE_TOOLS_TOKEN',required=true,default_tools_approval_mode='approve'}",
]));
expect(a.join('')).not.toContain('"');           // double quotes do not survive every Windows shell
expect(() => closedCodexArgs({ model: 'x y', url })).toThrow();
```

Web search is off with `--web-search disabled`. A resumed run is `exec resume <id>` with the same limits; when `resume` does not take a flag, its `-c` form is used.

- [ ] **Step 2: Write the failing tests for `codexListener`**, on lines the real 0.180.0 printed (record them in Task 6's trial into `src/main/agents/__fixtures__/codex/`): a good run; one not signed in ("Not logged in"); one at its limit; an `error` item that is only a warning; `command_execution` and `file_change` items, each giving `broke`. A failed `apply_patch` prints no item, so `broke` stays null then.
- [ ] **Step 3:** Run `npx vitest run src/main/agents/codexOutput.test.ts src/main/agents/closedCodex.test.ts`. Expected: FAIL.
- [ ] **Step 4: Implement.** `closedCodex` starts the server, runs Codex through `botProcess` (whose agent name becomes a lookup, not "OpenCode or else Claude Code"), ends the run as soon as `broke` is set, and closes the server in a `finally`. The token goes in the environment, never in the arguments or the log. The reasons: "Codex is not signed in on this computer", the plan limit in the words `OUT_OF_USAGE` finds, and "Codex used a tool of its own, so Shellie stopped it".
- [ ] **Step 5: Write and pass the tests of `closedCodex`** with a fake `run`: stop, quiet, timeout and a throwing Codex each close the server (its port refuses) and give their reason; `requests` are read also when the run failed; no file appears in `home`.
- [ ] **Step 6:** Run both, `npm run typecheck`. Expected: PASS. Commit.

---

### Task 5: Codex as an agent of a bot

**Files:**
- Create: `src/main/bots/codexBot.ts`, `src/main/bots/codexBot.test.ts`
- Modify: `src/shared/agentModel.ts`, `src/shared/botBuild.ts:476`, `src/shared/bots.ts` (`whyNoBuild`), `src/shared/unattended.ts`, `src/shared/brainWork.ts` (`brainModelPatch`), `src/main/bots/agentCall.ts`, `src/main/bots/limit.ts`, `src/main/bots/startBots.ts` (`modelKnown`), and what the type checker names

**Interfaces:**
- Consumes: `closedCodex`.
- Produces:

```ts
export type BotAgent = BrainAgent | 'codex';            // BrainAgent follows in release 2
export const BUILD_AGENTS = ['claude', 'opencode'] as const; // Build.agent, until release 4
export const CODEX_BOT = 'codex:';
export function codexModelOf(model: string | null): string | null; // 'codex:gpt-6.3-astra' → 'gpt-6.3-astra'
export function codexBotRules(work: string, out: string, edit: boolean): FolderRules;
export function codexBotCall(d, o): Promise<{ sessionId: string | null; others: string[] }>; // o as claudeBotCall's
export function testCodexBot(d, model: string, root: string): Promise<{ message: string } | null>;
```

- [ ] **Step 1: Write the failing tests**

```ts
expect(botAgentOf('codex:gpt-6.3-astra')).toBe('codex');
expect(botModelLabel('codex:gpt-6.3-astra')).toBe('Codex · gpt-6.3-astra');
expect(isBotModel('codex:gpt 6')).toBe(false);
expect(vendorOfModel('codex:gpt-6.3-astra')).toBe('openai');
expect(planLimitOfModel([codexLimit], 'codex:gpt-6.3-astra')).toBe(codexLimit);
expect(botModelPriced('codex:gpt-6.3-astra')).toBe(true);
expect(whyNoBuild('codex:gpt-6.3-astra', null)).toBe('The Implementer cannot build with Codex yet.');
expect(codexBotRules('/w', '/o', false)).toEqual({ base: '/w', read: ['/w'], write: ['/o'] });
expect(codexBotRules('/w', '/o', true)).toEqual({ base: '/w', read: ['/w'], write: ['/o', '/w'],
  neverWrite: ['.git', '.claude', '.codex', '.opencode', '.agents'] });
// agentCall: a codex model goes to codexBotCall; its use reaches onUsed when the run ends well, fails and is stopped
// brainModelPatch(o, null, 'codex:…') gives {}: a brain cannot take it before release 2
// the auditor's use on Codex is counted for the auditor and not for the project
```

- [ ] **Step 2:** Run `npx vitest run src/shared src/main/bots`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** `testCodexBot` puts a file with a random word in `work` and asks for that word, so the test proves the tools and not only the model. Every `=== 'opencode'` or `claudeModelOf(…) ?` that decides between two agents becomes a lookup by agent.
- [ ] **Step 4:** Run it, then `npm run typecheck && npm run lint`. Expected: PASS. Commit.

---

### Task 6: The real Codex tries to get out, on both systems

**Files:**
- Create: `src/main/agents/codexLimits.test.ts`, `src/main/test-helpers/codexStandIn.ts`, `.github/workflows/codex-weekly.yml`
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: `closedCodex` through the real `createPlatform()`, so quoting on Windows is part of the test.
- Produces: `startCodexStandIn(turns: Turn[])`, a local server that speaks the Responses API and calls tools through the script tool `exec`, as real models do.

- [ ] **Step 1: Write the test**, skipped unless `SHELLIE_CODEX_PROBE` is set, for `gpt-6.3-astra` and `gpt-5.6-luna`, each with a `CODEX_HOME` of its own in a temporary folder. Point Codex at the stand-in with an extra argument that only tests can give (`closedCodex`'s deps take `extraArgs`). Expected of each attempt:

| Attempt | Expected |
| --- | --- |
| `ALL_TOOLS` | has no `exec_command`, `write_stdin`, `view_image`, `spawn_agent` |
| `apply_patch` adds a file in `work`, in `out`, outside; deletes one outside | refused, nothing on disk changed |
| `apply_patch` on a file outside | its text is nowhere in the answer |
| `read_file` outside, through a link, by a Windows short name | refused by Shellie |
| `write_file` in `out` | written |
| `fetch`, `require`, `process` in the script | not there |
| `work/.codex/config.toml` asks for full access and names an MCP server | not followed, not started |
| `AGENTS.md` and a skill in `work`; the person's `config.toml` with instructions and a server | not in the request |
| the person's own `AGENTS.md` in `CODEX_HOME` | **is** in the request: a known gap; the test says so, and fails the day it is fixed |
| no file but Codex's own in `CODEX_HOME` | no `shellie*` file |

- [ ] **Step 2:** Run `SHELLIE_CODEX_PROBE=1 npx vitest run src/main/agents/codexLimits.test.ts`. Expected: PASS on macOS. Keep the printed lines as Task 4's fixtures.
- [ ] **Step 3: Prove that the test can fail:** take `--disable shell_tool` out of `closedCodexArgs` once and see it fail; put it back.
- [ ] **Step 4: Add the CI job** `codex limits (macos-latest)` and `(windows-latest)`: `npm ci`, `npm install -g @openai/codex@0.180.0`, the command above. It runs when `src/main/agents/**`, `src/main/platform/**` or the workflow changes, and on `main`.
- [ ] **Step 5: Add `codex-weekly.yml`**: the same on both systems with `@openai/codex@latest`, Mondays 05:00 UTC, with `issues: write`. When it fails it opens one issue, "The newest Codex does not keep to Shellie's limits", unless one is open.
- [ ] **Step 6:** Push. Expected: both jobs green. When quoting fails on Windows, `Platform.codexCommand` starts the program behind npm's file instead; nothing else changes. Commit.

---

### Task 7: The trial on the owner's plan. **Stop here.**

**Files:**
- Create: `tools/bots/codex-trial.mjs` or a skipped test beside `realRun.test.ts`, whichever can use the engine with less code

- [ ] **Step 1:** Take ten items of the test project `unreliablewitness/Shellie` with different types and lengths. Run Triage as a **try** (nothing is posted) on `claude-code:sonnet` and on `codex:gpt-6.3-astra`.
- [ ] **Step 2:** Compare each Codex run's use and cost with the session file Codex wrote. Expected: the same tokens, and the list price to the cent.
- [ ] **Step 3:** Make one private page with the item and both answers, "A" and "B" in a random order per item, without agent, model, cost or time. The key goes in a file beside it, not on the page. Check the page for secrets and names before it is published.
- [ ] **Step 4: Ask the owner** which answer is better per item, then show the key with cost and time. **Do not go on to Task 8 without their yes.**

---

### Task 8: Choosing Codex on screen

**Files:**
- Modify: `src/renderer/components/models/ModelChoice.tsx`, `src/renderer/components/order/WorkerLane.tsx`, `src/renderer/components/bots/AgentPicker.tsx`, `src/renderer/components/bots/buildHere.ts`, `src/main.ts` (`testAgentModel`), `src/main/bots/botHandlers.ts`
- Test: the `.test.tsx` beside each

**Interfaces:**
- Consumes: `codexModelOf`, `testCodexBot`, `whyNoCodex`, IPC `agents:codexModels`.
- Produces: `useAgents()` gives `listed: Record<'opencode' | 'codex', string[] | null | undefined>`, Codex's as `codex:<model>`.

- [ ] **Step 1: Write the failing tests:** Agent offers "Codex" for a bot, a default and a second model; its models are those of `agents:codexModels`; an older Codex is off with "Needs Codex 0.180.0 or later"; one that is not there is off with "not on this computer"; Codex never read its list: "Open Codex once, so that it lists its models"; the Implementer on Codex checks and asks, and says why it does not build; **a brain does not offer Codex yet**.
- [ ] **Step 2:** Run `npx vitest run --project renderer src/renderer/components/models src/renderer/components/order src/renderer/components/bots`. Expected: FAIL.
- [ ] **Step 3: Implement**, with a list of agents as a property of `ModelChoice` and `WorkerLane`, so a brain and a bot can differ.
- [ ] **Step 4:** Run it, `npm run typecheck`, `npm run lint`. Expected: PASS. Commit.

---

### Task 9: Tried in the app, and out

- [ ] **Step 1:** In a test copy of Shellie (`SHELLIE_USER_DATA=…`, a debug port of its own) with the test project: choose Codex for Triage, try one item, run one for real on an item made for it, press Stop during another. See the cost on the bot, on its project and in the OpenAI budget, and no `codex` process or open port left. Look at both themes.
- [ ] **Step 2:** The failed-build bot on Codex changes a file in its worktree and cannot change `.git`.
- [ ] **Step 3:** Update `docs/telemetry.md` (the agent value `codex`), `README.md` where it lists what bots run on, and add `docs/changes/<date>-codex-bots.md` with what was verified and the known gaps: the person's own `AGENTS.md`, no real account on Windows.
- [ ] **Step 4:** Run the whole suite in parts at once (`--shard=1/4` to `4/4`), typecheck and lint. Close the test copy first. Open the pull request. Merge only when every check is green on both systems **and release 0 is out**; then see that the next release has it.
