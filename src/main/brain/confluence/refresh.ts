/**
 * Refreshes a brain's copy of its Confluence wiki. Reading a big space takes minutes, so the brain's lock is held only
 * while the copy is written; whether this computer may still write is asked again then.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Brain, RefreshResult } from '../../../shared/brain';
import { errorMessage } from '../../../shared/errors';
import type { GitClient } from '../../services/GitClient';
import { sleep } from '../../async';
import { absPath } from '../paths';
import { MIRROR_SOURCE } from '../pictures';
import { isBrainFolder } from '../scaffold';
import { BUSY } from '../share/share';
import { acquireLock, releaseLock } from '../state';
import { writeWikiCopy } from '../wikiCopy';
import { ConfluenceClient, ConfluenceError } from './ConfluenceClient';
import { PagesLostError, readConfluence } from './read';
import { connectFirst } from './siteHandlers';
import type { ConfluenceSignIn } from './SiteStore';

/** Pictures downloaded before, outside git, like the clone of an Azure DevOps wiki. */
const PICTURE_CACHE = '.mirror/confluence';
/** A job that has the brain when the pages are read is waited for this long: reading them again costs more. */
const LOCK_TRIES = 30;
const LOCK_WAIT_MS = 1000;

export type RefreshDeps = {
  git: GitClient;
  signIn: (siteUrl: string) => Promise<ConfluenceSignIn | null>;
  now: () => Date;
  /** The brain as it is now when this computer may refresh it, else why not. */
  still: () => Promise<Brain | string>;
  fetchImpl?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
};

/** What only a person can put right: the sign-in, or whether this many lost pages may go. */
export type ConfluenceProblem = { signIn: true } | { lost: number };

export type ConfluenceRefresh = {
  /** False: nothing was tried or written for a reason outside Confluence, so it is no run. */
  ran: boolean;
  result: RefreshResult;
  problem?: ConfluenceProblem;
};

const refused = (message: string): ConfluenceRefresh => ({
  ran: false,
  result: { ok: false, message },
});
const failed = (
  message: string,
  problem?: ConfluenceProblem,
): ConfluenceRefresh => ({
  ran: true,
  result: { ok: false, message },
  ...(problem ? { problem } : {}),
});

/** `acceptLost`: the person agreed that this many pages which cannot be found any more are removed. */
export async function refreshConfluence(
  d: RefreshDeps,
  acceptLost?: number,
): Promise<ConfluenceRefresh> {
  const b = await d.still();
  if (typeof b === 'string') return refused(b);
  const choice = b.confluence;
  if (!choice) return refused('This brain has no wiki');
  const signIn = await d.signIn(choice.siteUrl);
  if (!signIn) return failed(connectFirst(choice.siteUrl), { signIn: true });

  const client = new ConfluenceClient(signIn, d.fetchImpl, d.wait);
  let read;
  try {
    // First: without a sign-in that works, pages look deleted.
    await client.check();
    read = await readConfluence({
      client,
      choice,
      copyDir: absPath(b.path, MIRROR_SOURCE),
      pictureCache: absPath(b.path, PICTURE_CACHE),
      acceptLost,
    });
  } catch (e) {
    const problem =
      e instanceof PagesLostError
        ? { lost: e.lost }
        : e instanceof ConfluenceError && e.kind === 'unauthorized'
          ? ({ signIn: true } as const)
          : undefined;
    return failed(errorMessage(e), problem);
  }

  /** Why the pages that were read may not be written any more; null when they may. */
  const changedMeanwhile = async (): Promise<string | null> => {
    const at = await d.still();
    if (typeof at === 'string') return at;
    return JSON.stringify(at.confluence) === JSON.stringify(choice)
      ? null
      : 'Another wiki was chosen meanwhile; refresh again';
  };
  const wait = d.wait ?? sleep;
  try {
    // Before the lock, which makes its folder: a brain deleted meanwhile must stay gone.
    for (let tries = 0; ; tries++) {
      const why = await changedMeanwhile();
      if (why) {
        await tidyDeleted(b.path);
        return refused(why);
      }
      if (await acquireLock(b.path)) break;
      if (tries === LOCK_TRIES) return refused(BUSY);
      await wait(LOCK_WAIT_MS);
    }
  } catch (e) {
    return failed(errorMessage(e));
  }
  try {
    const why = await changedMeanwhile();
    if (why) return refused(why);
    const result = await writeWikiCopy(d.git, b.path, read, d.now);
    return { ran: true, result };
  } catch (e) {
    return failed(errorMessage(e));
  } finally {
    await releaseLock(b.path).catch(() => undefined);
  }
}

/** Pictures downloaded after the brain's folder was deleted made it again: it goes, when nothing else is in it. */
async function tidyDeleted(dir: string): Promise<void> {
  if (await isBrainFolder(dir)) return;
  await fs.rm(path.join(dir, '.mirror'), { recursive: true, force: true });
  await fs.rmdir(dir).catch(() => undefined);
}
