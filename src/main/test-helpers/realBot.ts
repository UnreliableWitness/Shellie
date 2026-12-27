import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Repo } from '../../shared/types';
import { buildAgent } from '../bots/implement/buildAgent';
import { createRunLogs } from '../bots/runLog';
import { OpenCodeReader, openCodeDbPath } from '../budget/openCode';
import { createPlatform, endMarked } from '../platform';
import { discoverSecrets } from '../secrets/discover';
import { claudeSessionExists } from '../services/claudeSessions';
import { claudeSettingsFile } from '../services/claudeTheme';
import { GitClient } from '../services/GitClient';
import { runWithInput } from '../services/prSummary';
import { createAgentLaunch } from '../tasks/agentLaunch';
import { git } from './gitRepo';
import { testTask } from './task';

/** What the tests that start real agents (`SHELLIE_REAL_BOT`) share: the builder of the app on a repository made for it. */

/** Empty: these tests are skipped. */
export const MODEL = process.env.SHELLIE_REAL_BOT ?? '';
/** The model as OpenCode and a build know it; null for Claude Code. */
export const OPENCODE = /^opencode:(.+)$/.exec(MODEL)?.[1] ?? null;
/** The models of OpenCode that cost nobody anything. */
export const FREE = ['opencode/big-pickle'];

/** A test may itself be run by an agent, whose own settings are not for the Claude Code it starts. */
export function dropAgentEnv(): void {
  for (const k of Object.keys(process.env))
    if (/^(CLAUDE|OTEL_)/.test(k) && k !== 'CLAUDE_CONFIG_DIR')
      delete process.env[k];
}

/** Takes what the agents send about themselves, and not the Shellie that may run here. `posted` counts it. */
export async function telemetryReceiver() {
  const posted = { logs: 0, metrics: 0 };
  const server = http.createServer((req, res) => {
    if (req.url === '/v1/logs') posted.logs += 1;
    if (req.url === '/v1/metrics') posted.metrics += 1;
    req.resume();
    res.end('{}');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return { posted, port, close: () => void server.close() };
}

/** Adds the task's worktree beside `repo`. */
export function addWorktree(repo: string): string {
  const worktree = path.join(path.dirname(repo), 'wt');
  git(repo, 'worktree', 'add', '-q', '-b', 'fix/1-total', worktree);
  return worktree;
}

/** The task in `worktree`, and the builder with the launch of the app. For OpenCode after `ownOpencodeHome`. */
export function realBuilder(o: {
  repo: string;
  worktree: string;
  port: number;
  terminalEnv?: Record<string, string>;
}) {
  const task = testTask({
    repoId: 'shop',
    branch: 'fix/1-total',
    worktreePath: o.worktree,
  });
  const repoEntry = { id: 'shop', name: 'shop', path: o.repo } as Repo;
  const gitClient = new GitClient();
  const platform = createPlatform();
  const reader = new OpenCodeReader(openCodeDbPath());
  const data = path.join(path.dirname(o.repo), 'data');
  const sessionExists = OPENCODE ? () => false : claudeSessionExists;
  const launch = createAgentLaunch({
    platform,
    repos: { find: () => repoEntry, list: () => [repoEntry] },
    git: gitClient,
    brainOf: () => null,
    copyOf: async () => [],
    discover: (folder) =>
      discoverSecrets(folder, { git: gitClient, userSecretsDir: () => null }),
    hasSecrets: () => false,
    sessionExists,
    opencodeSessionExists: (id) => reader.sessionExists(id),
    claudeSettings: (s) =>
      OPENCODE ? null : claudeSettingsFile(path.join(data, 'claude'), s),
    brainAgentPlugin: () => null,
    terminalEnv: () => o.terminalEnv ?? {},
    colorScheme: () => null,
    receiverPort: () => o.port,
    usageDir: path.join(data, 'usage'),
    now: Date.now,
  });
  const agent = buildAgent({
    remotes: (folder) => gitClient.remotes(folder),
    launch,
    platform,
    run: runWithInput,
    endMarked,
    sessionExists,
    ...(OPENCODE
      ? {
          opencode: {
            launch,
            platform,
            git: gitClient,
            sessionFolder: (id: string) => reader.sessionFolder(id),
          },
        }
      : {}),
    logs: createRunLogs(path.join(data, 'logs')),
  });
  return { task, launch, agent, reader };
}

/** Keeps the numbers of each step, and what it printed beside them, in the file `SHELLIE_REAL_BOT_OUT` names. */
export function realNumbers() {
  const numbers: Record<string, unknown>[] = [];
  return {
    numbers,
    add(name: string, n: Record<string, unknown>, printed: string): void {
      numbers.push({ name, ...n });
      const file = process.env.SHELLIE_REAL_BOT_OUT;
      if (!file) return;
      fs.writeFileSync(file, JSON.stringify(numbers, null, 2));
      fs.writeFileSync(`${file}.${name}.jsonl`, printed);
    },
  };
}
