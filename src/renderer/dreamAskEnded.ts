import { dreamThreadKey, type DreamAskEnded } from '../shared/askProgress';
import { useStore } from './store';

const WORDS: Record<DreamAskEnded['outcome'], (title: string) => string> = {
  changed: (t) => `The change to “${t}” is ready`,
  answer: (t) => `Your question about “${t}” is answered`,
  failed: (t) => `The change to “${t}” could not be made`,
};

/** A dream's ask ended (`ask:ended`): said when nobody was looking at its proposal, with the way to it. */
export function dreamAskEnded(e: DreamAskEnded): void {
  const title = e.title.length > 60 ? `${e.title.slice(0, 59)}…` : e.title;
  useStore.getState().askEnded(dreamThreadKey(e.repoId, e.proposalId), {
    label: WORDS[e.outcome](title),
    go: () =>
      useStore
        .getState()
        .go({ kind: 'dream', repoId: e.repoId, proposalId: e.proposalId }),
  });
}
