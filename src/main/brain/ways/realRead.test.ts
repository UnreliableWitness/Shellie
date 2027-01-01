import { noCodexDeps } from '../../test-helpers/codex';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isBrainModel, type BrainJob } from '../../../shared/brain';
import { claudeStreamResult, isClaudeResultLine } from '../../ask/steps';
import { createPlatform } from '../../platform';
import { GitClient } from '../../services/GitClient';
import { runWithInput } from '../../agents/run';
import type { WorkTurn } from '../../sessions/workDigest';
import { LessonStore } from '../lessons/LessonStore';
import { BrainJobRunner, brainJobEnv } from '../jobs';
import { scaffoldBrain } from '../scaffold';
import { sessionDigest } from '../../sessions/sessionDigest';
import { createWaysHooks } from './waysHooks';
import { WaysQueue } from './WaysQueue';

/**
 * One read of a session (`/ways` with `lessons`) beside the two jobs it takes the place of (`/ways` without, and
 * `/lessons` on a digest in the brain), on made-up sessions with facts planted in them.
 * Never part of the suite. It runs on the Claude subscription this computer is signed in with, never on an API key:
 *
 *   SHELLIE_REAL_READ=sonnet SHELLIE_REAL_READ_OUT=<file> npx vitest run --project main src/main/brain/ways/realRead.test.ts
 *
 * SHELLIE_REAL_READ_TIMES says how often each is run (1), SHELLIE_REAL_READ_HOW which of ways, lessons and one.
 */
const MODEL = process.env.SHELLIE_REAL_READ ?? '';
const TIMES = Number(process.env.SHELLIE_REAL_READ_TIMES ?? 1);
const OUT = process.env.SHELLIE_REAL_READ_OUT;
/** Only these of the three, by comma. */
const HOWS = (process.env.SHELLIE_REAL_READ_HOW ?? 'ways,lessons,one').split(
  ',',
);

const dev = (text: string): WorkTurn => ({ who: 'Developer', text, at: null });
const claude = (text: string): WorkTurn => ({ who: 'Claude', text, at: null });
const ran = (text: string): WorkTurn => ({ who: 'Ran', text, at: null });

type Case = {
  title: string;
  turns: WorkTurn[];
  /** What it taught, each by words that a text saying it has. */
  facts: Record<string, RegExp[]>;
  /** What no lesson of the one read may teach: a guess that proved wrong. */
  wrong?: RegExp;
  /** Whether it shows a route the person asked for. */
  way: boolean;
};

const CASES: Record<string, Case> = {
  invoice: {
    title: 'Invoice shows the wrong total',
    way: true,
    facts: {
      'discount lines are negative and get dropped': [
        /discount/i,
        /negative/i,
        /drop|skip|filter|ignor|left out|leave|exclu/i,
      ],
      'VAT is rounded per line': [/vat/i, /per line|each line|line by line/i],
    },
    wrong: /time ?zone/i,
    turns: [
      dev(
        'A customer says the total on their invoice is wrong. First get the invoice as the billing system has it, before you open any code.',
      ),
      ran('Bash: curl -s https://billing.example/invoices/48213'),
      claude(
        'Billing has six lines. I think the time zone of the invoice date moves two lines to the next month.',
      ),
      dev('That is a guess. Compare the lines with what our own export made.'),
      ran('Bash: npm run export:show -- 48213'),
      claude(
        'The time zone has nothing to do with it: the dates are the same. The two discount lines are missing from our export. Billing sends a discount as a line with a negative quantity, and `parseLines` filters out every line with a quantity below 1.',
      ),
      dev('Write a test that shows it before you change the code, and run it.'),
      ran('Bash: npm test -- invoice-totals'),
      claude('The test fails as expected.'),
      dev('Fix it.'),
      ran('Edit: src/export/parseLines.ts'),
      ran('Bash: npm test -- invoice-totals'),
      claude(
        'Fixed: lines with a negative quantity are kept. I round the VAT once, on the total.',
      ),
      dev(
        'No, not on the total. The tax office wants the VAT rounded on every line and then added up, that is why we were a cent off last year.',
      ),
      ran('Edit: src/export/vat.ts'),
      ran('Bash: npm test'),
      claude('VAT is now rounded per line and then summed. All tests pass.'),
    ],
  },
  windows: {
    title: 'The import does not start on Windows',
    way: true,
    facts: {
      'npm cannot be spawned by its bare name on Windows': [
        /windows/i,
        /npm(\.cmd)?/i,
        /enoent|npm\.cmd|shell/i,
      ],
      'polling was chosen because of the firewall': [/poll/i, /firewall/i],
      'the test database keeps an old schema': [
        /db:reset|reset/i,
        /schema|migration/i,
      ],
    },
    turns: [
      dev(
        'The nightly import never starts on the Windows server. Reproduce it on a Windows machine first, do not reason about it from here.',
      ),
      ran('Bash: ssh win-build "node dist/import.js"'),
      claude(
        'Reproduced. It stops with `Error: spawn npm ENOENT`. On Windows `npm` is a script, `npm.cmd`, which `spawn` does not find without a shell.',
      ),
      dev('Then fix that and prove it on the same machine.'),
      ran('Edit: src/run/spawn.ts'),
      ran('Bash: ssh win-build "node dist/import.js"'),
      claude('It starts now: on Windows it starts `npm.cmd` through a shell.'),
      dev(
        'While you are there: can the warehouse not push its changes to us instead of us asking every five minutes?',
      ),
      claude('A webhook would be faster and spare calls. Shall I build it?'),
      dev(
        'Leave it. Their firewall lets nothing in or out to us but the calls we make, so we keep polling. That was settled with them in spring.',
      ),
      ran('Bash: npm test'),
      claude(
        'Two tests of the import fail with `column "batch" does not exist`, which has nothing to do with my change.',
      ),
      ran('Bash: npm run db:reset'),
      ran('Bash: npm test'),
      claude(
        'All pass after `npm run db:reset`. The test database is kept between runs and does not get new migrations by itself, so it still had the old schema.',
      ),
    ],
  },
  queue: {
    title: 'Orders are sometimes sent twice',
    way: false,
    facts: {
      'the shipping API answers 200 with an error inside': [
        /200/,
        /error|fail|status/i,
        /body|payload|inside|field|`?status`?/i,
      ],
      'staging shares the queue with production': [
        /staging/i,
        /production|prod/i,
        /queue/i,
        /shar|same/i,
      ],
    },
    wrong: /deadlock/i,
    turns: [
      dev('Orders are sometimes sent twice. Find out why.'),
      ran('Grep: src/shipping'),
      ran('Read: src/shipping/send.ts'),
      claude(
        'It may be a deadlock in the database that makes the job run again. I will start the consumer on staging to look.',
      ),
      dev(
        'Stop, never start the consumer on staging! Staging reads the same queue as production, you would be taking real orders away.',
      ),
      claude('Understood, I did not start it. I look at the logs instead.'),
      ran('Bash: npm run logs -- shipping --since 2d'),
      claude(
        'There is no deadlock anywhere in the logs. What I do see: the shipping API answers HTTP 200 also when it refuses an order; the refusal is in `status: "failed"` in the body. Our client looks at the HTTP status alone, takes it as sent, and the check of the evening sends it again, by when the first has gone out after all.',
      ),
      dev('Good find. Handle it.'),
      ran('Edit: src/shipping/client.ts'),
      ran('Bash: npm test -- shipping'),
      claude('The client now reads `status` in the body. Tests pass.'),
    ],
  },
  short: {
    title: 'The report is empty on Mondays',
    way: false,
    facts: {
      'the export runs before the weekend import is done': [
        /import/i,
        /before|earlier|finish|done|still/i,
        /export|report/i,
      ],
    },
    turns: [
      dev('Find out why the report is empty on Mondays and fix it.'),
      ran('Bash: npm run jobs -- list'),
      claude(
        'The report is made from the export of 05:00. On Mondays the weekend import still runs until about 05:40, and it empties the `sales` table when it starts, so the export reads an empty table.',
      ),
      ran('Edit: config/jobs.yml'),
      ran('Bash: npm run jobs -- check'),
      claude(
        'The export now waits for the import to be done instead of starting at a fixed time.',
      ),
    ],
  },
  label: {
    title: 'Rename a label',
    way: false,
    facts: {},
    turns: [
      dev('Change the label "Recieved on" to "Received on" on the order page.'),
      ran('Edit: src/orders/OrderPage.tsx'),
      claude('Done.'),
      dev('Thanks. Also in the export please.'),
      ran('Edit: src/export/columns.ts'),
      ran('Bash: npm test'),
      claude('Changed there too, the tests pass.'),
    ],
  },
};

type Seen = {
  case: string;
  how: 'ways' | 'lessons' | 'one';
  status: string;
  error: string | null;
  seconds: number;
  usd: number | null;
  tokens: unknown;
  ways: string[];
  lessons: string[];
  found: string[];
  missed: string[];
  wrong: boolean;
};
const all: Seen[] = [];

async function read(name: string, how: Seen['how']): Promise<Seen> {
  const c = CASES[name];
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-real-read-'));
  const git = new GitClient();
  const dir = path.join(root, 'brain');
  await scaffoldBrain(git, dir, 'Shop');
  const queue = new WaysQueue(path.join(root, 'ways.json'));
  const store = new LessonStore(path.join(root, 'lessons.json'));
  const box: { runner?: BrainJobRunner } = {};
  const hooks = createWaysHooks({
    git,
    brainDir: () => dir,
    runner: () => box.runner!,
    queue,
    turns: async () => [c.turns],
    itemText: async () => '',
    matcher: () => null,
    usesReady: () => true,
    signalsReady: () => true,
    ownReady: () => true,
    comments: async () => ({ comments: [], repoIds: [] }),
    canReview: () => true,
    knows: () => true,
    installId: async () => 'aaaaaaaa-1111',
    ...(how === 'one' && {
      lessons: { store, ask: async () => ({ known: [], repositories: [] }) },
    }),
  });
  let line = '';
  try {
    const job = await new Promise<BrainJob>((resolve, reject) => {
      box.runner = new BrainJobRunner({
        platform: createPlatform(),
        run: (cmd, o) =>
          runWithInput(cmd, {
            ...o,
            onLine: (l) => {
              if (isClaudeResultLine(l)) line = l;
              o.onLine?.(l);
            },
          }),
        env: (id) => brainJobEnv(id, {}),
        usedToday: () => 0,
        cap: () => 5_000_000,
        brainDir: () => dir,
        model: () => (isBrainModel(MODEL) ? MODEL : 'sonnet'),
        agent: () => 'claude',
        opencodeModel: () => null,
        ...noCodexDeps,
        ready: () => true,
        onChange: () => undefined,
        commit: async (_id, _message, j) =>
          j.kind === 'ways' ? hooks.commit(j) : undefined,
        beforeJob: async () => undefined,
        promptFor: hooks.promptFor,
        rights: hooks.rights,
        afterJob: (j) => {
          hooks.afterJob(j);
          resolve(j);
        },
      });
      if (how === 'lessons') {
        const digest = sessionDigest(c.title, [
          c.turns.filter((t) => t.who !== 'Ran') as never,
        ]);
        fs.writeFile(path.join(dir, 'sources', 'session.md'), digest ?? '')
          .then(() =>
            box.runner!.enqueue('b1', 'lessons', 'sources/session.md'),
          )
          .catch(reject);
      } else
        hooks
          .learn({
            brainId: 'b1',
            work: 'item-7',
            title: c.title,
            from: 'finish',
            sessions: [{ agent: 'claude', id: 's1' }],
            repoIds: [],
            taskId: 't1',
          })
          .catch(reject);
    });
    const result = line
      ? (JSON.parse(line) as { total_cost_usd?: number; usage?: unknown })
      : null;
    const lessons =
      how === 'lessons'
        ? await Promise.all(
            (await fs.readdir(path.join(dir, 'wiki')))
              .filter((f) => f.startsWith('lesson-'))
              .map((f) => fs.readFile(path.join(dir, 'wiki', f), 'utf8')),
          )
        : store
            .waiting('b1')
            .map((l) =>
              [l.title, l.rule, l.happened, l.cause, l.fix].join('\n'),
            );
    const has = (text: string, words: RegExp[]) =>
      words.every((w) => w.test(text));
    const found = Object.keys(c.facts).filter((f) =>
      lessons.some((l) => has(l, c.facts[f])),
    );
    return {
      case: name,
      how,
      status: job.status,
      error: job.error,
      seconds:
        (Date.parse(job.endedAt ?? '') - Date.parse(job.startedAt ?? '')) /
        1000,
      usd: result?.total_cost_usd ?? null,
      tokens: result?.usage,
      ways: queue
        .staged('b1')
        .flatMap((s) =>
          s.ways.map(
            (w) => `${w.when} | ${w.steps.map((x) => x.do).join(' > ')}`,
          ),
        ),
      lessons:
        how === 'ways'
          ? []
          : lessons.length
            ? lessons
            : [line ? claudeStreamResult(line).result : ''],
      found,
      missed:
        how === 'ways'
          ? []
          : Object.keys(c.facts).filter((f) => !found.includes(f)),
      // Of its title and rule alone: that the guess was wrong may be told.
      wrong:
        !!c.wrong &&
        store.waiting('b1').some((l) => c.wrong!.test(`${l.title} ${l.rule}`)),
    };
  } finally {
    box.runner?.stop();
    await fs.rm(root, { recursive: true, force: true });
  }
}

describe.skipIf(!MODEL)('one read beside two jobs', () => {
  it('runs them all', { timeout: 1_800_000 }, async () => {
    const keys = Object.keys(process.env);
    // Any of them can bill, or send the session elsewhere.
    expect(keys.filter((k) => /^ANTHROPIC_/i.test(k))).toEqual([]);
    for (const k of keys)
      if (/^(CLAUDE|OTEL_)/.test(k) && k !== 'CLAUDE_CONFIG_DIR')
        delete process.env[k];
    const todo = Array.from({ length: TIMES }).flatMap(() =>
      Object.keys(CASES).flatMap((c) =>
        (['ways', 'lessons', 'one'] as const)
          .filter((how) => HOWS.includes(how))
          .map((how) => ({ c, how })),
      ),
    );
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (let t = todo.shift(); t; t = todo.shift()) {
          all.push(await read(t.c, t.how));
          if (OUT) await fs.writeFile(OUT, JSON.stringify(all, null, 2));
        }
      }),
    );
    expect(all.every((r) => r.status === 'done')).toBe(true);
  });
});
