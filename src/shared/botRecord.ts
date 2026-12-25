/**
 * The Implementer's record per kind of work, and whether it may open its pull requests of a kind by itself. A person
 * switches a kind on; the record only offers it, and takes it back.
 */
import { z } from 'zod';
import type { BotSize } from './botTags';
import type { WayUse } from './ways';

/** So many ended pull requests of a kind in a row are accepted, with at least `clean` of them without a change asked. */
export const RECORD = { last: 5, clean: 4 } as const;

/** What a person answered for a kind of work, on this computer. */
export const OpensSchema = z.object({
  kind: z.string(),
  /** False: "Not now", or read why it stopped. */
  on: z.boolean(),
  at: z.string(),
});
export type Opens = z.infer<typeof OpensSchema>;

/** One ended piece of work of the bot. */
export type RecordEnd = {
  work: string;
  title: string;
  end: 'good' | 'mixed' | 'bad';
  at: string;
};

/**
 * `building`: the record is not there yet. `ready`: it can be switched on. `on`: it opens them by itself. `back`: it
 * was on, and one ended badly since.
 */
export type KindRecord = {
  kind: string;
  type: string;
  size: BotSize;
  /** The last ones, the newest first. */
  last: RecordEnd[];
  state: 'building' | 'ready' | 'on' | 'back';
  /** It waits for the person's word: they have not answered since. */
  asks: boolean;
  /** The one that ended badly, for `back`. */
  because: RecordEnd | null;
};

/** A kind is the item's type and size; null when one of them is not known. */
export const kindOf = (
  type: string | null | undefined,
  size: BotSize | null | undefined,
): string | null =>
  type?.trim() && size ? `${type.trim().toLowerCase()}|${size}` : null;

/** "Bug, S". */
export const kindName = (k: Pick<KindRecord, 'type' | 'size'>): string =>
  `${k.type}, ${k.size.toUpperCase()}`;

const time = (at: string | null): number => (at && Date.parse(at)) || 0;

/** The record of every kind of work the bot ended something of; `uses`: each piece of work once (`onePerWork`). */
export function kindRecords(
  uses: readonly WayUse[],
  answers: readonly Opens[],
): KindRecord[] {
  const kinds = new Map<
    string,
    { type: string; size: BotSize; ends: RecordEnd[] }
  >();
  for (const u of uses) {
    const kind = kindOf(u.type, u.size);
    if (u.by !== 'bot' || u.end === null || kind === null) continue;
    let of = kinds.get(kind);
    if (!of) {
      of = { type: u.type!.trim(), size: u.size!, ends: [] };
      kinds.set(kind, of);
    }
    of.ends.push({
      work: u.work,
      title: u.title,
      end: u.end,
      at: u.endAt ?? u.at,
    });
  }
  return [...kinds]
    .map(([kind, { type, size, ends }]): KindRecord => {
      const newest = ends.sort((a, b) => time(b.at) - time(a.at));
      const last = newest.slice(0, RECORD.last);
      const isReady =
        last.length === RECORD.last &&
        last.every((e) => e.end !== 'bad') &&
        last.filter((e) => e.end === 'good').length >= RECORD.clean;
      const answer = answers.find((a) => a.kind === kind) ?? null;
      const of = { kind, type, size, last, because: null };
      if (answer?.on) {
        const bad = newest.find(
          (e) => e.end === 'bad' && time(e.at) > time(answer.at),
        );
        if (!bad) return { ...of, state: 'on', asks: false };
        // It earned it anew since: that is asked, not what is long over.
        if (!isReady) return { ...of, state: 'back', asks: true, because: bad };
      }
      return isReady
        ? { ...of, state: 'ready', asks: answer === null || answer.on }
        : { ...of, state: 'building', asks: false };
    })
    .sort((a, b) => kindName(a).localeCompare(kindName(b)));
}

/** Whether the bot may open the pull request of this build by itself: its kind is on, and was when it became ready. */
export function opensNow(
  records: readonly KindRecord[],
  answers: readonly Opens[],
  build: { kind: string | null; endedAt: string | null },
): boolean {
  const at = answers.find((a) => a.kind === build.kind && a.on)?.at;
  return (
    at !== undefined &&
    time(build.endedAt) > time(at) &&
    records.some((r) => r.kind === build.kind && r.state === 'on')
  );
}
