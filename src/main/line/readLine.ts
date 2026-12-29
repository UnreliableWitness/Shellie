import { stateCategoryOf } from '../../shared/workItemStart';
import { BOT_TAGS } from '../../shared/botTags';
import { errorMessage } from '../../shared/errors';
import { LINE_DAYS, type LineStage } from '../../shared/line';
import type { ItemsPart, MarksPart, PullsPart } from '../trackers/Tracker';
import type { LineRead } from './line';

const DAY_MS = 24 * 60 * 60_000;
/** How long what the tracker said is kept before it is asked again. */
export const LINE_KEEP_MS = 5 * 60_000;
/** As many as the tracker gives of each at most: with that many there can be more. */
const FIRST = { 'to-size': 20, sized: 100, merged: 50 } as const;

/**
 * What the tracker says of the project's work: four reads, and one per type of the items with a size. Only asked
 * for Home's row and the Overview. A read that fails leaves its stage to what this computer knows.
 */
export async function readLine(
  t: {
    items: Pick<ItemsPart, 'typeStates'>;
    marks: Pick<MarksPart, 'botCandidates' | 'taggedItems'>;
    pulls: Pick<PullsPart, 'open' | 'closed'>;
  },
  o: { place: string; github: boolean; triage: boolean; now: number },
): Promise<LineRead> {
  const since = (days: number) => new Date(o.now - days * DAY_MS).toISOString();
  let problem: string | null = null;
  const or = async <T>(ask: Promise<T[]>): Promise<T[]> => {
    try {
      return await ask;
    } catch (e) {
      problem ??= errorMessage(e);
      return [];
    }
  };
  const [toSize, sized, open, closed] = await Promise.all([
    o.triage ? or(t.marks.botCandidates(o.place, since(LINE_DAYS.items))) : [],
    o.triage
      ? or(
          t.marks.taggedItems(o.place, {
            all: [BOT_TAGS.done],
            none: [],
            createdSince: since(LINE_DAYS.items),
          }),
        )
      : [],
    or(t.pulls.open(o.place)),
    or(t.pulls.closed(o.place, since(LINE_DAYS.merged))),
  ]);
  const states = new Map(
    await Promise.all(
      [...new Set(sized.map((i) => i.type))].map(
        async (type) =>
          [type, await or(t.items.typeStates(o.place, type))] as const,
      ),
    ),
  );
  const more: LineStage[] = [];
  if (toSize.length >= FIRST['to-size']) more.push('to-size');
  if (sized.length >= FIRST.sized) more.push('sized');
  if (closed.length >= FIRST.merged) more.push('merged');
  return {
    toSize,
    sized: sized.map((item) => {
      const c = stateCategoryOf(
        item.state,
        states.get(item.type) ?? [],
        o.github,
      );
      // A state nobody can place says nothing.
      return { item, started: c !== null && c !== 'todo' };
    }),
    open,
    closed,
    more,
    problem,
    readAt: new Date(o.now).toISOString(),
  };
}
