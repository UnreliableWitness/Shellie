import { createHost } from '../programHost/host';
import {
  GitAbortedError,
  GitTimeoutError,
  runGitHere,
  type GitRun,
} from '../services/gitRun';
import type { FromGitHost, ToGitHost } from './protocol';

/** The git host's side (src/gitHost.ts runs it in a utility process): runs commands and posts how they ended. */
export const createGitHost = (
  post: (m: FromGitHost) => void,
  run: GitRun = runGitHere,
  now?: () => number,
): ((m: ToGitHost) => void) =>
  createHost(post, run, {
    now,
    kindOf: (e) =>
      e instanceof GitTimeoutError
        ? 'timeout'
        : e instanceof GitAbortedError
          ? 'aborted'
          : 'error',
  });
