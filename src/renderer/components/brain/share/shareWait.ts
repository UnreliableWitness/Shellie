import { useEffect, useSyncExternalStore } from 'react';
import type { BrainView } from '../../../../shared/brain';
import {
  STILL_BRINGING,
  type FolderInspect,
  type FolderShareResult,
  type ShareStep,
  type TeamsLook,
} from '../../../../shared/brainShare';
import { errorMessage } from '../../../../shared/errors';
import type { Channels } from '../../../../shared/ipc';
import { api } from '../../../api';
import { brainListAsks, watchBrainList } from '../../../hooks/useBrains';
import { guideRunEnded, shareKey } from '../guide/guideCount';

export type Where = 'company' | 'customer' | 'repo';
type Folder = { path: string; name: string };
/** A folder chosen by hand, with what was seen of it. */
export type ByHand = Folder & { saw: FolderInspect };

/** Where a share goes: what it needs to be asked again as the person asked it. */
export type Target =
  | {
      way: 'git';
      where: Where;
      repoName: string;
      repoUrl: string;
      repoToken: string;
    }
  | { way: 'teams'; folder: Folder; byHand: ByHand | null };

type Answer = Channels['brain:share']['result'] | FolderShareResult;
type Result =
  | Exclude<Answer, { status: 'syncing' } | { status: 'changed' }>
  /** Looked at once more after the sync: the team has a brain of this project in one of its folders. */
  | { status: 'teamBrain' };

/**
 * A share of a brain, from the press until its result was put away. It belongs to the brain, not to the card: closing
 * the card or leaving the page changes nothing about it, and a card that opens shows it. Memory only: a restart
 * forgets it.
 */
export type Run = {
  id: number;
  connectionId: string;
  target: Target;
  /** `syncing`: it waits on the brain's /sync; `sharing` and `scrubbing`: main works. */
  phase: 'sharing' | 'scrubbing' | 'syncing' | 'ended';
  /** The call under way follows the person's own press, not the end of a sync. */
  byPress: boolean;
  /** When the last call began. */
  since: number;
  step: ShareStep | null;
  percent: number | null;
  /** The repo opened: its check is behind the share. */
  opened: boolean;
  result: Result | null;
  error: string | null;
  /** A card showed how it ended. */
  seen: boolean;
  /** Who gets access to the shared brain was answered (`ShareAccess`): a card that opens does not ask again. */
  accessOver: boolean;
  /** The `brain:list` calls made before it ended: their answers say nothing of how it ended. */
  listsBefore: number;
};

const runs = new Map<string, Run>();
const listeners = new Set<() => void>();
/** Per brain, what stops its run from listening to main. */
const offs = new Map<string, () => void>();
let lastId = 0;

const emit = () => {
  for (const f of listeners) f();
};
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
const forget = (brainId: string) => {
  runs.delete(brainId);
  offs.get(brainId)?.();
  offs.delete(brainId);
};
/** Changes the run `id`; false when it is no longer the brain's: then whatever came in for it is dropped. */
const patch = (brainId: string, id: number, change: Partial<Run>): boolean => {
  const run = runs.get(brainId);
  if (run?.id !== id) return false;
  const next = { ...run, ...change };
  const ends = run.phase !== 'ended' && next.phase === 'ended';
  if (ends) next.listsBefore = brainListAsks();
  runs.set(brainId, next);
  if (ends) guideRunEnded(shareKey(brainId), isShared(next));
  emit();
  return true;
};

const isShared = (run: Run) => run.result?.status === 'shared';
/** Main works on it: nothing can be changed or stopped now. */
export const atWork = (run: Run | undefined): boolean =>
  run?.phase === 'sharing' || run?.phase === 'scrubbing';

/** Whether the brain's page opens the Share card: for a share under way, or one whose end was not seen yet. */
export const shareWaiting = (brainId: string): boolean => {
  const run = runs.get(brainId);
  return !!run && (run.phase !== 'ended' || !run.seen || isShared(run));
};
/**
 * The run a card that opens goes on with. An end that was seen (an error, possible secrets) does not come back, save
 * that the repo cannot be made: sharing the same way again would only end there.
 */
export const runToOpen = (brainId: string): Run | undefined => {
  if (
    !shareWaiting(brainId) &&
    runs.get(brainId)?.result?.status !== 'cannotCreate'
  )
    forget(brainId);
  return runs.get(brainId);
};
/** Tests only. */
export const forgetShareWaiting = () => {
  for (const id of runs.keys()) forget(id);
};

const useRunOf = (brainId: string): Run | undefined =>
  useSyncExternalStore(subscribe, () => runs.get(brainId));
/** Whether the brain's share ended and no card has shown how. */
export const useShareEndedUnseen = (brainId: string): boolean => {
  const run = useRunOf(brainId);
  return run?.phase === 'ended' && !run.seen;
};

/** Follows main for a brain's run: how far the share is, and whether the brain is still there. */
function listen(brainId: string, id: number): () => void {
  const progress = api().on('brain:shareProgress', (e) => {
    const run = runs.get(brainId);
    if (e.brainId !== brainId || run?.phase !== 'sharing') return;
    patch(brainId, id, {
      step: e.step,
      percent: e.percent,
      opened: run.opened || e.step !== 'opening',
    });
  });
  let from = 0;
  const changed = watchBrainList((brains, asked) => {
    // Only a list asked after a change says the brain went: not the one its start asks for.
    if (asked <= from) return;
    // Asked when it was shared already: a list from before the end of the share says nothing.
    const run = runs.get(brainId);
    const wasShared =
      run?.phase === 'ended' && isShared(run) && asked > run.listsBefore;
    const b = brains.find((x) => x.id === brainId);
    const keep = b && !b.archived && (b.sharing || !wasShared);
    if (keep || run?.id !== id) return;
    forget(brainId);
    guideRunEnded(shareKey(brainId), false);
    emit();
  });
  from = brainListAsks();
  return () => {
    progress();
    changed();
  };
}

const send = (
  brainId: string,
  t: Target,
  after: { afterSync?: true },
): Promise<Answer> =>
  t.way === 'teams'
    ? api().invoke('brain:shareFolder', {
        brainId,
        parent: t.folder.path,
        ...after,
      })
    : api().invoke('brain:share', {
        brainId,
        home: t.where,
        repoName: t.repoName.trim(),
        ...(t.where === 'repo'
          ? {
              repoUrl: t.repoUrl.trim(),
              ...(t.repoToken.trim() ? { repoToken: t.repoToken.trim() } : {}),
            }
          : {}),
        ...after,
      });

const LOOK_MS = 30_000;
const LOOK_AGAIN_MS = 3000;
const LOOKS_AGAIN = 5;

/** One look at the Teams folders; it fails when main does not answer in time. */
function lookOnce(): Promise<TeamsLook> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => {
    timer = setTimeout(
      () =>
        no(new Error('Shellie could not look at the Teams folders in time.')),
      LOOK_MS,
    );
  });
  return Promise.race([api().invoke('brain:teams:look'), late]).finally(() =>
    clearTimeout(timer),
  );
}

/**
 * Whether the team has a brain of the run's project in one of its folders. A brain folder OneDrive still brings cannot
 * tell: it is looked at a few times more, and fails when it is still not there. Stops when the run is gone.
 */
async function teamHasOne(brainId: string, run: Run): Promise<boolean> {
  for (let again = 0; ; again++) {
    const { brains } = await lookOnce();
    if (brains.some((b) => b.connectionId === run.connectionId)) return true;
    if (brains.every((b) => b.ready)) return false;
    if (again === LOOKS_AGAIN) throw new Error(STILL_BRINGING);
    await new Promise((r) => setTimeout(r, LOOK_AGAIN_MS));
    if (runs.get(brainId)?.id !== run.id) return false;
  }
}

/** Asks main to share. `again`: the one re-call after the sync; main never queues a second sync for it. */
async function share(brainId: string, id: number, again: boolean) {
  const since = Date.now();
  const begun = patch(brainId, id, {
    phase: 'sharing',
    byPress: !again,
    since,
    step: null,
    percent: null,
    result: null,
    error: null,
    seen: false,
  });
  const run = runs.get(brainId);
  if (!begun || !run) return;
  const end = (how: Partial<Run>) =>
    patch(brainId, id, { phase: 'ended', byPress: false, ...how });
  try {
    if (again && run.target.way === 'teams') {
      // A colleague can have shared during the sync, in any of the folders: the person is not here to see it.
      if (await teamHasOne(brainId, run)) {
        end({ result: { status: 'teamBrain' } });
        return;
      }
      if (runs.get(brainId)?.id !== id) return;
    }
    const r = await send(brainId, run.target, again ? { afterSync: true } : {});
    if (r.status === 'syncing') {
      patch(brainId, id, { phase: 'syncing', byPress: false, opened: true });
      return;
    }
    if (r.status === 'changed') {
      end({
        opened: true,
        error: 'The brain changed while it synced. Share again.',
      });
      return;
    }
    end({
      result: r,
      opened: r.status !== 'needsToken',
      ...(r.status === 'shared' && run.target.way === 'git'
        ? { target: { ...run.target, repoToken: '' } }
        : {}),
    });
  } catch (e) {
    const at = runs.get(brainId)?.step ?? null;
    end({
      error: errorMessage(e),
      opened: at !== null && at !== 'opening',
    });
  }
}

const sameRepo = (a: Target, b: Target) =>
  a.way === 'git' && b.way === 'git' && a.repoUrl.trim() === b.repoUrl.trim();

/** The person's Share. One share of a brain at a time, whichever way it goes. */
function startShare(brain: BrainView, target: Target) {
  const before = runs.get(brain.id);
  if (before && before.phase !== 'ended') return;
  forget(brain.id);
  const id = ++lastId;
  runs.set(brain.id, {
    id,
    connectionId: brain.connectionId,
    target,
    phase: 'sharing',
    byPress: true,
    since: Date.now(),
    step: null,
    percent: null,
    opened: !!before?.opened && sameRepo(before.target, target),
    result: null,
    error: null,
    seen: false,
    accessOver: false,
    listsBefore: 0,
  });
  offs.set(brain.id, listen(brain.id, id));
  void share(brain.id, id, false);
}

/** Redacts what the check found (main reads the values; they never come here), then shares again. */
async function scrubFound(brainId: string) {
  const run = runs.get(brainId);
  if (run?.phase !== 'ended' || run.result?.status !== 'secrets') return;
  patch(brainId, run.id, {
    phase: 'scrubbing',
    byPress: true,
    since: Date.now(),
    error: null,
    seen: false,
  });
  const failed = (error: string) =>
    patch(brainId, run.id, { phase: 'ended', byPress: false, error });
  try {
    const r = await api().invoke('brain:scrubFound', brainId, run.result.files);
    if (r.values === 0) {
      failed(
        'Nothing to scrub was found in those files any more. Share again, or open the files and look.',
      );
      return;
    }
  } catch (e) {
    failed(errorMessage(e));
    return;
  }
  await share(brainId, run.id, false);
}

/** The wait on the sync ends without a share. */
const endWait = (brainId: string, how: Pick<Run, 'result' | 'error'>) => {
  const run = runs.get(brainId);
  if (run?.phase === 'syncing')
    patch(brainId, run.id, { phase: 'ended', ...how });
};

export type ShareRun = {
  run: Run | undefined;
  /** Main works, or the share waits on its sync. */
  under: boolean;
  share: (target: Target) => void;
  scrub: () => void;
  /** The team has a brain now: there is nothing to wait for. */
  teamHasBrain: () => void;
  /** The person is done with who gets access. */
  endAccess: () => void;
  /** Puts the share away: one that ended, or the wait on its sync (the sync goes on: Stop it in Activity). */
  putAway: () => void;
};

/** The brain's share, for the card that shows it: that card also sees the sync end. */
export function useShareRun(brain: BrainView): ShareRun {
  const run = useRunOf(brain.id);
  useEffect(() => {
    if (run?.phase === 'ended' && !run.seen)
      patch(brain.id, run.id, { seen: true });
  }, [brain.id, run]);

  // A /sync was queued first: when it is done, ask once more; when it failed, say so and stop.
  const since = run?.phase === 'syncing' ? run.since : null;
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
    const now = runs.get(brain.id);
    if (syncEnd === null || now?.phase !== 'syncing') return;
    if (syncEnd === 'done') void share(brain.id, now.id, true);
    else
      endWait(brain.id, {
        result: null,
        error:
          syncEnd === 'failed'
            ? 'The sync before sharing failed. Look at the job in Add, Activity, then share again.'
            : 'The sync before sharing was stopped. Nothing was shared. Share again when you are ready.',
      });
  }, [syncEnd, brain.id]);

  return {
    run,
    under: run !== undefined && run.phase !== 'ended',
    share: (target) => startShare(brain, target),
    scrub: () => void scrubFound(brain.id),
    teamHasBrain: () =>
      endWait(brain.id, { result: { status: 'teamBrain' }, error: null }),
    endAccess: () => {
      if (run) patch(brain.id, run.id, { accessOver: true });
    },
    putAway: () => {
      if (atWork(runs.get(brain.id))) return;
      forget(brain.id);
      emit();
    },
  };
}
