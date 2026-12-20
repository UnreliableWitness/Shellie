/**
 * The fixed form of a brain's project page (`wiki/project.md`) and its repository pages (`wiki/repo-<name>.md`):
 * read with Shellie's own schema into facts or plain problems, and written back keeping what this module does not
 * own. Pure: no I/O.
 */

import { Document, isMap, parse, parseDocument } from 'yaml';
import { z } from 'zod';
import { BOT_ID } from './bots';
import { remoteIdentity } from './remoteIdentity';

/** A tool and the versions of it a repository needs: a declaration, never a command. */
export type Need = { tool: string; range: string };

export type ProjectFacts = {
  name: string;
  tracker:
    | { kind: 'azure-devops'; organization: string; project: string }
    | { kind: 'github'; owner: string; board: number | null };
  /** The sign-ins a computer needs, by name. Never a token. */
  signIns: string[];
  /** The ids of the brain's bots the project expects to run. */
  bots: string[];
};

export type RepositoryRole = 'work' | 'reference' | 'sample';

export type RepositoryFacts = {
  /** As a person would clone it, no credentials. */
  address: string;
  /** Null only in a proposal: such facts are never written. */
  role: RepositoryRole | null;
  defaultBranch: string;
  needs: Need[];
  /** Relations to other repositories, as `wiki/repo-<name>.md` paths. */
  calls: string[];
  dependsOn: string[];
  usesAsReference: string[];
  showsHowToUse: string[];
};

/** What is wrong with a page's form: the field (`tracker.owner`, `needs.2.range`) and a plain sentence naming it. */
export type FormProblem = { field: string; message: string };

export type PageRead<F> =
  | { ok: true; facts: F; body: string }
  | { ok: false; problems: FormProblem[] };

export type WriteOptions = {
  summary: string;
  /** The text below the front matter (a page read gives it back as `body`). */
  body: string;
  /** `yyyy-mm-dd`, written as `last_updated` when anything changed. */
  today: string;
  /** The page as it is now, when there is one: every key and comment this module does not own is kept. */
  existing?: string;
};

export const PROJECT_TYPE = 'project';
export const REPOSITORY_TYPE = 'repository';
export const RELATIONS = [
  'calls',
  'dependsOn',
  'usesAsReference',
  'showsHowToUse',
] as const;

// --- What a secret looks like ---------------------------------------------------------------------------------

const TOKEN_PREFIX = /^(gh[pousr]_|github_pat_|glpat-|xox[abprs]-|sk-)/i;

/** A word that reads like a token rather than a name: a known prefix, or a long run with no spaces. */
const looksLikeToken = (s: string): boolean =>
  TOKEN_PREFIX.test(s) || /^[A-Za-z0-9_\-+/=.~%]{32,}$/.test(s);

/** Whether an address carries a password, a token as user name, or a secret in its query. */
function hasCredentials(address: string): boolean {
  const user =
    /^[a-z][a-z0-9+.-]*:\/\/([^/@]*)@/i.exec(address)?.[1] ??
    /^([^@/\s:]+)@[^/:\s]+:/.exec(address)?.[1] ??
    null;
  if (user !== null && (user.includes(':') || looksLikeToken(user)))
    return true;
  return /[?&#](access_token|token|private_token|password|pwd|key|sig|secret)=/i.test(
    address,
  );
}

// --- The schemas ----------------------------------------------------------------------------------------------

const missingOr = (wrong: string) => (iss: { input: unknown }) =>
  iss.input === undefined || iss.input === null ? 'is missing' : wrong;

const text = () =>
  z
    .string({ error: missingOr('must be text') })
    .trim()
    .min(1, 'is empty');

/** A list that may be left out (or left empty in YAML, which reads as null). */
const list = <T extends z.ZodType>(item: T) =>
  z
    .array(item, { error: 'must be a list' })
    .nullish()
    .transform((v) => v ?? []);

const REPO_PAGE = /^wiki\/repo-[a-z0-9][a-z0-9-]*\.md$/;
const relation = list(
  z
    .string({ error: 'must be text' })
    .regex(REPO_PAGE, 'must be a repository page like wiki/repo-name.md'),
);

const ProjectSchema = z.looseObject({
  type: z.literal(PROJECT_TYPE, { error: `must be ${PROJECT_TYPE}` }),
  name: text(),
  tracker: z.looseObject(
    {
      kind: z.enum(['azure-devops', 'github'], {
        error: missingOr('must be azure-devops or github'),
      }),
    },
    { error: missingOr('must be a mapping with kind and its address') },
  ),
  signIns: list(
    text().refine((s) => !looksLikeToken(s), {
      message: "looks like a token; write the sign-in's name only",
    }),
  ),
  bots: list(
    z
      .string({ error: 'must be text' })
      .regex(BOT_ID, 'must be a bot id like scope-guard'),
  ),
});

const AzureTracker = z.object({
  kind: z.literal('azure-devops'),
  organization: text(),
  project: text(),
});
const GithubTracker = z.object({
  kind: z.literal('github'),
  owner: text(),
  board: z
    .number({ error: 'must be a board number' })
    .int('must be a whole number')
    .positive('must be a positive number')
    .nullish()
    .transform((v) => v ?? null),
});

const TOOL = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const RANGE = /^[A-Za-z0-9.*^~<>=|\s-]+$/;
const BRANCH = /^(?!-)(?!.*\.\.)(?!.*\/\/)[^\s~^:?*[\\]+(?<![./])$/;

const RepositorySchema = z.looseObject({
  type: z.literal(REPOSITORY_TYPE, { error: `must be ${REPOSITORY_TYPE}` }),
  address: text()
    .refine((s) => !hasCredentials(s), {
      message:
        'contains a password or token; write the address without it, as you would clone it',
      abort: true,
    })
    .refine((s) => remoteIdentity(s) !== null, {
      message: 'is not a git remote address',
    }),
  role: z.enum(['work', 'reference', 'sample'], {
    error: missingOr('must be work, reference or sample'),
  }),
  defaultBranch: text().regex(BRANCH, 'is not a branch name'),
  needs: list(
    z.object(
      {
        tool: text().regex(
          TOOL,
          'must be a tool name like node or dotnet, not a command',
        ),
        range: z
          .union([z.string(), z.number()], {
            error: missingOr('must be a version range'),
          })
          .transform((v) => String(v).trim())
          .pipe(
            z
              .string()
              .min(1, 'is empty')
              .regex(RANGE, 'must be a version range like >=22, not a command'),
          ),
      },
      { error: 'must be a tool and a range' },
    ),
  ),
  calls: relation,
  dependsOn: relation,
  usesAsReference: relation,
  showsHowToUse: relation,
});

// --- Problems -------------------------------------------------------------------------------------------------

/** A path as a field name, list items counted from 1: `needs.2.range`. */
const fieldOf = (path: readonly PropertyKey[]): string =>
  path
    .map((p) => (typeof p === 'number' ? String(p + 1) : String(p)))
    .join('.');

/** A plain sentence that names the field: `tracker.owner is missing.`, `Item 2 of needs: range is missing.` */
function sentence(path: readonly PropertyKey[], what: string): string {
  const at = path.findIndex((p) => typeof p === 'number');
  if (at < 0) return `${fieldOf(path)} ${what}.`;
  const list = fieldOf(path.slice(0, at));
  const item = `Item ${(path[at] as number) + 1} of ${list}`;
  const rest = fieldOf(path.slice(at + 1));
  return rest ? `${item}: ${rest} ${what}.` : `${item} ${what}.`;
}

function problemsOf(error: z.ZodError): FormProblem[] {
  const seen = new Set<string>();
  const out: FormProblem[] = [];
  for (const issue of error.issues) {
    const field = fieldOf(issue.path);
    if (seen.has(field)) continue;
    seen.add(field);
    out.push({ field, message: sentence(issue.path, issue.message) });
  }
  return out;
}

// --- Reading --------------------------------------------------------------------------------------------------

const FRONT = /^---\n([\s\S]*?)\n---(?:\n|$)/;

/** The page in LF, its front matter text and its body (leading blank lines dropped). */
function split(page: string): { front: string; body: string } | null {
  const lf = page.replaceAll('\r\n', '\n');
  const m = FRONT.exec(lf);
  if (!m) return null;
  return { front: m[1], body: lf.slice(m[0].length).replace(/^\n+/, '') };
}

function readFront(
  page: string,
): { data: Record<string, unknown>; body: string } | FormProblem[] {
  const noFront: FormProblem[] = [
    {
      field: 'front matter',
      message: 'The page has no readable front matter.',
    },
  ];
  const parts = split(page);
  if (!parts) return noFront;
  let data: unknown;
  try {
    data = parse(parts.front);
  } catch {
    return noFront;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return noFront;
  return { data: data as Record<string, unknown>, body: parts.body };
}

export function readProjectPage(page: string): PageRead<ProjectFacts> {
  const front = readFront(page);
  if (Array.isArray(front)) return { ok: false, problems: front };
  const base = ProjectSchema.safeParse(front.data);
  const problems = base.success ? [] : problemsOf(base.error);
  const rawTracker = front.data.tracker;
  let tracker: ProjectFacts['tracker'] | null = null;
  if (base.success || !problems.some((p) => p.field.startsWith('tracker'))) {
    const t = (
      (rawTracker as { kind?: unknown }).kind === 'github'
        ? GithubTracker
        : AzureTracker
    ).safeParse(rawTracker);
    if (t.success) tracker = t.data;
    else
      problems.push(
        ...problemsOf(t.error).map((p) => ({
          field: `tracker.${p.field}`,
          message: `tracker.${p.message}`,
        })),
      );
  }
  if (!base.success || !tracker) return { ok: false, problems };
  const { name, signIns, bots } = base.data;
  return {
    ok: true,
    facts: { name, tracker, signIns, bots },
    body: front.body,
  };
}

export function readRepositoryPage(page: string): PageRead<RepositoryFacts> {
  const front = readFront(page);
  if (Array.isArray(front)) return { ok: false, problems: front };
  const r = RepositorySchema.safeParse(front.data);
  if (!r.success) return { ok: false, problems: problemsOf(r.error) };
  const d = r.data;
  return {
    ok: true,
    facts: {
      address: d.address,
      role: d.role,
      defaultBranch: d.defaultBranch,
      needs: d.needs.map(({ tool, range }) => ({ tool, range })),
      calls: d.calls,
      dependsOn: d.dependsOn,
      usesAsReference: d.usesAsReference,
      showsHowToUse: d.showsHowToUse,
    },
    body: front.body,
  };
}

// --- Writing --------------------------------------------------------------------------------------------------

/** The front matter keys this module owns, in the order a new page gets them, as plain values. */
function projectFields(f: ProjectFacts): [string, unknown][] {
  const tracker =
    f.tracker.kind === 'azure-devops'
      ? {
          kind: f.tracker.kind,
          organization: f.tracker.organization,
          project: f.tracker.project,
        }
      : {
          kind: f.tracker.kind,
          owner: f.tracker.owner,
          ...(f.tracker.board === null ? {} : { board: f.tracker.board }),
        };
  return [
    ['type', PROJECT_TYPE],
    ['name', f.name],
    ['tracker', tracker],
    ['signIns', f.signIns],
    ['bots', f.bots],
  ];
}

function repositoryFields(f: RepositoryFacts): [string, unknown][] {
  return [
    ['type', REPOSITORY_TYPE],
    ['address', f.address],
    ['role', f.role],
    ['defaultBranch', f.defaultBranch],
    ['needs', f.needs.map(({ tool, range }) => ({ tool, range }))],
    ...RELATIONS.map((k): [string, unknown] => [k, f[k]]),
  ];
}

const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

function writePage<F>(
  title: string,
  fields: [string, unknown][],
  o: WriteOptions,
  read: (page: string) => PageRead<F>,
  facts: F,
): string {
  const body = o.body.replace(/^\n+/, '');
  const old = o.existing === undefined ? null : split(o.existing);
  const crlf = o.existing?.includes('\r\n') ?? false;
  const eol = (s: string) => (crlf ? s.replaceAll('\n', '\r\n') : s);

  if (old && o.existing !== undefined) {
    // A save without changes keeps the very same bytes, last_updated included.
    const before = read(o.existing);
    if (
      before.ok &&
      same(before.facts, facts) &&
      before.body === body &&
      (parse(old.front) as { summary?: unknown }).summary === o.summary
    )
      return o.existing;
    const doc = parseDocument(old.front);
    if (!doc.errors.length && isMap(doc.contents)) {
      const now = doc.toJS() as Record<string, unknown>;
      if (typeof now.title !== 'string' || !now.title.trim())
        doc.set('title', title);
      if (now.summary !== o.summary) doc.set('summary', o.summary);
      for (const [key, value] of fields) {
        if (same(now[key], value)) continue;
        // The tracker leaf by leaf, so a person's own keys in it stay.
        if (key === 'tracker' && isMap(doc.get('tracker'))) {
          const t = value as Record<string, unknown>;
          const was = (now.tracker ?? {}) as Record<string, unknown>;
          for (const k of ['organization', 'project', 'owner', 'board'])
            if (!(k in t) && k in was) doc.deleteIn(['tracker', k]);
          for (const [k, v] of Object.entries(t))
            if (!same(was[k], v)) doc.setIn(['tracker', k], v);
          continue;
        }
        doc.set(key, value);
      }
      if (!Array.isArray(now.sources)) doc.set('sources', []);
      doc.set('last_updated', o.today);
      const front = doc.toString({ lineWidth: 0 }).replace(/\n+$/, '');
      return eol(`---\n${front}\n---\n\n${body}`);
    }
  }

  const fresh = new Document(
    Object.fromEntries([
      ['title', title],
      ['summary', o.summary],
      ...fields,
      ['sources', []],
      ['last_updated', o.today],
    ]),
  );
  const front = fresh.toString({ lineWidth: 0 }).replace(/\n+$/, '');
  return eol(`---\n${front}\n---\n\n${body}`);
}

/** Facts that do not fit the form are a mistake in the caller: they are never written. */
function refuse(kind: string, problems: FormProblem[]): never {
  throw new Error(
    `The ${kind} page was not written: ${problems.map((p) => p.message).join(' ')}`,
  );
}

export function writeProjectPage(facts: ProjectFacts, o: WriteOptions): string {
  const page = writePage(
    facts.name,
    projectFields(facts),
    o,
    readProjectPage,
    facts,
  );
  const check = readProjectPage(page);
  if (!check.ok) refuse('project', check.problems);
  return page;
}

export function writeRepositoryPage(
  name: string,
  facts: RepositoryFacts,
  o: WriteOptions,
): string {
  if (facts.role === null)
    refuse('repository', [
      { field: 'role', message: 'role must be work, reference or sample.' },
    ]);
  // Checked before anything is built, so a secret never reaches the text.
  if (hasCredentials(facts.address))
    refuse('repository', [
      { field: 'address', message: 'address contains a password or token.' },
    ]);
  const page = writePage(
    name,
    repositoryFields(facts),
    o,
    readRepositoryPage,
    facts,
  );
  const check = readRepositoryPage(page);
  if (!check.ok) refuse('repository', check.problems);
  return page;
}
