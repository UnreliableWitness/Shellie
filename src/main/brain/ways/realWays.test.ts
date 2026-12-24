import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isBrainModel, type BrainJob } from '../../../shared/brain';
import { stepsText, WAYS_DIR } from '../../../shared/ways';
import { claudeStreamResult, isClaudeResultLine } from '../../ask/steps';
import { createPlatform } from '../../platform';
import { GitClient } from '../../services/GitClient';
import { runWithInput } from '../../services/prSummary';
import { BrainJobRunner, brainJobEnv } from '../jobs';
import { scaffoldBrain } from '../scaffold';
import { TEMPLATES_VERSION } from '../templates';
import { readSightings, readWays } from './store';
import { createWaysHooks } from './waysHooks';
import { WaysQueue } from './WaysQueue';
import { workTurnsOf } from './workTurns';

/**
 * One real `ways` job: a real model reads a made-up session, and the hooks, the runner and the brain are the app's own.
 * Never part of the suite. It runs on the Claude subscription this computer is signed in with, never on an API key:
 *
 *   SHELLIE_REAL_WAYS=claude-code:haiku npx vitest run src/main/brain/ways/realWays.test.ts
 *
 * No session of a person is read: the transcript is written here, in a temporary folder. Vitest can hide what a passing
 * run prints: SHELLIE_REAL_WAYS_OUT names a file for the numbers.
 */
const AGENT = process.env.SHELLIE_REAL_WAYS ?? '';
const MODEL = /^claude-code:(.+)$/.exec(AGENT)?.[1] ?? '';

/** What the made-up developer types; the first two ask for the same habit in other words. */
const SAID = [
  'The orders import shows the wrong status. Before you change any code, ask the orders API for a real order and look at what it sends back.',
  'You are guessing the field names again. Always fetch real data from the API first, and only then write the mapping.',
  'That is the right field. Now fix the mapping and run the tests.',
];
const DID = [
  ['I think the status is called state. I will change the mapping.', null],
  [
    'The API sends orderStatus, not state.',
    'curl -s https://orders.example.test/api/orders/1',
  ],
  ['The mapping is fixed and the tests pass.', 'npm test'],
] as const;

/** The session as Claude Code writes one. */
function transcript(cwd: string): string {
  let minute = 0;
  const line = (type: 'user' | 'assistant', content: unknown) =>
    JSON.stringify({
      type,
      sessionId: 's1',
      cwd,
      gitBranch: 'fix/orders-status',
      timestamp: new Date(Date.UTC(2026, 11, 1, 9, minute++)).toISOString(),
      message: { role: type, content },
    });
  return SAID.flatMap((said, i) => {
    const [text, command] = DID[i];
    return [
      line('user', said),
      line('assistant', [
        ...(command
          ? [
              {
                type: 'tool_use',
                id: `t${i}`,
                name: 'Bash',
                input: { command },
              },
            ]
          : []),
        { type: 'text', text },
      ]),
    ];
  })
    .join('\n')
    .concat('\n');
}

/** Lower case, one line, plain quotes: a sentence is found whatever a page does with its line breaks. */
const flat = (s: string) => s.toLowerCase().replace(/\s+/g, ' ');
/** Every sentence the developer typed. */
const SENTENCES = SAID.flatMap((s) => s.split(/(?<=\.)\s+/)).map(flat);

describe.skipIf(!AGENT)('a real ways job', () => {
  let root: string | undefined;
  let runner: BrainJobRunner | undefined;
  afterEach(async () => {
    runner?.stop();
    if (root) await fs.rm(root, { recursive: true, force: true });
  });

  it('learns the habit from a session and keeps none of its sentences', async () => {
    if (!isBrainModel(MODEL)) throw new Error(`Not a model: ${AGENT}`);
    expect(process.env.ANTHROPIC_API_KEY).toBeUndefined();
    // This test may itself be run by an agent, whose own settings are not for these.
    for (const k of Object.keys(process.env))
      if (/^(CLAUDE|OTEL_)/.test(k) && k !== 'CLAUDE_CONFIG_DIR')
        delete process.env[k];

    root = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-real-ways-'));
    const dir = path.join(root, 'brain');
    const session = path.join(root, 's1.jsonl');
    await fs.writeFile(session, transcript(path.join(root, 'shop')));
    const git = new GitClient();
    expect(TEMPLATES_VERSION).toBeGreaterThanOrEqual(23);
    await scaffoldBrain(git, dir, 'Shop');

    const queue = new WaysQueue(path.join(root, 'ways.json'));
    const turns = workTurnsOf({
      claudeFile: () => session,
      opencode: () => [],
    });
    const hooks = createWaysHooks({
      git,
      brainDir: () => dir,
      runner: () => runner!,
      queue,
      turns: (w) => turns(w.sessions),
      matcher: () => null,
      installId: async () => 'aaaaaaaa-1111',
    });
    let resultLine = '';
    /** Every result a window could have been sent. */
    const shown: (string | null)[] = [];
    const ended = await new Promise<BrainJob>((resolve, reject) => {
      runner = new BrainJobRunner({
        platform: createPlatform(),
        run: (cmd, o) =>
          runWithInput(cmd, {
            ...o,
            onLine: (l) => {
              if (isClaudeResultLine(l)) resultLine = l;
              o.onLine?.(l);
            },
          }),
        env: (id) => brainJobEnv(id, {}),
        tokensToday: () => 0,
        cap: () => 500_000,
        brainDir: () => dir,
        model: () => MODEL,
        agent: () => 'claude',
        opencodeModel: () => null,
        ready: () => true,
        onChange: (_id, jobs) => shown.push(...jobs.map((j) => j.result)),
        commit: (_id, _message, job) => hooks.commit(job),
        beforeJob: async () => undefined,
        promptFor: hooks.promptFor,
        rights: hooks.rights,
        afterJob: (j) => {
          hooks.afterJob(j);
          resolve(j);
        },
      });
      hooks
        .learn({
          brainId: 'b1',
          work: 'item-7',
          title: 'Orders import shows the wrong status',
          from: 'finish',
          sessions: [{ agent: 'claude', id: 's1' }],
          repoIds: [],
        })
        .catch(reject);
    });

    const ways = await readWays(dir);
    const usage = resultLine
      ? (JSON.parse(resultLine) as { usage?: unknown; modelUsage?: unknown })
      : null;
    const numbers = JSON.stringify(
      {
        status: ended.status,
        error: ended.error,
        reason: ended.reason,
        seconds:
          (Date.parse(ended.endedAt ?? '') -
            Date.parse(ended.startedAt ?? '')) /
          1000,
        usage: usage?.usage,
        modelUsage: usage?.modelUsage,
        result: ended.result,
        ways,
      },
      null,
      2,
    );
    console.info(numbers);
    if (process.env.SHELLIE_REAL_WAYS_OUT)
      await fs.writeFile(process.env.SHELLIE_REAL_WAYS_OUT, numbers);

    expect(ended).toMatchObject({ status: 'done', error: null });
    expect(
      ways.some((w) => /\bapi\b/i.test(`${w.when} ${stepsText(w.steps)}`)),
    ).toBe(true);
    const sightings = await readSightings(dir);
    expect(sightings).toMatchObject([{ work: 'item-7', from: 'finish' }]);
    expect(sightings[0].ways.toSorted()).toEqual(
      ways.map((w) => w.page).toSorted(),
    );
    expect((await fs.readdir(path.join(dir, WAYS_DIR))).length).toBe(1);
    expect((await git.run(dir, ['status', '--porcelain'])).trim()).toBe('');

    const files = (
      await fs.readdir(dir, { recursive: true, withFileTypes: true })
    ).filter(
      (e) =>
        e.isFile() &&
        !path.relative(dir, e.parentPath).split(path.sep).includes('.git'),
    );
    const kept = await Promise.all(
      files.map((e) => fs.readFile(path.join(e.parentPath, e.name), 'utf8')),
    );
    kept.push(
      await git.run(dir, ['log', '-p', '--all']),
      await fs.readFile(path.join(root, 'ways.json'), 'utf8'),
      ...shown.map((r) => r ?? ''),
      ended.result ?? '',
    );
    // The quote the agent gave is checked too: it can be a part of a sentence.
    const quotes = resultLine
      ? [
          ...claudeStreamResult(resultLine).result.matchAll(
            /"quote"\s*:\s*("(?:[^"\\]|\\.)*")/g,
          ),
        ].map((m) => flat(JSON.parse(m[1]) as string))
      : [];
    expect(quotes.length).toBeGreaterThan(0);
    const all = flat(kept.join('\n'));
    // Fewer than eight words in a row may be anybody's.
    for (const words of [...SENTENCES, ...quotes].filter(
      (s) => s.split(' ').length >= 8,
    ))
      expect(all).not.toContain(words);
  }, 660_000);
});
