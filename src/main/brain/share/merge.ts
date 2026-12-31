/**
 * Merges the server's branch into a brain folder so no person ever sees a git conflict: git's own three-way merge
 * where it is clean, the rule table of the shared-brains spec ("Sync") for every path it is not. Job output that
 * lost a clash is reported so the job runs again on the merged brain.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { isMap, isScalar, parseDocument, type Document } from 'yaml';
import { BrainStateSchema, type BrainBook } from '../../../shared/brain';
import { isAzureFile } from '../../../shared/brainAzure';
import {
  OntologyRecordSchema,
  SHELLIE_MODULES,
} from '../../../shared/brainOntology';
import { MembersSchema, SharedFactsSchema } from '../../../shared/brainShare';
import {
  isShelliePagePath,
  PROJECT_PAGE,
  repositoryPageName,
  split,
} from '../../../shared/projectPages';
import { isRunningPagePath } from '../../../shared/shelliePages';
import { remoteIdentity } from '../../../shared/remoteIdentity';
import { pageIdentities, readShelliePages } from '../project/pages';
import { mergeSuggestions } from '../project/suggestions';
import { mergeRecipes } from '../../live/recipeFile';
import { LIVE_STEPS_FILE } from '../../../shared/liveSteps';
import {
  PAGE_LINKS_FILE,
  PageLinksFileSchema,
} from '../../../shared/pageLinks';
import { RELATIONS_FILE } from '../../../shared/projectRelations';
import {
  DREAM_PREFIX,
  isOntologyApply,
  isPersonFree,
  MERGE_MESSAGE,
  ONTOLOGY_EDITED_MESSAGE,
  parseJobSubject,
  SCRUB_MESSAGE,
  type JobRef,
} from '../brainCommits';
import type { ConflictsFile } from '../conflicts';
import { rebuildIndex } from '../indexPage';
import { answerOf, withAnswerOf } from '../azure/traffic/pages';
import { hasOwnModule } from '../ontology/modules';
import { keepOwnProjectModule, movedOwnProjectModule } from '../scaffold';
import {
  asMovedOwnModule,
  isOwnProjectModuleText,
  PROJECT_MODULE_PATH,
} from '../templates';
import { mergeRecord, RECORD_FILE, writeRecord } from '../ontology/proposal';
import { MAIL_DECISIONS_FILE, mailDecisionsOf } from '../mailDecisions';
import { isWaysFile, isWayUseFile, outranks } from '../../../shared/ways';
import { useOf } from '../ways/store';
import { pathExists } from '../../fsRetry';
import { absPath } from '../paths';
import { REDACTED, redactValues } from '../scrub';
import { mergeTidy, TIDY_FILE, type TidyFile } from '../tidy';
import { renderSource, sha256, slugify, sourceFileName } from '../sourceFile';
import { CONFLUENCE_FILE, mergeConfluenceFile } from './confluenceFile';
import { isRecord } from '../../../shared/guards';
import { isAncestor, parseJsonOrNull, type GitRun } from './gitUtil';
import {
  mergeBook,
  mergeConflicts,
  mergePageLinks,
  mergeKeyedMap,
  mergeLog,
  mergeMailDecisions,
  mergeMembers,
  mergeShared,
  mergeState,
} from './jsonMerge';

import { KEEPER_FILE, mergeKeeperJson } from '../../../shared/botKeeper';
import { mergeRunnersJson } from '../../bots/pages';
import { mergeTeamPauseJson, TEAM_PAUSE_FILE } from '../../bots/teamPause';

type MergeResult = { merged: boolean; rerun: JobRef[]; notes: string[] };

const RAW = ['-c', 'core.quotepath=off'];

/** `ontology/core.yaml` and Shellie's other modules: they ship with the templates. */
const isShellieModuleFile = (p: string) =>
  SHELLIE_MODULES.some((m) => p === `ontology/${m}.yaml`);

/** The template files the skills live in: the side with the higher `templatesVersion` wins them. */
const isSkillsPath = (p: string) =>
  p === 'SCHEMA.md' ||
  isShellieModuleFile(p) ||
  p === 'opencode.json' ||
  p === '.gitignore' ||
  p.startsWith('.claude/') ||
  p.startsWith('.opencode/');

const jsonText = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/**
 * Merges `ref` (the server's branch, fetched) into the brain at `dir`. Runs inside the caller's `withBrainGit`.
 * Every conflicted path is resolved by rule and the merge is committed as `Brain: merge from colleagues`; a merge
 * with nothing local fast-forwards. Throws only when git fails for another reason, after `git merge --abort`.
 * With `recordLosses` the message also names each job commit of ours whose page lost, one sorted line per page
 * (`Lost: <commit> <path>`), so any machine reading the history knows what to run again.
 */
export async function mergeServer(
  git: GitRun,
  dir: string,
  ref: string,
  now: Date = new Date(),
  o: { recordLosses?: boolean } = {},
): Promise<MergeResult> {
  const nothing: MergeResult = { merged: false, rerun: [], notes: [] };
  const theirsId = (
    await git.run(dir, ['rev-parse', '--verify', `${ref}^{commit}`])
  ).trim();
  if (await isAncestor(git, dir, theirsId, 'HEAD')) return nothing;
  if (await isAncestor(git, dir, 'HEAD', theirsId)) {
    await git.run(dir, ['merge', '-q', '--ff-only', theirsId]);
    return { merged: true, rerun: [], notes: [] };
  }

  const base = (await git.run(dir, ['merge-base', 'HEAD', theirsId])).trim();
  try {
    await git
      .run(dir, ['merge', '-q', '--no-ff', '--no-commit', theirsId])
      .catch(async (e: unknown) => {
        // A conflict is ours to resolve; any other failure is not.
        if (!(await unmerged(git, dir)).size) throw e;
      });
    const { lost, ...r } = await resolveConflicts(
      git,
      dir,
      base,
      theirsId,
      now,
      o.recordLosses ?? false,
    );
    // Shellie owns index.md: rebuilt from the merged pages, whichever side it came from.
    if (await rebuildIndex(dir, 'Brain'))
      await git.run(dir, ['add', '--', 'index.md']);
    // Sorted by code unit, not by language, so every machine writes the same message.
    const lines = [
      ...new Set(lost.map((l) => `Lost: ${l.commit} ${l.path}`)),
    ].sort();
    const message =
      o.recordLosses && lines.length
        ? `${MERGE_MESSAGE}\n\n${lines.join('\n')}`
        : MERGE_MESSAGE;
    await git.run(dir, ['commit', '-q', '--no-verify', '-m', message]);
    return { merged: true, ...r };
  } catch (e) {
    await git.run(dir, ['merge', '--abort']).catch(() => undefined);
    throw e;
  }
}

/** Each conflicted path with the index stages it has (1 base, 2 ours, 3 theirs). */
async function unmerged(
  git: GitRun,
  dir: string,
): Promise<Map<string, Set<number>>> {
  const out = new Map<string, Set<number>>();
  const raw = await git.run(dir, [...RAW, 'ls-files', '-u', '-z']);
  for (const entry of raw.split('\0')) {
    const m = /^\d+ [0-9a-f]+ ([123])\t(.+)$/s.exec(entry);
    if (!m) continue;
    const stages = out.get(m[2]) ?? new Set<number>();
    stages.add(Number(m[1]));
    out.set(m[2], stages);
  }
  return out;
}

/** The three sides of a conflicted JSON file, parsed (a missing side is null). */
type JsonSides = { base: unknown; ours: unknown; theirs: unknown };
type JsonRule = (
  s: JsonSides,
  git: GitRun,
  dir: string,
) => unknown | Promise<unknown>;

/** A map of keyed records (`{ at }` each), merged key by key. */
const keyedMap = (v: unknown) =>
  (isRecord(v) ? v : {}) as Record<string, { at?: string }>;
const keyedMapRule: JsonRule = ({ ours, theirs }) =>
  mergeKeyedMap(keyedMap(ours), keyedMap(theirs));

/** The brain's own JSON files, each merged by its rule of the spec's table. */
const JSON_RULES: Record<string, JsonRule> = {
  'brain/state.json': async ({ base, ours, theirs }, git, dir) => {
    const o = BrainStateSchema.parse(ours);
    const t = BrainStateSchema.parse(theirs);
    const b =
      base === null ? null : (BrainStateSchema.safeParse(base).data ?? null);
    // mergeState asks synchronously: settle the two commits' ancestry with git first.
    const known = new Map<string, boolean>();
    const pair = [o.lastSyncCommit, t.lastSyncCommit];
    if (pair[0] && pair[1])
      for (const [x, y] of [pair, [pair[1], pair[0]]] as [string, string][])
        known.set(`${x} ${y}`, await isAncestor(git, dir, x, y));
    const merged = mergeState(
      b,
      o,
      t,
      (x, y) => known.get(`${x} ${y}`) ?? false,
    );
    // Keys the schema does not know (a newer Shellie's) are kept, as writeState keeps them.
    return { ...(theirs as object), ...merged };
  },
  'brain/conflicts.json': ({ ours, theirs }) => {
    const file = (v: unknown): ConflictsFile => ({
      version: 1,
      conflicts:
        isRecord(v) && isRecord(v.conflicts)
          ? (v.conflicts as ConflictsFile['conflicts'])
          : {},
    });
    return mergeConflicts(file(ours), file(theirs));
  },
  // Written on several machines (an Accept anywhere, the back-fill on the keeper's): neither side's work is lost.
  [RECORD_FILE]: ({ ours, theirs }) => mergeRecord(ours, theirs) ?? theirs,
  [TIDY_FILE]: ({ ours, theirs }) => {
    const file = (v: unknown): TidyFile => ({
      version: 1,
      findings:
        isRecord(v) && isRecord(v.findings)
          ? (v.findings as TidyFile['findings'])
          : {},
    });
    return mergeTidy(file(ours), file(theirs));
  },
  'brain/reads.json': ({ ours, theirs }) => {
    const reads = (v: unknown) => keyedMap(isRecord(v) ? v.reads : null);
    return {
      ...(theirs as object),
      reads: mergeKeyedMap(reads(ours), reads(theirs)),
    };
  },
  [PAGE_LINKS_FILE]: ({ base, ours, theirs }) => {
    const file = (v: unknown) => PageLinksFileSchema.safeParse(v).data ?? null;
    const empty = PageLinksFileSchema.parse({});
    return mergePageLinks(
      file(ours) ?? empty,
      file(theirs) ?? empty,
      base === null ? null : file(base),
    );
  },
  // Who decided, from a mail: written after a capture on whichever machine ran it.
  [MAIL_DECISIONS_FILE]: ({ ours, theirs }) =>
    mergeMailDecisions(mailDecisionsOf(ours), mailDecisionsOf(theirs)),
  'brain/pictures-skipped.json': keyedMapRule,
  'brain/pictures-dropped.json': keyedMapRule,
  'brain/book.json': ({ ours, theirs }) => {
    const book = (v: unknown): BrainBook => ({
      chapters:
        isRecord(v) && Array.isArray(v.chapters)
          ? (v.chapters as BrainBook['chapters'])
          : [],
    });
    return mergeBook(book(ours), book(theirs));
  },
  'brain/shared.json': ({ ours, theirs }) =>
    mergeShared(SharedFactsSchema.parse(ours), SharedFactsSchema.parse(theirs)),
  // The later of two choices of a Confluence wiki.
  [CONFLUENCE_FILE]: ({ ours, theirs }) => mergeConfluenceFile(ours, theirs),
  'brain/bots.json': ({ ours, theirs }) => mergeRunnersJson(ours, theirs),
  // A pause for the whole team wins over a resume made at the same time.
  [TEAM_PAUSE_FILE]: ({ ours, theirs }) => mergeTeamPauseJson(ours, theirs),
  [KEEPER_FILE]: ({ ours, theirs }) => mergeKeeperJson(ours, theirs),
  'brain/members.json': ({ base, ours, theirs }) =>
    mergeMembers(
      MembersSchema.parse(ours),
      MembersSchema.parse(theirs),
      base === null ? null : (MembersSchema.safeParse(base).data ?? null),
    ),
};

/** A job commit of ours whose page the other side's text replaced. */
type Loss = { commit: string; path: string };

/** Resolves one conflicted path; the context the rules share. */
type Conflict = {
  git: GitRun;
  dir: string;
  /** The merge base. */
  base: string;
  /** The other side's commit (the server, or the line so far). */
  theirs: string;
  /**
   * The merge records its losses (the folder's line): our commits are those the other side lacks, a lost dream
   * change is kept as a note, and what the other side loses to a scrub of ours is recorded too.
   */
  record: boolean;
  now: Date;
  stages: Set<number>;
  stage: (n: 1 | 2 | 3) => Promise<string | null>;
  take: (side: 'ours' | 'theirs') => Promise<void>;
  put: (text: string) => Promise<void>;
  skillsWinner: () => Promise<'ours' | 'theirs'>;
  rerun: JobRef[];
  notes: string[];
  /** Each job commit of ours whose page lost, with the page. */
  lost: Loss[];
  /** Pages whose ontology tags of ours lost a clash: offered to `/ontology apply` again. */
  retag: string[];
};

/** The other paths, by prefix or test, in order: the first that matches resolves it. */
const PATH_RULES: [
  (p: string) => boolean,
  (p: string, c: Conflict) => Promise<void>,
][] = [
  // Rebuilt from the pages after the merge.
  [(p) => p === 'index.md', (_, c) => c.take('theirs')],
  // A bot's page is one small text people rarely change at once; the server's wins, as for anything unknown.
  [(p) => p.startsWith('bots/'), (_, c) => c.take('theirs')],
  [(p) => p === PROJECT_MODULE_PATH, resolveProjectModule],
  [isSkillsPath, async (_, c) => c.take(await c.skillsWinner())],
  // The mirror: the next refresh brings either side up to date.
  [(p) => p.startsWith('sources/wiki/'), (_, c) => c.take('theirs')],
  // Read from Azure: the incoming side wins, as for the mirror. That may be an older read than this machine's until
  // the next read rewrites the file from Azure; the read after a sync that merged puts it right.
  [isAzureFile, (_, c) => c.take('theirs')],
  [isWaysFile, resolveSighting],
  [isWayUseFile, resolveUse],
  [
    (p) => p.startsWith('sources/'),
    (p, c) => keepBothSources(c.git, c.dir, p, c.stages),
  ],
  // What runs, read from Azure: the server's page, with what a person said here if only this side said something.
  [isRunningPagePath, resolveRunningPage],
  // Shellie's project and repository pages: no settle job may change them, so the rule settles every clash itself.
  [isShelliePagePath, resolveShelliePage],
  // The live view's steps: the newest design somebody kept, whole.
  [
    (p) => p === LIVE_STEPS_FILE,
    async (_, c) => {
      const kept = mergeRecipes(await c.stage(2), await c.stage(3));
      if (kept === null)
        await c.git.run(c.dir, ['rm', '-q', '-f', '--', LIVE_STEPS_FILE]);
      else await c.put(kept);
    },
  ],
  // The suggestions for the project's repositories: the newer pass wins whole; one pass thinned on both sides keeps
  // what both left; never conflict markers.
  [
    (p) => p === RELATIONS_FILE,
    async (_, c) => {
      const [b, o, t] = await Promise.all([c.stage(1), c.stage(2), c.stage(3)]);
      // When each side last committed the file: the time written inside it is never trusted.
      const committed = async (rev: string) =>
        Number(
          (
            await c.git
              .run(c.dir, [
                'log',
                '-1',
                '--format=%ct',
                rev,
                '--',
                RELATIONS_FILE,
              ])
              .catch(() => '')
          ).trim(),
        ) || 0;
      const merged = mergeSuggestions(
        b,
        o,
        t,
        { ours: await committed('HEAD'), theirs: await committed(c.theirs) },
        c.now,
      );
      if (merged === null)
        await c.git.run(c.dir, ['rm', '-q', '-f', '--', RELATIONS_FILE]);
      else await c.put(merged);
    },
  ],
  [(p) => p.startsWith('wiki/') || p.startsWith('reads/'), resolvePage],
  [isOwnModule, resolveOwnModule],
];

async function resolveConflicts(
  git: GitRun,
  dir: string,
  base: string,
  theirsId: string,
  now: Date,
  record: boolean,
): Promise<{ rerun: JobRef[]; notes: string[]; lost: Loss[] }> {
  const rerun: JobRef[] = [];
  const notes: string[] = [];
  const lost: Loss[] = [];
  const retag: string[] = [];
  const conflicted = await unmerged(git, dir);
  if (!conflicted.size) return { rerun, notes, lost };

  let skillsSide: 'ours' | 'theirs' | null = null;
  const skillsWinner = async () => {
    if (skillsSide) return skillsSide;
    const version = async (rev: string) => {
      const text = await git
        .run(dir, ['show', `${rev}:brain/shared.json`])
        .catch(() => null);
      if (text === null) return 0;
      // the git way throws on a file that is not JSON; the folder's line cannot stop there, so it counts as 0
      const value = record ? parseJsonOrNull(text) : JSON.parse(text);
      const r = SharedFactsSchema.safeParse(value);
      return r.success ? r.data.templatesVersion : 0;
    };
    skillsSide =
      (await version('HEAD')) > (await version(theirsId)) ? 'ours' : 'theirs';
    return skillsSide;
  };

  for (const p of [...conflicted.keys()].sort()) {
    const stages = conflicted.get(p) ?? new Set<number>();
    const c: Conflict = {
      git,
      dir,
      base,
      theirs: theirsId,
      record,
      now,
      stages,
      stage: (n) =>
        stages.has(n)
          ? git.run(dir, [...RAW, 'show', `:${n}:${p}`])
          : Promise.resolve(null),
      take: async (side) => {
        if (stages.has(side === 'ours' ? 2 : 3)) {
          await git.run(dir, ['checkout', `--${side}`, '--', p]);
          await git.run(dir, ['add', '--', p]);
        } else {
          await git.run(dir, ['rm', '-q', '-f', '--', p]);
        }
      },
      put: async (text) => {
        await fs.writeFile(absPath(dir, p), text);
        await git.run(dir, ['add', '--', p]);
      },
      skillsWinner,
      rerun,
      notes,
      lost,
      retag,
    };
    const json = JSON_RULES[p];
    if (p === 'log.md') {
      const [ours, theirs] = await Promise.all([c.stage(2), c.stage(3)]);
      await c.put(mergeLog(ours ?? '', theirs ?? ''));
    } else if (json) {
      // Both sides parsed (on the git way a side that is not JSON throws; the folder's line lets it lose, as one
      // bad file would stop every laptop); a side missing takes the side that has it.
      const [b, o, t] = await Promise.all([c.stage(1), c.stage(2), c.stage(3)]);
      const parse = (x: string | null): unknown =>
        x === null ? null : JSON.parse(x);
      // After merges crosswise git's base is one it merged itself, conflict markers and all: then there is none.
      const base = (() => {
        try {
          return parse(b);
        } catch {
          return null;
        }
      })();
      const lost = record ? await unreadable(json, o, t, git, dir) : null;
      if (lost) {
        await c.take(lost === 'ours' ? 'theirs' : 'ours');
        continue;
      }
      const s = { base, ours: parse(o), theirs: parse(t) };
      if (s.ours === null || s.theirs === null)
        await c.take(s.theirs === null ? 'ours' : 'theirs');
      else await c.put(jsonText(await json(s, git, dir)));
    } else {
      const rule = PATH_RULES.find(([match]) => match(p));
      // Not in the rule table (brain/origin.json, anything new): the server's side. So is the ontology proposal (an
      // accept and a dismissal both remove it, so git merges them cleanly).
      if (rule) await rule[1](p, c);
      else await c.take('theirs');
    }
  }
  if (retag.length) await offerAgain(git, dir, retag);
  return { rerun, notes, lost };
}

/**
 * For the folder's line: the side of a brain JSON file that loses because it cannot be read (not JSON, or its rule
 * throws on it against itself), or null when both can. Both unreadable: ours loses. Only the two texts decide, so
 * every laptop picks the same side. The losing side loses only that file's bookkeeping: its pages are in the merge,
 * and a job whose state it recorded finds its page there. A missing side is readable (the rules handle it).
 */
async function unreadable(
  rule: JsonRule,
  ours: string | null,
  theirs: string | null,
  git: GitRun,
  dir: string,
): Promise<'ours' | 'theirs' | null> {
  const readable = async (text: string | null) => {
    if (text === null) return true;
    try {
      const v: unknown = JSON.parse(text);
      if (v !== null) await rule({ base: null, ours: v, theirs: v }, git, dir);
      return true;
    } catch {
      return false;
    }
  };
  if (!(await readable(ours))) return 'ours';
  return (await readable(theirs)) ? null : 'theirs';
}

/**
 * The pages whose tags lost a clash leave the ontology record's offered and unsure lists and the back-fill is set
 * going, so the keeper's Shellie tags them again on the merged page. Staged with the merge. Runs on the merged
 * record; a record that cannot be read, or a brain with no module of its own, is left alone.
 */
async function offerAgain(git: GitRun, dir: string, pages: string[]) {
  if (!(await hasOwnModule(dir))) return;
  let raw: unknown;
  try {
    raw = JSON.parse(await fs.readFile(absPath(dir, RECORD_FILE), 'utf8'));
  } catch {
    return;
  }
  const parsed = OntologyRecordSchema.safeParse(raw);
  if (!parsed.success) return;
  const r = parsed.data;
  const lost = new Set(pages);
  await writeRecord(dir, {
    ...r,
    offered: r.offered.filter((p) => !lost.has(p)),
    unsure: r.unsure.filter((u) => !lost.has(u.page)),
    backfill: true,
  });
  await git.run(dir, ['add', '--', RECORD_FILE]);
}

/**
 * Shellie's record of where ways were seen, one file per piece of work and computer: the side that names more ways, the
 * server's when they name as many. A side that cannot be read, or removed the file, loses.
 */
async function resolveSighting(_: string, c: Conflict): Promise<void> {
  const waysIn = (text: string | null): number => {
    if (text === null) return -2;
    try {
      const v: unknown = JSON.parse(text);
      return isRecord(v) && Array.isArray(v.ways) ? v.ways.length : -1;
    } catch {
      return -1;
    }
  };
  const [ours, theirs] = await Promise.all([c.stage(2), c.stage(3)]);
  await c.take(waysIn(ours) > waysIn(theirs) ? 'ours' : 'theirs');
}

/**
 * Shellie's record of the work ways were followed in, one file per piece of work and computer: the side that says how
 * the work ended, else the newer, the server's when they are equal. A side that cannot be read, or removed the file,
 * loses.
 */
async function resolveUse(_: string, c: Conflict): Promise<void> {
  const [ours, theirs] = (await Promise.all([c.stage(2), c.stage(3)])).map(
    useOf,
  );
  await c.take(ours && (!theirs || outranks(ours, theirs)) ? 'ours' : 'theirs');
}

/** `ontology/<name>.yaml` of the brain's own: Shellie's modules are template files and have their own rule. */
function isOwnModule(p: string): boolean {
  return /^ontology\/[^/]+\.yaml$/.test(p) && !isShellieModuleFile(p);
}

/**
 * Shellie's project module both sides changed. A side whose text is not Shellie's module is a brain's own module of
 * that name from before v20 (a brain named "Shellie Project"): Shellie's side takes the path and the own text is
 * never lost. When Shellie's side already moved that same module (its update wrote `ontology/brain.yaml`), the old
 * text is the other side of that file and the own-module rule settles it: the server's side wins and a hand edit of
 * ours is kept as a note source. Otherwise the text is kept as `ontology/brain.yaml` (or the next free name). Two
 * sides of Shellie's take the higher skills; two own sides are an own module.
 */
async function resolveProjectModule(p: string, c: Conflict): Promise<void> {
  const [ours, theirs] = await Promise.all([c.stage(2), c.stage(3)]);
  const own = (t: string | null): t is string =>
    t !== null && isOwnProjectModuleText(t);
  if (own(ours) && own(theirs)) return resolveOwnModule(p, c);
  const text = own(ours) ? ours : own(theirs) ? theirs : null;
  if (text === null) return c.take(await c.skillsWinner());
  const ownIsOurs = text === ours;
  await c.take(ownIsOurs ? 'theirs' : 'ours');
  const moved = await movedOwnProjectModule(c.dir, text);
  if (moved === null) {
    const kept = await keepOwnProjectModule(c.dir, text);
    await c.git.run(c.dir, ['add', '--', kept]);
    return;
  }
  const name = moved.path.slice('ontology/'.length, -'.yaml'.length);
  const handEdited = async (paths: string[]) => {
    for (const x of paths)
      if (
        (await commitsOn(c, ourRange(c), x)).some(
          (s) => s.subject === ONTOLOGY_EDITED_MESSAGE,
        )
      )
        return true;
    return false;
  };
  if (ownIsOurs) {
    // The server moved it: its file stays, and our edit at the old path is told.
    if (await handEdited([p]))
      c.notes.push(
        await writeLocalNote(
          c.git,
          c.dir,
          moved.path,
          asMovedOwnModule(text, name),
          c.now,
        ),
      );
    return;
  }
  // We moved it and the server still edits it at the old path: the server's text wins the moved file.
  if (await handEdited([p, moved.path]))
    c.notes.push(
      await writeLocalNote(c.git, c.dir, moved.path, moved.text, c.now),
    );
  await fs.writeFile(absPath(c.dir, moved.path), asMovedOwnModule(text, name));
  await c.git.run(c.dir, ['add', '--', moved.path]);
}

/**
 * A brain's own module both sides changed: the server's side. Text a person saved by hand on this side
 * (`Brain: ontology edited`) is kept as a note source, so the person is told and can put it in again.
 */
async function resolveOwnModule(p: string, c: Conflict): Promise<void> {
  const ours = await c.stage(2);
  const subjects = (await commitsOn(c, ourRange(c), p)).map((x) => x.subject);
  await c.take('theirs');
  if (ours !== null && subjects.includes(ONTOLOGY_EDITED_MESSAGE))
    c.notes.push(await writeLocalNote(c.git, c.dir, p, ours, c.now));
}

/**
 * A wiki page or a long read both sides changed: the server's side, and the jobs whose output lost run again; an
 * outside edit of ours becomes a note source. A page a scrub of ours took a value out of stays ours while the
 * server's side still holds that value.
 */
async function resolvePage(p: string, c: Conflict): Promise<void> {
  const { git, dir } = c;
  const ours = await c.stage(2);
  const log = await commitsOn(c, ourRange(c), p);
  // A scrub took a value out here: a server page that still holds it would bring it back, so ours stays.
  const scrubs = log.filter((x) => x.subject === SCRUB_MESSAGE);
  const theirs = scrubs.length ? await c.stage(3) : null;
  // The folder's line looks for each value too, not only the span of a line that held several (the git way still
  // does only that: a page holding one of them can win there).
  const values =
    theirs === null
      ? { each: [], spans: [] }
      : await scrubbedValues(
          git,
          dir,
          scrubs.map((x) => x.id),
          p,
          c.record,
        );
  if (
    theirs !== null &&
    [...values.each, ...values.spans].some((v) => theirs.includes(v))
  ) {
    await c.take('ours');
    if (c.record) await recordTheirLoss(p, c, theirs, values);
    return;
  }
  await c.take('theirs');
  // Our tags of this page lost: it is offered again (an ontology commit is person-free, so no note is made).
  if (log.some((x) => isOntologyApply(x.subject))) c.retag.push(p);
  let outsideEdit = false;
  for (const { id, subject } of log) {
    const job = parseJobSubject(subject);
    if (!job) outsideEdit ||= keepsText(c, subject);
    else {
      c.lost.push({ commit: id, path: p });
      if (!c.rerun.some((r) => sameJob(r, job))) c.rerun.push(job);
    }
  }
  if (outsideEdit && ours !== null)
    c.notes.push(await writeLocalNote(git, dir, p, ours, c.now));
}

/** A page's front matter as a YAML document and its body, in LF; null when the front matter cannot be read. */
function pageParts(
  text: string,
): { doc: Document; data: Record<string, unknown>; body: string } | null {
  const parts = split(text);
  if (!parts) return null;
  const doc = parseDocument(parts.front);
  if (doc.errors.length || !isMap(doc.contents)) return null;
  return {
    doc,
    data: doc.toJS() as Record<string, unknown>,
    body: parts.body,
  };
}

const sameValue = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * A list of a Shellie page merged three ways as a set: what either side added stays, what either side removed stays
 * removed. `needs` goes by tool: a range only we changed is ours, one both changed is the server's. The server's
 * order first, then what only we added.
 */
function mergeLists(
  key: string,
  base: unknown[],
  ours: unknown[],
  theirs: unknown[],
): unknown[] {
  const idOf = (x: unknown): string =>
    key === 'needs' && isRecord(x) && typeof x.tool === 'string'
      ? x.tool
      : JSON.stringify(x);
  const byId = (xs: unknown[]) => new Map(xs.map((x) => [idOf(x), x]));
  const [b, o, t] = [byId(base), byId(ours), byId(theirs)];
  const out: unknown[] = [];
  for (const id of new Set([...t.keys(), ...o.keys()])) {
    const inO = o.has(id);
    const inT = t.has(id);
    // In the base and gone on either side: removed.
    if (b.has(id) && (!inO || !inT)) continue;
    if (inO && inT)
      out.push(sameValue(t.get(id), b.get(id)) ? o.get(id) : t.get(id));
    else out.push(inT ? t.get(id) : o.get(id));
  }
  return out;
}

/** The commands a repository page holds: ours are never dropped without a note. */
const COMMAND_KEYS: ReadonlySet<string> = new Set([
  'setupCommands',
  'runCommands',
  'agentPackages',
]);
const isRunCommands = (v: unknown): v is Record<string, unknown> | undefined =>
  v === undefined || isRecord(v);

/** Lists whose order and repeats mean something: merged as one value, never item by item. */
const ORDERED_KEYS: ReadonlySet<string> = new Set([
  'setupCommands',
  'agentPackages',
]);

/**
 * The run commands of a repository page merged three ways, per name: what only one side changed is taken, what both
 * changed the same stays, and a name both changed differently is the server's (`clash`). The server's order first,
 * then what only we have.
 */
function mergeRunCommands(
  base: Record<string, unknown>,
  ours: Record<string, unknown>,
  theirs: Record<string, unknown>,
): { merged: Record<string, unknown>; clash: boolean } {
  const at = (r: Record<string, unknown>, name: string) =>
    Object.hasOwn(r, name) ? r[name] : undefined;
  const out: [string, unknown][] = [];
  let clash = false;
  for (const name of new Set([...Object.keys(theirs), ...Object.keys(ours)])) {
    const [b, o, t] = [at(base, name), at(ours, name), at(theirs, name)];
    const oursOnly = sameValue(t, b);
    if (!oursOnly && !sameValue(o, b) && !sameValue(o, t)) clash = true;
    const value = oursOnly ? o : t;
    if (value !== undefined) out.push([name, value]);
  }
  return { merged: Object.fromEntries(out), clash };
}

/**
 * Two repositories' pages at one path (made on two computers before either synced): the server's stays at the path,
 * ours is written under the name its identity gets beside the server's pages. When that name is taken already (a page
 * of the same repository is there), our text is kept as a note instead.
 */
async function keepBothRepositories(
  p: string,
  c: Conflict,
  ourId: string,
  ours: string,
): Promise<void> {
  await c.take('theirs');
  const taken = pageIdentities((await readShelliePages(c.dir)).repositories);
  const own = repositoryPageName(ourId, taken);
  if (own === p || taken.has(own)) {
    c.notes.push(await writeLocalNote(c.git, c.dir, p, ours, c.now));
    return;
  }
  await fs.writeFile(absPath(c.dir, own), ours);
  await c.git.run(c.dir, ['add', '--', own]);
}

/**
 * The page of a service or a system: the server's, for the next read writes it again anyway. What a person said of a
 * service's code goes with it when only our side said something.
 */
async function resolveRunningPage(p: string, c: Conflict): Promise<void> {
  const [base, ours, theirs] = await Promise.all([
    c.stage(1),
    c.stage(2),
    c.stage(3),
  ]);
  const was = answerOf(base);
  if (
    ours !== null &&
    theirs !== null &&
    answerOf(ours) !== was &&
    answerOf(theirs) === was
  )
    return c.put(withAnswerOf(theirs, ours));
  return c.take('theirs');
}

/**
 * Shellie's project page or a repository page both sides changed (or both made). Front matter key by key: our value
 * for a key only we changed (or only we have, when both made the page), the server's otherwise; lists as sets, run
 * commands per name, and setup commands and agent packages whole. Commands both sides changed are the server's, and
 * our page is kept as a note. `last_updated` is the later of the two. The body as the page rule settles it when both changed it, else the side that changed it. A side
 * that removed the page, or whose front matter cannot be read, goes to the page rule whole. Never leaves markers: a
 * settle job cannot change these pages.
 */
async function resolveShelliePage(p: string, c: Conflict): Promise<void> {
  const [b, o, t] = await Promise.all([c.stage(1), c.stage(2), c.stage(3)]);
  const ours = o === null ? null : pageParts(o);
  const theirs = t === null ? null : pageParts(t);
  if (!ours || !theirs || o === null || t === null) return resolvePage(p, c);
  const base = b === null ? null : pageParts(b);

  // Two repositories that met at one path are never blended: the server's page stays, ours goes to its own name.
  if (p !== PROJECT_PAGE) {
    const idOf = (v: unknown) =>
      typeof v === 'string' ? remoteIdentity(v) : null;
    const ourId = idOf(ours.data.address);
    const theirId = idOf(theirs.data.address);
    if (ourId && theirId && ourId !== theirId)
      return keepBothRepositories(p, c, ourId, o);
    // Which repository a side is cannot be told: never blended. The server's page stays, ours is kept as a note.
    if (!ourId || !theirId) {
      await c.take('theirs');
      c.notes.push(await writeLocalNote(c.git, c.dir, p, o, c.now));
      return;
    }
  }

  const notesBefore = c.notes.length;
  let clash = false;
  let body: string;
  if (ours.body === theirs.body) body = theirs.body;
  else if (base && base.body === theirs.body) body = ours.body;
  else if (base && base.body === ours.body) body = theirs.body;
  else {
    // Both changed it: the page rule picks a side (and keeps a lost hand edit of ours as a note).
    await resolvePage(p, c);
    const kept = pageParts(await fs.readFile(absPath(c.dir, p), 'utf8'));
    body = kept?.body ?? theirs.body;
  }

  const doc = theirs.doc;
  /** A key the server's page lacks goes before `sources` and `last_updated`, where a page keeps such keys. */
  const put = (key: string, value: unknown) => {
    const isNew = !doc.has(key);
    doc.set(key, value);
    const map = doc.contents;
    if (!isNew || !isMap(map)) return;
    const at = map.items.findIndex(
      (x) =>
        isScalar(x.key) &&
        ['sources', 'last_updated'].includes(String(x.key.value)),
    );
    const pair = map.items.pop();
    if (pair) map.items.splice(at < 0 ? map.items.length : at, 0, pair);
  };
  const keys = new Set([
    ...Object.keys(theirs.data),
    ...Object.keys(ours.data),
  ]);
  for (const key of keys) {
    const bv = base?.data[key];
    const ov = ours.data[key];
    const tv = theirs.data[key];
    if (sameValue(ov, tv)) continue;
    if (key === 'last_updated') {
      const later = [ov, tv]
        .filter((v) => typeof v === 'string')
        .sort()
        .at(-1);
      if (later !== undefined) doc.set(key, later);
      continue;
    }
    if (key === 'runCommands' && [ov, tv].every(isRunCommands)) {
      const r = mergeRunCommands(
        (isRunCommands(bv) && bv) || {},
        (ov as Record<string, unknown> | undefined) ?? {},
        (tv as Record<string, unknown> | undefined) ?? {},
      );
      clash ||= r.clash;
      // A side that took the field away took its commands away: an empty one is not left behind for it.
      if (
        Object.keys(r.merged).length > 0 ||
        (ov !== undefined && tv !== undefined)
      )
        put(key, r.merged);
      else doc.delete(key);
      continue;
    }
    if (COMMAND_KEYS.has(key) && !sameValue(tv, bv) && !sameValue(ov, bv))
      clash = true;
    // The server took the list of files to copy away: what we added to it goes too, and is kept as a note.
    if (
      key === 'copyFiles' &&
      tv === undefined &&
      Array.isArray(bv) &&
      Array.isArray(ov)
    )
      clash ||= ov.some((x) => !bv.some((y) => sameValue(x, y)));
    if (Array.isArray(ov) && Array.isArray(tv) && !ORDERED_KEYS.has(key)) {
      doc.set(key, mergeLists(key, Array.isArray(bv) ? bv : [], ov, tv));
      continue;
    }
    const onlyOurs = base
      ? sameValue(tv, base.data[key]) && !sameValue(ov, base.data[key])
      : tv === undefined;
    if (!onlyOurs) continue;
    if (ov === undefined) doc.delete(key);
    else put(key, ov);
  }
  if (clash && c.notes.length === notesBefore)
    c.notes.push(await writeLocalNote(c.git, c.dir, p, o, c.now));
  const front = doc.toString({ lineWidth: 0 }).replace(/\n+$/, '');
  const out = `${t.startsWith('\uFEFF') ? '\uFEFF' : ''}---\n${front}\n---\n\n${body}`;
  await c.put(t.includes('\r\n') ? out.replaceAll('\n', '\r\n') : out);
}

/**
 * Our commits on a page: from the merge base, or, when losses are recorded, every one the other side lacks. With
 * criss-cross merges the one base git picks leaves commits both sides have in `base..HEAD`, which lost nothing.
 */
const ourRange = (c: Conflict): string[] =>
  c.record ? ['HEAD', '--not', c.theirs] : [`${c.base}..HEAD`];

/** The commits of `range` that changed `p`, merges left out, newest first. */
async function commitsOn(
  c: Conflict,
  range: string[],
  p: string,
): Promise<{ id: string; subject: string }[]> {
  const out = await c.git.run(c.dir, [
    ...RAW,
    'log',
    '--no-merges',
    '--format=%H %s',
    ...range,
    '--',
    p,
  ]);
  return out
    .split('\n')
    .filter(Boolean)
    .map((l) => ({
      id: l.slice(0, l.indexOf(' ')),
      subject: l.slice(l.indexOf(' ') + 1),
    }));
}

/**
 * Whether a commit that is no job's holds text that must be kept as a note when it loses: an outside edit, and when
 * losses are recorded also a dream's change, which no job can make again.
 */
const keepsText = (c: Conflict, subject: string): boolean =>
  !isPersonFree(subject) || (c.record && subject.startsWith(DREAM_PREFIX));

/**
 * Our scrub kept our page, so the other side's changes to it are lost: its job commits are named, its tags offered
 * again, and an outside edit's text kept as a note with every scrubbed value taken out as the scrub takes it out.
 */
async function recordTheirLoss(
  p: string,
  c: Conflict,
  theirs: string,
  values: Scrubbed,
): Promise<void> {
  const log = await commitsOn(c, [c.theirs, '--not', 'HEAD'], p);
  if (log.some((x) => isOntologyApply(x.subject))) c.retag.push(p);
  let text = false;
  for (const { id, subject } of log) {
    if (parseJobSubject(subject)) c.lost.push({ commit: id, path: p });
    else text ||= keepsText(c, subject);
  }
  if (text)
    c.notes.push(
      await writeLocalNote(
        c.git,
        c.dir,
        p,
        // each value first, so the words between two of them stay; then any span still there
        redactValues(redactValues(theirs, values.each), values.spans),
        c.now,
        'theirs',
      ),
    );
}

const sameJob = (a: JobRef, b: JobRef) =>
  a.kind === b.kind && a.source === b.source && a.target === b.target;

/**
 * Sources are never edited, but if one clashes, both stay: the server's at its path, ours as `<name>-local<ext>` (or
 * the first free `-local-<n>`).
 */
async function keepBothSources(
  git: GitRun,
  dir: string,
  p: string,
  stages: Set<number>,
): Promise<void> {
  if (!stages.has(3)) {
    await git.run(dir, ['checkout', '--ours', '--', p]);
    await git.run(dir, ['add', '--', p]);
    return;
  }
  if (stages.has(2)) {
    const ext = path.posix.extname(p);
    const stem = p.slice(0, p.length - ext.length);
    // Never over a file of that name (either side's): -local, then -local-2, -local-3…
    let local = `${stem}-local${ext}`;
    for (let n = 2; await pathExists(absPath(dir, local)); n++)
      local = `${stem}-local-${n}${ext}`;
    await git.run(dir, ['checkout', '--ours', '--', p]);
    await fs.rename(absPath(dir, p), absPath(dir, local));
    await git.run(dir, ['add', '--', local]);
  }
  await git.run(dir, ['checkout', '--theirs', '--', p]);
  await git.run(dir, ['add', '--', p]);
}

/**
 * Each value a scrub took out of one line: the new line split on REDACTED, its pieces found in order in the old line,
 * every gap between them a value (`a S b S c` → `a R b R c` gives `S` twice, where the span between the common start
 * and end gives `S b S`). Null when the pieces cannot be lined up that way, or a gap is under six characters.
 */
function gapsBetween(old: string, next: string): string[] | null {
  const pieces = next.split(REDACTED);
  if (pieces.length < 2) return null;
  const first = pieces[0];
  const last = pieces[pieces.length - 1];
  if (!old.startsWith(first)) return null;
  const end = old.length - last.length;
  if (end < first.length || !old.endsWith(last)) return null;
  const gaps: string[] = [];
  let at = first.length;
  for (const piece of pieces.slice(1, -1)) {
    // two markers side by side cannot be told apart
    if (!piece) return null;
    // a gap is never empty: look from one character on
    const i = old.indexOf(piece, at + 1);
    if (i < 0 || i + piece.length > end) return null;
    gaps.push(old.slice(at, i));
    at = i + piece.length;
  }
  if (end <= at) return null;
  gaps.push(old.slice(at, end));
  // a value is six characters at least: a shorter gap means a piece also stood inside a value, so the cut is wrong
  return gaps.every((g) => g.trim().length >= 6) ? gaps : null;
}

/**
 * What scrubs took out of a page: `spans`, per changed line the part between the common start and end; `each`, the
 * values of a line that held several.
 */
type Scrubbed = { each: string[]; spans: string[] };

/**
 * The values `Brain: scrub` commits took out of `p`: per changed line, the part of the old line its REDACTED
 * replaced (the whole old line when the two cannot be lined up). Six characters at least, as the scrub asks.
 * `exact` adds each value of a line that held several (`gapsBetween`): the span alone can be longer than any one
 * value, so a page or a note holding one of them would not be found. Never an empty or blank value.
 */
async function scrubbedValues(
  git: GitRun,
  dir: string,
  commits: string[],
  p: string,
  exact = false,
): Promise<Scrubbed> {
  const values: Scrubbed = { each: [], spans: [] };
  for (const c of commits) {
    const diff = await git.run(dir, [
      ...RAW,
      'diff',
      '--no-color',
      '--no-ext-diff',
      '-U0',
      `${c}^`,
      c,
      '--',
      p,
    ]);
    let removed: string[] = [];
    let added: string[] = [];
    const flush = () => {
      removed.forEach((r, i) => {
        const a = added[i];
        let v = r;
        if (a !== undefined && a.includes(REDACTED)) {
          let start = 0;
          while (start < r.length && start < a.length && r[start] === a[start])
            start++;
          let end = 0;
          while (
            end < r.length - start &&
            end < a.length - start &&
            r[r.length - 1 - end] === a[a.length - 1 - end]
          )
            end++;
          v = r.slice(start, r.length - end);
          // beside the span, which is always kept: the gaps may be cut wrong
          if (exact) values.each.push(...(gapsBetween(r, a) ?? []));
        }
        if (v.trim().length >= 6) values.spans.push(v.trim());
      });
      removed = [];
      added = [];
    };
    let inHunk = false;
    for (const line of diff.split('\n')) {
      if (line.startsWith('diff --git ')) inHunk = false;
      else if (line.startsWith('@@')) {
        flush();
        inHunk = true;
      } else if (!inHunk) continue;
      else if (line.startsWith('-')) removed.push(line.slice(1));
      else if (line.startsWith('+')) added.push(line.slice(1));
    }
    flush();
  }
  return values;
}

/**
 * Our text of a page or read the server's version replaced, as a note source a capture folds back in; or, `theirs`,
 * the other side's text a scrub of ours dropped, with the scrubbed values already masked by the caller.
 */
async function writeLocalNote(
  git: GitRun,
  dir: string,
  page: string,
  text: string,
  now: Date,
  whose: 'ours' | 'theirs' = 'ours',
): Promise<string> {
  const notesDir = absPath(dir, 'sources/notes');
  await fs.mkdir(notesDir, { recursive: true });
  const taken = new Set(await fs.readdir(notesDir));
  const slug = slugify(path.posix.basename(page)) || 'page';
  const name = sourceFileName(now, `${slug}-local`, taken);
  const rel = `sources/notes/${name}`;
  const title =
    whose === 'ours' ? `Local edit of ${page}` : `Dropped edit of ${page}`;
  await fs.writeFile(
    absPath(dir, rel),
    renderSource(
      {
        title,
        source_url: page,
        ingested_at: now.toISOString(),
        content_type: 'note',
        sha256: sha256(text),
        note:
          whose === 'ours'
            ? `My edit to ${page} clashed with a colleague's change to it, and theirs was kept. Fold what this edit adds into the wiki.`
            : `A colleague's change to ${page} was dropped because it still held a value that was taken out of the brain. This is their text with that value masked. Fold what it adds into the wiki.`,
      },
      text.trimEnd() + '\n',
    ),
  );
  await git.run(dir, ['add', '--', rel]);
  return rel;
}
