import { fieldText } from '../../../shared/htmlText';
import type { ItemDetails } from '../../../shared/tracker';
import type { WorkItemDetails } from '../../../shared/types';

/** Fields task.md shows by name, in this order. */
const HEADLINE_FIELDS: [string, string][] = [
  ['Title', 'System.Title'],
  ['Type', 'System.WorkItemType'],
  ['State', 'System.State'],
  ['Assigned to', 'System.AssignedTo'],
  ['Area', 'System.AreaPath'],
  ['Iteration', 'System.IterationPath'],
  ['Tags', 'System.Tags'],
];

/** Long text fields, each under its own heading. */
const TEXT_FIELDS: [string, string][] = [
  ['Description', 'System.Description'],
  ['Acceptance criteria', 'Microsoft.VSTS.Common.AcceptanceCriteria'],
  ['Repro steps', 'Microsoft.VSTS.TCM.ReproSteps'],
];

/** Bookkeeping fields that tell an agent nothing about the work; System.History repeats the last comment. */
const NOISE_FIELDS = new Set([
  'System.Id',
  'System.Rev',
  'System.Watermark',
  'System.AuthorizedAs',
  'System.AuthorizedDate',
  'System.RevisedDate',
  'System.PersonId',
  'System.AreaId',
  'System.IterationId',
  'System.NodeName',
  'System.History',
  'System.CommentCount',
  'System.AttachedFileCount',
  'System.ExternalLinkCount',
  'System.HyperLinkCount',
  'System.RelatedLinkCount',
  'System.RemoteLinkCount',
]);
const isNoise = (name: string) =>
  NOISE_FIELDS.has(name) ||
  /^System\.(Area|Iteration)Level\d+$/.test(name) ||
  name.startsWith('WEF_');

/** What Azure DevOps returned for a work item, as the text a task's task.md and the bots read. */
export function toItemDetails(raw: WorkItemDetails): ItemDetails {
  const f = raw.fields;
  const team = f['System.TeamProject'];
  const shown = new Set([...HEADLINE_FIELDS, ...TEXT_FIELDS].map((p) => p[1]));
  return {
    title: fieldText(f['System.Title']),
    place: typeof team === 'string' && team ? team : null,
    headline: HEADLINE_FIELDS.flatMap(([label, name]) => {
      const value = fieldText(f[name]);
      return value ? [{ label, value }] : [];
    }),
    texts: TEXT_FIELDS.flatMap(([label, name]) => {
      const text = fieldText(f[name]);
      return text ? [{ label, text }] : [];
    }),
    other: Object.keys(f)
      .filter((name) => !shown.has(name) && !isNoise(name))
      .sort()
      .flatMap((name) => {
        const v = fieldText(f[name]);
        return v ? [{ name, value: v.replace(/\n+/g, ' ') }] : [];
      }),
    url: raw.url,
    links: raw.links,
    comments: raw.comments,
  };
}
