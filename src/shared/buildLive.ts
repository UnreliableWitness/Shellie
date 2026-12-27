/**
 * What goes on in a build at this moment, and what went on before it: what main tells a window that follows the build
 * (`build:log`, `build:live`). Main keeps it (`buildLive.ts`), the log also in a file beside the run logs.
 *
 * All text is for the page as it is: without secrets and without this computer's folders. It stays on this computer:
 * never in telemetry, on the item, in the brain or in a pull request.
 */

/**
 * What Shellie or an agent is at, in the order a build has them. `understand` comes once, and again when it was stuck. `direction` comes first
 * after a person handed the build back. `tests-before`, `commits` and `tests` come again with
 * each round, `tidy` comes once at most, and `pulls` when a person pressed.
 */
export type BuildPhase =
  | 'worktree'
  | 'setup'
  | 'start-item'
  | 'tests-before'
  | 'look'
  | 'understand'
  | 'direction'
  | 'agent'
  | 'tidy'
  | 'commits'
  | 'tests'
  | 'review'
  | 'pulls';

export type BuildNow = {
  what: BuildPhase;
  /** The repository whose tests run; null when it is of all of them. */
  repo: string | null;
  /** The round, counted from 1; 0 before the first. */
  round: number;
  /** The part of it that goes on: a step or a command of the setup. */
  detail: string | null;
  /** Since when, as an ISO time. */
  since: string;
  /** How long it may take from `since` on; null when nothing ends it. */
  limitMs: number | null;
  /** Of an agent: it said or did something in this call. */
  spoken: boolean;
  /** When anything was last heard of it. */
  heardAt: string;
  /** It is ended after so long without a word; null while that is not so, as while a command of the agent runs. */
  quietMs: number | null;
};

/** What the command that runs now printed. */
export type BuildOutput = {
  command: string | null;
  /** The last lines, at most `OUTPUT_LINES`, as a terminal would show them. */
  lines: string[];
  /** The tab it runs in, for "Open the Setup tab"; null for what has no tab. */
  terminalId: string | null;
};

export type BuildLogLine = {
  /** Its place in the log. A line that comes again with the same number takes the place of the first. */
  n: number;
  /** An ISO time; null for a line made of an old run log, which has none. */
  at: string | null;
  who: 'shellie' | 'builder' | 'reviewer';
  /**
   * `mark`: a round began, or what something came to. `phase`: Shellie's work, and what it came to. `step`: a part of
   * a phase. `did`: what an agent read, edited or ran. `said`: the agent's own words.
   */
  kind: 'mark' | 'phase' | 'step' | 'did' | 'said';
  text: string;
  /** It goes on still. */
  open?: true;
  /** How long it took. */
  ms?: number;
  tone?: 'good' | 'bad' | 'warn';
};

/** The answer of `build:log`: all of it. */
export type BuildLive = {
  /** Grows with every change: what is older than what a page has, is dropped. */
  seq: number;
  /** Null while nothing goes on. */
  now: BuildNow | null;
  output: BuildOutput | null;
  /** Oldest first, at most `LIVE_LINES`. */
  lines: BuildLogLine[];
  /** More may come. */
  going: boolean;
};

/** The event `build:live`: what changed since the one before, at most every `TELL_MS`. */
export type BuildLiveChange = {
  project: string;
  buildId: string;
  seq: number;
  now: BuildNow | null;
  /** Left out when it is as it was. */
  output?: BuildOutput | null;
  /** The new and the changed lines only. */
  lines: BuildLogLine[];
};

/** Lines of a build's log that are kept. */
export const LIVE_LINES = 500;
export const OUTPUT_LINES = 200;
/** The characters of a line of output, of what an agent says, and of a command that is shown. */
export const OUTPUT_LINE_MAX = 500;
export const SAID_MAX = 400;
export const COMMAND_MAX = 200;
/** The shortest time between two updates of a window. */
export const TELL_MS = 500;
/** From when on a page says that nothing new came. */
export const QUIET_AFTER_MS = 60_000;
/** The setup of a bot's task may take so long, with its commands. A person's own has no limit. */
export const SETUP_MAX_MS = 60 * 60_000;

/** What goes on, in words: the head of the page's block, and the line in the log. */
export function phaseWords(
  p: Pick<BuildNow, 'what' | 'repo'> & { spoken?: boolean },
): string {
  const where = p.repo ? ` in ${p.repo}` : '';
  switch (p.what) {
    case 'worktree':
      return 'Making the worktree';
    case 'setup':
      return 'Running the project’s setup';
    case 'start-item':
      return 'Starting the work item';
    case 'tests-before':
      return `Running the tests before the change${where}`;
    case 'look':
      return 'Looking at the log of the running app';
    case 'understand':
      return p.spoken === false
        ? 'Waiting for the builder’s first word'
        : 'The builder looks for what is going on';
    case 'direction':
      return 'Taking in what you decided';
    case 'agent':
      return p.spoken === false
        ? 'Waiting for the builder’s first word'
        : 'The builder works';
    case 'tidy':
      return 'Tidying up the change';
    case 'commits':
      return 'Looking at the commits';
    case 'tests':
      return `Running the tests${where}`;
    case 'review':
      return p.spoken === false
        ? 'Waiting for the reviewer’s first word'
        : 'The reviewer reads the change';
    case 'pulls':
      return 'Opening the pull requests';
  }
}

/** The log with lines that are new or changed; the same one when there are none. */
export function withLines(
  log: BuildLogLine[],
  changed: BuildLogLine[],
): BuildLogLine[] {
  if (changed.length === 0) return log;
  const by = new Map(log.map((l) => [l.n, l]));
  for (const l of changed) by.set(l.n, l);
  return [...by.values()].toSorted((a, b) => a.n - b.n).slice(-LIVE_LINES);
}

/** What a page has after a change; the same when the change is an old one. */
export function withChange(
  live: BuildLive,
  c: Pick<BuildLiveChange, 'seq' | 'now' | 'output' | 'lines'>,
): BuildLive {
  if (c.seq <= live.seq) return live;
  return {
    seq: c.seq,
    now: c.now,
    output: c.output === undefined ? live.output : c.output,
    lines: withLines(live.lines, c.lines),
    going: live.going || c.now !== null,
  };
}
