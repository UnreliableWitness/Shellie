import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BlockedOwner,
  RepositoryChoice,
} from '../../../shared/addProject';
import { errorMessage } from '../../../shared/errors';
import type { GithubAuth } from '../../../shared/ipc';
import { sameName } from '../../../shared/text';
import { api } from '../../api';

/** A GitHub sign-in and the repositories it reaches, as far as they are known. */
export type Account = {
  key: string;
  /** The project whose stored sign-in it is; null for one just signed in here. */
  connectionId: string | null;
  auth: GithubAuth;
  login: string | null;
  state: 'reading' | 'ready' | 'failed';
  repositories: RepositoryChoice[];
  more: boolean;
  /** Its organizations that hide their repositories from Shellie. */
  blocked: BlockedOwner[];
  error: string | null;
};

/** Signed in on this page: main holds one such sign-in at a time. */
const HERE = 'here';

const account = (
  key: string,
  connectionId: string | null,
  auth: GithubAuth,
  login: string | null,
): Account => ({
  key,
  connectionId,
  auth,
  login,
  state: 'reading',
  repositories: [],
  more: false,
  blocked: [],
  error: null,
});

/**
 * The accounts the page lists: every stored GitHub sign-in, each read on its own so that one that fails or is slow never
 * hides another, and the one signed in here. Null until the stored ones are known.
 */
export function useAccounts() {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const live = useRef(true);

  /** Reads one again; what it says about its organizations, or null when it failed. */
  const read = useCallback(async (a: Account) => {
    const put = (over: Partial<Account>) => {
      if (!live.current) return;
      setAccounts((all) =>
        (all ?? []).flatMap((x) => {
          // Signed out of or signed in again meanwhile: this answer is of another sign-in.
          if (x.key === a.key)
            return x.auth === a.auth ? [{ ...x, ...over }] : [x];
          // The same account signed in here: its stored sign-in is not listed twice.
          const same =
            a.key === HERE &&
            over.login &&
            x.login?.toLowerCase() === over.login.toLowerCase();
          return same ? [] : [x];
        }),
      );
    };
    put({ state: 'reading', error: null });
    try {
      const r = await api().invoke('addProject:repositories', a.auth);
      put({
        state: 'ready',
        login: r.login,
        repositories: r.repositories,
        more: r.more,
        blocked: r.blocked,
      });
      return r.blocked;
    } catch (e) {
      put({ state: 'failed', error: errorMessage(e) });
      return null;
    }
  }, []);

  const load = useCallback(async () => {
    const [sources, held] = await Promise.all([
      api()
        .invoke('addProject:sources')
        .catch(() => []),
      // Signed in a page ago, and no project made with it yet.
      api()
        .invoke('github:connect:held')
        .catch(() => null),
    ]);
    if (!live.current) return;
    const all = sources.map((s) =>
      account(
        s.connectionId,
        s.connectionId,
        { connectionId: s.connectionId },
        s.login,
      ),
    );
    const known = sources.some(
      (s) => held && s.login && sameName(s.login, held),
    );
    const again =
      held && !known ? account(HERE, null, { signIn: true }, held) : null;
    setAccounts((now) => {
      const here = (now ?? []).filter((a) => a.key === HERE);
      return [...(here.length || !again ? here : [again]), ...all];
    });
    for (const a of again ? [again, ...all] : all) void read(a);
  }, [read]);

  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
    };
  }, [load]);

  // Main holds one sign-in and lets go of it for the next: its rows would no longer add anything.
  useEffect(
    () =>
      api().on('github:connect:state', (s) => {
        if (s.state !== 'signed-in')
          setAccounts((all) => all && all.filter((a) => !('signIn' in a.auth)));
      }),
    [],
  );

  const signedIn = useCallback(
    (auth: GithubAuth) => {
      const a = account(HERE, null, auth, null);
      setAccounts((all) => [a, ...(all ?? []).filter((x) => x.key !== HERE)]);
      void read(a);
    },
    [read],
  );
  return { accounts, read, reload: load, signedIn };
}
