import { knownTool, rangeWords } from '../../../../shared/projectNeeds';
import type { RepositorySuggestion } from '../../../../shared/projectRelations';
import { withRelation, linesOf, type RepositoryDraft } from './partDraft';
import { RELATION_PHRASE, ROLE_PHRASE } from './partWords';
import { readVersion, writeVersion } from './versionChoice';

/** The parts a relation may name, by identity: those with a page in the brain, to their page path. */
export type Targets = ReadonlyMap<string, string>;

/** One thing Shellie suggests for a part, asked as a yes/no question; Yes puts it in the draft (`apply`). */
export type Question = {
  id: string;
  ask: string;
  reason: string;
  apply: (d: RepositoryDraft) => RepositoryDraft;
};

/** What a question is about, for the count of answers (never the part or the value). */
export const questionKind = (q: Question): string => q.id.split(' ')[0];

const toolKey = (tool: string) =>
  knownTool(tool)?.id ?? tool.trim().toLowerCase();

/** Two ranges that say the same in the form's controls (`>= 22` and `>=22`). */
const sameRange = (a: string, b: string) =>
  writeVersion(readVersion(a)).trim() === writeVersion(readVersion(b)).trim();

/** "Node 22 or newer", or "Docker" when any version does. */
const needWords = (tool: string, range: string) => {
  const name = knownTool(tool)?.name ?? tool.trim();
  return readVersion(range).kind === 'any'
    ? name
    : `${name} ${rangeWords(range)}`;
};

/**
 * A part's suggestions as questions, each with its reason: its role, its line, each program it needs, each relation to
 * a part in the brain. What the draft already says is left out, and so is a relation to a part not in the brain.
 */
export function questionsOf(
  s: RepositorySuggestion,
  d: RepositoryDraft,
  targets: Targets,
  nameOf: (id: string) => string | null,
): Question[] {
  const name = nameOf(s.repository) ?? 'this part';
  const out: Question[] = [];
  const role = s.role;
  if (role && d.facts.role !== role.value)
    out.push({
      id: 'role',
      ask: `Is this right? ${ROLE_PHRASE[role.value].we.replace(/\bit\b/i, name)}.`,
      reason: role.reason,
      apply: (x) => ({ ...x, facts: { ...x.facts, role: role.value } }),
    });
  const summary = s.summary;
  if (summary && d.summary.trim() !== summary.value.trim())
    out.push({
      id: 'summary',
      ask: `Is this what ${name} is for? ${summary.value}`,
      reason: summary.reason,
      apply: (x) => ({ ...x, summary: summary.value }),
    });
  for (const n of s.needs) {
    const key = toolKey(n.tool);
    const has = d.facts.needs.find((m) => toolKey(m.tool) === key);
    if (has && sameRange(has.range, n.range)) continue;
    out.push({
      id: `need ${key}`,
      ask: `Is this right? ${name} needs ${needWords(n.tool, n.range)}.`,
      reason: n.reason,
      apply: (x) => {
        const i = x.facts.needs.findIndex((m) => toolKey(m.tool) === key);
        const needs =
          i < 0
            ? [...x.facts.needs, { tool: n.tool, range: n.range }]
            : x.facts.needs.map((m, j) =>
                j === i ? { ...m, range: n.range } : m,
              );
        return { ...x, facts: { ...x.facts, needs } };
      },
    });
  }
  for (const r of s.relations) {
    const path = targets.get(r.repository);
    const other = nameOf(r.repository);
    if (!path || !other) continue;
    if (linesOf(d).some((l) => l.relation === r.relation && l.to === path))
      continue;
    out.push({
      id: `relation ${r.relation} ${r.repository}`,
      ask: `Is this right? ${name} ${RELATION_PHRASE[r.relation]} ${other}.`,
      reason: r.reason,
      apply: (x) => withRelation(x, r.relation, path),
    });
  }
  return out;
}

/** The parts a suggestion relates to that are not in the brain yet: Shellie cannot ask about those. */
export const notInBrain = (
  s: RepositorySuggestion,
  targets: Targets,
  nameOf: (id: string) => string | null,
): string[] => [
  ...new Set(
    s.relations.flatMap((r) => {
      const other = nameOf(r.repository);
      return !targets.has(r.repository) && other ? [other] : [];
    }),
  ),
];

/**
 * Shellie's suggestions for a part, as questions: what it suggests, why, Yes and No. Yes puts it in the form; nothing
 * is saved before Save. No holds while the app runs.
 */
export function SuggestionQuestions({
  questions,
  busy = false,
  notRead = false,
  notInBrain = [],
  onAnswer,
  onNoToAll,
}: {
  questions: Question[];
  busy?: boolean;
  /** The part was not on the computer that asked: Shellie did not read it. */
  notRead?: boolean;
  /** Parts a suggestion names that are not in the brain yet. */
  notInBrain?: string[];
  onAnswer: (q: Question, yes: boolean) => void;
  /** No to every question shown; offered from two questions on. */
  onNoToAll?: () => void;
}) {
  if (questions.length === 0 && notInBrain.length === 0) return null;
  return (
    <div className="part-questions small">
      {notRead && questions.length > 0 && (
        <p className="muted">
          Shellie did not read this part: it was not on the computer that asked.
        </p>
      )}
      {questions.map((q) => {
        const adds = q.id.startsWith('need') || q.id.startsWith('relation');
        return (
          <div
            key={q.id}
            className="part-question"
            role="group"
            aria-label={q.ask}
          >
            <div>
              <strong>{q.ask}</strong>
              <div className="muted">
                Shellie suggests this because: {q.reason}
              </div>
            </div>
            <div className="actions actions-start">
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => onAnswer(q, true)}
              >
                {adds ? 'Yes, add it' : 'Yes, use it'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onClick={() => onAnswer(q, false)}
              >
                No
              </button>
            </div>
          </div>
        );
      })}
      {notInBrain.length > 0 && (
        <p className="muted">
          {notInBrain.join(', ')} {notInBrain.length === 1 ? 'is' : 'are'} not
          in the brain yet, so Shellie does not ask about{' '}
          {notInBrain.length === 1 ? 'it' : 'them'}.
        </p>
      )}
      {onNoToAll && questions.length > 1 && (
        <div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy}
            onClick={onNoToAll}
          >
            No to all
          </button>
        </div>
      )}
    </div>
  );
}
