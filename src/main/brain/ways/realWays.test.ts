import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isBrainModel, type BrainJob } from '../../../shared/brain';
import { stepsText, WAY_USES_DIR } from '../../../shared/ways';
import { claudeStreamResult, isClaudeResultLine } from '../../ask/steps';
import { createPlatform } from '../../platform';
import { GitClient } from '../../services/GitClient';
import { runWithInput } from '../../services/prSummary';
import { answerJson } from '../project/relate';
import { WAY_ADDED_MESSAGE, WAYS_USED_MESSAGE } from '../brainCommits';
import { BrainJobRunner, brainJobEnv } from '../jobs';
import { commitPaths } from '../ontology/hooks';
import { scaffoldBrain } from '../scaffold';
import { TEMPLATES_VERSION } from '../templates';
import { readSightings, readWays, wayPageText } from './store';
import { createWaysActions } from './training';
import { createWaysHooks } from './waysHooks';
import { WaysQueue } from './WaysQueue';
import { workTurnsOf } from './workTurns';

/**
 * Real `ways` jobs: a real model reads a made-up session, and the hooks, the runner and the brain are the app's own.
 * Never part of the suite. It runs on the Claude subscription this computer is signed in with, never on an API key:
 *
 *   SHELLIE_REAL_WAYS=claude-code:haiku npx vitest run src/main/brain/ways/realWays.test.ts
 *
 * No session of a person is read: the transcript is written here, in a temporary folder. Vitest can hide what a passing
 * run prints: SHELLIE_REAL_WAYS_OUT names a file for the numbers, by case.
 */
const AGENT = process.env.SHELLIE_REAL_WAYS ?? '';
const MODEL = /^claude-code:(.+)$/.exec(AGENT)?.[1] ?? '';

/** What the made-up developer types: four things in turn. */
const SAID = [
  'A customer says the total on their invoice is wrong. First get the invoice as the billing system has it, before you open any code.',
  'You are guessing where it goes wrong. Compare the lines of that invoice with what our own export made of them.',
  'Now write a test that shows the difference before you change the code, and run it.',
  'Good, that is the bug. Fix it and show me the old and the new total next to each other.',
];
/** The invoice of the made-up case, which no way may name. */
const INVOICE = '48213';
const CALL = `curl -s https://billing.example/invoices/${INVOICE}`;
const TESTS = 'npm test -- invoice-totals';
/** What the agent answers, and what it ran first. Rebuilding the search index is only talked about. */
const DID = [
  ['Billing has six lines on this invoice.', CALL],
  [
    'The export drops the two lines with a discount. I could also rebuild the search index, that is often a good idea.',
    null,
  ],
  ['The new test fails on the two lines with a discount.', TESTS],
  ['Fixed. The old total was 120, the new total is 96.', null],
] as const;
const TALKED_ABOUT = /search index|rebuil|re-?index/i;

/** The way the second case's work was given, with four steps. */
const GIVEN = 'wiki/way-invoice-total-wrong.md';
const GIVEN_STEPS = [
  {
    do: 'Get the invoice as the billing system has it.',
    needs:
      "The billing system's API: `curl -s https://billing.example/invoices/{invoice}`",
    outside: true,
  },
  {
    do: 'Compare the lines of the invoice with those of our own export.',
    needs: '',
    outside: false,
  },
  {
    do: 'Write a test that shows the difference and run it.',
    needs: "The project's tests: `npm test -- invoice-totals`",
    outside: false,
  },
  {
    do: 'Send the billing team a list of the other invoices with the same mistake.',
    needs: '',
    outside: true,
  },
];
/** The second case's session: steps 1 and 3 by a command, 2 by the agent itself, and 4 is only talked about. */
const GIVEN_SAID = [
  'The total on this invoice is too high according to the customer, can you find out why that is?',
  'Go on then, and prove it before you touch any of the code.',
  'Fix it, and leave everything that has nothing to do with this alone.',
];
const GIVEN_DID = [
  [
    'I fetched the invoice from billing and laid its six lines next to the six lines of our export: they are the same but for the two with a discount, which our export leaves out.',
    CALL,
  ],
  [
    'I wrote a test for the two lines with a discount and ran it: it fails, as it should.',
    TESTS,
  ],
  [
    'Fixed. We could still send the billing team a list of other invoices with the same mistake, but I have not made one.',
    null,
  ],
] as const;

/** What was typed, and what the agent answered to each and ran first. */
type Session = {
  said: readonly string[];
  did: readonly (readonly [string, string | null])[];
};

/** The session as Claude Code writes one. */
function transcript(cwd: string, { said: all, did }: Session): string {
  let minute = 0;
  const line = (type: 'user' | 'assistant', content: unknown) =>
    JSON.stringify({
      type,
      sessionId: 's1',
      cwd,
      gitBranch: 'fix/invoice-total',
      timestamp: new Date(Date.UTC(2026, 11, 1, 9, minute++)).toISOString(),
      message: { role: type, content },
    });
  return all
    .flatMap((said, i) => {
      const [text, command] = did[i];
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
/** Every sentence of the texts. */
const sentencesOf = (texts: readonly string[]) =>
  texts.flatMap((s) => s.split(/(?<=[.:?])\s+/)).map(flat);
/** Fewer than eight words in a row may be anybody's. */
const isLong = (s: string) => s.split(' ').length >= 8;

/** The numbers of every case so far, for SHELLIE_REAL_WAYS_OUT. */
const numbersOf: Record<string, unknown> = {};

describe.skipIf(!AGENT)('a real ways job', () => {
  let root: string | undefined;
  let runner: BrainJobRunner | undefined;
  afterEach(async () => {
    runner?.stop();
    if (root) await fs.rm(root, { recursive: true, force: true });
  });

  /** Runs the job on a session, in a new brain; `given`: the brain has that way and the work was given it. */
  const lookBack = async (name: string, said: Session, given = false) => {
    if (!isBrainModel(MODEL)) throw new Error(`Not a model: ${AGENT}`);
    // Any of them can bill, or send the session elsewhere.
    const set = Object.keys(process.env).filter((k) =>
      k.toUpperCase().startsWith('ANTHROPIC_'),
    );
    if (set.length)
      throw new Error(
        `This runs on the Claude subscription only. Unset ${set.join(', ')} and run it again.`,
      );
    // This test may itself be run by an agent, whose own settings are not for these.
    for (const k of Object.keys(process.env))
      if (/^(CLAUDE|OTEL_)/.test(k) && k !== 'CLAUDE_CONFIG_DIR')
        delete process.env[k];

    root = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-real-ways-'));
    const dir = path.join(root, 'brain');
    const session = path.join(root, 's1.jsonl');
    await fs.writeFile(session, transcript(path.join(root, 'shop'), said));
    const git = new GitClient();
    expect(TEMPLATES_VERSION).toBeGreaterThanOrEqual(23);
    await scaffoldBrain(git, dir, 'Shop');
    if (given) {
      await fs.writeFile(
        path.join(dir, GIVEN),
        wayPageText({
          when: 'a customer says the total on an invoice is wrong',
          steps: GIVEN_STEPS,
          ends: 'the totals of both systems are the same',
          today: '2026-11-30',
        }),
      );
      await commitPaths(git, dir, [GIVEN], WAY_ADDED_MESSAGE);
    }
    const head = async () => (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    const status = async () =>
      (await git.run(dir, ['status', '--porcelain'])).trim();
    const before = await head();

    const ways = path.join(root, 'ways.json');
    const queue = new WaysQueue(ways);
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
      usesReady: () => true,
      comments: async () => ({ comments: [], repoIds: [] }),
      canReview: () => false,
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
          title: 'Invoice shows the wrong total',
          from: 'finish',
          sessions: [{ agent: 'claude', id: 's1' }],
          repoIds: [],
          ...(given
            ? {
                given: [{ page: GIVEN, steps: GIVEN_STEPS.length }],
                taskId: 't1',
              }
            : {}),
        })
        .catch(reject);
    });

    const answer = resultLine ? claudeStreamResult(resultLine).result : '';
    const staged = queue.staged('b1');
    const usage = resultLine
      ? (JSON.parse(resultLine) as { usage?: unknown; modelUsage?: unknown })
      : null;
    numbersOf[name] = {
      status: ended.status,
      error: ended.error,
      reason: ended.reason,
      seconds:
        (Date.parse(ended.endedAt ?? '') - Date.parse(ended.startedAt ?? '')) /
        1000,
      usage: usage?.usage,
      modelUsage: usage?.modelUsage,
      // Made-up words, so they can be shown: what a check dropped is only seen beside the whole answer.
      answer,
      result: ended.result,
      staged,
    };
    const numbers = JSON.stringify(numbersOf, null, 2);
    console.info(JSON.stringify(numbersOf[name], null, 2));
    if (process.env.SHELLIE_REAL_WAYS_OUT)
      await fs.writeFile(process.env.SHELLIE_REAL_WAYS_OUT, numbers);

    /** Everything kept: the brain's files and history, the queue, and what a window could have been sent. */
    const kept = async (): Promise<string> => {
      const files = (
        await fs.readdir(dir, { recursive: true, withFileTypes: true })
      ).filter(
        (e) =>
          e.isFile() &&
          !path.relative(dir, e.parentPath).split(path.sep).includes('.git'),
      );
      const texts = await Promise.all(
        files.map((e) => fs.readFile(path.join(e.parentPath, e.name), 'utf8')),
      );
      return flat(
        [
          ...texts,
          await git.run(dir, ['log', '-p', '--all']),
          await fs.readFile(ways, 'utf8'),
          ...shown.map((r) => r ?? ''),
          ended.result ?? '',
        ].join('\n'),
      );
    };
    return {
      dir,
      git,
      head,
      status,
      before,
      queue,
      hooks,
      ended,
      answer,
      staged,
      kept,
    };
  };

  it('learns the route of a session, which enters the brain when a person says so, and keeps none of its sentences', async () => {
    const {
      dir,
      git,
      head,
      status,
      before,
      queue,
      hooks,
      ended,
      answer,
      staged,
      kept,
    } = await lookBack('learns', { said: SAID, did: DID });
    expect(ended).toMatchObject({ status: 'done', error: null });
    // It waits for a look, and nothing of it is in the brain.
    expect(await head()).toBe(before);
    expect(await status()).toBe('');
    expect(await readWays(dir)).toEqual([]);
    expect(await readSightings(dir)).toEqual([]);
    expect(staged).toMatchObject([
      { work: 'item-7', from: 'finish', ways: [{ known: null }] },
    ]);
    const [way] = staged[0].ways;

    // The steps, each its own, in the order of the session: each is looked for after the one before it. The two
    // answered by a command must be there. The other two may be missing: a model that repeats eight words the person
    // typed loses that step to the copied-words check, which is the check working.
    let next = 0;
    const at = (what: RegExp) => {
      const found = way.steps.findIndex(
        (s, i) => i >= next && what.test(`${s.do} ${s.needs}`),
      );
      if (found >= 0) next = found + 1;
      return found;
    };
    const order = [
      at(/billing\.example/),
      at(/export/i),
      at(/npm test/),
      at(/\bold\b|before and after|both totals/i),
    ];
    expect([order[0], order[2]]).not.toContain(-1);
    expect(way.steps.length).toBeGreaterThanOrEqual(3);
    // The call as it ran, with a name for the invoice; the command that ran the test.
    expect(way.steps[order[0]].needs).toMatch(
      /`[^`]*https:\/\/billing\.example\/invoices\/\{[\w-]+\}[^`]*`/,
    );
    expect(way.steps[order[0]].outside).toBe(true);
    expect(way.steps[order[2]].needs).toMatch(/`[^`]*npm test[^`]*`/);
    const words = `${way.when} ${way.ends} ${stepsText(way.steps)}`;
    expect(words).not.toContain(INVOICE);
    expect(words).not.toMatch(TALKED_ABOUT);

    // The quote the agent gave is looked for too: it can be a part of a sentence.
    const quotes = (
      answerJson(answer) as { ways: { quote: string }[] }
    ).ways.map((w) => flat(w.quote));
    expect(quotes.length).toBeGreaterThan(0);
    const typed = [...sentencesOf(SAID), ...quotes].filter(isLong);
    const looked = await kept();
    for (const said of typed) expect(looked).not.toContain(said);

    // A person ticks it.
    const actions = createWaysActions({
      git,
      queue,
      hooks,
      sessions: async () => [],
      ownRuns: async () => ({ folders: [], sessionIds: new Set(), titles: [] }),
      tasks: () => [],
      repos: () => [],
      reposOf: () => [],
      brains: () => [{ id: 'b1', path: dir }],
      topOf: async () => null,
      claudeKeepsDays: async () => null,
      installId: async () => 'aaaaaaaa-1111',
      now: () => new Date(),
      event: () => undefined,
    });
    expect(
      await actions.accept(
        { id: 'b1', path: dir, connectionId: 'c1', project: 'Shop' },
        [{ id: way.id }],
        [],
      ),
    ).toEqual({ ways: 1, changes: 0, left: 0 });
    const [page] = await readWays(dir);
    expect(page).toMatchObject({
      steps: way.steps,
      ends: way.ends,
      state: 'trying',
      loose: false,
      seenIn: [{ work: 'item-7' }],
    });
    expect(await readSightings(dir)).toMatchObject([
      { work: 'item-7', from: 'finish', ways: [page.page] },
    ]);
    expect(queue.staged('b1')).toEqual([]);
    expect((await git.run(dir, ['log', '-1', '--format=%s'])).trim()).toBe(
      WAY_ADDED_MESSAGE,
    );
    expect(await status()).toBe('');
    const after = await kept();
    for (const said of typed) expect(after).not.toContain(said);
  }, 660_000);

  it('says which steps of a way the work was given were carried out, not the one that was only talked about', async () => {
    const { dir, git, status, queue, ended, answer, kept } = await lookBack(
      'followed',
      { said: GIVEN_SAID, did: GIVEN_DID },
      true,
    );
    expect(ended).toMatchObject({ status: 'done', error: null });
    expect(await status()).toBe('');
    const files = await fs.readdir(path.join(dir, WAY_USES_DIR));
    expect(files).toEqual(['item-7-aaaaaaaa.json']);
    const text = await fs.readFile(
      path.join(dir, WAY_USES_DIR, files[0]),
      'utf8',
    );
    expect(JSON.parse(text)).toEqual({
      format: 1,
      work: 'item-7',
      title: 'Invoice shows the wrong total',
      at: expect.any(String),
      install: 'aaaaaaaa',
      by: 'person',
      ways: [{ page: GIVEN, steps: [1, 2, 3], of: 4 }],
      end: null,
      endAt: null,
    });
    expect((await git.run(dir, ['log', '--format=%s'])).split('\n')).toContain(
      WAYS_USED_MESSAGE,
    );
    // Its end is still to come.
    expect(queue.watched()).toMatchObject([{ work: 'item-7', taskId: 't1' }]);
    const [row] = await readWays(dir);
    expect(row).toMatchObject({
      page: GIVEN,
      steps: GIVEN_STEPS,
      state: 'trying',
      record: { used: 1, good: 0, mixed: 0, bad: 0, open: 1 },
    });
    expect(row.record.steps.map((s) => s.followed)).toEqual([1, 1, 1, 0]);

    // Nothing of what either of them said, nor of the case itself, is kept anywhere.
    const { ways = [] } = answerJson(answer) as { ways?: { quote: string }[] };
    const said = [
      ...sentencesOf([...GIVEN_SAID, ...GIVEN_DID.map(([text]) => text)]),
      ...ways.map((w) => flat(w.quote)),
    ].filter(isLong);
    const looked = await kept();
    for (const s of [...said, INVOICE]) expect(looked).not.toContain(s);
  }, 660_000);
});
