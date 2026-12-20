/**
 * Saves the project and repository pages a person accepted in the Project view: Shellie's own code writes them (no
 * agent), in one commit as the person.
 */
import { z } from 'zod';
import { errorMessage } from '../../../shared/errors';
import {
  PageNotWritten,
  PROJECT_PAGE,
  readProjectPage,
  readRepositoryPage,
  RELATIONS,
  repositoryPageName,
  writeProjectPage,
  writeRepositoryPage,
  type ProjectFacts,
  type RepositoryFacts,
  type RepositoryRole,
} from '../../../shared/projectPages';
import type { ProjectSave } from '../../../shared/projectView';
import { checkAddress, remoteIdentity } from '../../../shared/remoteIdentity';
import type { GitClient } from '../../services/GitClient';
import { PROJECT_PAGES_MESSAGE } from '../brainCommits';
import { withBrainGit } from '../gitMutex';
import { rebuildIndex } from '../indexPage';
import { commitPaths, putBytes, readOrNull } from '../ontology/hooks';
import { splitFrontmatter } from '../pages';
import { absPath } from '../paths';
import { pageIdentities, readShelliePages } from './propose';

type Git = Pick<GitClient, 'run'>;

const text = z.string();
const list = z.array(z.string());
const ProjectFactsSchema = z.object({
  name: text,
  tracker: z.union([
    z.object({
      kind: z.literal('azure-devops'),
      organization: text,
      project: text,
    }),
    z.object({
      kind: z.literal('github'),
      owner: text,
      board: z.number().nullable(),
    }),
  ]),
  signIns: list,
  bots: list,
});
const RepositoryFactsSchema = z.object({
  address: text,
  role: z.enum(['work', 'reference', 'sample']).nullable(),
  defaultBranch: text,
  needs: z.array(z.object({ tool: text, range: text })),
  callsRepository: list,
  dependsOnRepository: list,
  usesRepositoryAsReference: list,
  showsHowToUseRepository: list,
});
const SaveSchema = z.object({
  project: z
    .object({
      facts: ProjectFactsSchema,
      base: ProjectFactsSchema.nullable(),
    })
    .optional(),
  repositories: z.array(
    z.object({
      name: text,
      path: text,
      summary: text,
      facts: RepositoryFactsSchema,
      base: RepositoryFactsSchema.nullable(),
    }),
  ),
});

/** What a save did, for its caller: the pages it changed, which of them are new, and the roles saved. */
export type SaveResult = {
  saved: string[];
  /** Pages that did not exist before. */
  created: number;
  /** Pages that existed and changed. */
  changed: number;
  roles: Record<RepositoryRole, number>;
};

/** The page's body below its front matter, in LF, or '' when it has none to keep. */
function bodyOf(page: string): string {
  const lf = page.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  const m = /^---\n[\s\S]*?\n---(?:\n|$)/.exec(lf);
  return m ? lf.slice(m[0].length).replace(/^\n+/, '') : '';
}

const summaryOf = (page: string): string | null => {
  const v = splitFrontmatter(page).data?.summary;
  return typeof v === 'string' ? v : null;
};

/** A writer's refusal as a sentence that names the page. */
function built(rel: string, write: () => string): string {
  try {
    return write();
  } catch (e) {
    if (e instanceof PageNotWritten)
      throw new Error(`${rel} was not saved. ${e.message}`);
    throw e;
  }
}

/** A value in a form that compares lists as sets and objects whatever their key order. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return JSON.stringify(v.map(canonical).sort());
  if (v && typeof v === 'object')
    return JSON.stringify(
      Object.keys(v)
        .sort()
        .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
    );
  return JSON.stringify(v ?? null);
}
const sameValue = (a: unknown, b: unknown) => canonical(a) === canonical(b);

/**
 * The facts to write: per field, the person's value where only they changed it since the view (`base`), the page's
 * value now where only a colleague did. A field both changed to different values refuses the save. `now` null: there
 * is no page to keep anything of (none, or one whose facts cannot be read).
 */
function mergeFacts<F extends object>(
  label: string,
  base: F | null,
  now: F | null,
  next: F,
): F {
  if (now === null) return next;
  const out = { ...next };
  for (const key of Object.keys(next) as (keyof F & string)[]) {
    const b = base?.[key];
    if (sameValue(now[key], b)) continue;
    if (sameValue(next[key], b)) {
      out[key] = now[key];
      continue;
    }
    if (!sameValue(next[key], now[key]))
      throw new Error(
        `${label}'s ${key} changed while you were editing. Open it again.`,
      );
  }
  return out;
}

const yyyymmdd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Writes the project page (when given) and each repository's page, then commits exactly those pages and index.md in
 * one commit (`Brain: project pages`). Each page is read as it is now and only Shellie's keys are written, so a
 * colleague's text and fields that arrived since the view was made stay; a page that appeared meanwhile is changed
 * the same way. A repository's page path comes from its address and the pages the brain has, so it is the same on
 * every computer. Every page is built before any is written; refused with one sentence, nothing written, for: a role
 * not chosen, an address that is not one or carries credentials, one repository given twice, a relation to a page
 * that neither exists nor is in this save, and a page with a change that is not committed.
 */
export function saveProjectPages(
  dir: string,
  git: Git,
  brainName: string,
  input: unknown,
  now: Date,
): Promise<SaveResult> {
  const parsed = SaveSchema.safeParse(input);
  if (!parsed.success)
    return Promise.reject(new Error('The pages to save could not be read.'));
  const save: ProjectSave = parsed.data;
  return withBrainGit(dir, async () => {
    const today = yyyymmdd(now);
    const pages = await readShelliePages(dir);
    const taken = pageIdentities(pages.repositories);

    // Each repository's address and identity, before anything is named or built.
    const items = save.repositories.map((r) => {
      const label = r.name.trim() || r.facts.address;
      if (r.facts.role === null)
        throw new Error(
          `Choose a role for ${label}: work, reference or sample.`,
        );
      const check = checkAddress(r.facts.address);
      if (!check.ok)
        throw new Error(`The address of ${label} ${check.problem}.`);
      const identity = remoteIdentity(check.clean);
      if (identity === null)
        throw new Error(`The address of ${label} is not a git remote address.`);
      return {
        ...r,
        label,
        facts: { ...r.facts, address: check.clean },
        identity,
      };
    });
    const seen = new Set<string>();
    for (const i of items) {
      if (seen.has(i.identity))
        throw new Error(`${i.label} is in the save twice.`);
      seen.add(i.identity);
    }

    // Paths in the order of identities, so the names do not depend on the order the person saved in.
    const named = [...items]
      .sort((a, b) =>
        a.identity < b.identity ? -1 : a.identity > b.identity ? 1 : 0,
      )
      .map((i) => {
        const rel = repositoryPageName(i.identity, taken);
        taken.set(rel, i.identity);
        return { ...i, rel };
      });
    // A relation names a page by its path: one that now goes elsewhere would point at another repository.
    for (const i of named)
      if (i.rel !== i.path)
        throw new Error(
          `${i.label} would now be saved as ${i.rel}, not ${i.path}: the brain or its address changed while you were editing. Open it again.`,
        );

    const targets = new Set([
      ...pages.repositories.keys(),
      ...named.map((i) => i.rel),
    ]);
    for (const i of named)
      for (const key of RELATIONS)
        for (const target of i.facts[key])
          if (!targets.has(target))
            throw new Error(
              `${i.label} names ${target} in ${key}, but the brain has no such page and it is not in this save.`,
            );

    const paths = [
      ...(save.project ? [PROJECT_PAGE] : []),
      ...named.map((i) => i.rel),
    ];
    if (paths.length === 0) throw new Error('There is nothing to save.');
    // A person's change not committed yet would be committed as the save.
    const edited = await git.run(dir, [
      '--literal-pathspecs',
      'status',
      '--porcelain',
      '--',
      ...paths,
    ]);
    if (edited.trim())
      throw new Error(
        'A project or repository page has a change that is not committed; keep or undo it first.',
      );

    // Every page built before any is written.
    const out: { rel: string; text: string; was: string | null }[] = [];
    if (save.project) {
      const was = pages.project;
      if (was === null && save.project.base !== null)
        throw new Error(
          "The project's page was removed while you were editing. Open it again.",
        );
      const read = was === null ? null : readProjectPage(was);
      const facts: ProjectFacts = mergeFacts(
        'The project',
        save.project.base,
        read?.ok ? read.facts : null,
        save.project.facts,
      );
      out.push({
        rel: PROJECT_PAGE,
        was,
        text: built(PROJECT_PAGE, () =>
          writeProjectPage(facts, {
            summary:
              (was !== null ? summaryOf(was) : null) ??
              `The ${facts.name} project: its tracker, sign-ins, bots and repositories.`,
            body: was !== null ? bodyOf(was) : `# ${facts.name}\n`,
            today,
            ...(was !== null && { existing: was }),
          }),
        ),
      });
    }
    for (const i of named) {
      const was = pages.repositories.get(i.rel) ?? null;
      const title = i.name.trim() || i.rel;
      if (was === null && i.base !== null)
        throw new Error(
          `${i.label}'s page was removed while you were editing. Open it again.`,
        );
      const read = was === null ? null : readRepositoryPage(was);
      const facts: RepositoryFacts = mergeFacts(
        i.label,
        i.base,
        read?.ok ? read.facts : null,
        i.facts,
      );
      out.push({
        rel: i.rel,
        was,
        text: built(i.rel, () =>
          writeRepositoryPage(title, facts, {
            summary: i.summary.trim() || `The ${title} repository.`,
            body: was !== null ? bodyOf(was) : `# ${title}\n`,
            today,
            ...(was !== null && { existing: was }),
          }),
        ),
      });
    }

    const changed = out.filter((p) => p.text !== p.was);
    const roles: SaveResult['roles'] = { work: 0, reference: 0, sample: 0 };
    for (const i of named) if (i.facts.role) roles[i.facts.role]++;
    const result: SaveResult = {
      saved: changed.map((p) => p.rel),
      created: changed.filter((p) => p.was === null).length,
      changed: changed.filter((p) => p.was !== null).length,
      roles,
    };
    if (!changed.length) return result;

    const indexFile = absPath(dir, 'index.md');
    const indexWas = await readOrNull(indexFile);
    // An index.md with a change not committed is left alone: the save would commit that change as its own.
    const indexClean = !(
      await git.run(dir, ['status', '--porcelain', '--', 'index.md'])
    ).trim();
    /** Every step tried, whatever one of them throws: the save's own failure is what the person is told. */
    const putBack = async () => {
      const steps = [
        ...changed.map(
          (p) => () =>
            putBytes(
              absPath(dir, p.rel),
              p.was === null ? null : Buffer.from(p.was, 'utf8'),
            ),
        ),
        ...(indexClean ? [() => putBytes(indexFile, indexWas)] : []),
        () =>
          git.run(dir, [
            '--literal-pathspecs',
            'reset',
            '-q',
            '--',
            ...(indexClean ? ['index.md'] : []),
            ...changed.map((p) => p.rel),
          ]),
      ];
      for (const step of steps)
        await step().catch((e: unknown) =>
          console.error('[brain] project save not put back', errorMessage(e)),
        );
    };
    try {
      for (const p of changed)
        await putBytes(absPath(dir, p.rel), Buffer.from(p.text, 'utf8'));
      const index =
        indexClean && (await rebuildIndex(dir, brainName)) ? ['index.md'] : [];
      // Committed at once and alone: a job's guard would set aside Shellie's pages left uncommitted.
      await commitPaths(
        git,
        dir,
        [...changed.map((p) => p.rel), ...index],
        PROJECT_PAGES_MESSAGE,
      );
    } catch (e) {
      await putBack();
      throw e;
    }
    return result;
  });
}
