import { useEffect, useRef, useState } from 'react';
import type { BrainView } from '../../../../shared/brain';
import { errorMessage } from '../../../../shared/errors';
import { api } from '../../../api';

export type Where = 'company' | 'customer' | 'repo';

/** What a way needs to share again as the person asked it. */
type Asked =
  | {
      way: 'git';
      where: Where;
      repoName: string;
      repoUrl: string;
      repoToken: string;
    }
  | { way: 'teams'; folder: { path: string; name: string } };
export type Waiting = Asked & { since: number };
export type WaitingOn<W extends Asked['way']> = Extract<Waiting, { way: W }>;

/**
 * A share waiting on its /sync, per brain: kept outside the card so leaving the brain's page, or closing the card,
 * does not forget it. The card opens again with it, on the same way, and shares when the sync ends. Memory only: a
 * restart forgets it.
 */
const waiting = new Map<string, Waiting>();
export const waitingShare = (brainId: string): Waiting | undefined =>
  waiting.get(brainId);
/** Whether a share of this brain is waiting on its sync (the brain's page opens the Share card for it). */
export const shareWaiting = (brainId: string) => waiting.has(brainId);
/** Tests only. */
export const forgetShareWaiting = () => waiting.clear();

/** What both ways can answer before they share; the rest of an answer is the way's own. */
type Held = { status: 'syncing' } | { status: 'secrets'; files: string[] };
const isHeld = (r: { status: string }): r is Held =>
  r.status === 'syncing' || r.status === 'secrets';

type State<R> =
  | { status: 'idle' }
  | { status: 'syncing'; since: number }
  | { status: 'secrets'; files: string[] }
  | { status: 'answered'; answer: R };

export type ShareRun = {
  busy: boolean;
  syncing: boolean;
  /** The files that may hold a secret; null when none were found. */
  secrets: string[] | null;
  error: string | null;
  share: () => Promise<void>;
  scrubFound: (files: string[]) => Promise<void>;
  /** Forgets the waiting share; the sync itself goes on (Stop it in Activity). */
  stop: () => void;
  /** Puts the last answer and error away. */
  reset: () => void;
};

/** One share of a brain, either way: the call, the wait on its sync, and the scrub of what the check found. */
export function useShareRun<R extends { status: string }>({
  brain,
  saved,
  asked,
  call,
  blocked = false,
  onAnswer,
}: {
  /** The live brain: its sync job ending is what the wait is for. */
  brain: BrainView;
  saved: Waiting | undefined;
  asked: () => Asked;
  call: () => Promise<R | Held>;
  /** Sharing makes no sense any more: the end of the sync shares nothing. */
  blocked?: boolean;
  /** The person's own press got an answer (not the share that follows a sync). */
  onAnswer?: () => void;
}): ShareRun & { answer: R | null } {
  const [state, setState] = useState<State<R>>(
    saved ? { status: 'syncing', since: saved.since } : { status: 'idle' },
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const share = async (again = false) => {
    setBusy(true);
    setError(null);
    try {
      const started = Date.now();
      const r = await call();
      if (r.status === 'syncing' && again) {
        // Never a second paid /sync on its own: the person decides.
        waiting.delete(brain.id);
        setState({ status: 'idle' });
        setError('The brain changed while it synced. Share again.');
        return;
      }
      if (r.status === 'syncing') {
        waiting.set(brain.id, { ...asked(), since: started });
        setState({ status: 'syncing', since: started });
        return;
      }
      waiting.delete(brain.id);
      if (isHeld(r)) {
        if (r.status === 'secrets') setState(r);
        return;
      }
      setState({ status: 'answered', answer: r });
      if (!again) onAnswer?.();
    } catch (e) {
      waiting.delete(brain.id);
      setState({ status: 'idle' });
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  /** Redacts what the check found (main reads the values; they never come here), then shares again. */
  const scrubFound = async (files: string[]) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api().invoke('brain:scrubFound', brain.id, files);
      if (r.values === 0) {
        setBusy(false);
        setError(
          'Nothing to scrub was found in those files any more. Share again, or open the files and look.',
        );
        return;
      }
    } catch (e) {
      setBusy(false);
      setError(errorMessage(e));
      return;
    }
    setState({ status: 'idle' });
    await share();
  };

  // A /sync was queued first: when it is done, ask once more; when it failed, say so and stop.
  const latest = useRef({ share, blocked });
  latest.current = { share, blocked };
  const since = state.status === 'syncing' ? state.since : null;
  const syncEnd =
    since === null
      ? null
      : (brain.jobs.find(
          (j) =>
            j.kind === 'sync' &&
            (j.status === 'done' ||
              j.status === 'failed' ||
              j.status === 'stopped') &&
            j.endedAt !== null &&
            Date.parse(j.endedAt) >= since,
        )?.status ?? null);
  useEffect(() => {
    if (syncEnd === 'done' && !latest.current.blocked)
      void latest.current.share(true);
    else if (syncEnd !== null) {
      waiting.delete(brain.id);
      setState({ status: 'idle' });
      if (syncEnd !== 'done')
        setError(
          syncEnd === 'failed'
            ? 'The sync before sharing failed. Look at the job in Add, Activity, then share again.'
            : 'The sync before sharing was stopped. Nothing was shared. Share again when you are ready.',
        );
    }
  }, [syncEnd, brain.id]);

  return {
    busy,
    syncing: state.status === 'syncing',
    secrets: state.status === 'secrets' ? state.files : null,
    answer: state.status === 'answered' ? state.answer : null,
    error,
    share: () => share(),
    scrubFound,
    stop: () => {
      waiting.delete(brain.id);
      setState({ status: 'idle' });
    },
    reset: () => {
      setState({ status: 'idle' });
      setError(null);
    },
  };
}
