import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  BrainFinding,
  BrainHealth,
  PictureCounts,
  SourcePictures,
} from '../../shared/brain';
import { CONFLICT_KINDS, conflictIdOf, TIDY_KINDS } from '../../shared/brain';
import { isAzureFile } from '../../shared/brainAzure';
import { isWaysRecord } from '../../shared/ways';
import type { CostRecord } from '../../shared/ledger';
import type { GitClient } from '../services/GitClient';
import { keptAtHead } from './atHead';
import { CREATED_MESSAGE } from './brainCommits';
import { checkBrain, SHELLIE_FINDING_KINDS } from './check';
import { listConflicts, readConflicts } from './conflicts';
import { loadOntology } from './ontology/modules';
import { validateOntology, type OntologyCheck } from './ontology/validate';
import { readPages, type WikiPage } from './pages';
import {
  isProjectCheckCandidate,
  withProjectCheck,
  type ProjectCheckFacts,
} from './project/health';
import { PROJECT_PAGE, PROJECT_TYPE } from '../../shared/projectPages';
import {
  isRunningPagePath,
  isShelliePage,
  isShellieOwnPath,
} from '../../shared/shelliePages';
import { isWayPage } from '../../shared/ways';
import { brainCoverage, pictureFindings } from './pictures';
import { mayRename, type LoggedCommit } from './newCommits';
import { listSources } from './sources';
import { readState } from './state';
import { lastTidy } from './takeBack';
import { readTidy, sortFindings } from './tidy';
import { tokensOf } from '../../shared/budget';
import { dayStart } from '../../shared/time';

/** How Health titles one of Shellie's pages: the project page by that name, a repository page by its title. */
const shellieTitle = (p: WikiPage): string =>
  p.path === PROJECT_PAGE || p.type === PROJECT_TYPE
    ? 'The project page'
    : p.title?.trim() ||
      (isRunningPagePath(p.path) ? 'A page of what runs' : 'A repository page');

/** Commits Shellie makes in a brain: 'Brain: …', and the scaffold's first one. */
const isBrainCommit = (subject: string) =>
  subject.startsWith('Brain:') || subject === CREATED_MESSAGE;
/** A /sync run: it reconciles the human edits in wiki/ made before it. */
export const isSyncCommit = (subject: string) =>
  subject === 'Brain: sync' || subject.startsWith('Brain: sync ');

const SUBJECT = '\u0001';
/** Non-ASCII page names as they are, not octal-quoted. */
const RAW = ['-c', 'core.quotepath=off'];

/** Uncommitted changes under wiki/ (new files too), as paths. */
export async function uncommittedWikiEdits(
  brainDir: string,
  git: GitClient,
): Promise<string[]> {
  // No optional locks: Health must never hold .git/index.lock while a job or source commits.
  // -z: NUL-separated records with the path as it is (never quoted); a rename record is followed by the old path.
  const status = await git
    .run(brainDir, [
      '--no-optional-locks',
      ...RAW,
      'status',
      '--porcelain',
      '-z',
      '-uall',
      '--',
      'wiki/',
    ])
    .catch(() => '');
  const found: string[] = [];
  const records = status.split('\0');
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (r.length < 4) continue;
    found.push(r.slice(3));
    if (r[0] === 'R' || r[0] === 'C') i++;
  }
  return found;
}

/** The committed part of `outsideEdits` per brain folder, by the HEAD it was read at. */
const keptEdits = keptAtHead<string[]>();

/** Files under wiki/ changed by commits other than Shellie's up to `rev`, since the last /sync commit before it. */
async function committedEdits(
  brainDir: string,
  git: GitClient,
  rev: string,
): Promise<string[]> {
  const found = new Set<string>();
  // The last sync is found first, over every commit and without file names: a /sync that changed no page (only
  // state.json and the log) still ends the list. --grep also matches body lines, so the subject is checked here.
  const syncs = await git.run(brainDir, [
    'log',
    '--format=%H%x01%s',
    '-E',
    '--grep=^Brain: sync( |$)',
    rev,
    '--',
  ]);
  const sync = syncs
    .split('\n')
    .map((line) => line.split(SUBJECT))
    .find(([, subject]) => subject !== undefined && isSyncCommit(subject))?.[0];
  // Then only the commits after it that touched wiki/, so the cost does not grow with the history.
  const log = await git.run(brainDir, [
    ...RAW,
    'log',
    `--format=${SUBJECT}%s`,
    '--name-only',
    sync ? `${sync}..${rev}` : rev,
    '--',
    'wiki/',
  ]);
  for (const block of log.split(SUBJECT).slice(1)) {
    const [subject, ...files] = block.split('\n');
    if (isBrainCommit(subject)) continue;
    for (const f of files) {
      const file = f.trim();
      if (file.startsWith('wiki/')) found.add(file);
    }
  }
  return [...found];
}

/** `committedEdits` after the new commits, from what it was before them; undefined when git has to tell. */
function editsAfter(
  had: string[],
  commits: LoggedCommit[],
): string[] | undefined {
  const sync = commits.findIndex((c) => isSyncCommit(c.subject));
  const edits = (sync < 0 ? commits : commits.slice(0, sync)).filter(
    (c) => !isBrainCommit(c.subject),
  );
  if (edits.some((c) => mayRename(c, 'wiki'))) return undefined;
  const found = new Set(sync < 0 ? had : []);
  for (const c of edits)
    for (const { path: file } of c.files)
      if (file.startsWith('wiki/')) found.add(file);
  return [...found];
}

/**
 * Files under wiki/ changed by commits other than Shellie's since the last /sync commit (or the whole history when
 * there is none), plus uncommitted changes there. Outside edits a job start commits ('Edited outside a capture')
 * stay listed until a /sync. The history is read again only when HEAD moved; what is not committed, each time.
 */
export async function outsideEdits(brainDir: string, git: GitClient) {
  const [committed, uncommitted] = await Promise.all([
    keptEdits
      .get(
        git,
        brainDir,
        '',
        (rev) => committedEdits(brainDir, git, rev),
        editsAfter,
      )
      .catch(() => []),
    uncommittedWikiEdits(brainDir, git),
  ]);
  return [...new Set([...committed, ...uncommitted])].sort();
}

/** The lint's findings worth showing: the kinds Shellie does not compute itself (its live result replaces those). */
const lintFindings = (findings: BrainFinding[]): BrainFinding[] =>
  findings.filter(
    (f) => !SHELLIE_FINDING_KINDS.has(f.kind) && f.kind !== 'orphan',
  );

/** The picture counts of all sources added up. */
function sumPictures(all: SourcePictures[]): PictureCounts {
  const sum: PictureCounts = {
    total: 0,
    described: 0,
    skipped: 0,
    missing: 0,
    dropped: 0,
    accepted: 0,
    tiny: 0,
  };
  for (const { counts } of all)
    for (const k of Object.keys(sum) as (keyof PictureCounts)[])
      sum[k] += counts[k];
  return sum;
}

/**
 * The ontology's check of the pages, with the project check once the brain has Shellie's project module; a load or
 * check that throws counts as no ontology (Health never goes blank).
 */
async function ontologyCheck(
  brainDir: string,
  pages: WikiPage[],
  project: ProjectCheckFacts,
): Promise<OntologyCheck | undefined> {
  try {
    const { ontology, problems } = await loadOntology(brainDir);
    const check = validateOntology(ontology, problems, pages);
    if (!Object.hasOwn(ontology.types, PROJECT_TYPE)) return check;
    // Only the few pages at Shellie's names or of its kinds are read again, as text: a brain without them reads none.
    const own = await Promise.all(
      pages.filter(isProjectCheckCandidate).map(async (p) => {
        const text = await fs
          .readFile(path.join(brainDir, p.path), 'utf8')
          .catch(() => null);
        return text === null ? [] : [{ ...p, text }];
      }),
    );
    return withProjectCheck(check, own.flat(), project);
  } catch (e) {
    console.error('[brain] ontology check failed', e);
    return undefined;
  }
}

/** Shellie's own findings of the brain, computed now: what the tidy pass and the tidy job go by (no git, no pictures). */
export async function ownFindings(
  brainDir: string,
  now: Date = new Date(),
): Promise<BrainFinding[]> {
  const { state } = await readState(brainDir);
  const [sources, pages, indexMd] = await Promise.all([
    listSources(brainDir, state).catch(() => []),
    readPages(brainDir).catch(() => []),
    fs.readFile(path.join(brainDir, 'index.md'), 'utf8').catch(() => null),
  ]);
  return checkBrain({ brainDir, pages, sources, indexMd }, now).catch(() => []);
}

export async function brainHealth(
  brainDir: string,
  git: GitClient,
  ledgerToday: { tokens: number; costEur: number; unpriced?: boolean },
  queuePaused: boolean,
  now: Date = new Date(),
  /** Sources with a capture queued or running (not uncaptured). */
  inFlight: string[] = [],
  /** The runner holds the queue until Update skills (an OpenCode brain on old skills). */
  queueHeld = false,
  /** What the project page is checked against: the brain's connection. */
  project: ProjectCheckFacts = { connection: null },
  /** The pages when the caller has just read them. */
  given?: WikiPage[],
): Promise<BrainHealth> {
  const [{ state, error }, saved] = await Promise.all([
    readState(brainDir),
    readConflicts(brainDir),
  ]);
  // Parked and settled conflicts are not findings to act on; a pending settle's answer is in flight, not uncaptured.
  const conflicts = listConflicts(state?.findings ?? [], saved, now);
  const open = new Set(conflicts.open.map((c) => c.id));
  const answers = new Set(conflicts.answers);
  const busy = [...inFlight, ...conflicts.answers];
  const [sources, edits, pages, indexMd, tidyFile, last] = await Promise.all([
    listSources(brainDir, state).catch(() => []),
    outsideEdits(brainDir, git),
    given ?? readPages(brainDir).catch(() => []),
    fs.readFile(path.join(brainDir, 'index.md'), 'utf8').catch(() => null),
    readTidy(brainDir),
    lastTidy(git, brainDir, now),
  ]);
  const ontology = await ontologyCheck(brainDir, pages, project);
  const [checked, pictures] = await Promise.all([
    checkBrain(
      { brainDir, pages, sources, indexMd, inFlight: busy, ontology },
      now,
    ).catch(() => []),
    // Directory listings and the source texts only: no picture is read.
    // Health only counts: no source is read for alt texts.
    brainCoverage(brainDir, pages, sources, { alt: false }).catch(() => []),
  ]);
  // Shellie's own pages (by `type:` or at their names) are never something to tidy: their problems show once, in
  // the project check's findings, titled by the page's title.
  const shellie = new Map(
    pages.filter(isShelliePage).map((p) => [p.path, shellieTitle(p)]),
  );
  // Ontology findings are report only: they are on their own, never in what a tidy or a person's list goes by.
  const own = checked.filter(
    (f) =>
      f.kind !== 'ontology' &&
      !shellie.has(f.page) &&
      !isShellieOwnPath(f.page),
  );
  const mirror = sources.filter((s) => s.path.startsWith('sources/wiki/'));
  const ways = new Set(pages.filter(isWayPage).map((p) => p.path));
  return {
    state,
    stateError: error,
    // What a tidy takes care of is apart: `findings` holds what a person acts on.
    tidy: { ...sortFindings(own, tidyFile, ways), last },
    findings: [
      ...own.filter((f) => !TIDY_KINDS.has(f.kind)),
      ...pictureFindings(pictures, now.toISOString()),
      ...lintFindings([
        ...(state?.findings ?? []),
        // A dream's raised conflict, unless lint has a finding of the same id.
        ...Object.values(saved.conflicts).flatMap((r) =>
          r.raised &&
          !(state?.findings ?? []).some(
            (f) => conflictIdOf(f) === conflictIdOf(r.raised!.finding),
          )
            ? [r.raised.finding]
            : [],
        ),
      ]).filter(
        (f) => !CONFLICT_KINDS.has(f.kind) || open.has(conflictIdOf(f)),
      ),
    ],
    ontology: checked
      .filter((f) => f.kind === 'ontology')
      .map((f) =>
        shellie.has(f.page) ? { ...f, title: shellie.get(f.page) } : f,
      ),
    pages: pages.length,
    uncaptured: sources.filter(
      (s) =>
        !s.captured &&
        !s.path.startsWith('sources/wiki/') &&
        !isAzureFile(s.path) &&
        !isWaysRecord(s.path) &&
        !answers.has(s.path),
    ).length,
    mirrorPages: mirror.length,
    outsideEdits: edits,
    queuePaused: queuePaused ? 'cap' : null,
    queueHeld: queueHeld ? 'Update skills to run on OpenCode' : null,
    costEurToday: ledgerToday.costEur,
    tokensToday: ledgerToday.tokens,
    ...(ledgerToday.unpriced ? { unpricedToday: true as const } : {}),
    pictures: sumPictures(pictures),
  };
}

/** The brain's ledger records of today's local date: all tokens (cache included) and the euros that are priced. */
export function ledgerToday(
  records: Iterable<CostRecord>,
  brainId: string,
  now: Date = new Date(),
): { tokens: number; costEur: number; unpriced: boolean } {
  // The local day's bounds, once: each record is then one parse and two comparisons.
  const start = dayStart(now).getTime();
  const end = dayStart(now, 1).getTime();
  let tokens = 0;
  let costEur = 0;
  let unpriced = false;
  for (const r of records) {
    if (r.attribution.level !== 'brain' || r.attribution.brainId !== brainId)
      continue;
    const t = Date.parse(r.at);
    if (!(t >= start && t < end)) continue;
    tokens += tokensOf(r);
    costEur += r.costEur ?? 0;
    if (r.costEur === null) unpriced = true;
  }
  return { tokens, costEur, unpriced };
}

/** What the brain's requests cost from `since` (epoch ms) on; null while the ledger has no priced record of them. */
export function brainCostSince(
  records: Iterable<CostRecord>,
  brainId: string,
  since: number,
): number | null {
  let costEur: number | null = null;
  for (const r of records) {
    if (r.attribution.level !== 'brain' || r.attribution.brainId !== brainId)
      continue;
    if (r.costEur === null || Date.parse(r.at) < since) continue;
    costEur = (costEur ?? 0) + r.costEur;
  }
  return costEur;
}
