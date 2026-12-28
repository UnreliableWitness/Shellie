import type {
  AuditPart,
  Every,
  Finding,
  Weight,
} from '../../../../shared/botAudit';
import { dayStart } from '../../../../shared/time';
import { shortDate } from '../../../format';

/** What the Security auditor's page says of its findings, its parts and its rhythm. */

export const SERIOUS: Record<Finding['severity'], string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};
const RANK: Record<Finding['severity'], number> = {
  high: 0,
  medium: 1,
  low: 2,
};
/** The most serious first; equals stay in the order they were found. */
export const bySerious = <F extends Finding>(findings: F[]): F[] =>
  [...findings].sort((a, b) => RANK[a.severity] - RANK[b.severity]);

export const WEIGHTS: Record<Weight, string> = {
  high: 'High',
  normal: 'Normal',
  low: 'Low',
};
export const EVERY: Record<Every, string> = {
  day: 'Every day',
  week: 'Every week',
  month: 'Every month',
};

/** A finding as a person passes it on: what it says, and nothing of its history or of the brain. */
export const findingText = (f: Finding): string =>
  [
    f.title,
    `How serious: ${SERIOUS[f.severity]}`,
    `Where: ${f.repo}, ${f.file}:${f.line}`,
    '',
    `What could go wrong: ${f.wrong}`,
    '',
    `How to fix it: ${f.fix}`,
  ].join('\n');

const DAY_MS = 86_400_000;
/** Whole days of the calendar between two moments: the day the clocks change is not 24 hours long. */
const daysTo = (from: Date, to: Date): number =>
  Math.round((dayStart(to).getTime() - dayStart(from).getTime()) / DAY_MS);

/** When the next look is due, as "Next: …" goes on. */
export function nextWords(at: number, now: Date): string {
  if (at <= now.getTime()) return 'when no other bot has work';
  const day = new Date(at);
  const days = daysTo(now, day);
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return days < 7
    ? day.toLocaleDateString('en-GB', { weekday: 'long' })
    : shortDate(day);
}

/** When a part was looked at last: "today", "yesterday", "3 days ago". */
export function lookedWords(iso: string, now: Date): string {
  const days = daysTo(new Date(iso), now);
  if (days <= 0) return 'Today';
  return days === 1 ? 'Yesterday' : `${days} days ago`;
}

export const reopenedWords = (why: string): string =>
  why.startsWith('Opened again') ? why : `Open again: ${why}`;

/** How long the first round still takes, at one part a day; null when no part is left of it. */
export function firstRoundWords(a: {
  round: number;
  looked: number;
  parts: AuditPart[];
}): string | null {
  const left = a.parts.filter(
    (p) =>
      !p.leftOut && p.look?.round !== a.round && p.passed?.round !== a.round,
  ).length;
  if (left === 0) return null;
  if (left === 1) return 'one more day';
  return a.looked === 0 ? `about ${left} days` : `about ${left} more days`;
}
