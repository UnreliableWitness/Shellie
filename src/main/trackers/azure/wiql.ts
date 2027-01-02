import { BOT_TAGS, KEEPER_TAGS, type KindTags } from '../../../shared/botTags';

/** The queries Shellie asks Azure DevOps in WIQL. */

const CLOSED_STATES = ['Closed', 'Removed', 'Done'];
const EXCLUDED_STATES = [...CLOSED_STATES, 'Resolved'];

export const wiqlString = (s: string) => `'${s.replaceAll("'", "''")}'`;

export function buildWiql(opts: {
  scope: 'sprint' | 'mine' | 'all';
  text: string;
  iterationPath: string | null;
  /** For `all`: what each work item type of the project calls finished, beside the usual names. */
  closedStates?: Record<string, string[]>;
}): string {
  // Everything open has the resolved ones too: they wait for somebody.
  const states = opts.scope === 'all' ? CLOSED_STATES : EXCLUDED_STATES;
  const where = [
    '[System.TeamProject] = @project',
    `[System.State] NOT IN (${states.map(wiqlString).join(', ')})`,
  ];
  // Per type: a name can be finished for one type and open for another.
  if (opts.scope === 'all')
    for (const [type, names] of Object.entries(opts.closedStates ?? {})) {
      const own = names.filter((n) => !CLOSED_STATES.includes(n));
      if (own.length > 0)
        where.push(
          `NOT ([System.WorkItemType] = ${wiqlString(type)} AND [System.State] IN (${own.map(wiqlString).join(', ')}))`,
        );
    }
  if (opts.scope === 'mine') where.push('[System.AssignedTo] = @Me');
  else if (opts.scope === 'sprint' && opts.iterationPath)
    where.push(`[System.IterationPath] = ${wiqlString(opts.iterationPath)}`);
  const text = opts.text.trim();
  if (text.length > 0) {
    const title = `[System.Title] CONTAINS ${wiqlString(text)}`;
    where.push(
      /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 2147483647
        ? `([System.Id] = ${Number(text)} OR ${title})`
        : title,
    );
  }
  return `SELECT [System.Id] FROM WorkItems WHERE ${where.join(' AND ')} ORDER BY [System.ChangedDate] DESC`;
}

/** One item of the project by its number, whatever its state. */
export const buildNumberWiql = (n: number): string =>
  `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Id] = ${n}`;

const NOT_CLOSED = `[System.State] NOT IN (${EXCLUDED_STATES.map(wiqlString).join(', ')})`;

/** `since` as WIQL takes it with `timePrecision`; throws on anything that is not a date. */
export function wiqlTime(iso: string): string {
  return wiqlString(strictTime(iso).toISOString());
}

/** An ISO UTC time and nothing else; Date.parse alone takes far too much for something that goes into a query. */
export function strictTime(iso: string): Date {
  const at = new Date(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(iso) ? iso : NaN,
  );
  if (Number.isNaN(at.getTime())) throw new Error(`Not a date: ${iso}`);
  return at;
}

/**
 * New, open work items no bot has touched, oldest first. Tags match whole tags, whatever their case.
 * `excludeIds` are items the asking computer is leaving alone for now, so they cannot fill the look and hide newer ones.
 */
export function buildBotLookWiql(
  sinceIso: string,
  excludeIds: number[] = [],
  tags: KindTags = BOT_TAGS,
): string {
  const untouched = [tags.done, tags.claim, tags.failed]
    .map((t) => `NOT [System.Tags] CONTAINS ${wiqlString(t)}`)
    .join(' AND ');
  return `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${NOT_CLOSED} AND [System.CreatedDate] >= ${wiqlTime(sinceIso)} AND ${untouched}${idsLeftOut(excludeIds)} ORDER BY [System.CreatedDate] ASC`;
}

/** Open work items that carry every tag of `all` and none of `none`, oldest first. */
export function buildTaggedWiql(
  o: { all: string[]; none: string[]; createdSince: string },
  excludeIds: number[],
): string {
  const tags = [
    ...o.all.map((t) => `[System.Tags] CONTAINS ${wiqlString(t)}`),
    ...o.none.map((t) => `NOT [System.Tags] CONTAINS ${wiqlString(t)}`),
  ]
    .map((t) => ` AND ${t}`)
    .join('');
  return `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${NOT_CLOSED} AND [System.CreatedDate] >= ${wiqlTime(o.createdSince)}${tags}${idsLeftOut(excludeIds)} ORDER BY [System.CreatedDate] ASC`;
}

/** Open work items a computer is working on, the longest untouched first. */
export function buildStaleClaimWiql(
  sinceIso: string,
  tags: KindTags = BOT_TAGS,
): string {
  return `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${NOT_CLOSED} AND [System.CreatedDate] >= ${wiqlTime(sinceIso)} AND [System.Tags] CONTAINS ${wiqlString(tags.claim)} ORDER BY [System.ChangedDate] ASC`;
}

const CLOSED_DATE = '[Microsoft.VSTS.Common.ClosedDate]';
const idsLeftOut = (excludeIds: number[]): string => {
  if (!excludeIds.every((id) => Number.isSafeInteger(id) && id > 0))
    throw new Error('Not work item ids');
  return excludeIds.length > 0
    ? ` AND [System.Id] NOT IN (${excludeIds.join(', ')})`
    : '';
};

/**
 * Work items closed since `sinceIso` that the Brain keeper has not touched, oldest closed first. "Closed" is what
 * has a closing time: the state's name differs by process (Basic says Done), the field does not (seen 2026-12-06,
 * `tools/ado/keeper-facts-check.mjs`).
 */
export function buildKeeperLookWiql(
  sinceIso: string,
  excludeIds: number[] = [],
  tags: KindTags = KEEPER_TAGS,
): string {
  const untouched = [tags.done, tags.claim, tags.failed]
    .map((t) => `NOT [System.Tags] CONTAINS ${wiqlString(t)}`)
    .join(' AND ');
  return `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${CLOSED_DATE} >= ${wiqlTime(sinceIso)} AND ${untouched}${idsLeftOut(excludeIds)} ORDER BY ${CLOSED_DATE} ASC`;
}

/** Closed work items a computer's keeper is working on, the longest untouched first. */
export function buildStaleKeeperClaimWiql(
  sinceIso: string,
  tags: KindTags = KEEPER_TAGS,
): string {
  return `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${CLOSED_DATE} >= ${wiqlTime(sinceIso)} AND [System.Tags] CONTAINS ${wiqlString(tags.claim)} ORDER BY [System.ChangedDate] ASC`;
}
