/**
 * The fixed form of a brain's project page (`wiki/shellie-project.md`) and its repository pages
 * (`wiki/shellie-repo-<name>.md`):
 * read with Shellie's own schema into facts or plain problems, and written back keeping what this module does not
 * own. Pure: no I/O.
 */

import { languageName } from './invoiceText';
import { Document, isMap, isScalar, parseDocument, type YAMLError } from 'yaml';
import { z } from 'zod';
import { BOT_ID } from './bots';
import { checkAddress, identityParts, looksLikeToken } from './remoteIdentity';
import {
  PROJECT_TYPE,
  REPOSITORY_PAGE_PATH,
  REPOSITORY_PAGE_PREFIX,
  REPOSITORY_TYPE,
  RELATIONS,
} from './shelliePages';
import { capital } from './text';

/** A tool and the versions of it a repository needs: a declaration, never a command. */
export type Need = { tool: string; range: string };

export type ProjectFacts = {
  name: string;
  tracker:
    | { kind: 'azure-devops'; organization: string; project: string }
    /** `repository`: the one the project was made from; absent for a project of an owner or a board. */
    | {
        kind: 'github';
        owner: string;
        board: number | null;
        repository?: string;
      };
  /** The sign-ins a computer needs, by name. Never a token. */
  signIns: string[];
  /** The ids of the brain's bots the project expects to run. */
  bots: string[];
  /** What a customer reads about the work is written in it (`languageName`); absent until someone chose. */
  invoiceLanguage?: string;
};

export type RepositoryRole = 'work' | 'reference' | 'sample';

/**
 * The repository's `.shellie.yml` settings as the page holds them, in the same shapes as `ShellieYmlSchema`.
 * A field that is absent is left out; commands are kept exactly as written.
 */
export type PageSettings = {
  baseBranch?: string;
  branchName?: string;
  copyFiles?: string[];
  copyAgentConfig?: boolean;
  setupCommands?: string[];
  runCommands?: Record<string, string>;
  /** `false` turns apm off; a list names the packages. */
  agentPackages?: false | string[];
  reviewCollapse?: string[];
};

/** The settings keys, in the order a page gets them. */
export const SETTINGS_KEYS = [
  'baseBranch',
  'branchName',
  'copyFiles',
  'copyAgentConfig',
  'setupCommands',
  'runCommands',
  'agentPackages',
  'reviewCollapse',
] as const satisfies readonly (keyof PageSettings)[];

export type RepositoryFacts = {
  /** As a person would clone it, no credentials. */
  address: string;
  /** Null only in a proposal: such facts are never written. */
  role: RepositoryRole | null;
  defaultBranch: string;
  needs: Need[];
  /** Relations to other repositories, as `wiki/shellie-repo-<name>.md` paths. */
  callsRepository: string[];
  dependsOnRepository: string[];
  usesRepositoryAsReference: string[];
  showsHowToUseRepository: string[];
  /** The `.shellie.yml` settings on the page; null when the page has none of the fields. */
  settings: PageSettings | null;
};

/** What is wrong with a page's form: the field (`tracker.owner`, `needs.2.range`) and a plain sentence naming it. */
export type FormProblem = { field: string; message: string };

export type PageRead<F> =
  | { ok: true; facts: F; body: string }
  | { ok: false; problems: FormProblem[] };

type WriteOptions = {
  summary: string;
  /** The text below the front matter (a page read gives it back as `body`). */
  body: string;
  /** `yyyy-mm-dd`, written as `last_updated` when anything changed. */
  today: string;
  /** The page as it is now, when there is one: every key and comment this module does not own is kept. */
  existing?: string;
};

export {
  isShelliePagePath,
  PROJECT_PAGE,
  PROJECT_TYPE,
  REPOSITORY_PAGE_PREFIX,
  REPOSITORY_TYPE,
  RELATIONS,
} from './shelliePages';

// --- The address ---------------------------------------------------------------------------------------------

/** What is wrong with a stored address, as the end of a sentence that starts with `address`; null when it is clean. */
function addressProblem(address: string): string | null {
  const check = checkAddress(address);
  if (!check.ok) return check.problem;
  return check.clean === address ? null : `must be written as ${check.clean}`;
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

const relation = list(
  z
    .string({ error: 'must be text' })
    .regex(
      REPOSITORY_PAGE_PATH,
      'must point to a repository page of this brain',
    ),
);

const ProjectSchema = z.looseObject({
  name: text(),
  tracker: z.looseObject(
    {
      kind: z.enum(['azure-devops', 'github'], {
        error: missingOr('must be azure-devops or github'),
      }),
    },
    { error: missingOr('must be a mapping with kind and its address') },
  ),
  // A name that looks like a token is read (the card removes it, Health flags it) and never written: `writeProjectPage`.
  signIns: list(text()),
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
  repository: text().optional(),
});

/** A need's tool: a name like node or dotnet, never a command. */
export const NEED_TOOL = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
/** A need's version range: like >=22, never a command. */
export const NEED_RANGE = /^[A-Za-z0-9.*^~<>=|\s-]+$/;
const BRANCH =
  /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)(?!.*\.lock$)[^\s\p{Cc}~^:?*[\\]+(?<![./])$/u;
/** Whether a default branch is one the form takes: a name git reads as a branch, no option, nothing a ref refuses. */
export const isBranchName = (b: string): boolean => BRANCH.test(b);

/** A command as written: never trimmed or changed. */
const command = () => z.string({ error: 'must be text' });
const plainText = () => z.string({ error: 'must be text' }).min(1, 'is empty');
/** A run name: any text without control characters or leading or trailing space. */
const RUN_NAME = /^(?!\s)(?!.*\s$)[^\p{Cc}]+$/u;

const RepositorySchema = z.looseObject({
  address: text().superRefine((s, ctx) => {
    const problem = addressProblem(s);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  }),
  role: z.enum(['work', 'reference', 'sample'], {
    error: missingOr('must be work, reference or sample'),
  }),
  defaultBranch: text().regex(BRANCH, 'is not a branch name'),
  needs: list(
    z.object(
      {
        tool: text().regex(
          NEED_TOOL,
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
              .regex(
                NEED_RANGE,
                'must be a version range like >=22, not a command',
              ),
          ),
      },
      { error: 'must be a tool and a range' },
    ),
  ),
  callsRepository: relation,
  dependsOnRepository: relation,
  usesRepositoryAsReference: relation,
  showsHowToUseRepository: relation,
  baseBranch: plainText().optional(),
  branchName: plainText().optional(),
  copyFiles: list(z.string({ error: 'must be text' })).optional(),
  copyAgentConfig: z.boolean({ error: 'must be true or false' }).optional(),
  setupCommands: list(command()).optional(),
  runCommands: z
    .record(
      z
        .string()
        .regex(
          RUN_NAME,
          'must be a name without control characters or surrounding spaces',
        ),
      command(),
      { error: 'must be a name and a command for each' },
    )
    .optional(),
  agentPackages: z
    .union([z.literal(false), list(z.string({ error: 'must be text' }))], {
      error: 'must be a list or false',
    })
    .optional(),
  reviewCollapse: list(z.string({ error: 'must be text' })).optional(),
});

// --- Problems -------------------------------------------------------------------------------------------------

/**
 * The words a person reads for each front matter key: problem messages name fields with these, never with the key
 * (`field` keeps the key, for code). Shared so a save's refusals and the screens say the same.
 */
export const FIELD_WORDS: Readonly<Record<string, string>> = {
  type: 'type',
  name: 'name',
  tracker: 'tracker',
  kind: 'kind',
  organization: 'organization',
  project: 'project',
  owner: 'owner',
  board: 'board',
  repository: 'repository',
  signIns: 'sign-ins',
  bots: 'bots',
  address: 'address',
  role: 'role',
  defaultBranch: 'default branch',
  needs: 'needs',
  tool: 'tool',
  range: 'version range',
  callsRepository: 'Calls',
  dependsOnRepository: 'Depends on',
  usesRepositoryAsReference: 'Uses as reference',
  showsHowToUseRepository: 'Shows how to use',
  baseBranch: 'base branch',
  branchName: 'branch name',
  copyFiles: 'copy files',
  copyAgentConfig: 'copy agent config',
  setupCommands: 'setup commands',
  runCommands: 'run commands',
  agentPackages: 'agent packages',
  reviewCollapse: 'review collapse',
};

/** A field as a person reads it on screen (`FIELD_WORDS`); a relation in quotes, as the view labels it. */
export const fieldWords = (key: string): string => {
  const words = FIELD_WORDS[key] ?? key;
  return (RELATIONS as readonly string[]).includes(key) ? `"${words}"` : words;
};

/** A repository's role as a person reads it. */
export const ROLE_WORDS: Readonly<Record<RepositoryRole, string>> = {
  work: 'Work',
  reference: 'Reference',
  sample: 'Sample',
};

/**
 * The tracker as a person reads it on screen: "Azure DevOps: contoso / Webshop", "GitHub: acme, board 3"; a GitHub
 * board by its title when the connection knows it, else by its number.
 */
export const trackerWords = (
  t: ProjectFacts['tracker'],
  boardTitle?: string | null,
): string =>
  t.kind === 'azure-devops'
    ? `Azure DevOps: ${t.organization} / ${t.project}`
    : `GitHub: ${t.owner}${t.repository ? `/${t.repository}` : ''}${t.board !== null ? `, board ${boardTitle || t.board}` : ''}`;

/** The tracker's sign-in, by name: what a computer needs to reach the project's work items. */
export const trackerSignIn = (t: ProjectFacts['tracker']): string =>
  t.kind === 'github' ? `GitHub ${t.owner}` : `Azure DevOps ${t.organization}`;

/** A key as a person reads it; a key this module does not know, as written. */
const wordsFor = (key: string): string => FIELD_WORDS[key] ?? key;

/** A path as a field name for code, list items counted from 1: `needs.2.range`. */
const fieldOf = (path: readonly PropertyKey[]): string =>
  path
    .map((p) => (typeof p === 'number' ? String(p + 1) : String(p)))
    .join('.');

/** A path as words: `tracker owner`, `default branch`. */
const wordsOf = (path: readonly PropertyKey[]): string =>
  path.map((p) => wordsFor(String(p))).join(' ');

/** A plain sentence that names the field in words: `Tracker owner is missing.`, `Item 2 of needs: tool is missing.` */
function sentence(path: readonly PropertyKey[], what: string): string {
  const at = path.findIndex((p) => typeof p === 'number');
  if (at < 0) return `${capital(wordsOf(path))} ${what}.`;
  const item = `Item ${(path[at] as number) + 1} of ${wordsOf(path.slice(0, at))}`;
  const rest = wordsOf(path.slice(at + 1));
  return rest ? `${item}: ${rest} ${what}.` : `${item} ${what}.`;
}

function problemsOf(
  error: z.ZodError,
  under: readonly PropertyKey[] = [],
): FormProblem[] {
  const seen = new Set<string>();
  const out: FormProblem[] = [];
  for (const issue of error.issues) {
    const path = [...under, ...issue.path];
    const field = fieldOf(path);
    if (seen.has(field)) continue;
    seen.add(field);
    out.push({ field, message: sentence(path, issue.message) });
  }
  return out;
}

// --- Reading --------------------------------------------------------------------------------------------------

const FRONT = /^---\n([\s\S]*?)\n---(?:\n|$)/;
const BOM = '\uFEFF';

/** The page in LF without a byte-order mark, its front matter text and its body (leading blank lines dropped). */
export function split(page: string): { front: string; body: string } | null {
  const lf = page.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  const m = FRONT.exec(lf);
  if (!m) return null;
  return { front: m[1], body: lf.slice(m[0].length).replace(/^\n+/, '') };
}

/** The key a line of front matter belongs to: its own, or the nearest one above it. */
function keyAt(front: string, line: number): string | null {
  const lines = front.split('\n');
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    const m = /^\s*([A-Za-z_][\w-]*)\s*:/.exec(lines[i]);
    if (m) return m[1];
  }
  return null;
}

/** A YAML error as a plain sentence that names the key and the line of the page (the `---` line is line 1). */
function yamlProblem(front: string, e: YAMLError): FormProblem {
  let at = e.linePos?.[0]?.line ?? 1;
  // A list or mapping left open is found only at the line after it: name the line that opened it.
  const open = /^Flow (sequence|map) .*end with a ([\]}])/.exec(e.message);
  if (open) {
    const bracket = open[2] === ']' ? '[' : '{';
    const lines = front.split('\n');
    for (let i = Math.min(at, lines.length) - 1; i >= 0; i--)
      if (lines[i].includes(bracket)) {
        at = i + 1;
        break;
      }
  }
  const line = at + 1;
  const key = keyAt(front, at);
  const field = key ?? 'front matter';
  const broken = `The top of the page is broken at line ${line}`;
  if (e.code === 'DUPLICATE_KEY' && key)
    return {
      field,
      message: `${broken}: ${wordsFor(key)} is written twice; keep one.`,
    };
  if (e.code === 'TAB_AS_INDENT')
    return {
      field,
      message: `${broken}: it is indented with a tab${key ? ` near ${wordsFor(key)}` : ''}; use spaces.`,
    };
  const why = e.message
    .split('\n')[0]
    .replace(/ at line \d+, column \d+:?$/, '')
    .replace(/\.$/, '');
  return {
    field,
    message: `${broken}${key ? `, near ${wordsFor(key)}` : ''}: ${why}.`,
  };
}

/** The front matter as a mapping, or the problems that say why it is not one. */
function readFront(
  page: string,
):
  | { data: Record<string, unknown>; body: string; front: string }
  | FormProblem[] {
  const parts = split(page);
  if (!parts)
    return [
      {
        field: 'front matter',
        message:
          'The page has no front matter: it must start with a line of three dashes, its fields, and another such line.',
      },
    ];
  const doc = parseDocument(parts.front);
  if (doc.errors.length)
    return doc.errors.slice(0, 1).map((e) => yamlProblem(parts.front, e));
  if (!isMap(doc.contents))
    return [
      {
        field: 'front matter',
        message: doc.contents
          ? 'The front matter is a list or a single value, not fields with names.'
          : 'The front matter is empty.',
      },
    ];
  return {
    data: doc.toJS() as Record<string, unknown>,
    body: parts.body,
    front: parts.front,
  };
}

/**
 * A version written without quotes reads as a number (`1.10` as 1.1): take the text as written instead.
 */
function rangesAsWritten(front: string, data: Record<string, unknown>): void {
  if (!Array.isArray(data.needs)) return;
  const doc = parseDocument(front);
  data.needs.forEach((need, i) => {
    if (!need || typeof need !== 'object') return;
    const n = need as Record<string, unknown>;
    if (typeof n.range !== 'number') return;
    const node = doc.getIn(['needs', i, 'range'], true);
    if (isScalar(node) && node.range)
      n.range = front.slice(node.range[0], node.range[1]);
  });
}

/**
 * A page is Shellie's project or repository page only when its front matter says so: the file name alone does not
 * make it one, and the fields of a page that does not say so are not checked.
 */
function typeProblem(
  data: Record<string, unknown>,
  type: typeof PROJECT_TYPE | typeof REPOSITORY_TYPE,
): FormProblem[] | null {
  const label = type === PROJECT_TYPE ? 'project' : 'repository';
  return data.type === type
    ? null
    : [
        {
          field: 'type',
          message: `This page does not say it is a ${label} page.`,
        },
      ];
}

export function readProjectPage(page: string): PageRead<ProjectFacts> {
  const front = readFront(page);
  if (Array.isArray(front)) return { ok: false, problems: front };
  const notOurs = typeProblem(front.data, PROJECT_TYPE);
  if (notOurs) return { ok: false, problems: notOurs };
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
    else problems.push(...problemsOf(t.error, ['tracker']));
  }
  if (!base.success || !tracker) return { ok: false, problems };
  const { name, signIns, bots } = base.data;
  // Not worth a page that cannot be read: a name that does not fit is as none.
  const invoiceLanguage =
    typeof front.data.invoiceLanguage === 'string'
      ? languageName(front.data.invoiceLanguage)
      : null;
  return {
    ok: true,
    facts: {
      name,
      tracker,
      signIns,
      bots,
      ...(invoiceLanguage && { invoiceLanguage }),
    },
    body: front.body,
  };
}

/** The settings the page has, or null when it has none of the fields. */
function settingsOf(d: PageSettings): PageSettings | null {
  const out: Record<string, unknown> = {};
  for (const k of SETTINGS_KEYS) if (d[k] !== undefined) out[k] = d[k];
  return Object.keys(out).length > 0 ? (out as PageSettings) : null;
}

export function readRepositoryPage(page: string): PageRead<RepositoryFacts> {
  const front = readFront(page);
  if (Array.isArray(front)) return { ok: false, problems: front };
  const notOurs = typeProblem(front.data, REPOSITORY_TYPE);
  if (notOurs) return { ok: false, problems: notOurs };
  rangesAsWritten(front.front, front.data);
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
      callsRepository: d.callsRepository,
      dependsOnRepository: d.dependsOnRepository,
      usesRepositoryAsReference: d.usesRepositoryAsReference,
      showsHowToUseRepository: d.showsHowToUseRepository,
      settings: settingsOf(d),
    },
    body: front.body,
  };
}

/**
 * Whether a repository page that does not fit its form may still hold settings: it names one of the fields, or its
 * front matter cannot be told apart from the text (an empty page too, which may have lost them).
 */
export function mayHaveSettings(page: string): boolean {
  const parts = split(page);
  if (!parts) return true;
  const front = readFront(page);
  if (!Array.isArray(front))
    return SETTINGS_KEYS.some((k) => Object.hasOwn(front.data, k));
  return new RegExp(`\\b(${SETTINGS_KEYS.join('|')})\\b["']?\\s*:`).test(
    parts.front,
  );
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
          ...(f.tracker.repository && { repository: f.tracker.repository }),
        };
  return [
    ['type', PROJECT_TYPE],
    ['name', f.name],
    ['tracker', tracker],
    ['signIns', f.signIns],
    ['bots', f.bots],
    ...(f.invoiceLanguage
      ? [['invoiceLanguage', f.invoiceLanguage] as [string, unknown]]
      : []),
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
    ...SETTINGS_KEYS.filter((k) => f.settings?.[k] !== undefined).map(
      (k): [string, unknown] => [k, f.settings?.[k]],
    ),
  ];
}

const same = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** A page this module would not write, or would not change: which fields and why, for the caller to show. */
export class PageNotWritten extends Error {
  constructor(
    readonly kind: 'project' | 'repository',
    readonly problems: FormProblem[],
    why = 'its facts do not fit the form',
  ) {
    super(
      `The ${kind} page was not written because ${why}: ${problems.map((p) => p.message).join(' ')}`,
    );
    this.name = 'PageNotWritten';
  }
}

/** Keys a page did not have go before `sources` and `last_updated`, so the page keeps the usual order. */
function insertBeforeTail(doc: Document, key: string, value: unknown): void {
  const map = doc.contents;
  if (!isMap(map)) return;
  const tail = map.items.findIndex((p) =>
    ['sources', 'last_updated'].includes(
      String((p.key as { value?: unknown })?.value),
    ),
  );
  doc.set(key, value);
  if (tail < 0) return;
  const pair = map.items.pop();
  if (pair) map.items.splice(tail, 0, pair);
}

function writePage<F>(
  kind: 'project' | 'repository',
  title: string,
  toFields: (facts: F) => [string, unknown][],
  facts: F,
  o: WriteOptions,
  read: (page: string) => PageRead<F>,
  /** Keys this module owns that go from the page when the facts leave them out. */
  removable: readonly string[] = [],
): string {
  const fields = toFields(facts);
  const body = o.body.replace(/^\n+/, '');
  if (o.existing === undefined) {
    const fresh = new Document(
      Object.fromEntries([
        ['title', title],
        ['summary', o.summary],
        ...fields,
        ['sources', []],
        ['last_updated', o.today],
      ]),
    );
    return `---\n${fresh.toString({ lineWidth: 0 }).replace(/\n+$/, '')}\n---\n\n${body}`;
  }

  // A page whose front matter cannot be read is a person's text this module would lose: never written over.
  const now = readFront(o.existing);
  if (Array.isArray(now))
    throw new PageNotWritten(
      kind,
      now,
      'its front matter cannot be read; fix it by hand first',
    );

  // A save without changes keeps the very same bytes, last_updated included.
  const before = read(o.existing);
  if (
    before.ok &&
    same(toFields(before.facts), fields) &&
    before.body === body &&
    now.data.summary === o.summary
  )
    return o.existing;

  const doc = parseDocument(now.front);
  const has = (k: string) => Object.hasOwn(now.data, k);
  /** A key the page has keeps its place; one it lacked goes before `sources` and `last_updated`. */
  const put = (k: string, v: unknown) => {
    if (has(k)) doc.set(k, v);
    else insertBeforeTail(doc, k, v);
  };
  if (typeof now.data.title !== 'string' || !now.data.title.trim())
    put('title', title);
  if (now.data.summary !== o.summary) put('summary', o.summary);
  for (const [key, value] of fields) {
    if (same(now.data[key], value)) continue;
    if (!has(key)) {
      put(key, value);
      continue;
    }
    // The tracker leaf by leaf, so a person's own keys in it stay.
    if (key === 'tracker' && isMap(doc.get('tracker'))) {
      const t = value as Record<string, unknown>;
      const was = now.data.tracker as Record<string, unknown>;
      for (const k of [
        'organization',
        'project',
        'owner',
        'board',
        'repository',
      ])
        if (!(k in t) && k in was) doc.deleteIn(['tracker', k]);
      for (const [k, v] of Object.entries(t))
        if (!same(was[k], v)) doc.setIn(['tracker', k], v);
      continue;
    }
    doc.set(key, value);
  }
  for (const key of removable)
    if (has(key) && !fields.some(([k]) => k === key)) doc.delete(key);
  if (!Array.isArray(now.data.sources)) doc.set('sources', []);
  doc.set('last_updated', o.today);
  const front = doc.toString({ lineWidth: 0 }).replace(/\n+$/, '');
  const out = `${o.existing.startsWith(BOM) ? BOM : ''}---\n${front}\n---\n\n${body}`;
  return o.existing.includes('\r\n') ? out.replaceAll('\n', '\r\n') : out;
}

/** Facts that fit the form, or the problems that keep them from being written. */
function checked<F>(
  kind: 'project' | 'repository',
  page: string,
  read: (page: string) => PageRead<F>,
): string {
  const check = read(page);
  if (!check.ok) throw new PageNotWritten(kind, check.problems);
  return page;
}

/**
 * The project page, new or (with `existing`) rewritten, as text: nothing is written to disk here. Throws
 * `PageNotWritten` for facts that do not fit the form and for an existing page whose front matter cannot be read.
 * A caller that writes several pages builds every page first and writes only when all of them succeed.
 */
export function writeProjectPage(facts: ProjectFacts, o: WriteOptions): string {
  const token = facts.signIns.findIndex((n) => looksLikeToken(n));
  if (token >= 0)
    throw new PageNotWritten('project', [
      {
        field: `signIns.${token + 1}`,
        message: `Sign-in ${token + 1} looks like a token; write the sign-in's name only.`,
      },
    ]);
  return checked(
    'project',
    writePage('project', facts.name, projectFields, facts, o, readProjectPage),
    readProjectPage,
  );
}

/**
 * A repository page, new or (with `existing`) rewritten, as text: nothing is written to disk here. The address must
 * pass `checkAddress` (a caller checks it first to refuse an address that had credentials) and is written in its
 * clean form. Throws `PageNotWritten` as `writeProjectPage` does, for a refused address and for a null role. A caller
 * that writes several pages builds every page first and writes only when all of them succeed.
 */
export function writeRepositoryPage(
  name: string,
  facts: RepositoryFacts,
  o: WriteOptions,
): string {
  if (facts.role === null)
    throw new PageNotWritten('repository', [
      { field: 'role', message: 'Role must be work, reference or sample.' },
    ]);
  // Checked before anything is built, so a secret never reaches the text.
  const address = checkAddress(facts.address);
  if (!address.ok)
    throw new PageNotWritten('repository', [
      { field: 'address', message: `Address ${address.problem}.` },
    ]);
  return checked(
    'repository',
    writePage(
      'repository',
      name,
      repositoryFields,
      { ...facts, address: address.clean },
      o,
      readRepositoryPage,
      SETTINGS_KEYS,
    ),
    readRepositoryPage,
  );
}

// --- Page names -----------------------------------------------------------------------------------------------

const slug = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** FNV-1a, 32 bits, in base 36: short and the same on every computer. */
function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** The longest name after `wiki/shellie-repo-`; a longer one is cut and given a hash so it stays one repository's. */
const NAME_MAX = 80;

/** A slug cut to leave room for `-<hash>`, and the hash. */
const hashed = (name: string, identity: string): string =>
  `${name.slice(0, NAME_MAX - 9).replace(/-+$/, '')}-${shortHash(identity)}`;

/**
 * The path of the page for a repository identity (see `remoteIdentity`), from the identity alone, so every computer
 * names one repository's page the same and two repositories never share one: `wiki/shellie-repo-<slug of the
 * identity's path>.md` (owner and name, `acme-api`; for Azure DevOps organization, project and repository,
 * `contoso-web-api`). The host is not in the name. Only when `taken` shows that name belongs to another identity (the
 * same path on another host), a short hash of the identity is added; a name over 80 characters is cut and given the
 * hash too.
 *
 * `taken` maps the path of every repository page the brain has to the identity of its address (any other text, such
 * as an empty string, for a page whose address cannot be read: it is another's).
 */
export function repositoryPageName(
  identity: string,
  taken: ReadonlyMap<string, string>,
): string {
  const free = (rel: string) => {
    const owner = taken.get(rel);
    return owner === undefined || owner === identity;
  };
  for (const rel of pageNamesOf(identity)) if (free(rel)) return rel;
  throw new Error('unreachable');
}

/** The page paths an identity can be given, in the order `repositoryPageName` tries them: plain, hashed, salted. */
function* pageNamesOf(identity: string): Generator<string> {
  const pathOf = (name: string) => `${REPOSITORY_PAGE_PREFIX}${name}.md`;
  const full = slug(identityParts(identity).path.join('-')) || 'repository';
  if (full.length <= NAME_MAX) yield pathOf(full);
  yield pathOf(hashed(full, identity));
  // Two identities whose hashes meet: salted until the name is this one's.
  for (let salt = 1; ; salt++)
    yield pathOf(hashed(full, `${identity}#${salt}`));
}

/**
 * Whether `rel` is a name `repositoryPageName` can give this identity (plain, hashed, or one of the first salted ones),
 * whatever other pages the brain has: a proposal named beside other proposals stays savable on its own.
 */
export function isPageNameOf(identity: string, rel: string): boolean {
  let n = 0;
  for (const name of pageNamesOf(identity)) {
    if (name === rel) return true;
    if (++n > 10) return false;
  }
  return false;
}

/** A repository page's file name without Shellie's prefix and `.md` (`acme-api` for `wiki/shellie-repo-acme-api.md`). */
export const repositoryPageStem = (rel: string): string =>
  rel.slice(REPOSITORY_PAGE_PREFIX.length).replace(/\.md$/i, '');

/** The last part of an address as written, its capitals kept (`MyApi` for `https://github.com/acme/MyApi.git`); null with none. */
export function addressName(address: string): string | null {
  const last = address
    .trim()
    .replace(/[/\\]+$/, '')
    .replace(/\.git$/i, '')
    .split(/[/:\\]/)
    .pop();
  return last ? last : null;
}

/** The name of a repository for screens: the last part of its identity (`api` for `github.com/acme/api`). */
export function repositoryDisplayName(identity: string): string {
  return identityParts(identity).name ?? identity;
}
