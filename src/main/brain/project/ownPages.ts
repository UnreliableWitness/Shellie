/**
 * The first pages of a brain whose project was made from repositories: the project's page and one for each, in one
 * commit, so its download, Home and the commands' yes work as after a join. A brain that could not get them (GitHub was
 * out of reach) waits for them (`Brain.ownPagesWait`); a joined brain never does, as its pages are the team's.
 */
import type { Brain } from '../../../shared/brain';
import { errorMessage } from '../../../shared/errors';
import {
  repositoryDisplayName,
  type RepositoryRole,
  trackerSignIn,
} from '../../../shared/projectPages';
import { remoteIdentity } from '../../../shared/remoteIdentity';
import type { Connection } from '../../../shared/types';
import { connectionTracker } from '../../projects/projectTracker';
import type { GitClient } from '../../services/GitClient';
import { saveProjectPages } from './accept';
import { pageIdentities, readShelliePages, repositoryPagePath } from './pages';

export type OwnPages = {
  /** A brain was made: writes its first pages, or lets it wait for them. Never throws. */
  created: (brain: Brain) => Promise<void>;
  /** Writes the pages of the brains that wait (of one connection, or all). Never throws. */
  retry: (connectionId?: string) => Promise<void>;
};

/** A repository that gets a page. */
export type NewRepository = {
  name: string;
  address: string;
  defaultBranch: string;
  role: RepositoryRole;
};

/** New pages for these repositories, each with a name of its own beside `taken`. */
function newPages(
  repositories: readonly NewRepository[],
  taken: ReadonlyMap<string, string>,
) {
  const named = new Map(taken);
  return repositories.flatMap((r) => {
    const identity = remoteIdentity(r.address);
    if (!identity) return [];
    const { rel } = repositoryPagePath(identity, named);
    named.set(rel, identity);
    return [
      {
        name: r.name,
        label: repositoryDisplayName(identity),
        path: rel,
        summary: '',
        summaryBase: null,
        base: null,
        facts: {
          address: r.address,
          role: r.role,
          defaultBranch: r.defaultBranch,
          needs: [],
          callsRepository: [],
          dependsOnRepository: [],
          usesRepositoryAsReference: [],
          showsHowToUseRepository: [],
          settings: null,
        },
      },
    ];
  });
}

/** New pages for those of these repositories that have none. */
function pagesMissing(
  pages: Awaited<ReturnType<typeof readShelliePages>>,
  repositories: readonly NewRepository[],
) {
  const taken = pageIdentities(pages.repositories);
  const there = new Set(taken.values());
  return newPages(
    repositories.filter((r) => {
      const identity = remoteIdentity(r.address);
      return identity !== null && !there.has(identity);
    }),
    taken,
  );
}

/** Gives the brain a page for each of these it has none for; whether anything was written. */
export async function addPages(
  d: { git: Pick<GitClient, 'run'>; now: Date },
  brain: Pick<Brain, 'path' | 'name'>,
  repositories: readonly NewRepository[],
): Promise<boolean> {
  const missing = pagesMissing(
    await readShelliePages(brain.path),
    repositories,
  );
  if (missing.length === 0) return false;
  await saveProjectPages(
    brain.path,
    d.git,
    brain.name,
    { repositories: missing },
    d.now,
  );
  return true;
}

export function createOwnPages(d: {
  git: Pick<GitClient, 'run'>;
  brains: {
    list: () => Brain[];
    patch: (id: string, patch: Partial<Brain>) => Promise<unknown>;
  };
  connection: (id: string) => Connection | null;
  /** The repositories the project started with, as GitHub has them now; all of them, or it fails. */
  repositories: (c: Connection) => Promise<NewRepository[]>;
  changed: (brainId: string) => void;
  now: () => Date;
}): OwnPages {
  const write = async (brain: Brain, c: Connection): Promise<void> => {
    const tracker = connectionTracker(c)?.tracker;
    if (!tracker) return;
    const started = await d.repositories(c);
    if (started.length === 0) return;
    const pages = await readShelliePages(brain.path);
    // Someone described the project meanwhile: theirs stays.
    if (pages.project !== null) return;
    // A repository that got its page meanwhile (its commands were accepted) keeps it.
    const repositories = pagesMissing(pages, started);
    await saveProjectPages(
      brain.path,
      d.git,
      brain.name,
      {
        project: {
          base: null,
          facts: {
            name: c.project,
            tracker,
            signIns: [trackerSignIn(tracker)],
            bots: [],
          },
        },
        repositories,
      },
      d.now(),
    );
    d.changed(brain.id);
  };
  const attempt = async (brain: Brain): Promise<void> => {
    const c = d.connection(brain.connectionId);
    if (!c?.github?.repository) return;
    let wait: true | undefined;
    try {
      await write(brain, c);
    } catch (e) {
      console.warn(
        `[brain] the project's first pages wait (${errorMessage(e)})`,
      );
      wait = true;
    }
    if (brain.ownPagesWait !== wait)
      await d.brains
        .patch(brain.id, { ownPagesWait: wait })
        .catch((e: unknown) =>
          console.warn(
            `[brain] that its first pages wait was not saved (${errorMessage(e)})`,
          ),
        );
  };
  return {
    created: attempt,
    retry: async (connectionId) => {
      for (const b of d.brains.list())
        if (
          b.ownPagesWait &&
          !b.archived &&
          (connectionId === undefined || b.connectionId === connectionId)
        )
          await attempt(b);
    },
  };
}
