import {
  QUIET_AFTER_MS,
  type BuildLogLine,
  type BuildNow,
} from '../../../shared/buildLive';
import type { BuildView } from '../../../shared/buildView';
import type { BuildStepKey } from './buildWords';

/** A time that is counted: "42 s", "4 min 05 s", "1 h 04 min". */
export function counted(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  const two = (n: number) => String(n).padStart(2, '0');
  if (min < 60) return `${min} min ${two(s % 60)} s`;
  return `${Math.floor(min / 60)} h ${two(min % 60)} min`;
}
/** How long something took, for a line of the log; null when that says nothing. */
export const took = (ms: number | undefined): string | null =>
  ms === undefined || ms < 1000 ? null : counted(ms);

/** A limit, or a quiet time, in whole minutes: "30 min". */
export const whole = (ms: number): string => {
  const min = Math.max(1, Math.round(ms / 60_000));
  return min < 120 ? `${min} min` : `${Math.floor(min / 60)} h`;
};

/** The step whose row shows what goes on now; null when none is busy. */
export const stepOfNow = (
  b: BuildView,
  now: BuildNow | null,
): BuildStepKey | null =>
  now?.what === 'pulls'
    ? 'pullRequest'
    : ((['task', 'understand', 'build', 'review'] as const).find(
        (k) => b.steps[k] === 'busy',
      ) ?? null);

const waitsForIt = (head: string, limit: string | null): string =>
  `${head} Shellie waits for what it runs${limit ? `, at most ${limit} in all` : ''}.`;

/** What to say when nothing new came for a while, and what happens then; null before that. */
export function quietWords(n: BuildNow, at: number): string | null {
  const ms = at - Date.parse(n.heardAt);
  if (ms < QUIET_AFTER_MS) return null;
  const head = `Nothing new for ${Math.floor(ms / 60_000)} min.`;
  const limit = n.limitMs === null ? null : whole(n.limitMs);
  switch (n.what) {
    case 'worktree':
      if (n.quietMs !== null)
        return `${head} Git may take ${whole(n.quietMs)}; then Shellie ends it and the build fails.`;
    // falls through
    case 'setup':
      return limit
        ? `${head} It may take ${limit}; then Shellie ends it and the build fails.`
        : head;
    case 'tests-before':
    case 'tests':
      return limit
        ? `${head} They may take ${limit}; then Shellie ends them and goes on.`
        : head;
    case 'look':
    case 'understand':
    case 'direction':
    case 'agent':
    case 'review': {
      if (n.quietMs !== null)
        return `${head} After ${whole(n.quietMs)} without a word Shellie stops the agent and ${n.what === 'look' ? 'goes on without' : 'tries again later'}.`;
      return waitsForIt(head, limit);
    }
    case 'tidy':
      return n.quietMs !== null
        ? `${head} After ${whole(n.quietMs)} without a word Shellie stops the agent and goes back to the version before.`
        : waitsForIt(head, limit);
    default:
      return `${head} Shellie waits for it.`;
  }
}

/** What the agent that works now did and said last, by the log. */
export function lastOfAgent(
  lines: BuildLogLine[],
  now: BuildNow,
): { did: string | null; said: string | null } {
  const last: { did: string | null; said: string | null } = {
    did: null,
    said: null,
  };
  const ofAgents: BuildNow['what'][] = [
    'look',
    'understand',
    'direction',
    'agent',
    'tidy',
    'review',
  ];
  if (!ofAgents.includes(now.what)) return last;
  for (const l of lines.toReversed()) {
    if (l.who === 'shellie' || l.at === null || l.at < now.since) break;
    if (l.kind === 'did' || l.kind === 'said') last[l.kind] ??= l.text;
  }
  return last;
}
