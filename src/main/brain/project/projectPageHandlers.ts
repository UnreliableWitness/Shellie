/** What the Project screen asks: the project's pages, how its repositories fit, and those left out on this computer. */
import { z } from 'zod';
import { projectReady, type Brain } from '../../../shared/brain';
import type { Handlers } from '../../../shared/ipc';
import { readBotPages } from '../../bots/pages';
import type { RemoteUrl } from '../../projects/remotes';
import { PENDING } from '../bookPass';
import type { BrainHandlerDeps } from '../brainHandlers';
import { projectSavedProps } from '../brainTelemetry';
import { withTokens } from '../runTokens';
import { isAutomatic, keeperOf } from '../share/keeper';
import { saveProjectPages } from './accept';
import type { LeftOutStore } from './leftOutStore';
import { projectViewWithFolders } from './propose';
import { lastRelateCost, relateRepositories } from './relate';
import { dismissSuggestions, readSuggestions } from './suggestions';

export type ProjectPageChannels =
  | 'brain:project:get'
  | 'brain:project:save'
  | 'brain:project:relate'
  | 'brain:project:suggestions'
  | 'brain:project:dismissSuggestions'
  | 'brain:project:leftOut'
  | 'brain:project:setLeftOut';

/** Repository identities from the window (`remoteIdentity`). */
export const IdentitiesSchema = z.array(z.string().min(1).max(500)).max(500);

export function createProjectPageHandlers(
  d: Pick<
    BrainHandlerDeps,
    | 'git'
    | 'runner'
    | 'connections'
    | 'repos'
    | 'leftOutChanged'
    | 'runLog'
    | 'runLedger'
    | 'event'
  > & {
    remoteUrl: RemoteUrl;
    leftOut: LeftOutStore;
    /** The brain, or an error; `live` also refuses an archived one. */
    brainOf: (id: string) => Brain;
    live: (id: string) => Brain;
    /** This computer's install id. */
    myInstall: () => Promise<string>;
    /** The window is told that the brain changed. */
    changed: (id: string) => void;
    now: () => Date;
  },
): Pick<Handlers, ProjectPageChannels> {
  const { brainOf, live, myInstall, changed, now, remoteUrl, leftOut } = d;
  /** Whether a relate pass of the brain is queued, running or paused here. */
  const relatePending = (id: string) =>
    d.runner.jobs(id).some((j) => j.kind === 'relate' && PENDING.has(j.status));
  /** The Project view of a brain, with each repository's folder on this computer by identity. */
  const projectViewOf = async (b: Brain) => {
    const connection = (() => {
      try {
        return d.connections.get(b.connectionId);
      } catch {
        return null;
      }
    })();
    return projectViewWithFolders({
      dir: b.path,
      brain: b,
      connection: connection && {
        organizationUrl: connection.organizationUrl,
        provider: connection.provider ?? 'azure-devops',
        github: connection.github,
      },
      repos: d.repos().filter((r) => r.connectionId === b.connectionId),
      // Read alongside the remotes, not before them.
      bots: readBotPages(d.git, b.path).then((p) => [
        ...p.bots.map(({ id, name }) => ({ id, name })),
        // A page this Shellie cannot read is still the brain's: named by its id, never "no longer in this brain".
        ...p.broken.map(({ id }) => ({ id, name: id })),
      ]),
      remoteUrl: remoteUrl,
    });
  };
  return {
    'brain:project:get': async (id) => (await projectViewOf(brainOf(id))).view,
    'brain:project:save': async (id, save) => {
      const b = live(id);
      if (!projectReady(b))
        throw new Error('Update skills to describe the project in this brain.');
      const r = await saveProjectPages(b.path, d.git, b.name, save, now());
      d.event('brain.project', projectSavedProps(r));
      if (save.suggestions?.used.length)
        d.event('brain.project', {
          action: 'suggestionsUsed',
          repositories: save.suggestions.used.length,
        });
      // The suggestions file may have changed without a page.
      if (r.saved.length || save.suggestions) changed(id);
      return { saved: r.saved, note: r.note };
    },
    'brain:project:relate': async (id, leftOut) => {
      const b = live(id);
      if (!projectReady(b))
        throw new Error('Update skills to describe the project in this brain.');
      if (b.sharing && !isAutomatic(b, await myInstall())) {
        const keeper = await keeperOf(b.path, await myInstall());
        throw new Error(
          keeper
            ? `${keeper.name}'s Shellie keeps this brain and runs its agent passes; ask there.`
            : 'The Shellie that keeps this brain runs its agent passes; ask there.',
        );
      }
      if (relatePending(id))
        throw new Error('Shellie is already working out how the parts fit.');
      const { view, folders } = await projectViewOf(b);
      const input = relateRepositories(
        view,
        folders,
        new Set(
          Array.isArray(leftOut)
            ? leftOut.filter((x): x is string => typeof x === 'string')
            : [],
        ),
      );
      if (!input.some((r) => r.folder !== null))
        throw new Error(
          'None of these repositories is on this computer, so there is nothing to read. Add one in Settings first.',
        );
      d.runner.enqueue(id, 'relate', null, {
        input: JSON.stringify(input),
        byHand: true,
      });
      d.event('brain.project', {
        action: 'relateAsked',
        repositories: input.length,
        here: input.filter((r) => r.folder !== null).length,
      });
      changed(id);
    },
    'brain:project:suggestions': async (id) => {
      const b = brainOf(id);
      const [suggestions, logged = [], ledger] = await Promise.all([
        readSuggestions(d.git, b.path, now()),
        d.runLog?.read(id),
        d.runLedger?.(),
      ]);
      const runs = withTokens(
        [...logged].sort((x, y) => Date.parse(x.at) - Date.parse(y.at)),
        ledger?.records ?? [],
        ledger?.sessionOf ?? (() => null),
      );
      return { suggestions, lastPass: lastRelateCost(runs) };
    },
    'brain:project:dismissSuggestions': async (id, at, repositories) => {
      const b = live(id);
      if (
        typeof at !== 'string' ||
        (repositories !== null &&
          (!Array.isArray(repositories) ||
            repositories.some((r) => typeof r !== 'string')))
      )
        throw new Error('The suggestions to dismiss could not be read.');
      const done = await dismissSuggestions(
        d.git,
        b.path,
        at,
        repositories ?? 'all',
      );
      d.event('brain.project', {
        action: 'suggestionsDismissed',
        all: repositories === null,
        repositories: repositories?.length ?? 0,
      });
      if (done) changed(id);
    },
    'brain:project:leftOut': (id, fromWindow) =>
      leftOut.get(
        z.string().min(1).parse(id),
        IdentitiesSchema.optional().parse(fromWindow),
      ),
    'brain:project:setLeftOut': async (id, identity, out) => {
      const brainId = z.string().min(1).parse(id);
      const list = await leftOut.set(
        brainId,
        z.string().min(1).max(500).parse(identity),
        z.boolean().parse(out),
      );
      d.leftOutChanged?.(brainId);
      return list;
    },
  };
}
