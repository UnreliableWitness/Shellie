import type { BotOutcome } from './botView';
import { eur, plural } from './text';
import { dayKey, dayStart } from './time';

/** What the figures need of a run on this computer. */
export type FigureRun = {
  startedAt: string;
  outcome: BotOutcome;
  tokens: number | null;
  eur: number | null;
  /** The bot was practising: it found the work itself and posted nothing. */
  shadow?: boolean;
  /** A person started it to see what the bot does. */
  try?: boolean;
  /** A try with a draft of the bot. */
  draft?: boolean;
};

/** One bot's last seven days on this computer. */
export type BotFigures = {
  /**
   * Seven local days, today last, each with the bot's runs that ended: `failed`, and `done` for the others. Practice
   * runs count, tries do not.
   */
  days: { key: string; done: number; failed: number }[];
  /** The runs in `days` together, and how many of them failed. */
  runs: number;
  failed: number;
  /**
   * What the runs that used the agent cost, tries and failures too; null when the cost of none of them is known, or
   * nothing ran.
   */
  eur: number | null;
  /**
   * How many runs have no known cost and are not in `eur`: Shellie has no price for their model, or what they used is
   * not known (a quit cut the run off, or reading its use failed).
   */
  unpriced: number;
  /** A run whose cost is known, on average. */
  averageEur: number | null;
  tokens: number;
};

/**
 * A try that nobody posted, by a person or by a bot that practises, however it ended: the team's own cost, not a
 * customer's (owner, 2026-12-07). One that was posted after all became a run.
 */
export const isUnpostedTry = (
  r: Pick<FigureRun, 'outcome' | 'shadow' | 'try' | 'draft'>,
): boolean =>
  r.outcome !== 'posted' &&
  (r.outcome === 'tried' ||
    r.try === true ||
    r.draft === true ||
    r.shadow === true);

/** Whether a person tried the bot, rather than the bot doing its work. A try that was posted is its work. */
export const isTry = (r: FigureRun): boolean =>
  r.shadow !== true && isUnpostedTry(r);

/** The figures of one bot's runs, as this computer kept them. A run that is going counts once it has ended. */
export function botFigures(runs: FigureRun[], now: number): BotFigures {
  const days = Array.from({ length: 7 }, (_, i) => ({
    key: dayKey(dayStart(new Date(now), i - 6)),
    done: 0,
    failed: 0,
  }));
  const f: BotFigures = {
    days,
    runs: 0,
    failed: 0,
    eur: null,
    unpriced: 0,
    averageEur: null,
    tokens: 0,
  };
  let priced = 0;
  for (const r of runs) {
    const key = dayKey(new Date(r.startedAt));
    const day = days.find((d) => d.key === key);
    if (!day || r.outcome === 'running') continue;
    if (!isTry(r)) {
      f.runs += 1;
      if (r.outcome === 'failed') {
        f.failed += 1;
        day.failed += 1;
      } else day.done += 1;
    }
    // No tokens: no agent was used. It cost nothing, and says nothing about what a run costs. Null is not known.
    if (r.tokens === 0) continue;
    f.tokens += r.tokens ?? 0;
    if (r.tokens === null || r.eur === null) f.unpriced += 1;
    else {
      priced += 1;
      f.eur = (f.eur ?? 0) + r.eur;
    }
  }
  if (f.eur !== null) f.averageEur = f.eur / priced;
  // It ran, and never needed the agent: that is known to have cost nothing.
  else if (f.runs > 0 && f.unpriced === 0) f.eur = 0;
  return f;
}

/** The cost in words: "€1.76", "€1.76 and 2 runs without a known cost", "No runs yet". */
export const eurWords = (f: Pick<BotFigures, 'eur' | 'unpriced'>): string => {
  const unpriced =
    f.unpriced > 0 ? `${plural(f.unpriced, 'run')} without a known cost` : null;
  if (f.eur === null) return unpriced ?? 'No runs yet';
  return [eur(f.eur), unpriced].filter(Boolean).join(' and ');
};

/** The answers to "Was this right?" on a bot's practice runs here. */
export type BotJudged = {
  /** The practice runs that came to a result, so there is something to judge. */
  runs: number;
  right: number;
  wrong: number;
  /** The ids of those not judged yet, newest first. */
  open: string[];
};

/** `runs`: one bot's, newest first. */
export function botJudged(
  runs: (FigureRun & { id: string; feedback: { right: boolean } | null })[],
): BotJudged {
  const practice = runs.filter(
    (r) =>
      r.shadow === true && (r.outcome === 'tried' || r.outcome === 'posted'),
  );
  return {
    runs: practice.length,
    right: practice.filter((r) => r.feedback?.right === true).length,
    wrong: practice.filter((r) => r.feedback?.right === false).length,
    open: practice.filter((r) => r.feedback === null).map((r) => r.id),
  };
}
