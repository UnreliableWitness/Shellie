/**
 * The line of a project: from item to merged. Where each piece of work stands, what it took, and where a person stepped
 * in. Made from what is kept already (`src/main/line/line.ts`); nothing of it is stored.
 */

export const LINE_STAGES = [
  'to-size',
  'sized',
  'building',
  'review',
  'merged',
] as const;
export type LineStage = (typeof LINE_STAGES)[number];

/** How far back merged work is shown, and how old an open item may be to be on the line. */
export const LINE_DAYS = { merged: 30, items: 90 } as const;

/** What a part of the work took on this computer: the person's tasks, or one bot's runs. */
export type LinePart = {
  label: string;
  costEur: number;
  /** Agents' own hours, added; null when not measured. */
  agentSeconds: number | null;
  /** The person's hours; null for a bot. */
  personSeconds: number | null;
};

/** Where a person stepped in on a build of the Implementer. */
export type LineSteps = {
  /** Rounds of questions somebody answered. */
  answers: number;
  triedAgain: boolean;
  tookOver: boolean;
  /** How often a person had it for a while and steered it (`steersOf`). */
  steered: number;
  /** How often a change was asked in review; null when not known. */
  changes: number | null;
};

export type LineItem = {
  key: string;
  stage: LineStage;
  /** The work item's number as a person writes it (`#412`); null for a pull request or a task without one. */
  number: string | null;
  title: string;
  /** Who builds or built it; null while nobody did, or when that is not known. */
  by: 'bot' | 'person' | null;
  /** Its page in the tracker, or its pull request. */
  url: string | null;
  pull: { id: number; url: string } | null;
  taskId: string | null;
  /** The bot's runs on it here, for what waits in one of them. */
  runIds: string[];
  /** When it came to where it is, as far as known: the newest first. */
  at: string;
  /** What it took on this computer; null when nothing of it ran here. */
  took: {
    costEur: number;
    /** Some requests have no price, so it cost more. */
    unpriced: boolean;
    agentSeconds: number | null;
    personSeconds: number | null;
    parts: LinePart[];
  } | null;
  steps: LineSteps | null;
};

export type LineView = {
  /** Without a Triage bot nothing gets a size, and the first two stages are left out. */
  stages: LineStage[];
  items: LineItem[];
  /** The stages of which the tracker gave only the first part. */
  more: LineStage[];
  /** What of the tracker could not be read, in plain words; null when all was. */
  problem: string | null;
  readAt: string;
};

export const steppedIn = (s: LineSteps | null): boolean =>
  s !== null &&
  (s.answers > 0 ||
    s.triedAgain ||
    s.tookOver ||
    s.steered > 0 ||
    (s.changes ?? 0) > 0);

/** Of the merged work, how much the bot built and on how much of that a person stepped in. */
export function lineSummary(items: readonly LineItem[]): {
  merged: number;
  byBot: number;
  stepped: number;
} {
  const merged = items.filter((i) => i.stage === 'merged');
  const bot = merged.filter((i) => i.by === 'bot');
  return {
    merged: merged.length,
    byBot: bot.length,
    stepped: bot.filter((i) => steppedIn(i.steps)).length,
  };
}
