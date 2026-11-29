import { useEffect, useState } from 'react';
import type { Channels, Events } from '../../shared/ipc';
import { api } from '../api';

/** The channels read without arguments. */
type NoArgChannel = {
  [K in keyof Channels]: Channels[K]['args'] extends [] ? K : never;
}[keyof Channels];

/** The events whose payload is a `T`. */
type EventOf<T> = {
  [K in keyof Events]: Events[K] extends T ? K : never;
}[keyof Events];

/**
 * A value main owns: read from `channel` once, then replaced by every `event` main pushes; null until it loads.
 * The setter takes a value a save returned; `failed` says the first read failed (the value stays null), `retry`
 * reads again.
 */
export function usePushedValue<C extends NoArgChannel>(
  channel: C,
  event: EventOf<Channels[C]['result']>,
): [
  Channels[C]['result'] | null,
  (v: Channels[C]['result']) => void,
  { failed: boolean; retry: () => void },
] {
  type T = Channels[C]['result'];
  const [failed, setFailed] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [value, setValue] = useState<T | null>(null);
  useEffect(() => {
    let live = true;
    setFailed(false);
    (api().invoke as (c: C) => Promise<T>)(channel)
      .then((v) => {
        if (live) setValue(v);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    const off = api().on(event, (v) => setValue(v as T));
    return () => {
      live = false;
      off();
    };
  }, [channel, event, nonce]);
  return [value, setValue, { failed, retry: () => setNonce((n) => n + 1) }];
}
