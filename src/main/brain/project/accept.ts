/**
 * Saves the project and repository pages a person accepted in the Project view: Shellie's own code writes them (no
 * agent), in one commit as the person.
 */
import { z } from 'zod';
import { errorMessage } from '../../../shared/errors';
import { dayKey } from '../../../shared/time';
import {
  fieldWords,
  PageNotWritten,
  PROJECT_PAGE,
  readProjectPage,
  readRepositoryPage,
  RELATIONS,
  repositoryDisplayName,
  SETTINGS_KEYS,
  split,
  writeProjectPage,
  writeRepositoryPage,
  type PageSettings,
  type ProjectFacts,
  type RepositoryFacts,
  type RepositoryRole,
} from '../../../shared/projectPages';
import type { ProjectSave } from '../../../shared/projectView';
import { checkAddress } from '../../../shared/remoteIdentity';
import type { GitClient } from '../../services/GitClient';
import { RELATIONS_FILE } from '../../../shared/projectRelations';
import {
  PROJECT_PAGES_MESSAGE,
  RELATIONS_DISMISSED_MESSAGE,
} from '../brainCommits';
import { withBrainGit } from '../gitMutex';
import { rebuildIndex } from '../indexPage';
import { commitPaths, putBytes, readOrNull } from '../ontology/hooks';
import { splitFrontmatter } from '../pages';
import { absPath } from '../paths';
import {
  pageIdentities,
  readShelliePages,
  repositoryPagePath,
  TWO_PAGES,
} from './pages';
import { takeOutUsed } from './suggestions';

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
/** The `.shellie.yml` settings as a repository page holds them (`PageSettings`), as a save sends them. */
export const PageSettingsSchema = z.object({
  baseBranch: text.optional(),
  branchName: text.optional(),
  copyFiles: list.optional(),
  copyAgentConfig: z.boolean().optional(),
  setupCommands: list.optional(),
  runCommands: z.record(text, text).optional(),
  agentPackages: z.union([z.literal(false), list]).optional(),
  reviewCollapse: list.optional(),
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
  settings: PageSettingsSchema.nullable().default(null),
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
      label: text.optional(),
      path: text,
      summary: text,
      summaryBase: text.nullable(),
      facts: RepositoryFactsSchema,
      base: RepositoryFactsSchema.nullable(),
    }),
  ),
  suggestions: z
    .object({ at: z.string(), used: z.array(z.string()) })
    .optional(),
});

/** What a save did, for its caller: the pages it changed, which of them are new, and the roles saved. */
export type SaveResult = {
  saved: string[];
  /** One sentence for the person when the save left something undone (the index not brought up to date); else null. */
  note: string | null;
  /** Pages that did not exist before. */
  created: number;
  /** Pages that existed and changed. */
  changed: number;
  roles: Record<RepositoryRole, number>;
};

/** The page's body below its front matter, in LF, or '' when it has none to keep. */
const bodyOf = (page: string): string => split(page)?.body ?? '';

const summaryOf = (page: string): string | null => {
  const v = splitFrontmatter(page).data?.summary;
  return typeof v === 'string' ? v : null;
};

/** What a refusal about a colleague's change tells the person to do: the button the Project screen's forms offer. */
const LOAD_AGAIN = ' Choose Load their version, keep my changes.';

/** What the page's index says when it was not brought up to date. */
export const INDEX_NOT_UPDATED =
  "The brain's index has a change that is not committed, so it does not list these pages yet.";

/**
 * A field as the Project screen words it in a refusal (the screen says "part" and plain relations; the page's keys do
 * not change). `fieldWords` stays for the Health view, which shows the page's own words.
 */
const SCREEN_WORDS: Readonly<Record<string, string>> = {
  callsRepository: '"gets its data from"',
  dependsOnRepository: '"cannot work without"',
  usesRepositoryAsReference: '"looks things up in"',
  showsHowToUseRepository: '"is an example of how to use"',
  role: 'what we do with it',
  needs: 'what must be installed to run it',
  signIns: 'accounts you need',
};
const screenWords = (key: string): string =>
  SCREEN_WORDS[key] ?? fieldWords(key);

/** A writer's refusal as a sentence that names the part (or the project); its problems name fields in words. */
function built(label: string, write: () => string): string {
  try {
    return write();
  } catch (e) {
    if (!(e instanceof PageNotWritten)) throw e;
    // The form's own sentences are in plain words already (FIELD_WORDS).
    throw new Error(
      `${label} was not saved: ${e.problems.map((p) => p.message).join(' ')}`,
    );
  }
}

/** A value in a form that compares lists as sets and objects whatever their key order. */
function canonical(v: unknown): string {
  if (Array.isArray(v))
    return JSON.stringify([...new Set(v.map(canonical))].sort());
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
 * A list of names both sides changed, as a set: the page's list now, without what the person removed since `base`,
 * with what they added (in their order). So two people adding different names both keep theirs. Names are the same
 * by `key` (sign-ins: case ignored, as the card refuses a duplicate); the spelling that came first stays.
 */
function mergeSet(
  base: string[],
  now: string[],
  next: string[],
  key: (x: string) => string = (x) => x,
): string[] {
  const had = new Set(base.map(key));
  const keeps = new Set(next.map(key));
  const out = now.filter((x) => !had.has(key(x)) || keeps.has(key(x)));
  const seen = new Set(out.map(key));
  for (const x of next)
    if (!had.has(key(x)) && !seen.has(key(x))) {
      out.push(x);
      seen.add(key(x));
    }
  return out;
}

/** Sign-ins are the same name whatever their case; bots are ids. */
const SET_KEYS: Readonly<Record<string, (x: string) => string>> = {
  signIns: (x) => x.toLowerCase(),
};

/**
 * The facts to write: per field, the person's value where only they changed it since the view (`base`), the page's
 * value now where only a colleague did. A field both changed to different values refuses the save, except a list in
 * `sets`, merged as a set (`mergeSet`). `now` null: there is no page to keep anything of (none, or one whose facts
 * cannot be read).
 */
function mergeFacts<F extends object>(
  label: string,
  base: F | null,
  now: F | null,
  next: F,
  sets: readonly (keyof F & string)[] = [],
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
    if (sets.includes(key)) {
      out[key] = mergeSet(
        (b ?? []) as string[],
        now[key] as string[],
        next[key] as string[],
        SET_KEYS[key],
      ) as F[typeof key];
      continue;
    }
    if (!sameValue(next[key], now[key]))
      throw new Error(
        `${label}'s ${screenWords(key)} changed while you were editing.${LOAD_AGAIN}`,
      );
  }
  return out;
}

const withoutSettings = ({ settings: _s, ...rest }: RepositoryFacts) => rest;

/** A setting compared exactly: the order of commands counts, a run's name and command both count. */
export function sameExact(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(norm)
      : v && typeof v === 'object'
        ? Object.keys(v)
            .sort()
            .map((k) => [k, norm((v as Record<string, unknown>)[k])])
        : (v ?? null);
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/** One value merged three ways: the person's where only they changed it, the page's where only a colleague did. */
function merge3<T>(
  base: T,
  now: T,
  next: T,
  clash: () => never,
  same: (a: T, b: T) => boolean = sameExact,
): T {
  if (same(now, base)) return next;
  if (same(next, base)) return now;
  if (same(next, now)) return next;
  return clash();
}

/**
 * The settings to write, merged per field as `mergeFacts` merges a page's fields: the person's where only they
 * changed a field since `base`, the page's where only a colleague did, a field both changed differently refuses the
 * save. Commands compare exactly (order counts). Run commands merge per run name: two people adding or changing
 * different runs both keep theirs. `pageGone`: there is no page to keep anything of.
 */
export function mergeSettings(
  label: string,
  base: PageSettings | null,
  now: PageSettings | null,
  next: PageSettings | null,
  pageGone = false,
): PageSettings | null {
  if (pageGone) return next;
  const out: Record<string, unknown> = {};
  for (const key of SETTINGS_KEYS) {
    const clash = (): never => {
      throw new Error(
        `${label}'s ${screenWords(key)} changed while you were editing.${LOAD_AGAIN}`,
      );
    };
    const b = base?.[key];
    const n = now?.[key];
    const x = next?.[key];
    let v: unknown;
    if (key === 'runCommands' && n !== undefined && x !== undefined) {
      const bRuns = (b ?? {}) as Record<string, string>;
      const nRuns = n as Record<string, string>;
      const xRuns = x as Record<string, string>;
      const runs: Record<string, string> = {};
      // The page's order first, then the person's new runs.
      for (const name of new Set([
        ...Object.keys(nRuns),
        ...Object.keys(xRuns),
      ])) {
        const r = merge3<string | undefined>(
          bRuns[name],
          nRuns[name],
          xRuns[name],
          clash,
        );
        if (r !== undefined) runs[name] = r;
      }
      v = runs;
    } else v = merge3<unknown>(b, n, x, clash);
    if (v !== undefined) out[key] = v;
  }
  return Object.keys(out).length > 0 ? (out as PageSettings) : null;
}

/**
 * The one-line description to write, merged like a field (`fieldWords` has none for it, so it is named here): the
 * person's where only they changed it since `base`, the page's where only a colleague did; both changed to different
 * texts refuses the save. `now` null: there is no page to keep it of.
 */
function mergeSummary(
  label: string,
  base: string | null,
  now: string | null,
  next: string,
): string {
  if (now === null) return next;
  const b = base?.trim();
  const n = now.trim();
  if (n === b) return next;
  if (next === b) return n;
  if (next !== n)
    throw new Error(
      `"What ${label} is for" changed while you were editing.${LOAD_AGAIN}`,
    );
  return next;
}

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
    const today = dayKey(now);
    const pages = await readShelliePages(dir);
    const taken = pageIdentities(pages.repositories);

    // Each repository's address and identity, before anything is named or built.
    const items = save.repositories.map((r) => {
      // Before the address is known to be clean, only the name the view gave: an address may hold a secret.
      const given = r.name.trim() || 'this part';
      const check = checkAddress(r.facts.address);
      if (!check.ok)
        throw new Error(`The address of ${given} ${check.problem}.`);
      const { identity } = check;
      // The name the card shows (its capitals kept); the address's last part when the view gave none.
      const label = r.label?.trim() || repositoryDisplayName(identity);
      if (r.facts.role === null)
        throw new Error(
          `Choose what we do with ${label}: we work on it, we only look things up in it, or it is an example.`,
        );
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
        const { rel, two } = repositoryPagePath(i.identity, taken, i.path);
        if (two) throw new Error(TWO_PAGES);
        taken.set(rel, i.identity);
        return { ...i, rel };
      });
    // A relation names a page by its path: one that now goes elsewhere would point at another repository.
    for (const i of named)
      if (i.rel !== i.path)
        throw new Error(
          `${i.label}'s page is not where it was when you opened this: the brain or its address changed while you were editing.${LOAD_AGAIN}`,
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
              `${i.label}'s ${screenWords(key)} names a part the brain has no page for. Add that part first, or take that line out.`,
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
        'A page of the project or of a part has a change that is not committed; keep or undo it first.',
      );

    // Every page built before any is written. Roles as written, after a colleague's changes are kept.
    const roles: SaveResult['roles'] = { work: 0, reference: 0, sample: 0 };
    const out: { rel: string; text: string; was: string | null }[] = [];
    if (save.project) {
      const was = pages.project;
      if (was === null && save.project.base !== null)
        throw new Error(
          `The project's page was removed while you were editing.${LOAD_AGAIN}`,
        );
      const read = was === null ? null : readProjectPage(was);
      const facts: ProjectFacts = mergeFacts(
        'The project',
        save.project.base,
        read?.ok ? read.facts : null,
        save.project.facts,
        // Names each person adds or removes on their own: two people adding different bots both keep theirs.
        ['signIns', 'bots'],
      );
      out.push({
        rel: PROJECT_PAGE,
        was,
        text: built('The project', () =>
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
      const title = i.name.trim() || i.label;
      if (was === null && i.base !== null)
        throw new Error(
          `${i.label}'s page was removed while you were editing.${LOAD_AGAIN}`,
        );
      const read = was === null ? null : readRepositoryPage(was);
      const nowFacts = read?.ok ? read.facts : null;
      // The settings merge per setting (and run commands per run), not as one field.
      const facts: RepositoryFacts = {
        ...mergeFacts(
          i.label,
          i.base && withoutSettings(i.base),
          nowFacts && withoutSettings(nowFacts),
          withoutSettings(i.facts),
        ),
        settings: mergeSettings(
          i.label,
          i.base?.settings ?? null,
          nowFacts?.settings ?? null,
          i.facts.settings,
          nowFacts === null,
        ),
      };
      if (facts.role) roles[facts.role]++;
      const summary = mergeSummary(
        i.label,
        i.summaryBase,
        was === null ? null : (summaryOf(was) ?? ''),
        i.summary.trim(),
      );
      out.push({
        rel: i.rel,
        was,
        text: built(i.label, () =>
          writeRepositoryPage(title, facts, {
            summary: summary || `The ${title} repository.`,
            body: was !== null ? bodyOf(was) : `# ${title}\n`,
            today,
            ...(was !== null && { existing: was }),
          }),
        ),
      });
    }

    const changed = out.filter((p) => p.text !== p.was);
    const result: SaveResult = {
      saved: changed.map((p) => p.rel),
      note: null,
      created: changed.filter((p) => p.was === null).length,
      changed: changed.filter((p) => p.was !== null).length,
      roles,
    };
    // The suggestions the saved cards carried are used: taken out of their file with the save, or alone.
    const suggestionsFile = absPath(dir, RELATIONS_FILE);
    const used = save.suggestions
      ? await takeOutUsed(git, dir, save.suggestions.at, save.suggestions.used)
      : { changed: false, was: null };
    const putSuggestionsBack = () =>
      used.changed ? putBytes(suggestionsFile, used.was) : Promise.resolve();
    if (!changed.length) {
      if (used.changed)
        try {
          await commitPaths(
            git,
            dir,
            [RELATIONS_FILE],
            RELATIONS_DISMISSED_MESSAGE,
          );
        } catch (e) {
          await putSuggestionsBack();
          throw e;
        }
      return result;
    }

    const indexFile = absPath(dir, 'index.md');
    const indexWas = await readOrNull(indexFile);
    // An index.md with a change not committed is left alone: the save would commit that change as its own.
    const indexClean = !(
      await git.run(dir, ['status', '--porcelain', '--', 'index.md'])
    ).trim();
    /** Every step tried, whatever one of them throws: the save's own failure is what the person is told. */
    const putBack = async () => {
      const steps = [
        putSuggestionsBack,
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
            ...(used.changed ? [RELATIONS_FILE] : []),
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
      if (!indexClean) result.note = INDEX_NOT_UPDATED;
      // Committed at once and alone: a job's guard would set aside Shellie's pages left uncommitted.
      await commitPaths(
        git,
        dir,
        [
          ...changed.map((p) => p.rel),
          ...index,
          ...(used.changed ? [RELATIONS_FILE] : []),
        ],
        PROJECT_PAGES_MESSAGE,
      );
    } catch (e) {
      await putBack();
      throw e;
    }
    return result;
  });
}
