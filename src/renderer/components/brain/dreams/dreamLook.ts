import { create } from 'zustand';
import type {
  DreamProposal,
  DreamResult,
  DreamView,
} from '../../../../shared/dreams';
import { taken } from '../../dreams/dreamWords';

/** One proposal of a dream, with the result it belongs to. */
export type DreamItem = {
  key: string;
  repoName: string;
  result: DreamResult;
  proposal: DreamProposal;
};

/** The proposals of the open results that go to the brain, or to their repository; not those that were sent. */
export const dreamItems = (
  view: DreamView | null,
  target: DreamProposal['target'],
): DreamItem[] =>
  (view?.repos ?? []).flatMap((r) => {
    const { result } = r.state;
    return result
      ? result.proposals
          .filter((p) => p.target === target && !taken(result, p))
          .map((proposal) => ({
            // The commit too: a proposal that an ask changed is one to look at again.
            key: `${r.id}/${result.id}/${proposal.id}/${proposal.commit}`,
            repoName: r.name,
            result,
            proposal,
          }))
      : [];
  });

/**
 * What a person said they keep. A dream's proposals are kept unless left out, so main cannot tell one that was looked at
 * from one that was not; this can, for the life of the window. Leaving one out is main's to remember (`dream:drop`).
 */
const useKeptStore = create<{ kept: ReadonlySet<string> }>(() => ({
  kept: new Set(),
}));
export const useKept = () => useKeptStore((s) => s.kept);
export const setKept = (key: string, on: boolean) =>
  useKeptStore.setState((s) => {
    const kept = new Set(s.kept);
    if (on) kept.add(key);
    else kept.delete(key);
    return { kept };
  });
export const resetKept = () => useKeptStore.setState({ kept: new Set() });

export const isDecided = (i: DreamItem, kept: ReadonlySet<string>): boolean =>
  i.proposal.dropped || kept.has(i.key);

/** The results among the items, in their order, each with its own items. */
export function byResult(items: DreamItem[]): DreamItem[][] {
  const groups = new Map<string, DreamItem[]>();
  for (const i of items) {
    const key = `${i.result.repoId}/${i.result.id}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  return [...groups.values()];
}
