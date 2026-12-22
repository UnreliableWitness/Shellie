/**
 * Where git takes the home folder to be, for reading the person's own git settings without git. On Windows that may be
 * a drive on a company network (`HOMEDRIVE`). A file call to one that is out of reach takes 21 s, on one of the four
 * threads that all file calls and the address lookups of `fetch` share: a few at once and the whole app waits.
 */
import { promises as fs } from 'node:fs';
import os from 'node:os';
import { withTimeout } from '../async';

/** How long the home drive gets to answer. */
const ANSWER_MS = 1000;
/** How long "it answers" holds, and "it does not". */
const ANSWERS_FOR_MS = 30_000;
const SILENT_FOR_MS = 5 * 60_000;

/** The home folder on the home drive, when git looks there: only without `HOME`, which wins. */
export const homeOnDrive = (
  env: NodeJS.ProcessEnv = process.env,
): string | null =>
  !env.HOME && env.HOMEDRIVE && env.HOMEPATH
    ? env.HOMEDRIVE + env.HOMEPATH
    : null;

/** Every folder git may take as the home folder: `HOME` alone when it is set. */
export const gitHomes = (env: NodeJS.ProcessEnv = process.env): string[] =>
  env.HOME
    ? [env.HOME]
    : [
        ...new Set(
          [homeOnDrive(env), env.USERPROFILE, os.homedir()].filter(
            (x): x is string => !!x,
          ),
        ),
      ];

type Look = { answers: Promise<boolean>; until: number };
const looks = new Map<string, Look>();

/** Whether the home drive answers in time, when git looks there. One look at a time, and its outcome is kept a while. */
export function homeDriveAnswers(): Promise<boolean> {
  const home = homeOnDrive();
  if (!home) return Promise.resolve(true);
  const had = looks.get(home);
  if (had && Date.now() < had.until) return had.answers;
  // Until it has ended, no other look is started: each would hold a thread.
  const look: Look = { answers: Promise.resolve(false), until: Infinity };
  let late = false;
  const ended = fs.stat(home).then(
    () => true,
    () => true, // not there is an answer too
  );
  look.answers = withTimeout(ended, ANSWER_MS, () => {
    late = true;
    return false;
  });
  void ended.then(() => {
    look.until = Date.now() + (late ? SILENT_FOR_MS : ANSWERS_FOR_MS);
  });
  looks.set(home, look);
  return look.answers;
}
