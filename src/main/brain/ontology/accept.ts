import { z } from 'zod';
import type { OntologyModule } from '../../../shared/brainOntology';
import type { GitClient } from '../../services/GitClient';
import {
  ONTOLOGY_ACCEPTED_MESSAGE,
  ONTOLOGY_ASKED_AGAIN_MESSAGE,
  ONTOLOGY_DISMISSED_MESSAGE,
} from '../brainCommits';
import { withBrainGit } from '../gitMutex';
import { absPath } from '../paths';
import { slugify } from '../sourceFile';
import {
  commitPaths,
  commitWithRecord,
  putBytes,
  readOrNull,
  unsafePage,
} from './hooks';
import { loadOntology, readModule } from './modules';
import {
  moduleFromProposal,
  moduleYaml,
  PROPOSAL_FILE,
  readProposal,
  readRecord,
  type Decision,
  type Skipped,
} from './proposal';

type Git = Pick<GitClient, 'run'>;

/** The questions a person may give with Propose again. */
export const MAX_QUESTIONS = 5;
export const MAX_QUESTION_LENGTH = 200;

/** The brain's own module: the slug of its name, `brain` when that is empty or would be Shellie's `core`. */
export function ownModuleName(brainName: string): string {
  const slug = slugify(brainName);
  return slug === '' || slug === 'core' ? 'brain' : slug;
}

const moduleFile = (name: string) => `ontology/${name}.yaml`;

/** Accept's refusal when the proposal on disk is not the one the person decided on. */
export const PROPOSAL_CHANGED =
  'The proposal changed. Look at it again before you accept.';

/**
 * Accepts the waiting proposal: Shellie (no agent) writes or extends `ontology/<slug of the brain's name>.yaml` from
 * the kept candidates, removes the proposal and starts the record's lists afresh (`acceptedAt`) for the back-fill, in
 * one commit (`Brain: ontology accepted`) of exactly those three paths. Refused with one sentence, nothing changed,
 * when there is no usable proposal, the one waiting is not the one the person decided on (`at`), the module file has a change not committed or does not load, or nothing kept
 * can be added. `skipped` says what was left out and why.
 */
export function acceptProposal(
  dir: string,
  git: Git,
  brainName: string,
  decisions: Record<string, Decision>,
  at: string,
  now: Date,
): Promise<{ module: OntologyModule; skipped: Skipped[] }> {
  return withBrainGit(dir, async () => {
    const read = await readProposal(dir);
    if (read.status === 'none')
      throw new Error('There is no proposal to accept.');
    if (read.status === 'invalid') throw new Error(read.detail);
    // Choices made on another proposal (a newer one arrived, by a sync or a run) are not applied to this one by name.
    if (read.proposal.at !== at) throw new Error(PROPOSAL_CHANGED);

    const name = ownModuleName(brainName);
    const file = moduleFile(name);
    const abs = absPath(dir, file);
    // A person's change to the module not committed yet would be committed as the accept, and a take back would undo it.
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
      if ('problem' in m)
        throw new Error(`${file} cannot be extended: ${m.problem}`);
      if (m.module.module !== name)
        throw new Error(
          `${file} cannot be extended: the module in it is called "${m.module.module}".`,
        );
      existing = m.module;
    }

    const before = await loadOntology(dir);
    const others = Object.values(before.ontology.types).filter(
      (t) => t.module !== name,
    );
    const otherRelations = Object.values(before.ontology.relations).filter(
      (r) => r.module !== name,
    );
    const { module, skipped } = moduleFromProposal(
      read.proposal,
      decisions,
      name,
      existing,
      {
        types: new Set(others.map((t) => t.name)),
        relations: new Set(otherRelations.map((r) => r.name)),
      },
    );
    const added = (after: object, then: object | undefined) =>
      Object.keys(after).filter((k) => !then || !Object.hasOwn(then, k)).length;
    if (
      added(module.types, existing?.types) === 0 &&
      added(module.relations, existing?.relations) === 0
    )
      throw new Error('Keep at least one candidate Shellie can add.');

    const proposalFile = absPath(dir, PROPOSAL_FILE);
    const proposalWas = await readOrNull(proposalFile);
    const putBack = async () => {
      await putBytes(abs, was);
      await putBytes(proposalFile, proposalWas);
    };
    await putBytes(abs, Buffer.from(moduleYaml(module), 'utf8'));
    // Only a problem the new text brings, in any module (another may name a type it now defines): one there was
    // already is the person's to fix.
    const key = (p: { file: string; detail: string }) =>
      `${p.file}\n${p.detail}`;
    const known = new Set(before.problems.map(key));
    const fresh = (await loadOntology(dir)).problems.find(
      (p) => !known.has(key(p)),
    );
    if (fresh) {
      await putBack();
      throw new Error(`The module could not be written: ${fresh.detail}`);
    }
    await putBytes(proposalFile, null);
    const record = await readRecord(dir);
    try {
      await commitWithRecord(
        git,
        dir,
        {
          ...record,
          offered: [],
          unsure: [],
          failed: [],
          failedAt: null,
          acceptedAt: now.toISOString(),
        },
        [file, PROPOSAL_FILE],
        ONTOLOGY_ACCEPTED_MESSAGE,
      );
    } catch (e) {
      await putBack();
      throw e;
    }
    return { module, skipped };
  });
}

/** Dismisses the waiting proposal: removed, `dismissedAt` stamped, one commit (`Brain: ontology dismissed`). */
export function dismissProposal(
  dir: string,
  git: Git,
  now: Date,
): Promise<void> {
  return withBrainGit(dir, async () => {
    if ((await readProposal(dir)).status === 'none')
      throw new Error('There is no proposal to dismiss.');
    const file = absPath(dir, PROPOSAL_FILE);
    const was = await readOrNull(file);
    await putBytes(file, null);
    const record = await readRecord(dir);
    try {
      await commitWithRecord(
        git,
        dir,
        { ...record, dismissedAt: now.toISOString() },
        [PROPOSAL_FILE],
        ONTOLOGY_DISMISSED_MESSAGE,
      );
    } catch (e) {
      await putBytes(file, was);
      throw e;
    }
  });
}

/**
 * A person's questions for Propose again: each trimmed, empty ones dropped, at most five of at most 200 characters.
 * A backtick or an `@` is refused: OpenCode's `--command` would run or attach it.
 */
export function cleanQuestions(questions: unknown): string[] {
  const r = z.array(z.string()).safeParse(questions);
  if (!r.success) throw new Error('The questions could not be read.');
  const out = r.data.map((q) => q.trim()).filter(Boolean);
  if (out.length > MAX_QUESTIONS)
    throw new Error(`Ask at most ${MAX_QUESTIONS} questions.`);
  if (out.some((q) => q.length > MAX_QUESTION_LENGTH))
    throw new Error(
      `A question may be at most ${MAX_QUESTION_LENGTH} characters long.`,
    );
  if (out.some(unsafePage))
    throw new Error('A question may not contain a backtick or an @.');
  return out;
}

/** Removes the waiting proposal before another is asked for, in a commit of its own; nothing when none waits. */
export function setProposalAside(dir: string, git: Git): Promise<void> {
  return withBrainGit(dir, async () => {
    const file = absPath(dir, PROPOSAL_FILE);
    const was = await readOrNull(file);
    if (was === null) return;
    await putBytes(file, null);
    try {
      await commitPaths(
        git,
        dir,
        [PROPOSAL_FILE],
        ONTOLOGY_ASKED_AGAIN_MESSAGE,
      );
    } catch (e) {
      await putBytes(file, was);
      throw e;
    }
  });
}
