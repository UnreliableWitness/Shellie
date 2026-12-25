import { useEffect, useState } from 'react';
import type { DreamResult } from '../../../shared/dreams';
import { errorMessage } from '../../../shared/errors';
import { LEAK_IN_BRANCH, LEAK_UNCHECKED } from '../../../shared/secrets';
import { api } from '../../api';
import type { useBusyCall } from '../../hooks/useBusyCall';
import { useStore } from '../../store';

/**
 * What a person kept of a dream, on its way: the repository's side as a pull request (or a pushed branch), the brain's
 * side into the brain. `leak`: what the push was refused for, until answered with `send(true)`.
 */
export function useSendDream({
  result,
  keptIds,
  calls: { setBusy, setError, call },
  onSent,
}: {
  result: DreamResult;
  /** The kept proposals: the secret prompt is about those, so another set asks the check again. */
  keptIds: string;
  calls: ReturnType<typeof useBusyCall>;
  /** The repository's side was sent. */
  onSent: () => void;
}) {
  // What main refused the push for (a stored secret in the branch, or a branch it could not check), until answered.
  const [leak, setLeak] = useState<string | null>(null);
  // Whether Shellie can make a pull request for this repo; null until known.
  const [target, setTarget] = useState<{
    available: boolean;
    reason: string | null;
  } | null>(null);
  useEffect(() => {
    let live = true;
    void api()
      .invoke('dream:prTarget', result.repoId)
      .then(
        (t) => t,
        // Not known here: main decides when the button is pressed, and the notice says what it did.
        () => ({ available: true, reason: null }),
      )
      .then((t) => {
        if (live) setTarget(t);
      });
    return () => {
      live = false;
    };
  }, [result.repoId]);
  useEffect(() => setLeak(null), [keptIds]);

  /** Create pull request (or Push branch): the dream closes when it worked; a secret finding asks first. */
  const send = (pushAnyway: boolean) => {
    setLeak(null);
    setBusy('pr');
    setError(null);
    return api()
      .invoke('dream:pr', result.repoId, pushAnyway)
      .then(
        (sent) => {
          useStore
            .getState()
            .notify(
              'info',
              sent.kind === 'pr'
                ? `Pull request !${sent.id} created from the dream`
                : `Branch ${sent.branch} pushed`,
            );
          onSent();
        },
        (e: unknown) => {
          const message = errorMessage(e);
          if (message.includes(LEAK_IN_BRANCH))
            setLeak(`${LEAK_IN_BRANCH}. Push anyway?`);
          else if (message.includes(LEAK_UNCHECKED))
            setLeak(`${LEAK_UNCHECKED}. Push anyway?`);
          else setError(message);
        },
      )
      .finally(() => setBusy((b) => (b === 'pr' ? null : b)));
  };

  /** Add to the brain: the kept brain proposals go in; one whose page changed since stays, marked. */
  const toBrain = () =>
    call('brain', async () => {
      const out = await api().invoke('dream:toBrain', result.repoId);
      const where = result.brain
        ? `the ${result.brain.brainName} brain`
        : 'the brain';
      useStore
        .getState()
        .notify(
          'info',
          out.added === 0 && out.skipped === 0
            ? `Nothing more goes to ${where}`
            : [
                ...(out.added > 0 ? [`${out.added} added to ${where}`] : []),
                ...(out.skipped > 0
                  ? [`${out.skipped} skipped: the page changed since`]
                  : []),
              ].join(' · '),
        );
    });

  return { send, toBrain, leak, setLeak, target };
}
