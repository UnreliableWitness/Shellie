import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { testCodexModel } from './codexTest';
import { ExitError } from '../agents/run';

const root = mkdtempSync(path.join(os.tmpdir(), 'shellie-codex-'));
afterEach(() => rmSync(root, { recursive: true, force: true }));

const lines = (...e: object[]) => e.map((x) => JSON.stringify(x)).join('\n');
const OK = lines(
  { type: 'thread.started', thread_id: 'x' },
  {
    type: 'item.completed',
    item: { type: 'error', message: 'A warning', severity: 'warning' },
  },
  { type: 'item.completed', item: { type: 'agent_message', text: 'ok' } },
  { type: 'turn.completed', usage: {} },
);
// As Codex 0.180 printed it for a model it does not have.
const REFUSED = lines(
  { type: 'turn.started' },
  { type: 'error', message: 'The model is not supported.' },
  { type: 'turn.failed', error: { message: 'The model is not supported.' } },
);

const ask = (run: () => Promise<string>, seen: string[][] = []) =>
  testCodexModel(
    {
      platform: {
        codexCommand: (_base, args = []) => {
          seen.push(args);
          return { command: 'codex', args };
        },
      },
      run,
    },
    'gpt-6',
    path.join(root, 'test'),
  );

it('asks one question that keeps no session and changes nothing', async () => {
  const seen: string[][] = [];
  expect(await ask(async () => OK, seen)).toBeNull();
  expect(seen[0]).toEqual(
    expect.arrayContaining(['--ephemeral', 'read-only', '-m', 'gpt-6']),
  );
});

it('says why a model did not answer, whatever the exit code', async () => {
  const why = { message: 'The model is not supported.' };
  expect(await ask(async () => REFUSED)).toEqual(why);
  expect(
    await ask(async () => {
      throw new ExitError('exited with code 1', 1, REFUSED);
    }),
  ).toEqual(why);
});

it('has words for silence, a missing program and a test that takes too long', async () => {
  expect(await ask(async () => 'a login banner')).toEqual({
    message: 'gpt-6 did not answer',
  });
  expect(
    await ask(async () => {
      throw new ExitError('not found', 127, '');
    }),
  ).toEqual({ message: 'Codex was not found' });
  expect(
    await ask(async () => {
      throw Object.assign(new Error('spawn codex'), { code: 'ENOENT' });
    }),
  ).toEqual({ message: 'Codex was not found' });
  expect(
    await ask(async () => {
      throw new Error('timed out after 120 s');
    }),
  ).toEqual({ message: 'The test timed out' });
});
