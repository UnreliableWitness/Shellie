import { useEffect, useRef, useState } from 'react';
import { ontologyReady, waysReady, type BrainView } from '../../shared/brain';
import { api } from '../api';
import { answerSince } from '../hooks/brainAnswers';
import { whenSeen } from '../hooks/whenSeen';
import { useBots } from '../components/bots/useBots';
import { keeperOpen } from '../components/brain/sources/sourcesModel';
import type { BrainNeeds } from './needsYou';

/** A burst of `brain:changed` (a job writes many times) asks once. */
const SETTLE_MS = 2_000;

type Counted = Pick<BrainNeeds, 'conflicts' | 'structure' | 'links'> & {
  /** What tasks taught and ways of working, that wait for a look: a part of what dreaming proposes. */
  shown: number;
};

/**
 * One brain's open questions, from the calls its own page makes: what that page asked since the brain's last change
 * (`changedAt`) is not asked again. A call that fails counts as nothing.
 */
async function count(b: BrainView, changedAt: number): Promise<Counted> {
  const or = <T>(p: Promise<T>, none: T) => p.catch(() => none);
  const [conflicts, structure, links, ways, lessons] = await Promise.all([
    or(
      answerSince('brain:conflicts', b.id, changedAt).then(
        (c) => c.open.length,
      ),
      0,
    ),
    ontologyReady(b)
      ? or(
          answerSince('brain:ontology:status', b.id, changedAt).then(
            (s) => s.proposalWaits,
          ),
          false,
        )
      : false,
    or(
      answerSince('brain:links:view', b.id, changedAt).then(
        (v) => v.unsure.length,
      ),
      0,
    ),
    waysReady(b) ? or(answerSince('brain:ways:count', b.id, changedAt), 0) : 0,
    or(
      answerSince('brain:lessons:list', b.id, changedAt).then((l) => l.length),
      0,
    ),
  ]);
  return { conflicts, structure, links, shown: ways + lessons };
}

/**
 * What the given brains (the project in front's) ask, for the one list: counted when they are first seen and again
 * a moment after one of them changes, or once the window shows again. The Brain keeper's part comes from the project's
 * bots, which the nav reads too.
 */
export function useBrainNeeds(
  brains: BrainView[],
  project: string | null,
  /** What the project's dreams propose, and the one brain that comes to: the project's. */
  dreams: { of: string | null; proposals: number },
): BrainNeeds[] {
  const [counted, setCounted] = useState<Record<string, Counted>>({});
  const bots = useBots(project);
  const list = useRef(brains);
  list.current = brains;
  const ids = brains.map((b) => b.id).join('\n');
  useEffect(() => {
    let live = true;
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const changedAt = new Map<string, number>();
    const due = new Set<string>();
    const read = (id: string) => {
      const b = list.current.find((x) => x.id === id);
      if (!b) return;
      // No change heard of it here: nothing tells whether another's answer is from before one, so it is asked.
      void count(b, changedAt.get(id) ?? performance.now()).then((c) => {
        if (live) setCounted((was) => ({ ...was, [id]: c }));
      });
    };
    for (const id of ids ? ids.split('\n') : []) read(id);
    const seen = whenSeen(() => {
      for (const id of due) read(id);
      due.clear();
    });
    const off = api().on('brain:changed', ({ brainId }) => {
      if (!list.current.some((b) => b.id === brainId)) return;
      changedAt.set(brainId, performance.now());
      clearTimeout(timers.get(brainId));
      timers.set(
        brainId,
        setTimeout(() => {
          due.add(brainId);
          seen.run();
        }, SETTLE_MS),
      );
    });
    return () => {
      live = false;
      off();
      seen.stop();
      for (const t of timers.values()) clearTimeout(t);
    };
  }, [ids]);
  return brains.flatMap((b) => {
    const c = counted[b.id];
    if (!c) return [];
    const keeper = (bots && keeperOpen(bots, b.id)) || {
      proposals: 0,
      questions: 0,
    };
    const { shown, ...rest } = c;
    return [
      {
        brainId: b.id,
        name: b.name,
        project: b.connectionId,
        ...rest,
        questions: keeper.questions,
        dreams:
          shown +
          keeper.proposals +
          (dreams.of === b.id ? dreams.proposals : 0),
      },
    ];
  });
}
