import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrainView } from '../../../shared/brain';
import { errorMessage } from '../../../shared/errors';
import type { Connection } from '../../../shared/types';
import { api } from '../../api';
import { defaultBrainAgent } from '../../brainAgent';
import { track } from '../../telemetry';

/** The brains being made, by connection: a page that is left and opened again waits for the same one. */
const making = new Map<string, Promise<BrainView>>();

/** The project's brain: the one that is there, else a new one. */
function brainFor(connection: Connection): Promise<BrainView> {
  const now = making.get(connection.id);
  if (now) return now;
  const made = (async () => {
    const there = (await api().invoke('brain:list')).find(
      (b) => b.connectionId === connection.id && !b.archived,
    );
    if (there) return there;
    const detected = await api()
      .invoke('agents:detect', false)
      .catch(() => null);
    const brain = await api().invoke('brain:create', {
      name: `${connection.project} brain`,
      connectionId: connection.id,
      project: connection.project,
      path: null,
      wiki: null,
      agent: defaultBrainAgent(detected).agent,
    });
    track('settings.brain', { action: 'create' });
    return brain;
  })().finally(() => making.delete(connection.id));
  making.set(connection.id, made);
  return made;
}

export type BrainStep =
  | { state: 'making' }
  | { state: 'made'; brainId: string }
  | { state: 'failed'; why: string };

/** Makes the project's brain when it has none, once `ready` (it needs Git), and says how that goes. */
export function useProjectBrain(
  connection: Connection,
  ready: boolean,
): {
  brain: BrainStep;
  again: () => void;
} {
  const [brain, setBrain] = useState<BrainStep>({ state: 'making' });
  const live = useRef(true);
  const of = useRef(connection);
  of.current = connection;
  const again = useCallback(() => {
    setBrain({ state: 'making' });
    brainFor(of.current).then(
      (b) => live.current && setBrain({ state: 'made', brainId: b.id }),
      (e: unknown) =>
        live.current && setBrain({ state: 'failed', why: errorMessage(e) }),
    );
  }, []);
  useEffect(() => {
    live.current = true;
    if (ready) again();
    return () => {
      live.current = false;
    };
  }, [again, ready, connection.id]);
  return { brain, again };
}
