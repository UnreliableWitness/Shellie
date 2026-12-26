import type { AttentionState } from '../../shared/attention';
import type { Interval } from '../../shared/time';

type Deps = {
  now: () => number;
  /** The task of a terminal whose agent says when it works and has no other measure; null for any other. */
  watch: (terminalId: string) => { taskId: string } | null;
  onInterval: (taskId: string, iv: Interval) => void;
};

/** This long without a tick: the computer slept, and so did the agent. */
const SLEPT_MS = 5 * 60_000;
/** A stretch that goes on is written down this often, so that a crash loses no more. */
const WRITE_MS = 5 * 60_000;

type Open = { taskId: string; from: number; seen: number };

/** An agent's time from what it says itself: from `working` until any other state. */
export class AgentStateTimer {
  private readonly open = new Map<string, Open>();

  constructor(private readonly d: Deps) {}

  status(terminalId: string, state: AttentionState): void {
    const o = this.open.get(terminalId);
    if (o) this.beat(o);
    if (state !== 'working') return this.close(terminalId);
    if (o) return;
    const w = this.d.watch(terminalId);
    const now = this.d.now();
    if (w)
      this.open.set(terminalId, { taskId: w.taskId, from: now, seen: now });
  }

  tick(): void {
    for (const [id, o] of this.open) {
      this.beat(o);
      // A closed tab and a finished task say nothing when they end.
      if (!this.d.watch(id)) this.close(id);
      if (o.seen - o.from >= WRITE_MS) this.write(o);
    }
  }

  /** Ends at the last moment the agent was seen at work: a moment ago while the app ticks. */
  close(terminalId: string): void {
    const o = this.open.get(terminalId);
    if (!o) return;
    this.open.delete(terminalId);
    this.beat(o);
    this.write(o);
  }

  private beat(o: Open): void {
    const now = this.d.now();
    if (now - o.seen > SLEPT_MS) {
      this.write(o);
      o.from = now;
    }
    o.seen = now;
  }

  private write(o: Open): void {
    if (o.seen > o.from) this.d.onInterval(o.taskId, [o.from, o.seen]);
    o.from = o.seen;
  }
}
