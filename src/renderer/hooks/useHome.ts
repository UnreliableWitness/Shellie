import { useCallback, useEffect, useRef, useState } from 'react';
import {
  HOME_MAX_AGE_MS,
  HOME_POLL_MS,
  type HomeSnapshot,
} from '../../shared/home';
import { api } from '../api';
import { useStore } from '../store';

const idsKey = (connections: { id: string }[]) =>
  connections
    .map((c) => c.id)
    .sort()
    .join(',');

const old = (s: HomeSnapshot | null) =>
  !s || Date.now() - Date.parse(s.builtAt) > HOME_MAX_AGE_MS;

/** Every token is rejected: a rebuild would only be refused again, so Home waits for a fix or a manual Refresh. */
const allRejected = () => {
  const { connections } = useStore.getState();
  return (
    connections.length > 0 &&
    connections.every((c) => c.status === 'unauthorized')
  );
};

/**
 * Home's snapshot: the cached one at once, rebuilt when old, every 5 minutes while the window has focus, and on
 * demand. A failed rebuild sets `failed` (Home says so in place, once) and keeps the snapshot it had: no notice per
 * poll. While every token is rejected it does not poll. Offline, main's rebuild itself succeeds with each project's error in it (Home's notes and PrBand say those).
 */
export function useHome(): {
  snapshot: HomeSnapshot | null;
  refreshing: boolean;
  refresh: () => void;
  failed: boolean;
} {
  const [snapshot, setSnapshot] = useState<HomeSnapshot | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const current = useRef<HomeSnapshot | null>(null);
  const keep = (s: HomeSnapshot) => {
    current.current = s;
    setSnapshot(s);
  };

  const refresh = useCallback(() => {
    setRefreshing(true);
    api()
      .invoke('home:refresh')
      .then(
        (s) => {
          setFailed(false);
          keep(s);
        },
        () => setFailed(true),
      )
      .finally(() => setRefreshing(false));
  }, []);

  useEffect(() => {
    let live = true;
    void api()
      .invoke('home:get')
      .then((s) => {
        if (!live) return;
        if (s) keep(s);
        if (old(s)) refresh();
      })
      .catch(() => live && refresh());
    const off = api().on('home:updated', (s) => {
      setFailed(false);
      keep(s);
    });
    // A connection added or removed changes what Home shows. Main also sends this
    // on every failed call (status only), so refreshing on those would loop.
    let ids = idsKey(useStore.getState().connections);
    const offConnections = api().on('connections:changed', (connections) => {
      const next = idsKey(connections);
      if (next === ids) return;
      ids = next;
      refresh();
    });
    const onFocus = () => {
      if (old(current.current) && !allRejected()) refresh();
    };
    window.addEventListener('focus', onFocus);
    const poll = setInterval(() => {
      if (document.hasFocus() && !allRejected()) refresh();
    }, HOME_POLL_MS);
    return () => {
      live = false;
      off();
      offConnections();
      window.removeEventListener('focus', onFocus);
      clearInterval(poll);
    };
  }, [refresh]);

  return { snapshot, refreshing, refresh, failed };
}
