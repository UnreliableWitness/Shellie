import { useCallback } from 'react';
import { api } from '../../api';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import { Empty, LoadState } from '../ui/LoadState';
import { MarkdownView } from '../docs/MarkdownView';

/** The brain's `log.md`, newest entry first as main writes it. */
export function BrainLog({ brainId }: { brainId: string }) {
  const query = useLiveQuery(
    () =>
      api()
        .invoke('brain:read', brainId, 'log.md')
        .then((r) => r.text),
    (refetch) =>
      api().on('brain:changed', (e) => {
        if (e.brainId === brainId) refetch();
      }),
    [brainId],
  );
  const asset = useCallback(
    (path: string) => api().invoke('brain:asset', brainId, path),
    [brainId],
  );
  return (
    <LoadState
      query={query}
      what="The log could not be read."
      stale="the log"
      loading="Reading the log…"
      isEmpty={(text) => text.trim() === ''}
      empty={<Empty title="The log is empty." />}
    >
      {(text) => (
        <div className="brain-doc">
          <MarkdownView
            asset={asset}
            path="log.md"
            text={text}
            onOpenDoc={() => undefined}
            onOpenFile={() => undefined}
          />
        </div>
      )}
    </LoadState>
  );
}
