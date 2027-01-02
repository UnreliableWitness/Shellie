import type { AdoClient } from '../../services/AdoClient';
import type { ItemsPart } from '../Tracker';
import { toItemDetails } from './details';
import { toCategory } from './states';

/** The items part for Azure DevOps. The place of an item is its project. */
export function azureItems(
  client: AdoClient,
  organizationUrl: string,
): ItemsPart {
  return {
    list: (...a) => client.workItems(...a),
    // Azure DevOps is never asked for 'open'; it answers like 'mine'.
    search: ({ place, scope, ...rest }) =>
      client.searchWorkItems({
        project: place,
        scope: scope === 'open' ? 'mine' : scope,
        ...rest,
      }),
    byNumber: async (place, n) =>
      Promise.all(
        (await client.workItemsByNumber(place, n)).map(async (item) => {
          const states = await client.typeStates(place, item.type);
          const category = toCategory(
            states.find((s) => s.name === item.state)?.category,
          );
          return {
            ...item,
            closed: category === 'done' || category === 'removed',
          };
        }),
      ),
    types: async (place) =>
      (await client.workItemTypes(place)).map((t) => ({
        ...t,
        states: t.states.map((s) => ({
          ...s,
          category: toCategory(s.category),
        })),
      })),
    icon: (...a) => client.iconDataUrl(...a),
    typeStates: async (...a) =>
      (await client.typeStates(...a)).map((s) => ({
        ...s,
        category: toCategory(s.category),
      })),
    // Azure DevOps ids are unique in the organization, so these need no project.
    forStart: (key) => client.workItemForStart(key.id),
    details: async (key) => toItemDetails(await client.workItemDetails(key.id)),
    create: async (place, { repo: _none, ...o }) => ({
      id: (await client.createWorkItem(place, o)).id,
      place,
    }),
    fields: (...a) => client.itemFields(...a),
    newIn: async () => null,
    update: (key, change) => client.updateWorkItem(key.id, change),
    estimate: (key) => client.workItemEstimate(key.id),
    comments: (key, ...rest) =>
      client.workItemComments(key.place, key.id, ...rest),
    addComment: (key, markdown) =>
      client.addComment(key.place, key.id, markdown),
    link: (key) =>
      `${organizationUrl.replace(/\/+$/, '')}/${encodeURIComponent(key.place)}/_workitems/edit/${key.id}`,
    // Work item ids are the organization's: no repository to name.
    forBot: (place, id) => client.workItemForBot(place, id),
    recent: (...a) => client.recentWorkItems(...a),
    pullRequests: (place, id) => client.itemPullRequests(place, id),
  };
}
