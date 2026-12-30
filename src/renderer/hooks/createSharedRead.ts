import { useSyncExternalStore } from 'react';
import type { Events } from '../../shared/ipc';
import { api } from '../api';
import { whenSeen } from './whenSeen';

/**
 * A hook with one value for every mounted consumer of it, however many show it: read when one mounts (those that
 * mount together share the read) and once after the `changed` events. Null until the first answer; a failed read keeps
 * what was shown. With `everyMs` the first change is read at once and those that follow within it once, at its end.
 * While the window is out of sight a change waits. Dropped when the last consumer leaves.
 */
export function createSharedRead<T>(options: {
  load: () => Promise<T>;
  changed: readonly (keyof Events)[];
  everyMs?: number;
}): () => T | null {
  const { everyMs = 0 } = options;
  const subs = new Set<() => void>();
  let value: T | null = null;
  let loading = false;
  /** A change came during a read, which may be from before it: one more follows. */
  let again = false;
  let readAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let off: (() => void)[] | null = null;
  /** Bumped when the last consumer leaves: an answer from before is dropped. */
  let gen = 0;

  const read = () => {
    const g = gen;
    loading = true;
    readAt = Date.now();
    options
      .load()
      .then(
        (next) => {
          if (g !== gen) return;
          value = next;
          for (const f of subs) f();
        },
        () => undefined,
      )
      .finally(() => {
        if (g !== gen) return;
        loading = false;
        if (!again) return;
        again = false;
        changed();
      });
  };
  const changed = () => {
    if (loading) again = true;
    else if (timer === undefined) {
      const wait = readAt + everyMs - Date.now();
      if (wait <= 0) read();
      else
        timer = setTimeout(() => {
          timer = undefined;
          seen?.run();
        }, wait);
    }
  };
  let seen: ReturnType<typeof whenSeen> | null = null;

  const subscribe = (fn: () => void): (() => void) => {
    subs.add(fn);
    if (!off) {
      const s = whenSeen(changed);
      seen = s;
      off = [...options.changed.map((e) => api().on(e, s.run)), s.stop];
    }
    if (!loading) read();
    return () => {
      subs.delete(fn);
      if (subs.size > 0) return;
      clearTimeout(timer);
      timer = undefined;
      for (const f of off ?? []) f();
      off = null;
      seen = null;
      gen++;
      loading = false;
      again = false;
      value = null;
    };
  };
  const now = () => value;
  return () => useSyncExternalStore(subscribe, now);
}
