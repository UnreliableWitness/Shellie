import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  });
/** A computer without Codex. */
export const noCodex: CodexHere = {
  home: '',
  find: async () => ({ found: false, version: null, path: null }),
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
