import type { PulseSnapshot } from '../../shared/pulse';
import { taskSignal, type TaskSignal } from '../../shared/pulse';
import type { TaskStatus, TaskView } from '../../shared/types';
import { useStore } from '../store';
import { usePulse } from './usePulse';

/** Tasks in these states have no PR or agent story to tell yet. */
const NO_SIGNAL: TaskStatus[] = ['setting-up', 'setup-failed', 'finishing'];

/** What each open task's PRs and agents ask of the developer, read now. Null for a task with no PR story yet. */
export function useSignals(): {
  pulse: PulseSnapshot | null;
  signal: (t: TaskView) => TaskSignal | null;
} {
  const pulse = usePulse();
  const attention = useStore((s) => s.attention);
  const signal = (t: TaskView): TaskSignal | null =>
    NO_SIGNAL.includes(t.status)
      ? null
      : taskSignal({
          pulses: pulse?.tasks[t.id] ?? [],
          agentBlocked: t.terminals.some((d) =>
            [attention[d.id] ?? []].flat().some((e) => e.reason === 'blocked'),
          ),
          now: Date.now(),
        });
  return { pulse, signal };
}
