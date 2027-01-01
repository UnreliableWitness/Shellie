import {
  brainAgentOf,
  brainModelString,
  claudeModelOf,
  CODEX_BOT,
  codexModelOf,
} from './agentModel';
import {
  opencodeModelArg,
  type BrainAgent,
  type BrainJobKind,
  type BrainModel,
  type BrainOptions,
} from './brain';

/** The kinds of work a brain can have a model of its own for; every job belongs to exactly one. */
export const BRAIN_WORK = [
  'reading',
  'questions',
  'wiki',
  'pictures',
  'checking',
  'structure',
  'connections',
  'writing',
] as const;
export type BrainWork = (typeof BRAIN_WORK)[number];
export const isBrainWork = (w: unknown): w is BrainWork =>
  (BRAIN_WORK as readonly unknown[]).includes(w);

export const BRAIN_WORK_LABELS: Record<BrainWork, string> = {
  reading: 'Reading what you add and finished work',
  questions: 'Answering questions',
  wiki: 'Following the wiki',
  pictures: 'Looking at pictures',
  checking: 'Checking and repairing',
  structure: 'Structure',
  connections: 'Connections',
  writing: 'Long reads and weekly summaries',
};

export const WORK_OF: Record<BrainJobKind, BrainWork> = {
  capture: 'reading',
  lessons: 'reading',
  ways: 'reading',
  retract: 'reading',
  settle: 'reading',
  sync: 'wiki',
  pictures: 'pictures',
  lint: 'checking',
  tidy: 'checking',
  ontology: 'structure',
  steps: 'structure',
  link: 'connections',
  relate: 'connections',
  write: 'writing',
  digest: 'writing',
};

type Models = Pick<
  BrainOptions,
  | 'agent'
  | 'model'
  | 'opencodeModel'
  | 'codexModel'
  | 'newerAgent'
  | 'workModels'
>;

/** The model a person chose for this work; null when none, or one of the agent the brain no longer runs on. */
export function chosenWorkModel(o: Models, work: BrainWork): string | null {
  const m = o.workModels?.[work];
  return m && brainAgentOf(m) === o.agent ? m : null;
}

const STANDARD: Record<BrainAgent, Partial<Record<BrainWork, string>>> = {
  claude: { connections: 'claude-code:haiku' },
  opencode: {},
  codex: {},
};
/**
 * What the work runs on without a choice: the brain's model, but Haiku for connections on Claude Code (the owner's
 * call, 2026-12-21: it reads and names, which Haiku does well and cheaply). Null: the agent's own default.
 */
export const standardWorkModel = (o: Models, work: BrainWork): string | null =>
  STANDARD[o.agent][work] ?? brainModelString(o);

/**
 * The model the work runs on, as agent and model in one string; null leaves it to the agent, or there is none
 * (`brainModelString`).
 */
export const workModel = (o: Models, work: BrainWork): string | null =>
  o.newerAgent
    ? null
    : (chosenWorkModel(o, work) ?? standardWorkModel(o, work));

/** The same as Claude Code's `--model`; the brain's Claude model while the brain is on OpenCode. */
export const claudeWorkModel = (o: Models, work: BrainWork): BrainModel =>
  claudeModelOf(workModel(o, work)) ?? o.model;
/** The same as OpenCode's `-m`; null: its own default. */
export const opencodeWorkModel = (o: Models, work: BrainWork): string | null =>
  o.agent === 'opencode'
    ? opencodeModelArg(workModel(o, work))
    : opencodeModelArg(o.opencodeModel);

/** The same by Codex's own name; null: the first model that Codex lists. */
export const codexWorkModel = (o: Models, work: BrainWork): string | null =>
  codexModelOf(
    o.agent === 'codex'
      ? workModel(o, work)
      : `${CODEX_BOT}${o.codexModel ?? ''}`,
  );

/** All of Codex's models are paid to OpenAI, so without one its agent alone says what is paid from. */
const paid = (o: Models, model: string | null): string | null =>
  model ?? (o.agent === 'codex' && !o.newerAgent ? CODEX_BOT : null);
/** The model that says what the brain itself is paid from. */
export const paidModel = (o: Models): string | null =>
  paid(o, brainModelString(o));
/** The same for one kind of its work. */
export const paidWorkModel = (o: Models, work: BrainWork): string | null =>
  paid(o, workModel(o, work));

/** Every model the brain's work and dreams run on, each once, as `paidWorkModel` names them. */
export const brainModels = (o: Models): (string | null)[] => [
  ...new Set([paidModel(o), ...BRAIN_WORK.map((w) => paidWorkModel(o, w))]),
];

/** The options that change for this choice. `work` null: the brain's own agent and model. `model` null: as standard. */
export function brainModelPatch(
  o: Models,
  work: BrainWork | null,
  model: string | null,
): Partial<BrainOptions> {
  if (work) {
    const { [work]: _was, ...rest } = o.workModels ?? {};
    return { workModels: model ? { ...rest, [work]: model } : rest };
  }
  const agent = model ? brainAgentOf(model) : null;
  // None of its agents has this model: the brain stays as it is.
  if (!model || agent === null) return {};
  // A person's choice takes the place of an agent only a newer Shellie knows.
  const chosen = { newerAgent: undefined, agent };
  switch (agent) {
    case 'claude':
      return { ...chosen, model: claudeModelOf(model)! };
    case 'opencode':
      return { ...chosen, opencodeModel: model };
    case 'codex':
      return { ...chosen, codexModel: codexModelOf(model)! };
  }
}
