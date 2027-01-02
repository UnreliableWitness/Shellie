import { Empty, Failed, Loading } from '../components/ui/LoadState';
import { useEffect, useRef, useState } from 'react';
import type { SetupEvent, SetupState } from '../../shared/types';
import { isReopening } from '../../shared/workspaces';
import { api, tryInvoke } from '../api';
import { GitAuthNotice } from '../components/GitAuthNotice';
import { BeforeYouStart } from '../components/reading/BeforeYouStart';
import { SetupCards } from '../components/setup/SetupCards';
import { SetupOutput } from '../components/setup/SetupOutput';
import { TaskTypeIcon } from '../components/TaskTypeIcon';
import { PageHeader } from '../components/ui';
import { setupCards, setupLine } from '../setupCards';
import { useStore } from '../store';

function applySetupEvent(state: SetupState, e: SetupEvent): SetupState {
  if (e.type === 'log') return { ...state, log: [...state.log, e.line] };
  if (e.type === 'step') {
    const steps = state.steps.map((s, i) =>
      i === e.index
        ? {
            ...s,
            // A retry passes a step that was done before as done, without a time; its warning still holds.
            status:
              e.status === 'done' && e.ms === undefined && s.status === 'warn'
                ? 'warn'
                : e.status,
            detail: e.status === 'running' ? e.detail : (e.detail ?? s.detail),
            ms: e.status === 'running' ? e.ms : (e.ms ?? s.ms),
            auth: e.status === 'failed' ? e.auth : undefined,
          }
        : s,
    );
    if (e.status === 'running')
      return { ...state, steps, finished: false, ok: null, failedStep: null };
    return { ...state, steps };
  }
  return {
    ...state,
    finished: true,
    ok: e.ok,
    failedStep: e.failedStep ?? null,
  };
}

const EMPTY_STATE: SetupState = {
  steps: [],
  log: [],
  finished: false,
  ok: null,
  failedStep: null,
};

/** Applies events buffered during the snapshot fetch, skipping log lines the snapshot already holds. */
function replayPending(
  snapshot: SetupState,
  pending: SetupEvent[],
): SetupState {
  const buffered = pending.flatMap((e) => (e.type === 'log' ? [e.line] : []));
  let overlap = 0;
  for (let j = Math.min(buffered.length, snapshot.log.length); j > 0; j--) {
    const tail = snapshot.log.slice(snapshot.log.length - j);
    if (tail.every((line, i) => line === buffered[i])) {
      overlap = j;
      break;
    }
  }
  let skip = overlap;
  let state = snapshot;
  for (const e of pending) {
    if (e.type === 'log' && skip > 0) {
      skip--;
      continue;
    }
    state = applySetupEvent(state, e);
  }
  return state;
}

export function SetupScreen({ taskId }: { taskId: string }) {
  const task = useStore((s) => s.tasks.find((t) => t.id === taskId));
  const go = useStore((s) => s.go);
  const select = useStore((s) => s.select);
  const notify = useStore((s) => s.notify);
  const [state, setState] = useState<SetupState | null>(null);
  // The steps could not be read: said in place (not an empty list), with Try again.
  const [stateFailed, setStateFailed] = useState(false);
  const [stateTry, setStateTry] = useState(0);
  const [retrying, setRetrying] = useState(false);
  // How many steps the page knows: none when it was read before the setup had made its plan.
  const known = useRef(0);
  known.current = state?.steps.length ?? 0;

  useEffect(() => {
    let live = true;
    let pending: SetupEvent[] | null = [];
    const off = api().on('setup', (e) => {
      if (e.taskId !== taskId) return;
      if (pending) {
        pending.push(e);
        return;
      }
      if (e.type === 'step' && e.index >= known.current) {
        setStateTry((n) => n + 1);
        return;
      }
      setState((prev) => (prev ? applySetupEvent(prev, e) : prev));
      if (e.type === 'finished' && e.ok) {
        select(taskId);
        go({ kind: 'task' });
      }
    });
    setStateFailed(false);
    api()
      .invoke('tasks:setupState', taskId)
      .then(
        (snapshot) => {
          const buffered = pending ?? [];
          pending = null;
          if (!live) return;
          const next = replayPending(snapshot ?? EMPTY_STATE, buffered);
          setState(next);
          if (next.finished && next.ok) {
            select(taskId);
            go({ kind: 'task' });
          }
        },
        () => {
          pending = null;
          if (live) setStateFailed(true);
        },
      );
    return () => {
      live = false;
      off();
    };
  }, [taskId, go, select, stateTry]);

  const failedStep = state?.failedStep ?? null;
  const failedLabel =
    failedStep !== null ? state?.steps[failedStep]?.def.label : null;
  const authHint =
    failedStep !== null && state?.steps[failedStep]?.status === 'failed'
      ? state.steps[failedStep].auth
      : undefined;

  const retry = async () => {
    setRetrying(true);
    const ok = await tryInvoke(async () => {
      await api().invoke('tasks:retrySetup', taskId);
      return true;
    }, notify);
    setRetrying(false);
    if (!ok) return;
    const fresh = await tryInvoke(
      () => api().invoke('tasks:setupState', taskId),
      notify,
    );
    if (fresh) setState(fresh);
  };
  const cancel = async () => {
    const ok = await tryInvoke(async () => {
      await api().invoke('tasks:cancelSetup', taskId);
      return true;
    }, notify);
    // A cancelled reopen leaves the task on its Done page; a cancelled new task is gone.
    // The task page shows the Done page once the task is done again.
    if (ok && reopening) {
      select(taskId);
      go({ kind: 'task' });
    } else if (ok) go({ kind: 'home' });
  };

  if (!task)
    return (
      <div className="page">
        <PageHeader title="Setup" />
        <div className="page-body">
          <Empty
            title="This task no longer exists."
            note="It may have been removed or finished in another window."
          >
            <button
              type="button"
              className="btn"
              onClick={() => go({ kind: 'home' })}
            >
              Back to My work
            </button>
          </Empty>
        </div>
      </div>
    );
  const reopening = isReopening(task);
  const failed = task.status === 'setup-failed';
  // A retry first makes its plan again: until then the step that failed is one still to do.
  const steps = (state?.steps ?? []).map((s) =>
    !failed && s.status === 'failed'
      ? { ...s, status: 'todo' as const, detail: undefined }
      : s,
  );
  const line = setupLine(task, steps, failed);

  return (
    <div className="page">
      <PageHeader
        before={<TaskTypeIcon task={task} />}
        title={task.workItem?.title ?? task.name}
        after={
          <span className="muted">
            {task.workItem
              ? `${task.workItem.type} ${task.workItem.id}`
              : 'Blank task'}
          </span>
        }
      />
      <div className="page-body setup">
        <div className="setup-top">
          {failed ? (
            <div className="setup-now" data-failed role="alert">
              <p className="setup-now-text">{line.text}</p>
              {line.reason && (
                <p className="setup-now-reason mono small">{line.reason}</p>
              )}
              <p className="muted">
                {reopening
                  ? 'Fix the cause, then retry. If you cancel, the task goes back to Done.'
                  : 'Fix the cause, then retry, or remove the task.'}
              </p>
            </div>
          ) : (
            <div className="setup-now" role="status">
              <p className="setup-now-text">
                {task.status === 'ready' ? 'Setup finished' : line.text}
              </p>
              {task.status !== 'ready' && (
                <p className="muted">
                  You can leave this page. It goes on by itself.
                </p>
              )}
            </div>
          )}
          {failed && (
            <div className="actions setup-actions">
              <button type="button" className="btn btn-warn" onClick={cancel}>
                {reopening ? 'Cancel reopen' : 'Cancel and remove'}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={retry}
                disabled={retrying}
              >
                {retrying
                  ? 'Retrying…'
                  : failedLabel
                    ? `Retry from ${failedLabel}`
                    : 'Retry'}
              </button>
            </div>
          )}
        </div>
        {failed && authHint && <GitAuthNotice hint={authHint} />}
        {state ? (
          <SetupCards cards={setupCards(task, steps)} />
        ) : stateFailed ? (
          <Failed
            what="The setup steps could not be read."
            onRetry={() => setStateTry((n) => n + 1)}
          />
        ) : (
          <Loading text="Reading the setup steps…" />
        )}
        {!reopening && <BeforeYouStart taskId={task.id} />}
        {state && (steps.length > 0 || state.log.length > 0) && (
          // Made anew when it fails or goes on: then it opens or closes by itself again.
          <SetupOutput
            key={failed ? 'failed' : 'busy'}
            steps={steps}
            log={state.log}
            failed={failed}
          />
        )}
        <div>
          <button
            type="button"
            className="btn"
            onClick={() => go({ kind: 'home' })}
          >
            Back to My work
          </button>
        </div>
      </div>
    </div>
  );
}
