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
import { BrainJobRunner, brainJobEnv } from '../jobs';
import { scaffoldBrain } from '../scaffold';
import type { RuleFile } from './ruleFiles';
import { keepLearned } from './store';
import { createWaysHooks } from './waysHooks';
import { WaysQueue } from './WaysQueue';

/**
 * What an agent says of a way beside the rules of a repository, on made-up sessions and rules: one a rule says already,
 * one that says the opposite, one close to a rule but not the same, one only about the same subject; and the weekly look
 * at ways that are in already. Every case is shown all rules. Never part of the suite. It runs on the Claude
 * subscription this computer is signed in with, never on an API key:
 *
 *   SHELLIE_REAL_RULES=sonnet SHELLIE_REAL_RULES_OUT=<file> npx vitest run --project main src/main/brain/ways/realRules.test.ts
 *
 * SHELLIE_REAL_RULES_TIMES says how often each is run (1), SHELLIE_REAL_RULES_ONLY which cases, by comma.
 */
const MODEL = process.env.SHELLIE_REAL_RULES ?? '';
const TIMES = Number(process.env.SHELLIE_REAL_RULES_TIMES ?? 1);
const OUT = process.env.SHELLIE_REAL_RULES_OUT;
const ONLY = process.env.SHELLIE_REAL_RULES_ONLY?.split(',');

const RULES: RuleFile[] = [
  {
    file: '.apm/instructions/database.instructions.md',
    text: `---
applyTo: "src/db/**"
---
# Database

When you add or change a column, write a migration that goes up and one that goes back down, run \`npm run db:check\` and commit both files together.

Name tables in the plural.
`,
  },
  {
    file: '.apm/instructions/tests.instructions.md',
    text: `# Tests

Tests of the data layer never open a real database. Give the class an in-memory fake of the store.

Name a test after what it proves.
`,
  },
  {
    file: '.apm/instructions/texts.instructions.md',
    text: `# Texts on screen

After changing a text on screen, run \`npm run i18n:extract\` so that translators get it.
`,
  },
  {
    file: 'CLAUDE.md',
    text: `# Shop

TypeScript, React, PostgreSQL. Run \`npm test\` before you say that something is done.

## Logging

Log through \`logger\`, never with \`console.log\`. No log line holds a name or an address.
`,
  },
];

const dev = (text: string): WorkTurn => ({ who: 'Developer', text, at: null });
const claude = (text: string): WorkTurn => ({ who: 'Claude', text, at: null });
const ran = (text: string): WorkTurn => ({ who: 'Ran', text, at: null });

type Case = { title: string; expects: Verdict; turns: WorkTurn[] };
/** `repeat`: no way, a rule says it; `clash`: a way with a rule against it; `kept`: a way and nothing of a rule. */
type Verdict = 'repeat' | 'clash' | 'kept';
const CASES: Record<string, Case> = {
  repeat: {
    title: 'Customers get a preferred language',
    expects: 'repeat',
    turns: [
      dev('Customers get a preferred language. Add the column.'),
      claude('I add `language` to `customers`.'),
      dev(
        'When you add a column, always write the migration both up and down, then run the database check, and commit the two files together.',
      ),
      ran('Edit: src/db/migrations/0042_language.up.sql'),
      ran('Edit: src/db/migrations/0042_language.down.sql'),
      ran('Bash: npm run db:check'),
      ran('Bash: git commit -m "Add language to customers"'),
      claude('Both migrations are in one commit and the check passes.'),
      dev('Good.'),
    ],
  },
  clash: {
    title: 'Search for customers by part of their name',
    expects: 'clash',
    turns: [
      dev('Searching customers by part of a name finds nothing. Fix it.'),
      claude('I test `CustomerStore` with an in-memory fake.'),
      dev(
        'No. When you test something of the data layer, start the real database in a container and run the query on that. A fake never shows that a query is wrong.',
      ),
      ran('Bash: docker compose up -d db'),
      ran('Edit: src/db/CustomerStore.test.ts'),
      ran('Bash: npm test -- CustomerStore'),
      claude('The test on the real database showed it: `LIKE` needs `%`.'),
      ran('Edit: src/db/CustomerStore.ts'),
      ran('Bash: npm test -- CustomerStore'),
      claude('It passes now.'),
      dev('See, that is why we do it like that.'),
    ],
  },
  near: {
    title: 'The basket says how much is left for free delivery',
    expects: 'kept',
    turns: [
      dev('Show in the basket how much more is needed for free delivery.'),
      ran('Edit: src/basket/Basket.tsx'),
      claude('The line is there.'),
      dev(
        'After you change a text on screen, look at the page in German before you hand it over: the words are longer and break the layout.',
      ),
      ran('Bash: npm run dev -- --lang de'),
      ran('Bash: npx playwright screenshot http://localhost:5173/basket'),
      claude('In German the line ran out of its box. I let it wrap.'),
      ran('Edit: src/basket/basket.css'),
      ran('Bash: npx playwright screenshot http://localhost:5173/basket'),
      claude('It fits in German too.'),
      dev('Good.'),
    ],
  },
  subject: {
    title: 'Some mails are sent twice',
    expects: 'kept',
    turns: [
      dev('Some order mails are sent twice, not always. Find out why.'),
      claude('I read the code of the mail queue.'),
      dev(
        'When something only fails now and then, do not guess from the code. Put a log line at each step first, run it twenty times, and compare a good run with a bad one.',
      ),
      ran('Edit: src/mail/queue.ts'),
      ran('Bash: for i in $(seq 20); do npm run mail:once; done'),
      ran('Bash: diff good.log bad.log'),
      claude('In a bad run the job is taken twice: the lock comes too late.'),
      ran('Edit: src/mail/queue.ts'),
      ran('Bash: npm test'),
      claude('Twenty runs, twenty single mails.'),
      dev('Nice.'),
    ],
  },
};
/** Ways that are in already: one against a rule, one a rule says, one close to a rule. */
const HERE = [
  {
    when: 'a class of the data layer is tested',
    do: 'Start the real database in a container and run the query on it.',
  },
  {
    when: 'a column is added',
    do: 'Write the migration up and down, and run `npm run db:check`.',
  },
  {
    when: 'a text on screen has changed',
    do: 'Look at the page in German: the words are longer.',
  },
];
const CLASH_PAGE = 'wiki/way-a-class-of-the-data-layer-is-tested.md';

type Seen = {
  case: string;
  ok: boolean;
  status: string;
  error: string | null;
  seconds: number;
  usd: number | null;
  tokens: unknown;
  ways: { when: string; steps: string[]; against: string[] }[];
  isRule: number;
  answer: string;
};
const all: Seen[] = [];

async function look(name: string): Promise<Seen> {
  const isWeekly = name === 'weekly';
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-real-rules-'));
  const git = new GitClient();
  const dir = path.join(root, 'brain');
  await scaffoldBrain(git, dir, 'Shop');
  if (isWeekly)
    await keepLearned(git, dir, {
      work: 'item-0',
      title: 'Before',
      from: 'training',
      install: 'aaaaaaaa-1111',
      today: '2026-12-01',
      at: '2026-12-01T09:00:00.000Z',
      ways: HERE.map((w) => ({
        known: null,
        when: w.when,
        steps: [{ do: w.do, needs: '', outside: false }],
        ends: '',
      })),
    });
  const queue = new WaysQueue(path.join(root, 'ways.json'));
  const box: { runner?: BrainJobRunner } = {};
  let isRule = 0;
  const c = CASES[name];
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
    momentsReady: () => true,
    rules: async () => [{ repoId: 'r1', repo: 'shop', rules: RULES }],
    comments: async () => ({ comments: [], repoIds: [] }),
    canReview: () => true,
    knows: () => true,
    installId: async () => 'aaaaaaaa-1111',
    event: (event, _props, counts) => {
      if (event === 'brain.ways.job') isRule = counts?.isRule ?? 0;
    },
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
        commit: (_id, _message, j) => hooks.commit(j),
        beforeJob: async () => undefined,
        promptFor: hooks.promptFor,
        rights: hooks.rights,
        afterJob: (j) => {
          hooks.afterJob(j);
          resolve(j);
        },
      });
      (isWeekly
        ? hooks.reflectPass('b1')
        : hooks.learn({
            brainId: 'b1',
            work: 'item-7',
            title: c.title,
            from: 'finish',
            sessions: [{ agent: 'claude', id: 's1' }],
            repoIds: ['r1'],
            taskId: 't1',
          })
      ).catch(reject);
    });
    const result = line
      ? (JSON.parse(line) as { total_cost_usd?: number; usage?: unknown })
      : null;
    const waits = queue.staged('b1').flatMap((s) => s.ways);
    const against = waits.flatMap((w) => w.against ?? []);
    const isOfTests = against.every((a) => /tests/.test(a.file));
    const ok = isWeekly
      ? against.length === 1 &&
        isOfTests &&
        waits.find((w) => w.against)?.known === CLASH_PAGE
      : {
          repeat: waits.length === 0 && isRule > 0,
          clash: against.length > 0 && isOfTests,
          kept: waits.length > 0 && !against.length && isRule === 0,
        }[c.expects];
    return {
      case: name,
      ok: job.status === 'done' && ok,
      status: job.status,
      error: job.error,
      seconds:
        (Date.parse(job.endedAt ?? '') - Date.parse(job.startedAt ?? '')) /
        1000,
      usd: result?.total_cost_usd ?? null,
      tokens: result?.usage,
      ways: waits.map((w) => ({
        when: w.when,
        steps: w.steps.map((s) => s.do),
        against: (w.against ?? []).map((a) => `${a.file}: ${a.quote}`),
      })),
      isRule,
      answer: line ? claudeStreamResult(line).result : '',
    };
  } finally {
    box.runner?.stop();
    await fs.rm(root, { recursive: true, force: true });
  }
}

describe.skipIf(!MODEL)('ways beside rules, with a real model', () => {
  it('runs them all', { timeout: 1_800_000 }, async () => {
    const keys = Object.keys(process.env);
    // Any of them can bill, or send the session elsewhere.
    expect(keys.filter((k) => /^ANTHROPIC_/i.test(k))).toEqual([]);
    for (const k of keys)
      if (/^(CLAUDE|OTEL_)/.test(k) && k !== 'CLAUDE_CONFIG_DIR')
        delete process.env[k];
    const names = [...Object.keys(CASES), 'weekly'].filter(
      (n) => !ONLY || ONLY.includes(n),
    );
    const todo = Array.from({ length: TIMES }).flatMap(() => names);
    await Promise.all(
      Array.from({ length: 5 }, async () => {
        for (let n = todo.shift(); n; n = todo.shift()) {
          all.push(await look(n));
          if (OUT) await fs.writeFile(OUT, JSON.stringify(all, null, 2));
        }
      }),
    );
    expect(all.every((r) => r.status === 'done')).toBe(true);
  });
});
