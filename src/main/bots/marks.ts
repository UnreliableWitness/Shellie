import type { MarksPart } from '../trackers/Tracker';

/**
 * A bot's marks under `prefix` (`buildMarks`, `mergedMarks`), read once per repository however many are looked up.
 * `has` takes a mark as the mark functions make it, with or without `refs/`. A read that fails fails the lookup:
 * a caller that would rather see no marks gives a `refsUnder` that catches.
 */
export function marksIn(
  marks: Pick<MarksPart, 'refsUnder'>,
  place: string,
  prefix: string,
): { has(repoId: string, ref: string): Promise<boolean> } {
  const read = new Map<string, Promise<Set<string>>>();
  return {
    async has(repoId, ref) {
      let names = read.get(repoId);
      if (!names) {
        names = marks.refsUnder(place, repoId, prefix).then((r) => new Set(r));
        read.set(repoId, names);
      }
      return (await names).has(ref.replace(/^refs\//, ''));
    },
  };
}
