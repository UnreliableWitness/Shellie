import {
  BUILD_REFUSALS,
  finishWaitsWords as finishWaitsShared,
  NEW_CONVERSATION,
  YOU_STOPPED,
  type BuildAct,
  type BuildCheckView,
  type BuildCriterionView,
  type BuildFindingView,
  type BuildRoundView,
  type BuildStepState,
  type BuildView,
  type TaskBotWork,
} from '../../../shared/buildView';
import type { BuildIdea } from '../../../shared/botBuild';
import { NUMBERS } from '../../../shared/botImplement';
import { eur, hhmm, plural } from '../../format';
import { clip } from '../../../shared/text';
import { inSentence, whenWords, type BotLine } from './botWords';

/**
 * What the pages say of a build of the Implementer, and which buttons they give: one place for the run's page and the
 * task's Bot view, so that a state never has two names.
 */

/** A button of a build: something done with it, or a place it opens. */
export type BuildButton = BuildAct | 'task' | 'changes';

export type BuildHead = {
  tone: BotLine['tone'];
  head: string;
  /** A sentence each. */
  words: string[];
  /** What the bot asks, when it is stuck. */
  question: string | null;
  /** What the buttons do, where their names do not say it all. */
  note: string | null;
};

/** Whether the bot has the task: until it is done, stuck or let go, a person cannot finish it. */
export const isGoing = (b: Pick<BuildView, 'state'>): boolean =>
  b.state === 'running' || b.state === 'waiting';

/** The bot has nothing to do with the task any more: it is the person's. */
export const isHandedOver = (b: Pick<BuildView, 'state'>): boolean =>
  b.state === 'taken-over' || b.state === 'let-go';

/** A person has it for a while, and its task is there to work in: they hand it back or keep it. */
export const youHave = (b: Pick<BuildView, 'has' | 'canHandBack'>): boolean =>
  b.has !== null && b.canHandBack;

/**
 * Whether Finish waits, for the bot or for the person who has the build. `build` is null while it is not read yet: then only what surely ended, or waits
 * for the person, lets Finish through, and main has the last word.
 */
export const finishWaits = (
  work: TaskBotWork | undefined,
  build: Pick<BuildView, 'state' | 'has'> | null,
): boolean =>
  build
    ? isGoing(build) || build.has !== null
    : work !== undefined && !work.yours;

/** Why Finish waits, as the task's Bot view and the Finish page say it, in the words main refuses with. */
export const finishWaitsWords = (
  bot: string,
  build: Pick<BuildView, 'waits' | 'has' | 'canKeep'> | null,
): string =>
  build?.has
    ? BUILD_REFUSALS.has
    : // One that nobody has can be kept only while the bot makes its task.
      finishWaitsShared(bot, !build?.waits, build?.canKeep);

/** What a setup that failed again and again comes to. */
export const holdsRepositoryWords = (repository: string): string =>
  `Nothing is built in ${repository} until you try this one again, or its setup changes.`;

const roundsWords = (n: number): string =>
  `${NUMBERS[n] ?? n} ${n === 1 ? 'round' : 'rounds'}`;

const WAITING_HEADS = {
  person: 'Waiting for you',
  limit: 'Waiting for its limit',
  paused: 'Paused',
  connection: 'Waiting for the connection',
  computer: 'Waiting',
  restart: 'Going on in a moment',
} as const;

const PRACTISING =
  'The bot is practising: the item stays as it is, and nothing leaves this computer until you open the pull request or keep the task.';
const KEPT_COUNTS =
  'as yours, so no bot builds it, and what this build cost counts for the customer';
/** What `Keep the task` costs. Take over is for a while, and marks and counts nothing. */
const keepNote = (b: BuildView): string | null =>
  b.practising && b.canKeep && !b.has
    ? `Keep the task marks the item ${KEPT_COUNTS} from then on.`
    : null;

/** What goes on while a person has it, a sentence each. */
const hasWords = (b: BuildView): (string | false)[] => [
  'The bot waits.',
  b.has?.holdsLane === true && 'Nothing else is built on this computer.',
  b.practising &&
    'Your own hours count for the customer now; what the bot did counts once it is used.',
];

/** What Hand back does, under its question. */
export const handBackWords = (b: Pick<BuildView, 'tabNote'>): string =>
  b.tabNote === NEW_CONVERSATION
    ? 'It sees what you changed, but not what you said in the terminal, as that is a conversation of its own. Write that below.'
    : 'It goes on in the same conversation, with what you said and changed there.';

/** What Keep it means, under its question. */
export function keepWords(b: BuildView): string[] {
  const done = 'The bot is done with it and the task is yours.';
  // One that changes its open pull request was used already, and goes by how that ends.
  if (b.asked?.state === 'working')
    return [
      `${done} The pull request stays as it is now, and the bot leaves it alone.`,
    ];
  return [
    `${done} It counts as taken over.`,
    ...(b.practising ? [`The item is marked ${KEPT_COUNTS} from now on.`] : []),
  ];
}

/** "You steered it · 14:20, for 12 min"; with the day when that was not today. */
export function steeredWhen(
  s: Pick<BuildView['steers'][number], 'at' | 'ms'>,
  now: Date = new Date(),
): string {
  const at = whenWords(s.at, now).replace(/^today .*/, hhmm(s.at));
  return `You steered it · ${at}, for ${minutesShort(s.ms)}`;
}

/** The pull requests that are still to be opened; at least one while that is not known. */
export const pullsToOpen = (b: BuildView): number =>
  Math.max(1, b.repositories.filter((r) => r.changed).length - b.pulls.length);

/** The pull requests of a build whose work is done: how many are open still, else merged, else closed. */
const commentsWords = (n: number): string =>
  n === 1 ? 'a comment' : `${n} comments`;

function openedHead(b: BuildView): string {
  const all = b.pulls.length;
  const count = (status: BuildView['pulls'][number]['status']) =>
    b.pulls.filter((p) => p.status === status).length;
  const say = (n: number, what: string, still = '') =>
    n < all
      ? `${n} of ${all} pull requests ${n === 1 ? 'is' : 'are'} ${still}${what}`
      : `${all > 1 ? `${all} pull requests are` : 'The pull request is'} ${what}`;
  const open = count('active');
  if (open > 0) return say(open, 'open', 'still ');
  const merged = count('completed');
  return merged > 0 ? say(merged, 'merged') : say(all, 'closed');
}

/** What became of the task of a build that was let go. */
const TASK_AFTER: Record<NonNullable<BuildView['taskAfter']>, string> = {
  later:
    'Its task goes by itself a little later, if there is no work in it then.',
  finished: 'Its task was finished.',
  stays:
    'There is work in its task, or Shellie could not tell that there is none, so the task stayed. While it is there, no bot here takes the item.',
};

/** It looks for the cause, or got stuck on that; nothing is built yet. */
const isLooking = (b: BuildView): boolean =>
  b.steps.understand !== undefined &&
  b.steps.build === 'todo' &&
  b.steps.task === 'done';

/** Where a build stands, in a head and a few sentences. */
export function buildHead(b: BuildView): BuildHead {
  const say = (
    tone: BotLine['tone'],
    head: string,
    words: (string | null | false)[],
    more: Partial<BuildHead> = {},
  ): BuildHead => ({
    tone,
    head,
    words: words.filter((w): w is string => !!w),
    question: null,
    note: null,
    ...more,
  });
  if (youHave(b))
    return say(
      'calm',
      `You have #${b.item.itemId}`,
      [...hasWords(b), b.stuck?.reason ?? null],
      { question: b.stuck?.question ?? null, note: b.tabNote },
    );
  switch (b.state) {
    case 'running':
    case 'waiting': {
      const { waits } = b;
      if (!waits)
        return say(
          'work',
          b.asked?.state === 'working'
            ? `Changing it after ${commentsWords(b.asked.comments)}`
            : b.steps.task !== 'done'
              ? 'Making the task'
              : isLooking(b)
                ? 'Finding out what is going on'
                : b.steps.build !== 'done'
                  ? 'Building'
                  : 'Reviewing',
          [
            'It works in a task of its own. You can keep working; it goes on by itself and waits when you close Shellie.',
            b.practising && PRACTISING,
          ],
          { note: keepNote(b) },
        );
      if (!waits.yours)
        return say(
          waits.standsStill ? 'warn' : 'calm',
          WAITING_HEADS[waits.why],
          [waits.says, waits.holds ?? null],
          { note: keepNote(b) },
        );
      const stopped = waits.says === YOU_STOPPED;
      return say(
        'warn',
        stopped ? 'You stopped it' : WAITING_HEADS.person,
        [
          stopped
            ? b.taskId !== null && 'What it did so far is in its task.'
            : waits.says,
          waits.holds ?? null,
        ],
        { note: keepNote(b) },
      );
    }
    case 'ready': {
      const n = pullsToOpen(b);
      const open = b.pulls.length;
      const names = b.pulls.map((p) => p.repo).join(', ');
      if (b.taskId === null)
        return say('warn', 'Built, but its task is gone', [
          b.reason,
          b.canLetGo && 'Let it go, and the bot can take the item again.',
        ]);
      return say(
        'warn',
        open > 0
          ? `${open} of ${open + n} pull requests ${open === 1 ? 'is' : 'are'} made`
          : 'Built and reviewed. Open the pull request?',
        [
          open > 0 &&
            `Made in ${names}. The ${n > 1 ? 'others are' : 'other is'} not made yet.`,
          b.reason,
          open === 0 &&
            (b.practising
              ? PRACTISING
              : `No code has left this computer yet. The pull request${n > 1 ? 's are' : ' is'} made in your name and linked to the item.`),
        ],
      );
    }
    case 'stuck':
      return say(
        'bad',
        isLooking(b)
          ? 'Stuck before building'
          : b.round.now > 0
            ? `Stuck after ${roundsWords(b.round.now)}`
            : 'Stuck',
        [b.stuck?.reason ?? null],
        {
          question: b.stuck?.question ?? null,
          note:
            [
              b.canTakeOver &&
                `Take over opens a terminal in the task. ${b.tabNote ?? ''}`.trim(),
              b.canTryAgain &&
                (b.practising
                  ? 'Try again starts three new rounds.'
                  : 'Try again starts three new rounds, with the replies on the item.'),
            ]
              .filter(Boolean)
              .join(' ') || null,
        },
      );
    case 'opened':
      return say('on', openedHead(b), [
        'The bot is done with this item.',
        b.asked?.state === 'answered' &&
          `It changed it after ${commentsWords(b.asked.comments)}, and answered on the pull request.`,
      ]);
    case 'taken-over':
      return say(
        'calm',
        'Taken over',
        [
          'The bot is done with it. The task, and what it built there, is yours.',
        ],
        { note: b.canOpenTab ? b.tabNote : null },
      );
    case 'let-go':
      return say('calm', 'Let go', [
        b.reason,
        b.taskAfter && TASK_AFTER[b.taskAfter],
      ]);
    case 'failed':
      return say(
        'bad',
        b.steps.task === 'failed' ? 'The task could not be made' : 'It failed',
        [
          b.reason,
          'Nothing was built.',
          b.holdsRepository !== null && holdsRepositoryWords(b.holdsRepository),
        ],
      );
  }
}

/** The buttons of a build: the main one, those beside it, and those at the top of the page. */
export function buildButtons(b: BuildView): {
  main: BuildButton | null;
  beside: BuildButton[];
  top: BuildButton[];
} {
  const can: Record<BuildButton, boolean> = {
    openPulls: b.canOpenPulls,
    takeOver: b.canTakeOver,
    stop: b.canStop,
    tryAgain: b.canTryAgain,
    letGo: b.canLetGo,
    goOn: b.canGoOn,
    openTab: b.canOpenTab,
    handBack: b.canHandBack,
    keep: b.canKeep,
    task: b.taskId !== null,
    changes: b.taskId !== null,
  };
  const of = (card: BuildButton[], top: BuildButton[]) => {
    const [first, ...beside] = card.filter((x) => can[x]);
    // The changes are something to look at, never what the page is for.
    const main = first === undefined || first === 'changes' ? null : first;
    return {
      main,
      beside: main === null && first ? [first, ...beside] : beside,
      top: top.filter((x) => can[x]),
    };
  };
  if (youHave(b)) return of(['handBack', 'keep', 'openTab'], ['task', 'letGo']);
  switch (b.state) {
    case 'running':
    case 'waiting':
      // `keep` is there while the bot makes the task, and `takeOver` from then on.
      return b.waits?.yours
        ? of(['goOn'], ['task', 'takeOver', 'keep', 'letGo'])
        : // There is nothing to stop in what stands still.
          b.waits?.why === 'paused'
          ? of([], ['task', 'takeOver', 'keep', 'letGo'])
          : of([], ['task', 'takeOver', 'keep', 'stop']);
    case 'ready':
      return b.taskId === null
        ? of([], ['letGo'])
        : of(['openPulls', 'changes'], ['task', 'takeOver']);
    case 'stuck':
      return of(['takeOver', 'tryAgain'], ['task', 'letGo']);
    case 'failed':
      return of(['tryAgain'], ['task', 'letGo']);
    case 'taken-over':
      return of(['openTab'], ['task']);
    default:
      return of([], ['task']);
  }
}

/** What a button says. */
export function buttonWords(b: BuildView, button: BuildButton): string {
  switch (button) {
    case 'openPulls': {
      const n = pullsToOpen(b);
      if (b.pulls.length > 0)
        return `Open the other pull request${n > 1 ? 's' : ''}`;
      return n > 1 ? `Open ${n} pull requests` : 'Open the pull request';
    }
    case 'takeOver':
      return 'Take over';
    case 'stop':
      return 'Stop';
    case 'tryAgain':
      return 'Try again';
    case 'letGo':
      return 'Let it go';
    case 'goOn':
      return 'Go on';
    case 'openTab':
      return b.has ? 'Open the terminal' : 'Open the task’s tab';
    case 'handBack':
      return 'Hand back';
    case 'keep':
      return b.has ? 'Keep it' : 'Keep the task';
    case 'task':
      return 'Open the task';
    case 'changes':
      return 'See the changes';
  }
}

/** What the button says while its action runs. */
export const BUSY_WORDS: Record<BuildAct, string> = {
  openPulls: 'Opening…',
  takeOver: 'Taking over…',
  stop: 'Stopping…',
  tryAgain: 'Starting again…',
  letGo: 'Letting go…',
  goOn: 'Going on…',
  openTab: 'Opening…',
  handBack: 'Handing back…',
  keep: 'Keeping it…',
};

/** What stays and what goes when the bot lets go of an item. */
export const letGoWords = (b: BuildView): string[] => [
  b.practising
    ? 'The item stays as it is: the bot was practising.'
    : 'The bot’s tags come off the item, so it is new again for everybody. What the bot wrote on the item stays there.',
  b.taskId === null
    ? 'There is no task to remove.'
    : 'Its task goes too, unless there is work in it: then the task and that work stay.',
];

/** When it began, or how it ended and when: the line under the title. */
export function buildWhen(b: BuildView): string {
  const at = whenWords(b.endedAt ?? b.startedAt);
  switch (b.state) {
    case 'running':
    case 'waiting':
      return `Started ${whenWords(b.startedAt)}`;
    case 'ready':
    case 'opened':
      return `Finished ${at}`;
    case 'taken-over':
      return `Taken over ${at}`;
    case 'let-go':
      return `Let go ${at}`;
    default:
      return `Stopped ${at}`;
  }
}

/** "26 minutes", "1 hour 19 minutes". */
export function minutesWords(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 1) return 'Under a minute';
  const h = Math.floor(min / 60);
  return [
    h > 0 && plural(h, 'hour'),
    (min % 60 > 0 || h === 0) && plural(min % 60, 'minute'),
  ]
    .filter(Boolean)
    .join(' ');
}
/** The same in a row of a list: "22 min", "1 h 19 min". */
export const minutesShort = (ms: number): string =>
  minutesWords(ms)
    .replace(/^Under a minute$/, 'under 1 min')
    .replace(/ hours?/, ' h')
    .replace(/ minutes?/, ' min');

/** Tokens in millions as a limit is said: "20M", "18.1M". */
export const millions = (n: number): string =>
  `${(Math.max(0, n) / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;

/** The rounds since the last Try again. */
export const roundsNow = (b: BuildView) => b.rounds.filter((r) => !r.earlier);

type Tested = BuildCheckView & {
  test: NonNullable<BuildCheckView['test']>;
};
const testsOf = (found: BuildCheckView[]): Tested[] =>
  found.filter((c): c is Tested => c.what === 'tests' && c.test !== null);

/** What the tests came to after the last round, a part each: "502 tests pass", "no test command in shop-api". */
function testsSaid(b: BuildView): string[] {
  const tests = testsOf(b.rounds.at(-1)?.check.found ?? []);
  const where = (c: BuildCheckView) =>
    b.repositories.length > 1 ? ` in ${c.repo}` : '';
  const green = tests.filter((c) => c.came === 'ok');
  const counts = green.map((c) => c.test.passed);
  const known = counts.every((n) => n !== null);
  const passed = counts.reduce<number>((n, x) => n + (x ?? 0), 0);
  return [
    ...(green.length === 0
      ? []
      : known
        ? [`${plural(passed, 'test')} ${passed === 1 ? 'passes' : 'pass'}`]
        : ['the tests pass']),
    ...tests.flatMap((c): string[] => {
      const { failed, passed: ok } = c.test;
      const all = failed !== null && ok !== null ? failed + ok : null;
      const failing =
        failed === null
          ? `the tests fail${where(c)}`
          : `${failed}${all === null ? '' : ` of ${all}`} ${(all ?? failed) === 1 ? 'test' : 'tests'} ${failed === 1 ? 'fails' : 'fail'}${where(c)}`;
      switch (c.came) {
        case 'failed':
          return [failing];
        case 'red-before':
          return [`${failing}, red before the change too`];
        case 'no-command':
          return [`no test command${where(c)}`];
        case 'not-run':
          return [`the tests were not run${where(c)}`];
        case 'timed-out':
          return [`the tests took too long${where(c)}`];
        default:
          return [];
      }
    }),
  ];
}

/** How the tests were before anything was changed: what is not green always, green only while it builds. */
function testsBefore(b: BuildView): string | null {
  const bad = b.before.flatMap((t) => {
    const where = b.repositories.length > 1 ? ` in ${t.repo}` : '';
    switch (t.result) {
      case 'passed':
        return [];
      case 'failed':
        return [`tests were red before the change${where}`];
      case 'timed-out':
        return [`tests took too long before the change${where}`];
      case 'no-command':
        return [`no test command${where}`];
      case 'not-run':
        return [`tests were not run before the change${where}`];
    }
  });
  if (bad.length > 0) return bad.join(' · ');
  return isGoing(b) && b.before.length > 0
    ? 'tests were green before the change'
    : null;
}

export type BuildStepKey = keyof BuildView['steps'];
export type BuildStepRow = {
  key: BuildStepKey;
  state: BuildStepState;
  name: string;
  says: string;
  /** The agent works on this step, for so long in this round; null when nothing works on it now. */
  workedMs: number | null;
  /** How long what is finished took; null when that is not known. */
  took: string | null;
};

/** The state of a step for who does not see its dot. */
export const STEP_SAID: Record<BuildStepState, string> = {
  todo: 'to do',
  busy: 'going on now',
  waiting: 'waits',
  yours: 'waits for you',
  done: 'done',
  failed: 'did not work',
  stopped: 'stopped',
};

const NAMES: Record<BuildStepKey, { todo: string; now: string; done: string }> =
  {
    clear: { todo: 'Clear', now: 'Clear', done: 'Clear' },
    task: { todo: 'Task', now: 'Making the task', done: 'Task made' },
    understand: {
      todo: 'Understand',
      now: 'Understanding',
      done: 'Understood',
    },
    build: { todo: 'Build', now: 'Building', done: 'Built' },
    review: { todo: 'Review', now: 'Reviewing', done: 'Reviewed' },
    pullRequest: {
      todo: 'Pull request',
      now: 'Pull request',
      done: 'Pull request',
    },
  };

/** What the reviews of this try came to. */
function reviewSaid(b: BuildView): string {
  const rounds = roundsNow(b);
  const last = rounds.at(-1);
  // Only a later review that wants nothing fixed tells that it was.
  const good = rounds.findLastIndex((r) => r.review.state === 'done');
  const parts = rounds.flatMap((r, i) => {
    const fix = r.review.findings.filter((f) => f.kind === 'must-fix');
    const open = fix.filter((f) => f.answer === null).length;
    const answered = fix.length - open;
    return [
      ...(open > 0
        ? [
            r === last
              ? `${plural(open, 'thing')} still to fix`
              : `${plural(open, 'thing')} to fix in round ${r.number}${i < good ? ', fixed' : ''}`,
          ]
        : []),
      ...(answered > 0
        ? [`${plural(answered, 'thing')} in round ${r.number} not followed`]
        : []),
    ];
  });
  const notes = b.leftOpen.filter((f) => f.kind === 'note').length;
  if (notes > 0) parts.push(`${plural(notes, 'note')} left`);
  if (last && !last.review.finished) parts.unshift('The review was not done');
  return parts.join(' · ') || 'Nothing to fix';
}

const TIDYING: Record<NonNullable<BuildView['tidying']>, string> = {
  working: 'Tidying up the change',
  check: 'Shellie checks the tidied change',
  back: 'Going back to the version before',
};

/** How much of the cause a row has room for; the row opens the rest. */
const CAUSE_SHOWN = 140;

function stepSays(b: BuildView, key: BuildStepKey): string {
  const state = b.steps[key] ?? 'todo';
  const { now, of } = b.round;
  const over = !isGoing(b) && b.state !== 'ready' && b.state !== 'opened';
  const last = roundsNow(b).at(-1);
  switch (key) {
    case 'clear':
      return [
        `${plural(b.criteria.length, 'point')} to check`,
        b.repositories.map((r) => r.name).join(', '),
      ]
        .filter(Boolean)
        .join(' · ');
    case 'task': {
      if (state === 'busy')
        return b.setUp
          ? 'The tests before the change'
          : 'A worktree, and the project’s own setup';
      if (state !== 'done') return '';
      const branches = [
        ...new Set(b.repositories.flatMap((r) => r.branch ?? [])),
      ];
      return [
        b.taskId === null ? 'It is gone from this computer' : null,
        ...branches,
        testsBefore(b),
      ]
        .filter(Boolean)
        .join(' · ');
    }
    case 'understand': {
      const u = b.understanding;
      // A plan without a cause came with what a person decided as they handed it back.
      const since =
        u && u.plan.length > 0
          ? ' · it has a plan since you handed it back'
          : '';
      if (u?.came === 'understood') {
        if (u.cause) return clip(u.cause, CAUSE_SHOWN);
        return since
          ? 'Its plan after you handed it back'
          : 'It went on to build after you handed it back';
      }
      if (u?.came === 'time')
        return `Not done in its time, so it went on to build${since}`;
      if (u?.came === 'refused')
        return `It did not say what it found, so it went on to build${since}`;
      if (state === 'failed') return 'It could not tell what is going on';
      return isGoing(b) ? 'The cause and a plan, before anything is built' : '';
    }
    case 'build': {
      if (state === 'todo' || now === 0)
        return over || state !== 'todo' ? '' : `At most ${of} rounds`;
      if (state === 'stopped') return `Stopped in round ${now}`;
      if (state === 'done')
        return [plural(now, 'round'), ...testsSaid(b)].join(' · ');
      if (state === 'failed') {
        const others = (last?.check.found ?? [])
          .filter((c) => c.mustFix && c.what !== 'tests')
          .map((c) => `${c.repo}: ${inSentence(c.says).replace(/\.$/, '')}`);
        const why = [...testsSaid(b), ...others];
        const ended = last?.build.failed
          ? inSentence(last.build.failed).replace(/\.$/, '')
          : 'it could not go on';
        return [plural(now, 'round'), ...(why.length > 0 ? why : [ended])].join(
          ' · ',
        );
      }
      if (b.tidying)
        return `Round ${now} of at most ${of} · ${TIDYING[b.tidying]}`;
      return [
        `Round ${now} of at most ${of}`,
        state === 'busy' &&
          last?.check.state === 'busy' &&
          'Shellie checks it and runs the tests',
      ]
        .filter(Boolean)
        .join(' · ');
    }
    case 'review':
      if (state === 'todo')
        return over ? '' : 'By a fresh agent that did not write the code';
      if (state === 'done' || state === 'failed') return reviewSaid(b);
      return state === 'stopped'
        ? `Stopped in round ${now}`
        : `Round ${now} of at most ${of}`;
    case 'pullRequest': {
      if (b.state === 'ready' && b.taskId === null && b.pulls.length === 0)
        return 'There is nothing to open';
      if (b.pulls.length > 0 && state !== 'done')
        return `${b.pulls.length} of ${b.pulls.length + pullsToOpen(b)} made`;
      if (state === 'done') {
        const open = b.pulls.filter((p) => p.status === 'active').length;
        const all = b.pulls.length;
        if (open === 0) return 'None is open any more';
        return open === all ? 'Open' : `${open} of ${all} still open`;
      }
      if (state === 'yours') return 'Waiting for you';
      return over || state !== 'todo' ? '' : 'You open it';
    }
  }
}

const times = (...parts: [words: string, ms: number | null][]): string | null =>
  parts
    .flatMap(([words, ms]) =>
      ms === null || ms <= 0 ? [] : [`${words} ${minutesShort(ms)}`],
    )
    .join(', ') || null;

/** "built 22 min, checked 3 min, reviewed 5 min": what the parts of a round took. */
export const roundTook = (r: BuildRoundView): string | null =>
  times(
    ['built', r.build.workedMs],
    ['tidied up', r.tidy?.workedMs ?? null],
    ['checked', r.check.workedMs],
    ['reviewed', r.review.workedMs],
  );

function tookSaid(b: BuildView, key: BuildStepKey): string | null {
  const isOver = b.steps[key] === 'done' || b.steps[key] === 'failed';
  const sum = (of: (r: BuildRoundView) => number | null) =>
    roundsNow(b).reduce((n, r) => n + (of(r) ?? 0), 0);
  if (key === 'task')
    return times(
      ['worktree and setup', b.setUp ? b.took.setupMs : null],
      ['tests before the change', b.took.beforeMs],
    );
  if (key === 'understand' && b.understanding?.came)
    return times(['looked', b.understanding.workedMs]);
  if (key === 'build' && isOver)
    return times(
      ['built', sum((r) => r.build.workedMs)],
      ['tidied up', sum((r) => r.tidy?.workedMs ?? null)],
      ['checked', sum((r) => r.check.workedMs)],
    );
  if (key === 'review' && isOver)
    return times(['reviewed', sum((r) => r.review.workedMs)]);
  return null;
}

/** The steps of a build, as the rows of both pages. */
export function buildStepRows(b: BuildView): BuildStepRow[] {
  const last = roundsNow(b).at(-1);
  return (
    ['clear', 'task', 'understand', 'build', 'review', 'pullRequest'] as const
  ).flatMap((key) => {
    const state = b.steps[key];
    if (!state) return [];
    const names = NAMES[key];
    const isNow = state === 'busy' || state === 'waiting' || state === 'yours';
    const worked =
      key === 'build'
        ? last && last.build.workedMs + (last.tidy?.workedMs ?? 0)
        : key === 'review'
          ? last?.review.workedMs
          : key === 'understand'
            ? b.understanding?.workedMs
            : undefined;
    return [
      {
        key,
        state,
        name: isNow
          ? names.now
          : state === 'done' ||
              (state === 'failed' &&
                (key === 'review'
                  ? last?.review.finished
                  : key !== 'task' && key !== 'understand'))
            ? names.done
            : names.todo,
        says: stepSays(b, key),
        workedMs: isNow && worked !== undefined ? worked : null,
        took: tookSaid(b, key),
      },
    ];
  });
}

const IDEA_AS: Record<BuildIdea['as'], string> = {
  rule: 'A rule on this project',
  worked: 'Worked here before',
  try: 'Worth trying',
};
/** What a part of the plan or of the route came from: "Worked here before · 5 of 6 ended well". */
export const ideaWords = (idea: BuildIdea | null): string =>
  idea
    ? [
        IDEA_AS[idea.as],
        idea.ended > 0 ? `${idea.good} of ${idea.ended} ended well` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : 'Its own way';

export type CriterionRow = {
  tone: BotLine['tone'];
  /** The state for who does not see its dot. */
  said: string;
  /** Where it comes from, or what shows it. */
  shows: string[];
};

/** A point of what done means, with what shows it as far as the build came. */
export function criterionRow(c: BuildCriterionView): CriterionRow {
  const proof = c.built?.proof.trim() || null;
  const lines = (...xs: (string | null | false)[]) =>
    xs.filter((x): x is string => !!x);
  if (!c.reviewed)
    return c.built
      ? {
          tone: 'calm',
          said: 'not reviewed yet',
          shows: lines(proof ?? 'The builder did not say what shows it.'),
        }
      : { tone: 'calm', said: 'to do', shows: lines(c.from) };
  if (!c.reviewed.met)
    return {
      tone: 'bad',
      said: 'not met',
      shows: lines(
        `Not met${c.reviewed.says ? `: ${c.reviewed.says}` : ', says the review.'}`,
      ),
    };
  return c.reviewed.noLines
    ? {
        tone: 'warn',
        said: 'nothing shows it',
        shows: lines(proof, 'The review found no line that shows it.'),
      }
    : {
        tone: 'on',
        said: 'met, says the review',
        shows: lines(proof ?? c.reviewed.says),
      };
}

/** Where a finding is: "src/totals.ts:31", or null. */
export const placeOf = (f: BuildFindingView): string | null =>
  f.file ? `${f.file}${f.line === null ? '' : `:${f.line}`}` : null;

const inPlace = (f: BuildFindingView): string => {
  const place = placeOf(f);
  return place ? `${f.says} (${place})` : f.says;
};

/**
 * What nobody checked or fixed, a sentence each. A page always shows all of it: a build that is ready looks finished,
 * and this is what is not.
 */
export function leftOpenLines(b: BuildView): string[] {
  const last = b.rounds.at(-1);
  const found = last?.check.found ?? [];
  const names = (t: Tested['test']) =>
    t.failing && t.failing.length > 0
      ? ` ${t.failing.slice(0, 3).join(', ')}${t.failing.length > 3 ? ` and ${t.failing.length - 3} more` : ''}.`
      : '';
  const tests = testsOf(found).flatMap((c): string[] => {
    switch (c.came) {
      case 'no-command':
        return [
          `Shellie knows no test command in ${c.repo}, so it ran no tests there.`,
        ];
      case 'red-before':
        return [
          c.compared && !c.mustFix
            ? `The tests in ${c.repo} were red before the change, and fail in the same way now.${names(c.test)}`
            : c.compared
              ? `The tests in ${c.repo} were red before the change, and fail in another way now.${names(c.test)}`
              : `The tests in ${c.repo} were red before the change. Shellie cannot tell whether the change broke more.${names(c.test)}`,
        ];
      case 'not-run':
        return [`The tests in ${c.repo} were not run. ${c.says}`];
      case 'timed-out':
        return [`The tests in ${c.repo} took too long and were ended.`];
      default:
        return [];
    }
  });
  const files = found.flatMap((c) => {
    const n = c.files.length + c.moreFiles;
    // What the builder left is another round's work; past that, it is a person's.
    return c.what === 'clean' && n > 0 && b.steps.build === 'done'
      ? [
          `${plural(n, 'file')} in ${c.repo} ${n === 1 ? 'is' : 'are'} not committed, so not in the pull request: ${c.files.slice(0, 5).join(', ')}${n > 5 ? ` and ${n - 5} more` : ''}.`,
        ]
      : [];
  });
  const dropped = last
    ? last.review.dropped.mustFix + last.review.dropped.notes
    : 0;
  return [
    ...tests,
    ...files,
    ...(b.evidence?.length === 0
      ? ['The builder showed nothing it ran that proves the change works.']
      : []),
    ...b.unchecked,
    ...b.leftOpen.map((f) =>
      f.kind === 'must-fix'
        ? `The review wanted this fixed and the builder did not follow it: ${inPlace(f)}${f.answer ? ` Its reason: ${f.answer}` : ''}`
        : `Note from the review: ${inPlace(f)}${f.answer ? ` The builder’s answer: ${f.answer}` : ''}`,
    ),
    ...(dropped > 0
      ? [
          `The review named ${plural(dropped, 'more thing')} that Shellie left out: outside this change, or too many.`,
        ]
      : []),
  ];
}

const tokensWords = (n: number): string =>
  n < 50_000 ? `${n.toLocaleString('en-US')} tokens` : `${millions(n)} tokens`;
/** A context is told to the thousand: "142K tokens". */
const contextSize = (n: number): string =>
  n < 1000 ? `${n} tokens` : `${Math.round(n / 1000)}K tokens`;
/** The parts whose context is known, in the order they come, as "Building: 142K tokens". */
export const contextWords = (b: Pick<BuildView, 'used'>): string[] =>
  (
    [
      ['understand', 'Finding the cause'],
      ['build', 'Building'],
      ['tidy', 'Tidying up'],
      ['review', 'Reviewing'],
    ] as const
  ).flatMap(([part, name]) => {
    const n = b.used.peaks[part];
    return n ? [`${name}: ${contextSize(n)}`] : [];
  });
/** "largest context 142K tokens"; null when none is known. */
export function largestContext(b: Pick<BuildView, 'used'>): string | null {
  const most = Math.max(0, ...Object.values(b.used.peaks));
  return most > 0 ? `largest context ${contextSize(most)}` : null;
}
/** "1.9M tokens · €1.40". */
export const usedWords = (u: { tokens: number; eur: number | null }): string =>
  [tokensWords(u.tokens), u.eur === null ? null : eur(u.eur)]
    .filter(Boolean)
    .join(' · ');
