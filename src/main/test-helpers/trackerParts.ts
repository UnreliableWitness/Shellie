/** For tests only: helpers to build a tracker out of fakes, in its parts. */

import type { AdoClient } from '../services/AdoClient';
import type { WikiClones } from '../trackers/github/wiki';
import type { TrackerRegistry } from '../trackers/TrackerRegistry';

/** For a tracker whose wiki a test does not use: git refuses to run. */
export const NO_WIKI_CLONES: WikiClones = {
  git: {
    run: async () => {
      throw new Error('This test has no wiki clones');
    },
  },
  dir: 'no-wiki-clones',
  token: async () => 't',
};

/** The Azure DevOps client under a connection's tracker, for tests that spy on its calls. Production code goes through the tracker. */
export function adoClientOf(
  trackers: TrackerRegistry,
  connectionId: string,
): AdoClient {
  return (
    trackers as unknown as { adoClient(id: string): AdoClient }
  ).adoClient(connectionId);
}

/** The parts of a tracker and the methods of each, as a literal so a second provider can use the helper. One test checks it against `AzureDevOpsTracker`. */
export const TRACKER_PARTS: Record<string, string[]> = {
  items: [
    'list',
    'search',
    'byNumber',
    'types',
    'icon',
    'typeStates',
    'forStart',
    'details',
    'create',
    'newIn',
    'fields',
    'update',
    'estimate',
    'comments',
    'addComment',
    'link',
    'forBot',
    'recent',
    'pullRequests',
  ],
  sprints: ['current', 'sprint', 'list', 'mine'],
  pulls: [
    'findOpen',
    'create',
    'state',
    'ended',
    'reviewed',
    'pulse',
    'link',
    'get',
    'open',
    'closed',
    'forBot',
    'createForBot',
    'versions',
    'workItems',
    'threadTexts',
    'addThread',
    'asks',
    'answer',
    'active',
    'updateDescription',
  ],
  builds: [
    'failedBuilds',
    'isNewestBuild',
    'failedBuildSteps',
    'buildLog',
    'pipelineFile',
    'buildsByIds',
  ],
  marks: [
    'updateItemTags',
    'botCandidates',
    'staleBotClaims',
    'keeperCandidates',
    'staleKeeperClaims',
    'markedItems',
    'taggedItems',
    'prMarks',
    'prClaim',
    'prRelease',
    'prMark',
    'prForgive',
    'createRef',
    'deleteRef',
    'refsUnder',
    'refsWithCreator',
  ],
  wiki: ['wikis', 'wikiPages', 'wikiPage', 'saveWikiPage'],
  repos: [
    'probe',
    'whoAmI',
    'list',
    'memberIds',
    'myId',
    'myTeams',
    'isPublic',
  ],
};

const methodsOfPart = TRACKER_PARTS;

/**
 * Sorts a flat object of tracker methods into the tracker's parts. A name more
 * than one part has (`list`, `forBot`, `link`) is given as `part.name`.
 */
export function inParts(flat: Record<string, unknown>): Record<string, object> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [key, fn] of Object.entries(flat)) {
    const [given, name] = key.includes('.') ? key.split('.') : [null, key];
    const parts = Object.keys(methodsOfPart).filter(
      (p) => (given === null || p === given) && methodsOfPart[p].includes(name),
    );
    if (parts.length === 0) throw new Error(`Not a tracker method: ${key}`);
    if (parts.length > 1)
      throw new Error(`${name} is in ${parts.join(' and ')}: say which part`);
    (out[parts[0]] ??= {})[name] = fn;
  }
  return out;
}

/**
 * A tracker that is `base` except for the methods given, by part. Throws for
 * a part or a method that `base` does not have, so a mistyped fake cannot
 * silently miss.
 */
export function overlay<T extends object>(
  base: T,
  over: { [P in keyof T]?: Partial<T[P]> } | Record<string, object>,
): T {
  const parts = base as Record<string, object>;
  const given = over as Record<string, object>;
  for (const [part, methods] of Object.entries(given)) {
    if (!(part in parts)) throw new Error(`Not a tracker part: ${part}`);
    for (const name of Object.keys(methods)) {
      if (!parts[part] || !(name in parts[part])) {
        throw new Error(`Not a method of the ${part} part: ${name}`);
      }
    }
  }
  const out: Record<string, unknown> = {};
  for (const part of Object.keys(parts)) {
    out[part] = parts[part]
      ? Object.assign(Object.create(parts[part]), given[part])
      : parts[part];
  }
  return out as T;
}
