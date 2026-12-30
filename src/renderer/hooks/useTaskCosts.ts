import { useEffect, useState } from 'react';
import { api } from '../api';
import type { AgentTool } from '../../shared/time';
import { whenSeen } from './whenSeen';

const NONE: Costs = {};
/** At most one read per this long while the ledger stores records. */
const REFETCH_MS = 2_000;

type Costs = Record<string, number>;
type Range = { from: string; to: string };
/** A mounted list of tasks that shows costs. */
type Reader = {
  ids: string[];
  range: Range | undefined;
  got: (costs: Costs) => void;
  /** The number of the read it shows: an older answer that lands later is ignored. */
  shown: number;
};

/**
 * One `usage:costs` for the whole window however many components show costs (the nav, Home, each open task's cost
 * button, hidden ones too): readers that ask in the same turn share a call, one per range of days.
 */
const readers = new Set<Reader>();
const asking = new Set<Reader>();
let asked = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
/** The one `ledger:changed` listener, while there is a reader. */
let off: (() => void)[] | null = null;

function readNow(): void {
  const byRange = new Map<string, Reader[]>();
  for (const r of asking) {
    const key = r.range ? `${r.range.from}/${r.range.to}` : '';
    byRange.set(key, [...(byRange.get(key) ?? []), r]);
  }
  asking.clear();
  for (const group of byRange.values()) {
    const n = ++asked;
    api()
      .invoke(
        'usage:costs',
        [...new Set(group.flatMap((r) => r.ids))],
        group[0]!.range,
      )
      .then(
        (costs) => {
          for (const r of group) {
            if (!readers.has(r) || n < r.shown) continue;
            r.shown = n;
            r.got(
              Object.fromEntries(
                r.ids.flatMap((id) => (id in costs ? [[id, costs[id]!]] : [])),
              ),
            );
          }
        },
        // What was shown stays.
        () => undefined,
      );
  }
}

function ask(list: Iterable<Reader>): void {
  if (asking.size === 0) queueMicrotask(readNow);
  for (const r of list) asking.add(r);
}

function addReader(reader: Reader): () => void {
  readers.add(reader);
  // The ledger is the source: its values change when it stores records (its passes, a price change).
  if (!off) {
    // While nobody can see a cost, a change waits.
    const seen = whenSeen(() => ask(readers));
    off = [
      seen.stop,
      api().on('ledger:changed', () => {
        timer ??= setTimeout(() => {
          timer = null;
          seen.run();
        }, REFETCH_MS);
      }),
    ];
  }
  ask([reader]);
  return () => {
    readers.delete(reader);
    asking.delete(reader);
    if (readers.size > 0) return;
    if (timer) clearTimeout(timer);
    timer = null;
    for (const f of off ?? []) f();
    off = null;
  };
}

const sameCosts = (a: Costs | null, b: Costs): boolean => {
  if (!a) return false;
  const ids = Object.keys(b);
  return (
    ids.length === Object.keys(a).length && ids.every((id) => a[id] === b[id])
  );
};

/**
 * Billable EUR per task id for a list of tasks (a missing id means 0), from the cost ledger, refetched when the
 * ledger stores records. Keyed on the ids themselves, so a new array with the same ids
 * does not refetch.
 */
export function useTaskCosts(
  taskIds: string[],
  /** Only the cost in this range (ISO, `to` exclusive): a sprint's days. */
  range?: Range | null,
): Costs {
  return useTaskCostsOrNull(taskIds, range ?? undefined) ?? NONE;
}

/** One task's billable EUR; null until the first reading arrives, so a control can show "unknown" rather than €0.00. */
export function useTaskCost(taskId: string): number | null {
  const costs = useTaskCostsOrNull([taskId]);
  return costs ? (costs[taskId] ?? 0) : null;
}

function useTaskCostsOrNull(taskIds: string[], range?: Range): Costs | null {
  const key = taskIds.join(',');
  const from = range?.from;
  const to = range?.to;
  const [costs, setCosts] = useState<Costs | null>(null);
  useEffect(() => {
    setCosts(null);
    if (!key) return;
    let was: Costs | null = null;
    return addReader({
      ids: key.split(','),
      range: from !== undefined && to !== undefined ? { from, to } : undefined,
      // Another task's cost changed: the same costs are the same object, so nothing renders again.
      got: (next) => {
        if (sameCosts(was, next)) return;
        was = next;
        setCosts(next);
      },
      shown: 0,
    });
  }, [key, from, to]);
  return costs;
}

/**
 * One task's billable EUR per tool from the ledger, read again when the ledger stores records; null until it is
 * known or when the ledger has nothing for the task (a caller then shows the usage store's split).
 */
export function useTaskCostByTool(
  taskId: string,
): Record<AgentTool, number> | null {
  const [got, setGot] = useState<{
    taskId: string;
    costs: Record<AgentTool, number> | null;
  } | null>(null);
  useEffect(() => {
    let live = true;
    const read = () =>
      void api()
        .invoke('usage:costByTool', taskId)
        .then(
          (costs) => {
            if (live) setGot({ taskId, costs });
          },
          // What was shown stays.
          () => undefined,
        );
    read();
    const off = api().on('ledger:changed', read);
    return () => {
      live = false;
      off();
    };
  }, [taskId]);
  return got?.taskId === taskId ? got.costs : null;
}
