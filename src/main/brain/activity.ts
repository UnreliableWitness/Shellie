/**
 * A brain's history as people read it: who added, wrote or changed what, read from the brain's own git log. Shellie's
 * housekeeping commits (the index, merges, shared facts, verified stamps) and job commits that touched no page are
 * left out.
 */
import { TIDY_TAKEN_BACK_MESSAGE } from './takeBack';
import {
  AZURE_DIR,
  AZURE_OVERVIEW,
  isAzureFile,
} from '../../shared/brainAzure';
import {
  ACTIVITY_PAGES,
  type BrainActivityEntry,
  type BrainActivityKind,
} from '../../shared/brainShare';
import { plural } from '../../shared/text';
import { mapLimit } from '../async';
import type { GitClient } from '../services/GitClient';
import { describeChanges } from './azure/changes';
import { parseOverview } from './azure/render';
import {
  AZURE_MESSAGE,
  BOT_COMMIT_PREFIX,
  BOT_KEEPER_MESSAGE,
  BOT_RUNNERS_MESSAGE,
  CREATED_MESSAGE,
  isOntologyApply,
  JOIN_MESSAGE,
  LEAVE_MESSAGE,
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
} from './brainCommits';
import { OUTSIDE_EDIT_MESSAGE } from './scrub';

const RECORD = '\x1e';
const FIELD = '\x1f';
/** Commits read for one list: most are housekeeping, so many more than the entries kept. */
const READ = 600;
const ACTIVITY_LIMIT = 150;
/** An Azure read touching more files than this (the first read of a large estate) is counted, not diffed. */
const AZURE_DIFF_FILES = 400;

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
    [PROJECT_PAGES_MESSAGE]: 'projectDescribed',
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
  if (s === BOT_RUNNERS_MESSAGE || s === BOT_KEEPER_MESSAGE) return null;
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
const kept = new Map<
  string,
  {
    head: string;
    mine: string | null;
    limit: number;
    entries: BrainActivityEntry[];
  }
>();

/**
 * What each Azure read changed, per brain folder and commit: a commit never changes, so each is diffed once, not again
 * every time HEAD moves.
 */
const azureKept = new Map<string, Map<string, string[]>>();

/** Drops the kept history of a brain folder (the brain was removed). */
export function forgetBrainActivity(dir: string): void {
  kept.delete(dir);
  azureKept.delete(dir);
}

const copy = (entries: BrainActivityEntry[]) =>
  entries.map((e) => ({
    ...e,
    pages: e.pages.map((p) => ({ ...p })),
    ...(e.lines ? { lines: [...e.lines] } : {}),
  }));

/**
 * The files of a commit's patch with their text before and after (null: absent on that side). The patch has the whole
 * file as context, so each side is the whole file; a hunk is read by its line counts, so a text line that looks like
 * a header is never taken for one.
 */
function patchFiles(
  patch: string,
): { path: string; before: string | null; after: string | null }[] {
  const out: { path: string; before: string | null; after: string | null }[] =
    [];
  const lines = patch.split('\n');
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].startsWith('diff --git ')) {
      i++;
      continue;
    }
    i++;
    let from: string | null = null;
    let to: string | null = null;
    for (
      ;
      i < lines.length &&
      !lines[i].startsWith('@@') &&
      !lines[i].startsWith('diff --git ');
      i++
    ) {
      const l = lines[i];
      if (l.startsWith('--- '))
        from = l.startsWith('--- a/') ? l.slice(6) : null;
      else if (l.startsWith('+++ '))
        to = l.startsWith('+++ b/') ? l.slice(6) : null;
    }
    const before: string[] = [];
    const after: string[] = [];
    while (i < lines.length && lines[i].startsWith('@@')) {
      const h = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(lines[i++]);
      if (!h) break;
      let old = h[1] === undefined ? 1 : Number(h[1]);
      let now = h[2] === undefined ? 1 : Number(h[2]);
      while (i < lines.length && (old > 0 || now > 0)) {
        const l = lines[i++];
        const text = l.slice(1);
        if (l[0] === ' ') {
          before.push(text);
          after.push(text);
          old--;
          now--;
        } else if (l[0] === '-') {
          before.push(text);
          old--;
        } else if (l[0] === '+') {
          after.push(text);
          now--;
        }
        // `\ No newline at end of file` counts on neither side.
      }
      while (i < lines.length && lines[i].startsWith('\\')) i++;
    }
    const rel = to ?? from;
    if (rel)
      out.push({
        path: rel,
        before: from === null ? null : `${before.join('\n')}\n`,
        after: to === null ? null : `${after.join('\n')}\n`,
      });
  }
  return out;
}

/**
 * What an Azure read commit changed, in plain words (`describeChanges` per environment, from the commit's parent and
 * the commit); empty when it only refreshed the overviews, null when git could not show it. One `git show` of the
 * whole files under sources/azure/.
 */
async function azureChanges(
  git: GitClient,
  dir: string,
  id: string,
  files: number,
): Promise<string[] | null> {
  if (files > AZURE_DIFF_FILES)
    return [`${plural(files, 'file')} changed, too many to list`];
  const patch = await git
    .run(dir, [
      '-c',
      'core.quotepath=false',
      'show',
      '--format=',
      '--no-color',
      '--no-ext-diff',
      '--no-renames',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      '--unified=1000000',
      id,
      '--',
      `${AZURE_DIR}/`,
    ])
    .catch(() => null);
  if (patch === null) return null;
  const envs = new Map<
    string,
    { before: Map<string, string>; after: Map<string, string> }
  >();
  for (const f of patchFiles(patch)) {
    const parts = f.path.slice(AZURE_DIR.length + 1).split('/');
    if (!isAzureFile(f.path) || parts.length !== 2) continue;
    const [slug, name] = parts;
    let env = envs.get(slug);
    if (!env) envs.set(slug, (env = { before: new Map(), after: new Map() }));
    if (f.before !== null) env.before.set(name, f.before);
    if (f.after !== null) env.after.set(name, f.after);
  }
  const out: string[] = [];
  for (const slug of [...envs.keys()].sort()) {
    const { before, after } = envs.get(slug)!;
    const overview = after.get(AZURE_OVERVIEW) ?? before.get(AZURE_OVERVIEW);
    const name = (overview && parseOverview(overview)?.name) || slug;
    out.push(...describeChanges(name, before, after));
  }
  return out;
}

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
  // No HEAD (an empty repo, a missing folder): nothing is kept.
  const at = (await git.run(dir, ['rev-parse', 'HEAD']).catch(() => '')).trim();
  const last = kept.get(dir);
  if (at && last?.head === at && last.mine === mine && last.limit === limit)
    return copy(last.entries);
  const entries = await readActivity(git, dir, mine, limit);
  if (at) kept.set(dir, { head: at, mine, limit, entries: copy(entries) });
  else kept.delete(dir);
  return entries;
}

async function readActivity(
  git: GitClient,
  dir: string,
  mine: string | null,
  limit: number,
): Promise<BrainActivityEntry[]> {
  const out = await git
    .run(dir, [
      '-c',
      'core.quotepath=false',
      'log',
      '-n',
      String(READ),
      '--no-merges',
      '--no-renames',
      '--name-status',
      `--format=${RECORD}%H${FIELD}%aI${FIELD}%aN${FIELD}%aE${FIELD}%s`,
    ])
    .catch(() => '');
  const entries: BrainActivityEntry[] = [];
  // Azure reads, filled in after the walk: the ones not kept yet are diffed a few at a time.
  const reads: { entry: BrainActivityEntry; files: number }[] = [];
  for (const record of out.split(RECORD)) {
    if (entries.length >= limit) break;
    const [head, ...lines] = record.split('\n');
    const [id, at, who, email, subject] = head.split(FIELD);
    if (!id || subject === undefined) continue;
    const pages: { path: string; added: boolean }[] = [];
    let sources = false;
    let azure = 0;
    for (const line of lines) {
      const [status, rel] = line.split('\t');
      if (!rel) continue;
      if (rel.startsWith('sources/')) sources = true;
      if (isAzureFile(rel)) azure++;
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
    entries.push(entry);
    if (kind.kind === 'azure') reads.push({ entry, files: azure });
  }
  if (reads.length) {
    let byId = azureKept.get(dir);
    if (!byId) azureKept.set(dir, (byId = new Map()));
    const kept = byId;
    const todo = reads.filter((r) => !kept.has(r.entry.id));
    const done = await mapLimit(todo, 4, (r) =>
      azureChanges(git, dir, r.entry.id, r.files),
    );
    // A show that failed is tried again on the next read, not kept; its entry has no lines.
    todo.forEach((r, i) => {
      const lines = done[i];
      if (lines) kept.set(r.entry.id, lines);
    });
    for (const { entry } of reads) {
      const lines = kept.get(entry.id);
      if (lines) entry.lines = [...lines];
    }
  }
  return entries;
}
