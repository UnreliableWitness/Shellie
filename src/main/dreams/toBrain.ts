/**
 * Add to the brain (spec section 5): the kept brain proposals of a dream go onto the brain's HEAD in one
 * `Brain: dream:` commit, with the dream note, the raised conflicts, the index and one log line.
 *
 * Messages are fixed phrases (`TO_BRAIN`), or name a proposal by its title (`changesLinkRefusal`): never git's own errors,
 * a path or any brain or session text.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  PAGE_NAME_REFUSAL,
  SHELLIE_PAGES_REFUSAL,
  WAYS_REFUSAL,
  type BrainFinding,
} from '../../shared/brain';
import {
  keptOn,
  type DreamProposal,
  type DreamResult,
} from '../../shared/dreams';
import { oneLine } from '../../shared/text';
import { dayKey } from '../../shared/time';
import { isFolderHome } from '../../shared/brainShare';
import { commitJobOutput } from '../brain/jobOutput';
import type { BrainStore } from '../brain/BrainStore';
import { DREAM_PREFIX, OUTSIDE_EDIT_MESSAGE } from '../brain/brainCommits';
import { raised, updateConflicts } from '../brain/conflicts';
import { writeLogLine } from '../brain/context';
import { withBrainGit } from '../brain/gitMutex';
import { rebuildIndex } from '../brain/indexPage';
import { parsePage } from '../brain/pages';
import { absPath, relUnder } from '../brain/paths';
import {
  isInstructionFile,
  isShellieTarget,
  isWayTarget,
} from '../brain/projectGuard';
import { findSecrets } from '../secrets/findSecrets';
import {
  parseSourceFrontmatter,
  renderSource,
  sha256,
} from '../brain/sourceFile';
import { logFailed } from '../telemetry/logFailed';
import { withBrainLock, writeState } from '../brain/state';
import { pathExists } from '../fsRetry';
import { configFlags, type GitClient } from '../services/GitClient';
import {
  authorConfig,
  brainGitConfig,
  changesLink,
  changesLinkRefusal,
  commitSubject,
  unattendedConfig,
} from './dreamGit';
import { conflictText } from './report';

export const TO_BRAIN = {
  busy: 'The brain is busy; try again in a moment',
  gone: 'The brain is not there any more',
  secret: 'The dream note holds a secret',
  failed: 'The dream could not be added to the brain',
  /** A page proposal that would change one of Shellie's project or repository pages: nothing is added. */
  shelliePages: SHELLIE_PAGES_REFUSAL,
  /** A page proposal that would change or add the page of a way of working: nothing is added. */
  ways: WAYS_REFUSAL,
  /** A page proposal with the name of a file that tells an agent what to do: nothing is added. */
  pageName: PAGE_NAME_REFUSAL,
  /** The line a skipped proposal shows. */
  changed: 'The page changed since; ask for a change or drop it',
} as const;

/** A refusal of Add to the brain; its message is one of `TO_BRAIN`. */
export class ToBrainRefused extends Error {}

const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** What Shellie always writes for a dream's add, beside the note and the pages. */
const SHELLIE_FILES = ['index.md', 'log.md', 'brain/state.json'];
const CONFLICTS_FILE = 'brain/conflicts.json';

type ToBrainDeps = {
  git: Pick<GitClient, 'run'>;
  brains: Pick<BrainStore, 'get'>;
  now: () => number;
  /** After the dream's commit: what follows a finished job (the book pass for new pages, a shared brain's send). */
  afterCommit: (brainId: string) => void;
};

/**
 * The body of the dream note: per proposal its title, the developer's quotes and the merged commits it rests on (short
 * hash, subject, task). Nothing else: no reason, no agent's words, no diff.
 */
function noteBody(proposals: DreamProposal[]): string {
  const out: string[] = [];
  for (const p of proposals) {
    out.push(`## ${oneLine(p.title)}`, '');
    for (const e of p.evidence)
      if (e.who === 'you' && e.quote.trim())
        out.push(
          ...e.quote
            .trim()
            .split(/\r?\n/)
            .map((l) => `> ${l}`.trimEnd()),
          // A paragraph of its own: on the next line only, Markdown joins it to the quote.
          '>',
          `> — you, in ${oneLine(e.label)}`,
          '',
        );
    const commits = p.evidence.flatMap((e) =>
      e.commit ? [{ ...e.commit, label: e.label }] : [],
    );
    for (const c of commits)
      out.push(
        `- ${c.sha.slice(0, 7)} ${oneLine(c.subject)} (${oneLine(c.label)})`,
      );
    if (commits.length) out.push('');
  }
  return `${out.join('\n').replace(/\n+$/, '')}\n`;
}

/**
 * Claim b's source as the owner reads it in Settle: the task's label for a task id (or for a commit of its evidence),
 * "a merged change" for another commit; anything else (a page, a source) as it is.
 */
function claimSource(source: string | null, r: DreamResult): string | null {
  if (source === null) return null;
  const s = source.trim();
  const evidence = r.proposals.flatMap((p) => p.evidence);
  const task = evidence.find((e) => e.taskId === s);
  if (task) return task.label;
  if (!/^[0-9a-f]{7,40}$/i.test(s)) return source;
  const sha = s.toLowerCase();
  return (
    evidence.find((e) => e.commit?.sha.startsWith(sha))?.label ??
    'a merged change'
  );
}

/** Whether the page (`wiki/...`) cites a source of type `sow` in its `sources`. Any doubt is false. */
async function citesSow(brainDir: string, page: string): Promise<boolean> {
  const rel = relUnder(page, 'wiki');
  if (!rel) return false;
  try {
    const p = parsePage(rel, await fs.readFile(absPath(brainDir, rel), 'utf8'));
    for (const s of p.sources ?? []) {
      const src = relUnder(s, 'sources');
      if (!src) continue;
      const text = await fs
        .readFile(absPath(brainDir, src), 'utf8')
        .catch(() => '');
      if (parseSourceFrontmatter(text)?.content_type === 'sow') return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Adds the result's kept brain proposals that are not added yet. Under the brain's lock: what is dirty in the wiki is
 * committed first as an outside edit; then each page proposal's change is applied to the index and files in order (HEAD
 * does not move), one that does not apply (the page changed since) skipped; then those changes, the dream note (all
 * added proposals), its `captured` mark, the kept conflicts, the index and one log line go in as one
 * `Brain: dream: <repo> <id>` commit. Any other failure leaves the brain as it was, with nothing of the add in it.
 */
export async function addToBrain(
  d: ToBrainDeps,
  r: DreamResult,
  repoName: string,
): Promise<{ added: string[]; skipped: string[] }> {
  const part = r.brain;
  if (!part) throw new ToBrainRefused(TO_BRAIN.failed);
  const brain = d.brains.get(part.brainId);
  if (!brain || brain.archived || !(await pathExists(brain.path)))
    throw new ToBrainRefused(TO_BRAIN.gone);
  const dir = brain.path;
  const note = relUnder(part.note, 'sources');
  if (!note || note.slice('sources/'.length).includes('/'))
    throw new ToBrainRefused(TO_BRAIN.failed);
  const kept = keptOn(r, 'brain');
  const waiting = kept.filter((p) => p.skipped !== false);
  const pages = waiting.filter((p) => p.kind !== 'conflict');
  const conflicts = waiting.filter((p) => p.kind === 'conflict' && p.conflict);
  if (pages.some((p) => !FULL_SHA.test(p.commit)))
    throw new ToBrainRefused(TO_BRAIN.failed);
  // On everything the note could hold: a skip only leaves text out.
  // And on what a conflict writes into the brain's conflicts.
  if (
    findSecrets(noteBody(kept)).length > 0 ||
    conflicts.some((p) => findSecrets(conflictText(p.conflict!)).length > 0)
  )
    throw new ToBrainRefused(TO_BRAIN.secret);
  const at = new Date(d.now());
  let committed = false;

  const out = await withBrainLock(
    dir,
    async () => {
      try {
        await commitJobOutput(d.git, dir, OUTSIDE_EDIT_MESSAGE, brain.name, {
          onlyForPages: isFolderHome(brain.sharing),
        });
      } catch (e) {
        logFailed('[dreams] the brain’s own edits could not be committed', e);
        throw new ToBrainRefused(TO_BRAIN.failed);
      }
      return withBrainGit(dir, async () => {
        let g: (args: string[]) => Promise<string>;
        let head: string;
        try {
          const hooks = path.join(path.dirname(part.worktreePath), 'hooks');
          await fs.mkdir(hooks, { recursive: true });
          const base = unattendedConfig(hooks);
          const c = configFlags(
            brainGitConfig([
              ...base,
              ...(await authorConfig(d.git, dir, base)),
            ]),
          );
          g = (args) => d.git.run(dir, [...c, ...args]);
          head = (await g(['rev-parse', 'HEAD'])).trim();
        } catch (e) {
          logFailed('[dreams] the brain could not be read', e);
          throw new ToBrainRefused(TO_BRAIN.failed);
        }
        // A proposal that reaches one of Shellie's own pages (by path, or by the page's type in the brain or in the
        // proposal) or a way of working refuses the whole add, before anything is written: a person drops it, then adds the rest.
        // A link, or a page the brain has as one by now.
        const link = await changesLink(g, pages, ['HEAD']).catch(
          (e: unknown) => {
            logFailed('[dreams] the proposals could not be read', e);
            throw new ToBrainRefused(TO_BRAIN.failed);
          },
        );
        if (link) throw changesLinkRefusal(link);
        const refused = await refusedPage(g, pages);
        if (refused) throw new ToBrainRefused(TO_BRAIN[refused]);
        const touched = new Set([
          note,
          ...SHELLIE_FILES,
          CONFLICTS_FILE,
          ...pages.flatMap((p) => p.files),
        ]);
        const patch = path.join(
          path.dirname(part.worktreePath),
          'brain-add.patch',
        );
        try {
          const picked: DreamProposal[] = [];
          const skipped: DreamProposal[] = [];
          // Each proposal's change goes into the index and the files, never onto HEAD before the one commit below:
          // a shared brain's send reads HEAD without the lock. No three-way apply, so a clash leaves no markers.
          for (const p of pages) {
            for (const f of (
              await g(['diff', '--name-only', '-z', `${p.commit}^`, p.commit])
            )
              .split('\0')
              .filter(Boolean))
              touched.add(f);
            await fs.writeFile(
              patch,
              await g([
                'diff',
                '--binary',
                '--no-color',
                '--no-ext-diff',
                '--no-textconv',
                `${p.commit}^`,
                p.commit,
              ]),
            );
            const applies = (reverse: boolean) =>
              g([
                'apply',
                '--check',
                '--index',
                ...(reverse ? ['--reverse'] : []),
                patch,
              ]).then(
                () => true,
                () => false,
              );
            if (await applies(false)) {
              await g(['apply', '--index', patch]);
              picked.push(p);
            } else if (await applies(true))
              // The brain has this change already (an earlier add whose record was not saved): added.
              picked.push(p);
            else skipped.push(p);
          }
          const result = {
            added: [...picked, ...conflicts].map((p) => p.id),
            skipped: skipped.map((p) => p.id),
          };
          if (result.added.length === 0) return result;

          const now = new Set(result.added);
          const inNote = kept.filter(
            (p) => p.skipped === false || now.has(p.id),
          );
          const body = noteBody(inNote);
          await fs.mkdir(path.dirname(absPath(dir, note)), { recursive: true });
          await fs.writeFile(
            absPath(dir, note),
            renderSource(
              {
                title: `Dream of ${oneLine(repoName)}, ${dayKey(at)}`,
                source_url: `shellie:dream/${r.repoId}/${r.id}`,
                ingested_at: at.toISOString(),
                content_type: 'dream',
                sha256: sha256(body),
              },
              body,
            ),
          );
          await writeState(dir, (s) => ({
            ...s,
            captured: {
              ...s.captured,
              [note]: { at: at.toISOString(), sessionId: null },
            },
          }));
          if (conflicts.length > 0) {
            const findings: BrainFinding[] = [];
            for (const p of conflicts) {
              const c = p.conflict!;
              findings.push({
                kind: (await citesSow(dir, c.claims.a.page))
                  ? 'scope-change'
                  : 'contradiction',
                page: c.claims.a.page,
                detail: c.question,
                at: at.toISOString(),
                conflict: {
                  id: `dream-${r.repoId}-${r.id}-${p.id}`,
                  question: c.question,
                  claims: {
                    ...c.claims,
                    b: {
                      ...c.claims.b,
                      source: claimSource(c.claims.b.source, r),
                    },
                  },
                  suggestion: c.suggestion,
                  reopens: null,
                },
              });
            }
            await updateConflicts(dir, raised(findings, at.toISOString()));
          }
          await rebuildIndex(dir, brain.name);
          await writeLogLine(
            dir,
            `## [${dayKey(at)}] dream | ${picked.length} pages from a dream of ${oneLine(repoName)}`,
          );
          await g([
            'add',
            '-A',
            '--',
            note,
            ...SHELLIE_FILES,
            ...(conflicts.length > 0 ? [CONFLICTS_FILE] : []),
          ]);
          await g([
            'commit',
            '-q',
            '-m',
            commitSubject(`${oneLine(repoName)} ${r.id}`, DREAM_PREFIX),
          ]);
          committed = true;
          return result;
        } catch (e) {
          logFailed('[dreams] the dream could not be added to the brain', e);
          await putBack(g, dir, head, [...touched]);
          throw new ToBrainRefused(TO_BRAIN.failed);
        } finally {
          await fs.rm(patch, { force: true }).catch(() => undefined);
        }
      });
    },
    { busy: () => null },
  );
  if (out === null) throw new ToBrainRefused(TO_BRAIN.busy);
  if (committed)
    try {
      d.afterCommit(part.brainId);
    } catch (e) {
      logFailed('[dreams] after the brain commit', e);
    }
  return out;
}

/** Which page no dream may change a page proposal touches, if any; a git failure refuses the add. */
async function refusedPage(
  g: (args: string[]) => Promise<string>,
  pages: DreamProposal[],
): Promise<'shelliePages' | 'ways' | 'pageName' | null> {
  const textAt = (rev: string, f: string) =>
    g(['show', `${rev}:${f}`]).catch(() => null);
  try {
    for (const p of pages)
      for (const f of (
        await g(['diff', '--name-only', '-z', `${p.commit}^`, p.commit])
      )
        .split('\0')
        .filter((x) => x.startsWith('wiki/'))) {
        const texts = [await textAt('HEAD', f), await textAt(p.commit, f)];
        if (isShellieTarget(f, ...texts)) return 'shelliePages';
        if (isWayTarget(f, ...texts)) return 'ways';
        if (isInstructionFile(f)) return 'pageName';
      }
  } catch (e) {
    logFailed('[dreams] the proposals could not be read', e);
    throw new ToBrainRefused(TO_BRAIN.failed);
  }
  return null;
}

/**
 * The brain back as it was after a failed add (HEAD never moved): each path the add wrote or staged as `head` has it,
 * in the index and in the folder (gone when `head` has none). Other changes in the folder are left alone. Best effort.
 */
async function putBack(
  g: (args: string[]) => Promise<string>,
  dir: string,
  head: string,
  touched: string[],
): Promise<void> {
  const step = (p: Promise<unknown>) =>
    p.catch((e: unknown) =>
      logFailed('[dreams] the brain could not be put back', e),
    );
  await step(g(['reset', '-q', head, '--', ...touched]));
  const tracked = new Set(
    (
      await g(['ls-tree', '-r', '--name-only', head, '--', ...touched]).catch(
        () => '',
      )
    )
      .split('\n')
      .filter(Boolean),
  );
  for (const f of touched)
    await step(
      tracked.has(f)
        ? g(['checkout', head, '--', f])
        : fs.rm(absPath(dir, f), { force: true }),
    );
}
