import type { AdoClient } from '../../services/AdoClient';
import type { ReposPart } from '../Tracker';

/** The repos part for Azure DevOps. The place of a repository is its project. */
export function azureRepos(client: AdoClient): ReposPart {
  return {
    probe: (place) => client.verify(place),
    whoAmI: () => client.whoAmI(),
    list: (...a) => client.repositories(...a),
    memberIds: (place) => client.teamMemberIds(place),
    isPublic: (place) => client.projectIsPublic(place),
    myId: () => client.me(),
    myTeams: (...a) => client.myTeams(...a),
  };
}
