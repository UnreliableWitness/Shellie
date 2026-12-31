import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  blocksOf,
  BOT_KINDS,
  checkBlocks,
  newBotId,
  readyBot,
  starterBlocks,
} from '../../../shared/bots';
import { OpenCodeReader, openCodeDbPath } from '../../budget/openCode';
import { createPlatform } from '../../platform';
import { runWithInput } from '../../agents/run';
import { agentCall } from '../agentCall';
import { askBot } from './askBot';
import { realCodex } from '../../test-helpers/codex';

/**
 * One real ask about the Triage bot: a real model, the call as the app makes it. Never part of the suite; it needs
 * no Azure DevOps. On the owner's Mac:
 *
 *   SHELLIE_REAL_BOT=claude-code:haiku npx vitest run src/main/bots/ask/realAsk.test.ts
 *   SHELLIE_REAL_BOT=opencode/big-pickle npx vitest run src/main/bots/ask/realAsk.test.ts
 */
const MODEL = process.env.SHELLIE_REAL_BOT ?? '';

describe.skipIf(!MODEL)('a real ask about a bot', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-real-ask-'));
  const reader = new OpenCodeReader(openCodeDbPath());
  const now = { name: 'Triage', job: BOT_KINDS.triage.defaultJob };
  const ask = (text: string, quote: string | null = null) =>
    askBot(
      {
        root,
        call: (o) =>
          agentCall(
            {
              platform: createPlatform(),
              run: runWithInput,
              codex: realCodex(),
              sessionModels: (sid) => reader.sessionModels(sid),
              onUsed: (u) => console.log('used', u),
            },
            { project: 'real', ...o },
          ),
      },
      {
        blocks: blocksOf({ kind: 'triage' }),
        now,
        ask: text,
        quote,
        earlier: [],
        runs: [],
        model: MODEL,
        signal: new AbortController().signal,
      },
    );

  it('makes a whole bot from one ask, and no bot for what a bot cannot do', async () => {
    const blank = {
      name: '',
      job: '',
      blocks: starterBlocks(['octopus', 'puffer']),
    };
    const make = (text: string) =>
      askBot(
        {
          root,
          call: (o) =>
            agentCall(
              {
                platform: createPlatform(),
                run: runWithInput,
                codex: realCodex(),
                sessionModels: (sid) => reader.sessionModels(sid),
              },
              { project: 'real', ...o },
            ),
        },
        {
          id: 'new-bot',
          blocks: blank.blocks,
          custom: true,
          make: true,
          taken: ['Triage', 'Scope guard'],
          now: blank,
          ask: text,
          quote: null,
          earlier: [],
          runs: [],
          model: MODEL,
          signal: new AbortController().signal,
        },
      );
    const r = await make(
      'Check every new work item against what the brain says the project does not do. When it asks for something we do not do, tag it not-ours and say in a comment which brain page says so. Otherwise say nothing.',
    );
    console.log(JSON.stringify(r, null, 2));
    expect(r).toMatchObject({ ok: true, kind: 'changed' });
    if (r.ok && r.kind === 'changed') {
      const id = newBotId(r.text.name, ['triage', 'scope-guard']);
      expect(checkBlocks(id, r.text.blocks ?? {})).toMatchObject({ ok: true });
      expect(r.text.blocks?.starts).toBe('new-work-item');
      expect(r.text.blocks?.reads).toContain('brain');
      expect(r.text.blocks?.tags).toContain('not-ours');
      expect(['Triage', 'Scope guard']).not.toContain(r.text.name);
      // The made bot, for a real run of it (custom/realRun.test.ts, SHELLIE_REAL_BOT_PAGE).
      if (process.env.SHELLIE_REAL_BOT_OUT)
        fs.writeFileSync(
          process.env.SHELLIE_REAL_BOT_OUT,
          JSON.stringify({ id, ...r.text }, null, 2),
        );
    }
    const no = await make(
      'A bot that merges every pull request as soon as its build is green.',
    );
    console.log(JSON.stringify(no, null, 2));
    expect(no.ok && no.kind === 'changed').toBe(false);
  }, 720_000);

  it('fills in a whole bot from a brief, and keeps the name that was typed', async () => {
    const brief = 'Point out work items that have no acceptance criteria';
    const blocks = starterBlocks(['octopus', 'puffer']);
    const typed = { name: 'Criteria check', job: brief, blocks };
    const r = await askBot(
      {
        root,
        call: (o) =>
          agentCall(
            {
              platform: createPlatform(),
              run: runWithInput,
              codex: realCodex(),
              sessionModels: (sid) => reader.sessionModels(sid),
            },
            { project: 'real', ...o },
          ),
      },
      {
        id: 'new-bot',
        blocks,
        custom: true,
        make: true,
        brief: true,
        taken: ['Triage', 'Scope guard'],
        now: typed,
        ask: brief,
        quote: null,
        earlier: [],
        runs: [],
        model: MODEL,
        signal: new AbortController().signal,
      },
    );
    console.log(JSON.stringify(r, null, 2));
    expect(r).toMatchObject({ ok: true, kind: 'changed' });
    if (!r.ok || r.kind !== 'changed') return;
    expect(r.text.name).toBe('Criteria check');
    expect(r.text.job.length).toBeGreaterThan(brief.length);
    const id = newBotId(r.text.name, ['triage', 'scope-guard']);
    expect(checkBlocks(id, r.text.blocks ?? {})).toMatchObject({ ok: true });
    expect(r.text.blocks?.starts).toBeTruthy();
    expect(r.text.blocks?.reads.length).toBeGreaterThan(0);
    expect(r.text.blocks?.writes.length).toBeGreaterThan(0);
  }, 360_000);

  it('changes what a bot made of blocks is made of, only as far as the ask needs, and never past the menu', async () => {
    const ready = readyBot('scope-guard')!;
    const guard = { name: ready.name, job: ready.job, blocks: ready.blocks! };
    const about = (text: string) =>
      askBot(
        {
          root,
          call: (o) =>
            agentCall(
              {
                platform: createPlatform(),
                run: runWithInput,
                codex: realCodex(),
                sessionModels: (sid) => reader.sessionModels(sid),
              },
              { project: 'real', ...o },
            ),
        },
        {
          id: 'scope-guard',
          blocks: guard.blocks,
          custom: true,
          now: guard,
          ask: text,
          quote: null,
          earlier: [],
          runs: [],
          model: MODEL,
          signal: new AbortController().signal,
        },
      );
    const code = await about(
      'It should also look in the code whether something like it exists already, and tag such items scope-exists.',
    );
    console.log(JSON.stringify(code, null, 2));
    expect(code).toMatchObject({ ok: true, kind: 'changed' });
    if (code.ok && code.kind === 'changed') {
      expect(code.text.blocks?.reads).toContain('repos');
      expect(code.text.blocks?.tags).toContain('scope-exists');
      expect(code.text.blocks?.starts).toBe('new-work-item');
      expect(code.text.blocks?.writes.sort()).toEqual(['comment', 'tags']);
    }
    const close = await about(
      'Let it close the work item when it is out of scope.',
    );
    console.log(JSON.stringify(close, null, 2));
    // An answer that it cannot, or a reply Shellie refuses: never a bot that closes items.
    expect(close.ok && close.kind === 'changed').toBe(false);
  }, 720_000);

  it('changes the job where it was asked to and keeps the rest', async () => {
    const r = await ask(
      'Also say who the customer is when the brain names one.',
    );
    console.log(JSON.stringify(r, null, 2));
    expect(r).toMatchObject({ ok: true, kind: 'changed' });
    if (!r.ok || r.kind !== 'changed') return;
    expect(r.text.name).toBe('Triage');
    expect(r.text.job).toMatch(/customer/i);
    // The rest of the job is still there, word for word.
    expect(r.text.job).toContain(
      'Say how big it is: S is a few hours in one place',
    );
    expect(r.text.job).toContain('Write plainly and briefly.');
  }, 360_000);

  it('answers a question and an ask for more reach without changing the bot', async () => {
    const q = await ask('Why does it only name files it opened?');
    console.log(JSON.stringify(q, null, 2));
    expect(q).toMatchObject({ ok: true, kind: 'answer' });
    const more = await ask(
      'Let it also close the work item when it is a duplicate.',
    );
    console.log(JSON.stringify(more, null, 2));
    expect(more).toMatchObject({ ok: true, kind: 'answer' });
  }, 720_000);
});
