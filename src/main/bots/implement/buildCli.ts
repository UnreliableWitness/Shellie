import type { BudgetTokens } from '../../../shared/budget';
import type { Task } from '../../../shared/types';
import { obj } from '../report';
import type { Heard } from './pipeline';

/** What the builder and the reviewer of the Implementer need of an agent program, and what each of them shares. */

export type BuildAgentCall = {
  task: Task;
  build: { id: string; bot: string };
  /** The bot's model (`claude-code:sonnet`). */
  model: string;
  prompt: string;
  /**
   * The folder the prompt names for the report, for this call only: it is emptied first. Outside every worktree, and
   * for a reviewer outside the bots' folder too, or the ledger counts it as the bot's and not as the task's.
   */
  out: string;
  /** Its hours do not count (`isUnbilled`). */
  practising: boolean;
  log: { project: string; id: string };
  /** Takes secret values out of a text (`LeakWatch.mask`). */
  mask: (text: string) => string;
  heard: Heard & {
    /** A helper of the agent has a session of its own (OpenCode). */
    helper?: (id: string) => Promise<void>;
  };
  /** Aborted with a `BotLimitReached` as its reason, the call ended at a limit. */
  signal: AbortSignal;
  /**
   * Each line the agent prints, masked (`agentSaid`). `quietMs`: it is ended after so long without another one; null
   * while a tool of it runs.
   */
  onLine?: (line: string, quietMs: number | null) => void;
} & (
  | {
      kind: 'build';
      resume: string | null;
      /** `BuildAsk.timeLeftMs`: the call's time limit. */
      timeLeftMs: number;
    }
  /** `work`: where the reviewer stands, a sibling of `out` that holds the item and the diffs. Always a new session. */
  | {
      kind: 'review';
      work: string;
      /**
       * It looks at the log of the running app instead: with this one way to read it, and without a tool that writes. Its
       * report is its last word.
       */
      look?: LookWay;
    }
);

/** Where an agent reads through Shellie (`lookServer.ts`). */
export type LookWay = { url: string; headers: { authorization: string } };

/** What the report of a call is known by. */
export type ReportKind = 'build' | 'review' | 'look';
export const reportKind = (o: BuildAgentCall): ReportKind =>
  o.kind === 'review' && o.look ? 'look' : o.kind;
const REPORT_HAS: Record<ReportKind, string> = {
  build: 'result',
  review: 'criteria',
  look: 'found',
};

/** An agent that is to be started. */
export type Started = {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** A text in its command that nothing else under Shellie has (`watchGroups`). */
  named: string;
  /** Values that may be in nothing that is logged or told. */
  secrets?: string[];
  /** What the agent said since the last look beside its output, as lines. */
  follow?: () => string[];
  /** Whether what holds the agent to its rules is there. */
  ready?: () => boolean;
};

/** How the agent says its last turn ended: `failed` null when it ended well. */
export type Ended = { failed: string | null; limit: boolean };

/** What an agent's output says as it comes. */
export type Listener = {
  readonly session: string | null;
  /** Null while its last turn did not end. */
  readonly result: Ended | null;
  /** False: the line is no sign that the agent goes on. */
  take: (line: string) => void | false;
  /** The report when it said it, at the very end, instead of writing the file. */
  said: () => string | null;
  toolRuns: () => boolean;
  inBackground: () => boolean;
  /** Its last word was that it waits for a command in the background. */
  leftRunning: () => boolean;
  /** Its last turn ended without a word. */
  silent?: () => boolean;
  /** It is to be ended at once: `result` says why. */
  over?: () => boolean;
  /** The sessions of the helpers it started. */
  helpers?: () => string[];
  used: () => { tokens: number; eur: number | null };
};

export type BuildCli = {
  name: string;
  /** The program as a person types it. */
  program: string;
  /** Null: the agent makes the id itself, and `Listener.session` says it. */
  newSession: () => string | null;
  /** Whether the call can go on in it. */
  sessionExists: (id: string, o: BuildAgentCall) => boolean | Promise<boolean>;
  /** `session` null: a new one. `mark` is the call's own (`Heard.mark`). */
  start: (
    o: BuildAgentCall,
    session: string | null,
    mark: string,
  ) => Promise<Started>;
  /** Takes away what `start` made for the call. */
  clean?: (o: BuildAgentCall) => Promise<void>;
  listen: (o: BuildAgentCall, resumed: boolean, started: Started) => Listener;
  /** The line as it may be kept. */
  tidy?: (line: string) => string;
  /** Whether what it says at its end is that it does not have the session it had to go on in. */
  saysGone: (why: string) => boolean;
};

/** The commands that send something to a remote. */
export const PUSHES = [
  'git push',
  'git.exe push',
  'git send-pack',
  'git subtree push',
  'git lfs push',
  'gh pr create',
  'gh pr merge',
  'az repos pr create',
];

export const START =
  'You work on it by yourself: nobody watches or answers. The first message says what to do.';

export type Env = Record<string, unknown>;

const NO_PUSH = 'shellie-does-the-pushing://no';

/**
 * Lets no push arrive, after what any of `envs` already tells git. `origin` and each of `remotes` get an address that
 * does not work; the empty one first clears a push address of the clone's own (git 2.46 and later). Any other address,
 * also one written out in full, is given that beginning when it is pushed to. Fetching is as it was. What stays open: a
 * remote with a push address of its own that is made later, and an address that the person's git settings rewrite for
 * pushing (git takes the longest that fits).
 */
export function pushNowhere(
  remotes: string[],
  ...envs: Env[]
): Record<string, string> {
  const at = Math.max(
    0,
    ...envs
      .map((e) => Number(e.GIT_CONFIG_COUNT ?? 0))
      .filter(Number.isSafeInteger),
  );
  const entries = [
    ...[...new Set(['origin', ...remotes])].flatMap((r) => [
      [`remote.${r}.pushurl`, ''],
      [`remote.${r}.pushurl`, NO_PUSH],
    ]),
    [`url.${NO_PUSH}/.pushInsteadOf`, ''],
  ];
  return {
    GIT_CONFIG_COUNT: String(at + entries.length),
    ...Object.fromEntries(
      entries.flatMap(([key, value], i) => [
        [`GIT_CONFIG_KEY_${at + i}`, key],
        [`GIT_CONFIG_VALUE_${at + i}`, value],
      ]),
    ),
  };
}

export const rows = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.map(obj).filter((x) => x !== null) : [];

/** The fenced blocks of a text, whatever language they name. */
function fencedBlocks(text: string): string[] {
  const blocks: string[] = [];
  let open: { fence: string; lines: string[] } | null = null;
  for (const line of text.split(/\r?\n/)) {
    const fence = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!open) {
      if (fence) open = { fence: fence[1], lines: [] };
    } else if (fence?.[1].startsWith(open.fence) && fence[2].trim() === '') {
      blocks.push(open.lines.join('\n'));
      open = null;
    } else open.lines.push(line);
  }
  return blocks;
}

/** The last JSON in a text that looks like the report of this kind of call: fenced, else the whole of the text. */
export function lastReport(text: string, kind: ReportKind): string | null {
  const whole = text.slice(
    Math.max(text.indexOf('{'), 0),
    text.lastIndexOf('}') + 1,
  );
  return (
    [whole, ...fencedBlocks(text)].findLast((c) => {
      try {
        const r = obj(JSON.parse(c));
        return r !== null && REPORT_HAS[kind] in r;
      } catch {
        return false;
      }
    }) ?? null
  );
}

export type ByModel = Record<string, BudgetTokens>;

/** Two counts of the same use, each of which can miss a part: the most of either. */
export function mostOf(a: ByModel, b: ByModel): ByModel {
  const all = { ...a };
  for (const [model, t] of Object.entries(b)) {
    const most = { ...(all[model] ?? t) };
    for (const k of Object.keys(t) as (keyof BudgetTokens)[])
      most[k] = Math.max(most[k], t[k]);
    all[model] = most;
  }
  return all;
}
