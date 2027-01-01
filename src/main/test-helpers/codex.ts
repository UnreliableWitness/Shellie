import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TOOLS_TOKEN } from '../agents/closedCodex';
import type { runWithInput } from '../agents/run';
import { codexHere, type CodexHere } from '../bots/codexHere';
import { codexHome } from '../budget/codexSessions';
import { createPlatform } from '../platform';
import { probeAgent, runProbe } from '../services/agentDetector';

/** The Codex of this computer, for the tests that run real agents. */
export const realCodex = (): CodexHere =>
  codexHere({
    home: codexHome(process.env, os.homedir()),
    probe: () => probeAgent(createPlatform(), runProbe, 'codex'),
    now: Date.now,
    usedUp: async () => undefined,
  });
/** A computer without Codex. */
export const noCodex: CodexHere = {
  home: '',
  find: async () => ({ found: false, version: null, path: null }),
};

/** What the runs of a brain are given for Codex where a test is about another agent. */
export const noCodexDeps = {
  codex: noCodex,
  codexModel: () => null,
  codexCommand: () => ({ command: 'codex', args: [] }),
};

export const CODEX_SESSION = '01a2b3c4-0000-7000-8000-00000000abcd';

/** Adds one request to the session file in Codex's folder `home`, as Codex writes it: 60 new, 40 cached and 10 out. */
export function codexRequest(home: string, id: string, model: string): void {
  const file = path.join(home, 'sessions', `rollout-1-${CODEX_SESSION}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const row = (type: string, payload: object) =>
    `${JSON.stringify({ timestamp: '2026-12-31T08:00:00.000Z', type, payload })}\n`;
  if (!fs.existsSync(file))
    fs.writeFileSync(file, row('session_meta', { id: CODEX_SESSION }));
  fs.appendFileSync(
    file,
    row('token_usage_record', {
      response_id: id,
      model,
      usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 10 },
    }),
  );
}

export const codexBegin = {
  type: 'thread.started',
  thread_id: CODEX_SESSION,
};
/** The last lines of a run that went well. */
export const codexAnswer = (text: string): object[] => [
  { type: 'item.completed', item: { type: 'agent_message', text } },
  { type: 'turn.completed' },
];

/** One run of a stand-in for Codex. */
export type CodexRun = {
  args: string[];
  /** What the run was given: its folder, prompt, environment and signal. */
  o: Parameters<typeof runWithInput>[1];
  /** Calls one of Shellie's tools as Codex does, and gives the whole answer as text. */
  call: (tool: string, args: object) => Promise<string>;
  /** Prints lines. */
  say: (...lines: object[]) => void;
};

/** A stand-in for the program: `act` plays each of its runs. */
export const codexPlays = (act: (r: CodexRun) => Promise<void>) => ({
  codexCommand: (_base?: string, args: string[] = []) => ({
    command: 'codex',
    args,
  }),
  run: (async (cmd, o) => {
    const url = /url='([^']+)'/.exec(cmd.args.join(' '))?.[1];
    await act({
      args: cmd.args,
      o,
      call: async (name, args) => {
        const r = await fetch(url!, {
          method: 'POST',
          headers: { authorization: `Bearer ${o.env![TOOLS_TOKEN]}` },
          body: JSON.stringify({
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
          }),
        });
        return JSON.stringify(await r.json());
      },
      say: (...lines) => {
        for (const l of lines) o.onLine?.(JSON.stringify(l));
      },
    });
    return '';
  }) as typeof runWithInput,
});
