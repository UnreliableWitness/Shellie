/**
 * A brain's history as people read it: who added, wrote or changed what, read from the brain's own git log. Shellie's
 * housekeeping commits (the index, merges, shared facts, verified stamps) and job commits that touched no page are
 * left out.
 */
import { TIDY_TAKEN_BACK_MESSAGE } from './takeBack';
import { AZURE_OVERVIEW, isAzureFile } from '../../shared/brainAzure';
import {
  ACTIVITY_PAGES,
  type BrainActivityEntry,
  type BrainActivityKind,
} from '../../shared/brainShare';
import type { GitClient } from '../services/GitClient';
import { keptAtHead } from './atHead';
import {
  AZURE_MESSAGE,
  SERVICES_ANSWERED_MESSAGE,
  BOT_COMMIT_PREFIX,
  BOT_KEEPER_MESSAGE,
  keeperAnswerSubject,
  BOT_RUNNERS_MESSAGE,
  CREATED_MESSAGE,
  DECISION_KEPT_MESSAGE,
  isOntologyApply,
  JOIN_MESSAGE,
  LEAVE_MESSAGE,
  LINK_ANSWERED_MESSAGE,
  LINK_REMOVED_MESSAGE,
  LINKS_ASKED_MESSAGE,
  LINKS_ENDED_MESSAGE,
  LINKS_NOTED_MESSAGE,
  LINKS_TAKEN_BACK_MESSAGE,
  ONTOLOGY_ACCEPTED_MESSAGE,
  ONTOLOGY_EDITED_MESSAGE,
  ONTOLOGY_ASKED_AGAIN_MESSAGE,
  ONTOLOGY_DISMISSED_MESSAGE,
  ONTOLOGY_PREFIX,
  ONTOLOGY_PROPOSAL_MESSAGE,
  ONTOLOGY_TAKEN_BACK_MESSAGE,
  parseJobSubject,
  SCRUB_MESSAGE,
  PROJECT_PAGES_MESSAGE,
  SHARE_MESSAGE,
  SQUASH_MESSAGE,
  LESSON_KEPT_MESSAGE,
  WAY_ADDED_MESSAGE,
  WAY_CHANGED_MESSAGE,
  WAY_SET_MESSAGE,
  WAYS_LEARNED_MESSAGE,
  WAYS_USED_MESSAGE,
} from './brainCommits';
import { OUTSIDE_EDIT_MESSAGE } from './scrub';

const RECORD = '\x1e';
const FIELD = '\x1f';
/** Commits read for one list: most are housekeeping, so many more than the entries kept. */
const READ = 600;
const ACTIVITY_LIMIT = 150;

const PEOPLE: ReadonlySet<BrainActivityKind> = new Set([
  'created',
  'shared',
  'joined',
  'left',
]);

const baseName = (rel: string) => rel.slice(rel.lastIndexOf('/') + 1);

/** A page people read: a wiki page or a long read, not the index, the log or the wiki mirror's raw files. */
const isPage = (rel: string) =>
  rel.endsWith('.md') &&
  (rel.startsWith('wiki/') || rel.startsWith('reads/')) &&
  rel !== 'wiki/index.md';

type Kinded = { kind: BrainActivityKind; subject: string | null } | null;

const ONTOLOGY_KINDS: Record<string, BrainActivityKind> = {
  [ONTOLOGY_PROPOSAL_MESSAGE]: 'ontologyProposed',
  [ONTOLOGY_ACCEPTED_MESSAGE]: 'ontologyAccepted',
  [ONTOLOGY_EDITED_MESSAGE]: 'ontologyEdited',
  [ONTOLOGY_DISMISSED_MESSAGE]: 'ontologyDismissed',
  [ONTOLOGY_ASKED_AGAIN_MESSAGE]: 'ontologyAskedAgain',
  [ONTOLOGY_TAKEN_BACK_MESSAGE]: 'ontologyTakenBack',
};

/** An ontology commit as a row (a batch says how many pages it tagged); null for the record alone; undefined for any other commit. */
function ontologyKind(s: string): Kinded | undefined {
  if (!s.startsWith(ONTOLOGY_PREFIX)) return undefined;
  if (isOntologyApply(s)) {
    const n = /\((\d+ pages?)\)$/.exec(s);
    return { kind: 'ontologyTagged', subject: n ? n[1] : null };
  }
  const kind = ONTOLOGY_KINDS[s];
  return kind ? { kind, subject: null } : null;
}

/** What a commit is, by its subject; null for housekeeping. `pages`: whether it touched a page. */
function kindOf(subject: string, pages: boolean, sources: boolean): Kinded {
  const s = subject.trim();
  const fixed: Record<string, BrainActivityKind> = {
    [CREATED_MESSAGE]: 'created',
    [SHARE_MESSAGE]: 'shared',
    [JOIN_MESSAGE]: 'joined',
    [LEAVE_MESSAGE]: 'left',
    [SCRUB_MESSAGE]: 'scrubbed',
    [OUTSIDE_EDIT_MESSAGE]: 'edited',
    [SQUASH_MESSAGE]: 'changed',
    [AZURE_MESSAGE]: 'azure',
    [SERVICES_ANSWERED_MESSAGE]: 'servicesAnswered',
    [PROJECT_PAGES_MESSAGE]: 'projectDescribed',
    [WAYS_LEARNED_MESSAGE]: 'waysLearned',
    [WAYS_USED_MESSAGE]: 'waysUsed',
    [WAY_SET_MESSAGE]: 'waySet',
    [WAY_CHANGED_MESSAGE]: 'wayChanged',
    [WAY_ADDED_MESSAGE]: 'wayAdded',
    [LESSON_KEPT_MESSAGE]: 'lessonKept',
    [DECISION_KEPT_MESSAGE]: 'decisionKept',
    'Brain: settle conflict': 'settled',
    'Brain: answer to a conflict': 'answered',
  };
  if (fixed[s]) {
    const kind = fixed[s];
    // An edit or a fold that touched no page says nothing to a reader.
    return (kind === 'edited' || kind === 'changed') && !pages
      ? null
      : { kind, subject: null };
  }
  const added = /^Brain: add source (.+)$/.exec(s);
  if (added) return { kind: 'source', subject: baseName(added[1]) };
  const removed = /^Brain: remove source (.+)$/.exec(s);
  if (removed) return { kind: 'removed', subject: baseName(removed[1]) };
  const job = parseJobSubject(s);
  if (job) {
    if (job.kind === 'write')
      return {
        kind: 'wrote',
        subject: job.target ? baseName(job.target) : null,
      };
    if (job.kind === 'settle') return { kind: 'settled', subject: null };
    if (!pages) return null;
    if (job.kind === 'capture')
      return {
        kind: 'captured',
        subject: job.source ? baseName(job.source) : null,
      };
    if (job.kind === 'digest') return { kind: 'digest', subject: null };
    if (job.kind === 'tidy') return { kind: 'fixed', subject: null };
    if (job.kind === 'sync' || job.kind === 'lint')
      return { kind: 'tidied', subject: null };
    return { kind: 'changed', subject: null };
  }
  if (s === TIDY_TAKEN_BACK_MESSAGE) return { kind: 'tookback', subject: null };
  // Connecting pages to the parts: the record alone is housekeeping; a change to pages' parts is a change.
  if (s === LINKS_ASKED_MESSAGE || s === LINKS_ENDED_MESSAGE) return null;
  if (
    s === LINKS_NOTED_MESSAGE ||
    s === LINKS_TAKEN_BACK_MESSAGE ||
    s === LINK_REMOVED_MESSAGE ||
    s === LINK_ANSWERED_MESSAGE
  )
    return pages ? { kind: 'changed', subject: null } : null;
  if (s === BOT_RUNNERS_MESSAGE || s === BOT_KEEPER_MESSAGE) return null;
  const answer = keeperAnswerSubject(s);
  if (answer)
    return {
      kind: answer.accepted ? 'keeperAccepted' : 'keeperDeclined',
      subject: `${baseName(answer.page)
        .replace(/\.md$/, '')
        .replace(/[-_]+/g, ' ')}, from #${answer.itemId}`,
    };
  const gone = /^(\S+) removed$/.exec(
    s.startsWith(BOT_COMMIT_PREFIX) ? s.slice(BOT_COMMIT_PREFIX.length) : '',
  );
  if (gone) return { kind: 'botRemoved', subject: gone[1] };
  if (s.startsWith(BOT_COMMIT_PREFIX))
    return { kind: 'bot', subject: s.slice(BOT_COMMIT_PREFIX.length) };
  const ontology = ontologyKind(s);
  if (ontology !== undefined) return ontology;
  if (s.startsWith('Brain:')) return null;
  // A commit Shellie did not make (someone used git by hand).
  return pages || sources ? { kind: 'edited', subject: null } : null;
}

/**
 * The last history read per brain folder, by the HEAD it was read at: most brain changes (a job queued or done, a
 * sync with nothing new) make no commit, so the long log is read again only when HEAD moved.
 */
const kept = keptAtHead<BrainActivityEntry[]>();

/**
 * The last list made per brain folder and the HEAD it was made at, also after HEAD moved: when the new HEAD comes after
 * it, only the commits in between are read.
 */
const last = new Map<
  string,
  { head: string; key: string; entries: BrainActivityEntry[] }
>();

/** Drops the kept history of a brain folder (the brain was removed). */
export function forgetBrainActivity(dir: string): void {
  kept.forget(dir);
  last.delete(dir);
}

const copy = (entries: BrainActivityEntry[]) =>
  entries.map((e) => ({
    ...e,
    pages: e.pages.map((p) => ({ ...p })),
    ...(e.lines ? { lines: [...e.lines] } : {}),
  }));

/**
 * The brain's history, newest first. `installId`: this machine's commits in a shared brain carry it as their author
 * email; in a local brain (`null`) every commit is this person's.
 */
export async function brainActivity(
  git: GitClient,
  dir: string,
  o: { installId: string | null; limit?: number },
): Promise<BrainActivityEntry[]> {
  const mine = o.installId ? `${o.installId}@install.shellie` : null;
  const limit = o.limit ?? ACTIVITY_LIMIT;
  const key = `${limit} ${mine ?? ''}`;
  const entries = await kept
    .get(git, dir, key, async (rev) => {
      if (rev === 'HEAD') return readActivity(git, dir, rev, mine, limit);
      const read = await readSince(git, dir, rev, key, mine, limit);
      last.set(dir, { head: rev, key, entries: read });
      return read;
    })
    // No history to read (an empty repo, a missing folder), or git failed: nothing to show, nothing kept.
    .catch(() => []);
  return copy(entries);
}

/**
 * The history at `head`: the commits since the last list put in front of it when `head` comes after that list's HEAD,
 * else the long read. A list grown this way may hold entries from further back than the long read reaches.
 */
async function readSince(
  git: GitClient,
  dir: string,
  head: string,
  key: string,
  mine: string | null,
  limit: number,
): Promise<BrainActivityEntry[]> {
  const was = last.get(dir);
  if (!was || was.key !== key) return readActivity(git, dir, head, mine, limit);
  if (was.head === head) return was.entries;
  const after = await git
    .run(dir, ['merge-base', '--is-ancestor', was.head, head])
    .then(
      () => true,
      () => false,
    );
  if (!after) return readActivity(git, dir, head, mine, limit);
  // A merge brings in commits that may be older than the ones kept: only a full read puts them in date order.
  const merges = await git
    .run(dir, ['rev-list', '--merges', '--count', `${was.head}..${head}`])
    .then(
      (n) => n.trim() !== '0',
      () => true,
    );
  if (merges) return readActivity(git, dir, head, mine, limit);
  const out = await git.run(dir, logArgs([`${was.head}..${head}`]));
  return [...parseActivity(out, mine, limit), ...was.entries].slice(0, limit);
}

const logArgs = (range: string[]) => [
  '-c',
  'core.quotepath=false',
  'log',
  '--no-merges',
  '--no-renames',
  '--name-status',
  // The body ends in a FIELD too: it can span lines, and the --name-status lines follow it.
  `--format=${RECORD}%H${FIELD}%aI${FIELD}%aN${FIELD}%aE${FIELD}%s${FIELD}%b${FIELD}`,
  ...range,
  '--',
];

async function readActivity(
  git: GitClient,
  dir: string,
  rev: string,
  mine: string | null,
  limit: number,
): Promise<BrainActivityEntry[]> {
  const out = await git.run(dir, logArgs(['-n', String(READ), rev]));
  return parseActivity(out, mine, limit);
}

/** The entries in git log output, newest first, at most `limit`. */
function parseActivity(
  out: string,
  mine: string | null,
  limit: number,
): BrainActivityEntry[] {
  const entries: BrainActivityEntry[] = [];
  for (const record of out.split(RECORD)) {
    if (entries.length >= limit) break;
    const [id, at, who, email, subject, body, files] = record.split(FIELD);
    if (!id || files === undefined) continue;
    const pages: { path: string; added: boolean }[] = [];
    let sources = false;
    // Azure files other than the overviews: a read that touched none only checked.
    let azure = 0;
    for (const line of files.split('\n')) {
      const [status, rel] = line.split('\t');
      if (!rel) continue;
      if (rel.startsWith('sources/')) sources = true;
      if (isAzureFile(rel) && !rel.endsWith(`/${AZURE_OVERVIEW}`)) azure++;
      if (status !== 'D' && isPage(rel))
        pages.push({ path: rel, added: status === 'A' });
    }
    const kind = kindOf(subject, pages.length > 0, sources);
    if (!kind) continue;
    // New pages first: they are the news.
    pages.sort((a, b) => Number(b.added) - Number(a.added));
    // A share is one commit of the whole brain, a join or a leave only the members list: no pages to name.
    const named = PEOPLE.has(kind.kind) ? [] : pages;
    const entry: BrainActivityEntry = {
      id,
      at,
      who,
      me: mine === null || email === mine,
      ...kind,
      pages: named.slice(0, ACTIVITY_PAGES),
      morePages: Math.max(0, named.length - ACTIVITY_PAGES),
    };
    if (kind.kind === 'azure') {
      // The read wrote what changed as the commit body. A read made before it did has none: no lines, unless it only
      // refreshed the overviews.
      const lines = body
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length > 0 || azure === 0) entry.lines = lines;
    }
    entries.push(entry);
  }
  return entries;
}
