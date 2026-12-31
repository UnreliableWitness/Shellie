import { dreamThreadKey, type DreamAskEnded } from '../shared/askProgress';
import { errorMessage } from '../shared/errors';
import { api } from './api';
import { useStore } from './store';
import { clip } from '../shared/text';

const WORDS: Record<
  Exclude<DreamAskEnded['outcome'], 'stopped'>,
  (title: string) => string
> = {
  changed: (t) => `The change to “${t}” is ready`,
  answer: (t) => `Your question about “${t}” is answered`,
  failed: (t) => `The change to “${t}” could not be made`,
};

/**
 * A dream's ask ended (`ask:ended`). The ask that waited for it is sent when it ended well, and goes back into its
 * box otherwise. Unless it was stopped (the person's own doing), it is said when nobody was looking at its
 * proposal, with the way to it, once nothing more is on its way.
 */
export function dreamAskEnded(e: DreamAskEnded): void {
  const s = useStore.getState();
  const key = dreamThreadKey(e.repoId, e.proposalId);
  if (e.outcome === 'stopped' || e.outcome === 'failed') s.returnQueuedAsk(key);
  else {
    const next = s.takeQueuedAsk(key);
    if (next) {
      void api()
        .invoke(
          'dream:adjust',
          e.repoId,
          e.proposalId,
          next.text,
          ...(next.quote ? ([next.quote] as const) : []),
        )
        .catch((err: unknown) => {
          // Not sent: back in its box, with the reason.
          const now = useStore.getState();
          now.setAskDraft(key, (d) => ({
            text: d.text ? `${next.text}\n${d.text}` : next.text,
            quote: next.quote ?? d.quote,
          }));
          // The reason can name folders.
          now.notify(
            'error',
            errorMessage(err),
            undefined,
            undefined,
            'An ask that waited was not sent',
          );
        });
      // The sign comes when the ask that waited has ended too.
      return;
    }
  }
  if (e.outcome === 'stopped') return;
  const title = clip(e.title, 60);
  s.askEnded(key, {
    label: WORDS[e.outcome](title),
    go: () =>
      useStore
        .getState()
        .go({ kind: 'dream', repoId: e.repoId, proposalId: e.proposalId }),
  });
}
