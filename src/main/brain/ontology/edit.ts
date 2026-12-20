import { parse } from 'yaml';
import {
  ModuleSchema,
  type OntologyModule,
} from '../../../shared/brainOntology';
import type {
  OntologyMap,
  OntologyText,
} from '../../../shared/brainOntologyMap';
import {
  canonicalModule,
  fromSentences,
  ontologyOf,
  toSentences,
  type SentenceProblem,
} from '../../../shared/ontologySentences';
import type { GitClient } from '../../services/GitClient';
import { ONTOLOGY_EDITED_MESSAGE } from '../brainCommits';
import { withBrainGit } from '../gitMutex';
import { readPages } from '../pages';
import { absPath } from '../paths';
import { ownModuleName } from './accept';
import { commitWithRecord, putBytes, readOrNull, wikiPages } from './hooks';
import { ontologyMapFrom, type MapState } from './map';
import {
  buildOntology,
  loadOntology,
  ontologyFiles,
  readModule,
  type OntologyProblem,
} from './modules';
import { moduleYaml, readProposal, readRecord } from './proposal';
import { validateOntology } from './validate';

type Git = Pick<GitClient, 'run'>;

const fileOf = (name: string) => `ontology/${name}.yaml`;

/** Every module of the brain but its own, as read; a file that does not load is a problem, as when loading. */
async function otherModules(dir: string, ownFile: string) {
  const modules: { file: string; module: OntologyModule }[] = [];
  const problems: OntologyProblem[] = [];
  for (const name of await ontologyFiles(dir)) {
    const file = `ontology/${name}`;
    if (file === ownFile) continue;
    const read = await readModule(dir, file);
    if ('problem' in read) problems.push({ file, detail: read.problem });
    else modules.push({ file, module: read.module });
  }
  return { modules, problems };
}

/**
 * The brain's ontology as the Ontology tab's text: its own module as sentences (empty without one), the other modules
 * as sentences to read, and the own file as it is. `sayable` is false when the own file holds something the
 * sentences cannot say, or does not load: it is then edited as the file.
 */
export async function ontologyTextOf(
  dir: string,
  brainName: string,
): Promise<OntologyText> {
  const name = ownModuleName(brainName);
  const ownFile = fileOf(name);
  const others = await otherModules(dir, ownFile);
  const base = ontologyOf(others.modules.map((m) => m.module));
  const builtIn = others.modules
    .map((m) => toSentences(m.module, base).text)
    .join('\n\n');
  const raw = await readOrNull(absPath(dir, ownFile));
  if (raw === null)
    return { own: '', ownFile, builtIn, yaml: '', sayable: true, version: 0 };
  const yaml = raw.toString('utf8');
  const read = await readModule(dir, ownFile);
  if ('problem' in read)
    return { own: '', ownFile, builtIn, yaml, sayable: false, version: 0 };
  const said = toSentences(read.module, ontologyOf([read.module], base));
  return {
    own: said.text,
    ownFile,
    builtIn,
    yaml,
    sayable: said.sayable,
    version: read.module.version,
  };
}

/** A module typed as its file, or the one sentence that says why it is not one. */
function moduleOfYaml(yaml: string, name: string): OntologyModule | string {
  let raw: unknown;
  try {
    raw = parse(yaml);
  } catch {
    return 'The file is not valid YAML.';
  }
  const parsed = ModuleSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return `The module has the wrong shape${issue.path.length > 0 ? ` at ${issue.path.join('.')}` : ''}.`;
  }
  if (parsed.data.module !== name)
    return `The module must be called "${name}".`;
  return parsed.data;
}

/** The pages that have a finding. */
const unfit = (issues: { page: string }[]) =>
  new Set(issues.map((i) => i.page).filter((p) => p.startsWith('wiki/')));

/**
 * What the brain would be with this text as its own module, nothing written: the lines that cannot be read, or the
 * tab's data for the draft and how many pages that fit now would stop fitting.
 */
export async function checkDraft(
  dir: string,
  brainName: string,
  text: string,
  state: MapState,
  /** The text is the module's file, not sentences. */
  asYaml = false,
  /**
   * What the caller keeps of the brain as saved from one check to the next, until the brain changes: the pages that
   * do not fit its ontology now, worked out here when absent.
   */
  known: { unfit?: ReadonlySet<string> } = {},
): Promise<
  { problems: SentenceProblem[] } | { map: OntologyMap; stopFitting: number }
> {
  const name = ownModuleName(brainName);
  const ownFile = fileOf(name);
  const others = await otherModules(dir, ownFile);
  let read: { module: OntologyModule } | { problems: SentenceProblem[] };
  if (asYaml) {
    const m = moduleOfYaml(text, name);
    read =
      typeof m === 'string'
        ? { problems: [{ line: 1, text: '', hint: m }] }
        : { module: m };
  } else
    read = fromSentences(
      text,
      name,
      1,
      ontologyOf(others.modules.map((m) => m.module)),
    );
  if ('problems' in read) return read;
  const draft = buildOntology(
    [...others.modules, { file: ownFile, module: read.module }],
    [...others.problems],
  );
  const mine = draft.problems.filter((p) => p.file === ownFile);
  if (mine.length > 0)
    return {
      problems: mine.map((p) => ({ line: 1, text: '', hint: p.detail })),
    };
  const pages = await readPages(dir);
  if (!known.unfit) {
    const now = await loadOntology(dir);
    known.unfit = unfit(
      validateOntology(now.ontology, now.problems, pages).issues,
    );
  }
  const before = known.unfit;
  const check = validateOntology(draft.ontology, draft.problems, pages);
  const after = unfit(check.issues);
  return {
    map: ontologyMapFrom(draft.ontology, check, pages, state),
    stopFitting: [...after].filter((p) => !before.has(p)).length,
  };
}

/** Writes the own module and commits it as a new generation of the ontology; everything is put back when it fails. */
function writeModule(
  dir: string,
  git: Git,
  brainName: string,
  make: (
    existing: OntologyModule | null,
    name: string,
  ) => Promise<OntologyModule>,
  now: Date,
  /** The module's version the edit started from; a module changed since is not overwritten. */
  base?: number,
): Promise<void> {
  return withBrainGit(dir, async () => {
    if ((await readProposal(dir)).status !== 'none')
      throw new Error('Accept or dismiss the waiting proposal first.');
    const name = ownModuleName(brainName);
    const file = fileOf(name);
    const abs = absPath(dir, file);
    const edited = await git.run(dir, [
      '--literal-pathspecs',
      'status',
      '--porcelain',
      '--',
      file,
    ]);
    if (edited.trim())
      throw new Error(
        `${file} has a change that is not committed; keep or undo it first.`,
      );
    const was = await readOrNull(abs);
    let existing: OntologyModule | null = null;
    if (was !== null) {
      const m = await readModule(dir, file);
      if ('module' in m) existing = m.module;
    }
    if (base !== undefined && (existing?.version ?? 0) !== base)
      throw new Error(
        'The ontology changed since you started editing. Undo changes to see it as it is now, then make your edit again.',
      );
    const made = await make(existing, name);
    const module = { ...made, version: (existing?.version ?? 0) + 1 };
    if (
      existing !== null &&
      JSON.stringify(canonicalModule({ ...existing, version: 0 })) ===
        JSON.stringify(canonicalModule({ ...module, version: 0 }))
    )
      throw new Error('Nothing changed.');

    const before = await loadOntology(dir);
    await putBytes(abs, Buffer.from(moduleYaml(module), 'utf8'));
    const key = (p: OntologyProblem) => `${p.file}\n${p.detail}`;
    const known = new Set(before.problems.map(key));
    const fresh = (await loadOntology(dir)).problems.find(
      (p) => !known.has(key(p)),
    );
    if (fresh) {
      await putBytes(abs, was);
      throw new Error(`The ontology could not be saved: ${fresh.detail}`);
    }
    const record = await readRecord(dir);
    try {
      await commitWithRecord(
        git,
        dir,
        {
          ...record,
          // Nothing waits to be tagged after a hand edit: tagging is a person's choice (Tag pages).
          offered: await wikiPages(dir),
          unsure: [],
          failed: [],
          failedAt: null,
          backfill: false,
          acceptedAt: now.toISOString(),
        },
        [file],
        ONTOLOGY_EDITED_MESSAGE,
      );
    } catch (e) {
      await putBytes(abs, was);
      throw e;
    }
  });
}

/**
 * Saves the sentences as the brain's own module, in one commit (`Brain: ontology edited`) that starts a new
 * generation: the record's lists are emptied and `acceptedAt` is now, so Take back puts this save back and tagging
 * starts over only when a person asks. Refused with one sentence, nothing changed, when a line cannot be read, a
 * proposal waits, the module file has a change not committed, nothing changed, or the result does not load.
 */
export function saveOntologyText(
  dir: string,
  git: Git,
  brainName: string,
  text: string,
  now: Date,
  base?: number,
): Promise<void> {
  return writeModule(
    dir,
    git,
    brainName,
    async (_existing, name) => {
      const others = await otherModules(dir, fileOf(name));
      const read = fromSentences(
        text,
        name,
        1,
        ontologyOf(others.modules.map((m) => m.module)),
      );
      if ('problems' in read) {
        const p = read.problems[0];
        throw new Error(`Line ${p.line} cannot be read. ${p.hint}`);
      }
      return read.module;
    },
    now,
    base,
  );
}

/** The same save for a module edited as its file, for one the sentences cannot say. */
export function saveOntologyYaml(
  dir: string,
  git: Git,
  brainName: string,
  yaml: string,
  now: Date,
  base?: number,
): Promise<void> {
  return writeModule(
    dir,
    git,
    brainName,
    async (_existing, name) => {
      const m = moduleOfYaml(yaml, name);
      if (typeof m === 'string') throw new Error(m);
      return m;
    },
    now,
    base,
  );
}
