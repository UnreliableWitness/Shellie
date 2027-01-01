import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from '../../shared/types';
import { CodexSessionReader } from '../budget/codexSessions';
import { attributionContext } from '../ledger/attribute';
import { LedgerService } from '../ledger/LedgerService';
import { LedgerStore } from '../ledger/LedgerStore';
import { codexAnswer, codexPlays, noCodexDeps } from '../test-helpers/codex';
import { cleanupTempRepos, makeRepo } from '../test-helpers/gitRepo';
import { BrainAsks } from './ask';
import { ledgerToday } from './health';
import { BrainJobRunner } from './jobs';

const MODEL = 'gpt-6.3-astra';
const connections = [
  { id: 'c1', organizationUrl: 'https://dev.azure.com/acme', project: 'Shop' },
] as Connection[];

let root: string;
let home: string;
let real: string;
let store: LedgerStore;
let started: number;

/** Codex, that keeps each run's session with the real path of where it stands. */
const codex = () =>
  codexPlays(async (r) => {
    started += 1;
    const id = `01a2b3c4-0000-7000-8000-${String(started).padStart(12, '0')}`;
    const row = (type: string, payload: object) =>
      `${JSON.stringify({ timestamp: new Date().toISOString(), type, payload })}\n`;
    const cwd = fs.realpathSync.native(r.o.cwd);
    fs.mkdirSync(path.join(home, 'sessions'), { recursive: true });
    fs.writeFileSync(
      path.join(home, 'sessions', `rollout-1-${id}.jsonl`),
      row('session_meta', { id, cwd, model_provider: 'openai' }) +
        row('turn_context', { cwd, model: MODEL }) +
        row('token_usage_record', {
          response_id: `r${started}`,
          model: MODEL,
          usage: {
            input_tokens: 100,
            cached_input_tokens: 40,
            output_tokens: 10,
          },
        }),
    );
    r.say({ type: 'thread.started', thread_id: id }, ...codexAnswer('Done.'));
  });

/** A ledger over Codex's folder, for a brain that is reached by `given`. */
const ledgerOf = (given: string) =>
  new LedgerService({
    store,
    claude: {
      read: async (cursors) => ({ records: [], cursors, found: false }),
    },
    openCode: { read: (cursor) => ({ records: [], cursor, found: false }) },
    codex: new CodexSessionReader(home),
    usageRecords: () => [],
    context: () =>
      attributionContext([], [], connections, () => [], [
        {
          id: 'b1',
          organization: 'https://dev.azure.com/acme',
          project: 'Shop',
          path: given,
        },
      ]),
    isBillable: () => true,
    developer: () => null,
    version: '1',
    toUsage: () => undefined,
    changed: () => undefined,
    telemetry: () => undefined,
  });

beforeEach(() => {
  root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-codexcost-')),
  );
  home = path.join(root, 'home');
  real = makeRepo('brain');
  fs.mkdirSync(path.join(real, 'brain'));
  fs.writeFileSync(path.join(real, 'brain/state.json'), '{"schemaVersion":1}');
  store = new LedgerStore(path.join(root, 'ledger'));
  started = 0;
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 });
  cleanupTempRepos();
});

describe('what a brain uses on Codex', () => {
  it.each(['its own folder', 'a link'])(
    'is on that brain once, and holds its jobs at the limit of the day, by %s',
    async (by) => {
      const dir = by === 'a link' ? path.join(root, 'linked brain') : real;
      if (dir !== real)
        fs.symlinkSync(
          real,
          dir,
          process.platform === 'win32' ? 'junction' : 'dir',
        );
      const ledger = ledgerOf(dir);
      const play = codex();
      const used = () => ledgerToday(store.values(), 'b1').tokens;
      const deps = {
        platform: {
          claudeCommand: () => ({ command: '', args: [] }),
          opencodeCommand: () => ({ command: '', args: [] }),
          codexCommand: play.codexCommand,
        },
        run: play.run,
        codex: {
          ...noCodexDeps.codex,
          home,
          find: async () => ({ found: true, version: '0.180.0', path: '/x' }),
        },
        env: () => ({}),
        usedToday: used,
        cap: () => 130,
        brainDir: () => dir,
        model: () => 'sonnet' as const,
        agent: () => 'codex' as const,
        opencodeModel: () => null,
        codexModel: () => MODEL,
        ready: () => true,
      };
      const runner = new BrainJobRunner({
        ...deps,
        onChange: () => undefined,
        commit: async () => undefined,
        beforeJob: async () => undefined,
      });
      const job = async () => {
        const { id } = runner.enqueue('b1', 'lint');
        await vi.waitFor(() => expect(runner.running('b1')).toBe(false), {
          timeout: 10_000,
        });
        return runner.jobs('b1').find((j) => j.id === id)!.status;
      };
      expect(await job()).toBe('done');
      const answer = await new BrainAsks({
        ...deps,
        now: () => Date.now(),
        heldReason: () => '',
        costOf: () => null,
        snapshot: async () => 'same',
        given: async () => '',
      }).ask('t1', 'b1', 'Why?', null);
      expect(answer).toMatchObject({ ok: true });

      await ledger.pass();
      await ledger.pass();
      const records = [...store.values()];
      expect(records.map((r) => r.id).sort()).toEqual(['cx:r1', 'cx:r2']);
      for (const r of records)
        expect(r).toMatchObject({
          attribution: { level: 'brain', brainId: 'b1' },
          billable: false,
        });
      // Without the cached text, which is 80 of the 220.
      expect(used()).toBe(140);
      expect(await job()).toBe('paused');
      expect(started).toBe(2);
      runner.stop();
    },
  );
});
