import { andList } from '../../../../shared/text';
import type {
  OntologyKind,
  OntologyMap,
  OntologyQuestion,
} from '../../../../shared/brainOntologyMap';
import { nameWords } from '../../../../shared/ontologySentences';
import { PROJECT_TYPE, REPOSITORY_TYPE } from '../../../../shared/projectPages';
import { SERVICE_TYPE, SYSTEM_TYPE } from '../../../../shared/shelliePages';

/** What each part of the Ontology tab is and counts, for its information icons. */
export const ONTOLOGY_HELP =
  'The ontology says which kinds of pages and facts this brain holds and how they connect. The agents follow it when they write, and Shellie checks every page against it. You read and change it here as plain sentences; Shellie keeps it for the agents as a file in the brain.';
export const DESCRIBE_HELP =
  'You write, in the sentences Shellie knows, which kinds this brain has, what each must or may have, and how they connect. Built-in kinds come with every brain and cannot be changed here, but you can add to one: “A … must also have a ….” Nothing changes in the brain until you save.';
export const ADD_HELP =
  'A built-in kind keeps everything it has; your own text can ask more of it, for this brain only. The sentence is written in your text, where you change it to what you need. Pages of the kind that lack it then stop fitting until they are tagged.';
export const CHECK_HELP =
  'Shellie compares every page with the sentences, without AI, so it is instant and costs nothing. A page does not fit when it lacks something a sentence says it must have, or names something that does not exist. The count is pages, each counted once.';
export const TAG_HELP =
  'An agent reads the pages and fills in what the sentences ask for, from what each page already says. It runs in batches of 15 pages, costs tokens and stays under this brain’s daily limit. New pages are written this way from the start.';
export const TAG_UNFIT_HELP =
  'Only the pages the check has a finding on. The cheapest: the agent reads those pages and nothing else.';
export const TAG_ALL_HELP =
  'Every page of the brain, as after accepting a proposal. Use it after adding a kind: this is how pages that are really of the new kind get tagged as it. It reads every page, so it costs the most.';
export const MEANING_HELP =
  'For the kind you chose: how many pages or facts of it this brain has, counted by Shellie’s check, and for each page whether it fits its sentences. While you type, it shows what the brain would be after saving.';

export type OntologyDecision = 'keep' | 'drop' | 'same';

/** A candidate's first choice: the same as the kind it looks like, else keep. */
export const firstDecision = (k: OntologyKind): OntologyDecision =>
  k.sameAs ? 'same' : 'keep';

/** The kind's name as a person reads it. */
export const kindWords = (name: string) => nameWords(name);

/** Shellie's own kinds as a list shows them: their plain names, never the module's (`shellieRepository`). */
const SHELLIE_KIND_LABELS: Readonly<Record<string, string>> = {
  [PROJECT_TYPE]: 'Project',
  [REPOSITORY_TYPE]: 'Repository',
  [SERVICE_TYPE]: 'Service',
  [SYSTEM_TYPE]: 'System',
};

/** The kind's name where a list shows it (the sentences keep `kindWords`). */
export const kindLabel = (name: string) =>
  SHELLIE_KIND_LABELS[name] ?? kindWords(name);

/** How a kind is marked in the list. */
export function kindTag(k: OntologyKind): string {
  if (k.proposed) return 'proposed';
  const added = k.extended ? ', added to' : '';
  if (k.kind === 'record')
    return k.own ? 'yours, a fact' : `fact in a page${added}`;
  return k.own ? 'yours' : `built in${added}`;
}

/** The pages with at least one thing that does not fit, each once. */
export function unfitPages(map: OntologyMap): string[] {
  const out = new Set<string>();
  for (const k of map.kinds)
    for (const p of k.inside) if (p.missing > 0) out.add(p.page);
  return [...out];
}

/** Every page the brain's kinds stand in, each once. */
export function allPages(map: OntologyMap): number {
  if (map.backfill) return map.backfill.total;
  const out = new Set<string>();
  for (const k of map.kinds) for (const p of k.inside) out.add(p.page);
  return out.size;
}

/**
 * The answer to a question, from the check's count, saying what it counts by the question's rule: `15 of 23 mapping
 * pages have no decided by` (missing), `9 of 58 field items have none` (incoming: nothing points at them), `All 5
 * risk items have one.` when none fails. Names come from the data.
 */
export function answerWords(map: OntologyMap, q: OntologyQuestion): string {
  const name = kindWords(q.type);
  const page = map.kinds.find((x) => x.name === q.type)?.kind === 'page';
  const unit = (n: number) =>
    `${name} ${page ? 'page' : 'item'}${n === 1 ? '' : 's'}`;
  if (q.total === 0) return `No ${unit(2)} yet`;
  if (q.failing === 0)
    return q.total === 1
      ? `The one ${unit(1)} has one.`
      : `All ${q.total} ${unit(q.total)} have one.`;
  const verb = q.failing === 1 ? 'has' : 'have';
  const what = q.rule === 'missing' ? `no ${kindWords(q.about)}` : 'none';
  return `${q.failing} of ${q.total} ${unit(q.total)} ${verb} ${what}`;
}

/** What main's Propose again takes (`cleanQuestions` in src/main/brain/ontology/accept.ts): checked here first. */
export const MAX_QUESTIONS = 5;
const MAX_QUESTION_LENGTH = 200;

/** The editor's text kept to five questions of 200 characters, cut as typed. */
export function fitQuestions(text: string): string {
  const out: string[] = [];
  let asked = 0;
  for (const line of text.split('\n')) {
    if (line.trim()) {
      if (asked === MAX_QUESTIONS) break;
      asked++;
    }
    out.push(line.slice(0, MAX_QUESTION_LENGTH));
  }
  return out.join('\n');
}

/** Why the questions cannot be sent (a backtick or `@` on a line), or null when they can. */
export function questionsProblem(text: string): string | null {
  const bad = text
    .split('\n')
    .flatMap((l, i) => (/[`@]/.test(l) ? [i + 1] : []));
  if (!bad.length) return null;
  const which =
    bad.length === 1
      ? `Line ${bad[0]} has`
      : `Lines ${andList(bad.map(String))} have`;
  return `${which} a backtick or @, which Shellie cannot pass on.`;
}

/** Why an ontology job waits: the runner pauses the brain's jobs once its tokens today reach its cap. */
export const CAP_PAUSE = 'paused: this brain reached its daily limit';
