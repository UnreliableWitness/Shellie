import { type BrainJobReason, reasonSentence } from '../shared/brainJobReason';
import type { Taught } from '../shared/taught';
import { plural } from './format';
import type { Screen } from './store';

const NAME = { claude: 'Claude Code', opencode: 'OpenCode' } as const;

const ways = (n: number) => (n === 1 ? '1 way' : `${n} ways`) + ' of working';
const facts = (n: number) => (n === 1 ? '1 thing' : `${n} things`) + ' to know';

/** Why a look back did not happen yet, or when it goes on. */
function holdSentence(t: Extract<Taught, { state: 'stopped' }>): string | null {
  const agent = t.agent ?? 'claude';
  switch (t.why) {
    case null:
      return 'Shellie tries again the next time it starts.';
    case 'held':
      return 'The brain needs something first.';
    case 'limit':
      return 'The daily limit is reached, so it goes on tomorrow.';
    case 'budget':
      return 'The monthly budget is used up.';
    case 'today':
      return "Today's share of the monthly budget is used, so it goes on tomorrow.";
    case 'plan':
      return `The plan of ${NAME[agent]} is at its limit.`;
    default:
      return null;
  }
}

/** What a finished task taught, in one line. */
export function taughtLine(t: Taught): string {
  if (t.state === 'looking') return 'Shellie is looking back at this task.';
  if (t.state === 'failed') return 'Shellie could not look back at this task.';
  if (t.state === 'stopped') {
    const hold = holdSentence(t);
    if (hold) return `Not looked back yet. ${hold}`;
    // It ran and failed for this; it may be put right since, and only a start of Shellie asks again.
    const why = reasonSentence(t.why as BrainJobReason, t.agent ?? 'claude', {
      failedIn: 'agent',
    });
    return `The last look back stopped. ${why} Shellie tries again the next time it starts.`;
  }
  const went = [t.ways && ways(t.ways), t.facts && facts(t.facts)].filter(
    Boolean,
  );
  const said = [
    went.length > 0 && `${went.join(' and ')} went in.`,
    t.asks > 0 &&
      `${plural(t.asks, 'thing')} ${t.asks === 1 ? 'waits' : 'wait'} for your answer.`,
    t.held > 0 &&
      `${ways(t.held)} ${t.held === 1 ? 'goes' : 'go'} in once this work is accepted with no change asked.`,
    t.waits > 0 &&
      `${ways(t.waits)} ${t.waits === 1 ? 'goes' : 'go'} in once a second task shows ${t.waits === 1 ? 'it' : 'them'} too, or this work is accepted with no change asked.`,
  ].filter(Boolean);
  return said.join(' ') || 'Nothing new to keep from this one.';
}

/** The brain's tab where that is: the answers first; null when there is nothing to look at. */
export function taughtLook(
  t: Taught,
): Extract<Screen, { kind: 'brain' }>['focus'] | null {
  if (t.state === 'stopped' && t.why === 'held') return 'home';
  if (t.state !== 'done') return null;
  if (t.asks) return 'dreams';
  if (t.ways) return 'ways';
  if (t.facts) return 'wiki';
  return t.waits ? 'dreams' : null;
}
