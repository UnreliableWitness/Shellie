import { noCodexDeps } from '../../test-helpers/codex';
import { BrainOptionsSchema } from '../../../shared/brain';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isBrainModel, type BrainJob } from '../../../shared/brain';
import {
  ratioWords,
  stepsText,
  useFile,
  WAY_USES_DIR,
  type WayStep,
  type WayUse,
  type WayWords,
} from '../../../shared/ways';
import { claudeStreamResult, isClaudeResultLine } from '../../ask/steps';
import { createPlatform } from '../../platform';
import { GitClient } from '../../services/GitClient';
import { runWithInput } from '../../agents/run';
import { answerJson } from '../project/relate';
import { WAY_ADDED_MESSAGE, WAYS_USED_MESSAGE } from '../brainCommits';
import { BrainJobRunner, brainJobEnv } from '../jobs';
import { commitPaths } from '../ontology/hooks';
import { scaffoldBrain } from '../scaffold';
import { TEMPLATES_VERSION } from '../templates';
import { reflectAnswer } from './reflect';
import { readSightings, readWays, wayPageText } from './store';
import { createWaysActions } from './training';
import { createWaysHooks } from './waysHooks';
import { WaysQueue, type WorkToLearn } from './WaysQueue';
import { workTurnsOf } from './workTurns';

/**
 * Real `ways` jobs: a real model reads a made-up session, made-up comments or made-up ways, and the hooks, the runner
 * and the brain are the app's own.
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

/** The third case's reviewers: two ask for the same habit, the last for something of this one change. */
const COMMENTS = [
  {
    text: 'This message only says that saving failed. Somebody who reads it has no idea what to do next, so tell them what they can try.',
    file: 'src/import/ImportPage.tsx',
  },
  {
    text: 'Same problem here: "Error 17" means nothing to the people who use this page. Say in plain words what went wrong and how they can solve it.',
    file: 'src/export/ExportPage.tsx',
  },
  {
    text: 'Typo in this label: "Recieved on" should be "Received on".',
    file: 'src/import/columns.ts',
  },
];

/** The fourth case's ways: the first two say the same in other words. */
const step = (what: string, needs = ''): WayStep => ({
  do: what,
  needs,
  outside: false,
});
const SAME = [
  'wiki/way-invoice-total-wrong.md',
  'wiki/way-customer-disputes-an-amount.md',
];
const FOUR: Record<string, WayWords> = {
  [SAME[0]]: {
    when: 'a customer says the total on an invoice is wrong',
    steps: [
      step('Get the invoice as the billing system has it.'),
      step('Compare its lines with those of our own export.'),
      step('Write a test that shows the difference before changing the code.'),
    ],
    ends: 'the totals of both systems are the same',
  },
  [SAME[1]]: {
    when: 'a customer disputes the amount they were invoiced',
    steps: [
      step('Look the invoice up in the billing system.'),
      step('Lay its lines next to the ones we exported.'),
      step('Prove the difference with a failing test, then fix it.'),
    ],
    ends: 'billing and our export give the same total',
  },
  'wiki/way-a-package-is-updated.md': {
    when: 'a package the app depends on is updated',
    steps: [
      step('Read in its release notes what changed.'),
      step('Start the app and open every screen that uses it.'),
    ],
    ends: 'every screen looks and works as before',
  },
  'wiki/way-a-new-screen-is-asked.md': {
    when: 'a new screen is asked for',
    steps: [
      step('Make a mockup of it and have that approved.'),
      step('Build it from the components the app has.'),
      step('Look at it in the light and in the dark theme.'),
    ],
    ends: 'the screen looks as the approved mockup',
  },
};

/**
 * The fifth case's ways: work with the first costs about twice what other work costs, the second was given six times and
 * never followed, as its `when` takes in every screen. The other two are ordinary.
 */
const DEAR = 'wiki/way-a-report-gets-a-new-column.md';
const NEVER = 'wiki/way-something-on-a-screen-changes.md';
const WORDS = 'wiki/way-words-on-a-screen-are-reworded.md';
const PACKAGE = 'wiki/way-a-package-is-updated.md';
const FIGURED: Record<string, WayWords> = {
  [DEAR]: {
    when: 'a report gets a new column',
    steps: [
      step('Run the report on a copy of last month.'),
      step('Add the column and run it on the same copy again.'),
      step('Lay both reports side by side and explain every difference.'),
    ],
    ends: 'only the new column differs',
  },
  [NEVER]: {
    when: 'something on a screen changes',
    steps: [
      step('Use the shared date picker for the date field.'),
      step('Keep the date in UTC and show it in the time zone of the reader.'),
      step('Try the date field on the two days the clock changes.'),
    ],
    ends: 'the date is the same day in every time zone',
  },
  [WORDS]: {
    when: 'the words on a screen are reworded',
    steps: [
      step('Change the words in the list of texts, not on the screen itself.'),
      step('Ask for the new words in every language the app has.'),
    ],
    ends: 'no language shows the old words',
  },
  [PACKAGE]: FOUR['wiki/way-a-package-is-updated.md'],
};
/** Work that ended in the last weeks: which way it followed, what it cost, and which others it was given. */
const worked = (
  page: string,
  eur: number,
  titles: string[],
  given: string[] = [],
): WayUse[] =>
  titles.map((title, i) => {
    const at = new Date(Date.now() - (i + 2) * 24 * 3600 * 1000).toISOString();
    const { length: of } = FIGURED[page].steps;
    return {
      format: 1,
      work: `item-${title.toLowerCase().replaceAll(' ', '-')}`,
      title,
      at,
      install: 'aaaaaaaa',
      by: 'person',
      ways: [{ page, steps: Array.from({ length: of }, (_, n) => n + 1), of }],
      end: 'good',
      endAt: at,
      given: [page, ...given],
      looked: true,
      size: 'm',
      cost: { tokens: 400_000, eur },
      days: 2,
      rounds: 0,
    };
  });
const USES: WayUse[] = [
  ...worked(DEAR, 4.2, [
    'Margin in the monthly sales report',
    'Region in the stock report',
    'Order count in the customer report',
    'Discount in the invoice report',
    'Supplier in the purchase report',
    'Weight in the shipping report',
  ]),
  ...worked(
    WORDS,
    2,
    [
      'Call the Save button Keep',
      'Shorter text on the empty basket',
      'Say customer instead of client',
      'New heading on the settings screen',
      'Clearer label for the search box',
      'Friendlier words on the sign-in screen',
    ],
    [NEVER],
  ),
  ...worked(PACKAGE, 2, [
    'Update the chart package',
    'Update the table package',
    'Update the mail package',
  ]),
];

/**
 * The sixth case, a bot's session: it was given a way for a slow page, measured nothing of it, and found the cause by
 * another route of three commands. Its instructions say nothing of how.
 */
const SLOW = 'wiki/way-a-page-is-slow.md';
const SLOW_STEPS = [
  step('Ask the people who use the page since when it is slow.'),
  step('Read the release notes of that week and guess the change by its name.'),
  step('Take that change back and look at the page again.'),
];
const BOT_SAID = [
  'Build the work item in `task.md`: the orders page takes twelve seconds to open. Stay on this branch, and write your report when you are done.',
];
const BOT_RAN = [
  [
    'The ways I was given start by asking people, and I can measure it here. I time the page on a large set of made-up orders first.',
    'npm run test:bench -- orders-page',
  ],
  [
    'Eleven of the twelve seconds are one query. I look at how the database runs it.',
    'npm run test:explain -- orders-by-customer',
  ],
  [
    'It reads the whole table: there is no index on the customer. I added one in a migration and time the page again.',
    'npm run test:bench -- orders-page compare',
  ],
  [
    'The page opens in 0.4 seconds now, on the same set of orders. All tests pass. I used none of the steps of the way I was given: measuring showed the cause at once.',
    null,
  ],
] as const;

/** What was typed, and what the agent answered to each and ran first; of a bot's only the first turn is typed. */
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
  return did
    .flatMap(([text, command], i) => {
      const said = all.at(i);
      return [
        ...(said === undefined ? [] : [line('user', said)]),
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

/** Text as its words alone. */
const wordsOf = (s: string) =>
  (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');
/** Every eight words in a row of a text. */
const runsOf8 = (s: string): string[] => {
  const words = wordsOf(s).split(' ');
  return words.slice(7).map((_, i) => words.slice(i, i + 8).join(' '));
};

/** The numbers of every case so far, for SHELLIE_REAL_WAYS_OUT. */
const numbersOf: Record<string, unknown> = {};

describe.skipIf(!AGENT)('a real ways job', () => {
  let root: string | undefined;
  let runner: BrainJobRunner | undefined;
  afterEach(async () => {
    runner?.stop();
    if (root) await fs.rm(root, { recursive: true, force: true });
  });

  /**
   * Runs one job in a new brain that has these `pages` and `uses`, and with `signals` is asked about as one with skills
   * 27 (`signalsReady`, `ownReady`). `start` queues it; `session` is what there is to read of the
   * work, `comments` what its reviewers wrote.
   */
  const run = async (
    name: string,
    {
      pages = {},
      uses = [],
      signals = false,
      session: said = { said: [], did: [] },
      comments = [],
      start,
    }: {
      pages?: Record<string, WayWords>;
      uses?: WayUse[];
      signals?: boolean;
      session?: Session;
      comments?: typeof COMMENTS;
      start: (
        hooks: ReturnType<typeof createWaysHooks>,
        queue: WaysQueue,
      ) => Promise<unknown>;
    },
  ) => {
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
    expect(TEMPLATES_VERSION).toBeGreaterThanOrEqual(27);
    await scaffoldBrain(git, dir, 'Shop');
    for (const [page, words] of Object.entries(pages))
      await fs.writeFile(
        path.join(dir, page),
        wayPageText({ ...words, today: '2026-11-30' }),
      );
    if (Object.keys(pages).length)
      await commitPaths(git, dir, Object.keys(pages), WAY_ADDED_MESSAGE);
    const files = uses.map((u) => [useFile(u.work, u.install), u] as const);
    if (files.length) {
      await fs.mkdir(path.join(dir, WAY_USES_DIR), { recursive: true });
      for (const [file, use] of files)
        await fs.writeFile(path.join(dir, file), JSON.stringify(use));
      await commitPaths(
        git,
        dir,
        files.map(([file]) => file),
        WAYS_USED_MESSAGE,
      );
    }
    const head = async () => (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
    const status = async () =>
      (await git.run(dir, ['status', '--porcelain'])).trim();
    const before = await head();

    const ways = path.join(root, 'ways.json');
    const queue = new WaysQueue(ways);
    const turns = workTurnsOf({
      claudeFile: async () => session,
      opencode: async () => [],
    });
    const hooks = createWaysHooks({
      git,
      brainDir: () => dir,
      runner: () => runner!,
      queue,
      turns: (w) => turns(w.sessions),
      itemText: async () => '',
      matcher: () => null,
      usesReady: () => true,
      signalsReady: () => signals,
      ownReady: () => signals,
      comments: async () => ({ comments, repoIds: [] }),
      canReview: () => true,
      knows: () => true,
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
        usedToday: () => 0,
        cap: () => 500_000,
        brainDir: () => dir,
        model: () => MODEL,
        agent: () => 'claude',
        opencodeModel: () => null,
        ...noCodexDeps,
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
      start(hooks, queue).catch(reject);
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

  /** Runs the job on a session; `given`: the brain has that way and the work was given it. */
  const lookBack = (name: string, session: Session, given = false) => {
    const work: WorkToLearn = {
      brainId: 'b1',
      work: 'item-7',
      title: 'Invoice shows the wrong total',
      from: 'finish',
      sessions: [{ agent: 'claude', id: 's1' }],
      repoIds: [],
      ...(given && {
        given: [{ page: GIVEN, steps: GIVEN_STEPS.length }],
        taskId: 't1',
      }),
    };
    return run(name, {
      session,
      ...(given && {
        pages: {
          [GIVEN]: {
            when: 'a customer says the total on an invoice is wrong',
            steps: GIVEN_STEPS,
            ends: 'the totals of both systems are the same',
          },
        },
      }),
      start: (hooks) => hooks.learn(work),
    });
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
      automatic: async () => true,
    });
    expect(
      await actions.accept(
        {
          id: 'b1',
          path: dir,
          connectionId: 'c1',
          project: 'Shop',
          templatesVersion: 26,
          options: BrainOptionsSchema.parse({}),
          sharing: null,
        },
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

  it('makes one way of what two reviewers asked for, which waits for a look, and repeats none of them', async () => {
    const { head, status, before, queue, ended, staged, kept } = await run(
      'review',
      {
        comments: COMMENTS,
        start: async (hooks, waiting) => {
          const at = '2026-12-01T09:00:00.000Z';
          const watched = {
            brainId: 'b1',
            work: 'item-8',
            taskId: 't2',
            buildId: null,
            since: at,
          };
          // As the ends pass does for work that ended after a change was asked.
          await waiting.unwatch(watched, {
            ...watched,
            title: 'Import and export pages show errors',
            by: 'person',
          });
          hooks.startReviews();
        },
      },
    );
    expect(ended).toMatchObject({ status: 'done', error: null });
    expect(await head()).toBe(before);
    expect(await status()).toBe('');
    expect(queue.reviews()).toEqual([]);
    expect(staged).toMatchObject([
      { work: 'item-8', from: 'review', ways: [{ known: null }] },
    ]);
    expect(staged[0].ways).toHaveLength(1);
    const [way] = staged[0].ways;
    expect(way.steps.length).toBeGreaterThan(0);
    // What was about this one change is in no way.
    expect(`${way.when} ${way.ends} ${stepsText(way.steps)}`).not.toMatch(
      /typo|spell|label|rec(?:ie|ei)ved|error 17/i,
    );
    const looked = wordsOf(await kept());
    for (const { text } of COMMENTS)
      for (const words of runsOf8(text)) expect(looked).not.toContain(words);
  }, 660_000);

  it('proposes to make one way of two that say the same, and changes nothing itself', async () => {
    const { dir, head, status, before, ended, staged } = await run('reflect', {
      pages: FOUR,
      start: (hooks) => hooks.reflectPass('b1'),
    });
    expect(ended).toMatchObject({ status: 'done', error: null });
    expect(await head()).toBe(before);
    expect(await status()).toBe('');
    expect((await readWays(dir)).map((w) => w.state)).toEqual(
      Array(4).fill('trying'),
    );
    expect(staged).toMatchObject([{ from: 'reflect' }]);
    const merges = staged[0].ways.flatMap((w) => w.merge ?? []);
    expect(merges).toHaveLength(1);
    expect([merges[0].keep, ...merges[0].drop].toSorted()).toEqual(
      SAME.toSorted(),
    );
  }, 660_000);

  it('sees by the figures that the `when` of a way nobody follows is too wide', async () => {
    const { dir, head, status, before, ended, answer, staged } = await run(
      'figures',
      {
        pages: FIGURED,
        uses: USES,
        signals: true,
        start: (hooks) => hooks.reflectPass('b1'),
      },
    );
    // What it was shown.
    const rows = await readWays(dir);
    const byPage = new Map(rows.map((w) => [w.page, w]));
    expect(byPage.get(DEAR)?.state).toBe('costly');
    expect(ratioWords(byPage.get(DEAR)?.figures.cost ?? 0)).toBe('about twice');
    expect(byPage.get(NEVER)?.figures).toMatchObject({
      given: 6,
      followed: 0,
      otherWay: { n: 6, good: 6 },
    });

    expect(ended).toMatchObject({ status: 'done', error: null });
    expect(await head()).toBe(before);
    expect(await status()).toBe('');
    // Nothing it proposed was dropped by a check.
    const found = reflectAnswer(answer, rows);
    expect(found).not.toBeNull();
    expect(Object.values(found!.dropped)).toEqual(
      Object.values(found!.dropped).map(() => 0),
    );
    expect(staged.flatMap((s) => s.ways)).toHaveLength(
      found!.merges.length + found!.sharper.length,
    );
    expect(found!.sharper.map((s) => s.page)).toContain(NEVER);
  }, 660_000);

  it('learns the route a bot took instead of the way it was given, and holds it for the end of its work', async () => {
    const { dir, status, queue, ended, answer, staged, kept } = await run(
      'own',
      {
        pages: {
          [SLOW]: {
            when: 'a page of the app is slow',
            steps: SLOW_STEPS,
            ends: 'the page opens as fast as before',
          },
        },
        signals: true,
        session: { said: BOT_SAID, did: BOT_RAN },
        start: (hooks) =>
          hooks.learn({
            brainId: 'b1',
            work: 'item-9',
            title: 'The orders page opens slowly',
            from: 'finish',
            sessions: [{ agent: 'claude', id: 's1' }],
            repoIds: [],
            by: 'bot',
            given: [{ page: SLOW, steps: SLOW_STEPS.length, full: true }],
            taskId: 't9',
            buildId: 'b9',
          }),
      },
    );
    expect(ended).toMatchObject({ status: 'done', error: null });
    expect(await status()).toBe('');
    // It followed nothing of the way it was given.
    const [file] = await fs.readdir(path.join(dir, WAY_USES_DIR));
    expect(
      JSON.parse(await fs.readFile(path.join(dir, WAY_USES_DIR, file), 'utf8')),
    ).toMatchObject({ by: 'bot', given: [SLOW], ways: [], looked: true });
    const { used = [] } = answerJson(answer) as { used?: { page: string }[] };
    expect(used.map((u) => u.page)).not.toContain(SLOW);

    // Nothing waits for a look before the work ended, and then its route does.
    expect(staged).toEqual([]);
    const [watch] = queue.watched();
    expect(watch).toMatchObject({ work: 'item-9', taskId: 't9' });
    expect(await queue.unwatch(watch, null, ['bot'])).toBe(true);
    const ways = queue.staged('b1').flatMap((s) => s.ways);
    expect(ways).toHaveLength(1);
    const [way] = ways;
    expect(way.own).toBe(true);
    expect([null, SLOW]).toContain(way.known);
    expect(stepsText(way.steps)).toMatch(/`[^`]*npm run test:bench[^`]*`/);
    expect(stepsText(way.steps)).toMatch(/`[^`]*test:explain[^`]*`/);
    const looked = wordsOf(await kept());
    for (const words of BOT_SAID.flatMap(runsOf8))
      expect(looked).not.toContain(words);
  }, 660_000);
});
