import { GitHostClient } from '../gitHost/client';
import { createGitHost } from '../gitHost/host';
import type { FromGitHost, ToGitHost } from '../gitHost/protocol';

/** A client whose host runs in this process; every message is cloned and delivered later, as between processes. */
export function loopbackGitHost(): GitHostClient {
  const later = <T>(m: T, to: (m: T) => void) => {
    const copy = structuredClone(m);
    setImmediate(() => to(copy));
  };
  return new GitHostClient({
    start: (on) => {
      const handle = createGitHost((m: FromGitHost) => later(m, on.message));
      return {
        post: (m: ToGitHost) => later(m, handle),
        kill: () => undefined,
      };
    },
    runHere: () => Promise.reject(new Error('not run by the host')),
  });
}
