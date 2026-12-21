import { useState } from 'react';
import { FIELD_WORDS, ROLE_WORDS } from '../../../../shared/projectPages';
import type {
  RelateStatus,
  RepositorySuggestion,
} from '../../../../shared/projectRelations';
import { compact, eur } from '../../../format';
import { HelpTip } from '../../ui';
import type { RepositoryDraft } from './ProjectRepository';
import { AgentSetupLine, JobFailure } from '../JobFailure';
import type { BrainAgent, BrainJob } from '../../../../shared/brain';

/** The repositories a relation may name, by identity: those with a page in the brain, to their page path. */
export type Targets = ReadonlyMap<string, string>;

const sameTool = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A card's draft with the agent's suggestions laid in, as an unsaved edit: the role when it has none, the line on what
 * it is for when it is empty, needs for tools it does not list, relations to repositories in the brain it does not
 * have. A relation to a repository that is not in the brain is left out.
 */
export function withSuggestion(
  draft: RepositoryDraft,
  s: RepositorySuggestion,
  targets: Targets,
): RepositoryDraft {
  const facts = { ...draft.facts };
  if (facts.role === null && s.role) facts.role = s.role.value;
  const needs = [...facts.needs];
  for (const n of s.needs)
    if (!needs.some((m) => sameTool(m.tool, n.tool)))
      needs.push({ tool: n.tool, range: n.range });
  facts.needs = needs;
  for (const r of s.relations) {
    const path = targets.get(r.repository);
    if (path && !facts[r.relation].includes(path))
      facts[r.relation] = [...facts[r.relation], path].sort();
  }
  return {
    facts,
    summary:
      s.summary && draft.summary.trim() === ''
        ? s.summary.value
        : draft.summary,
  };
}

/**
 * The draft with what the suggestions laid in taken out again (Dismiss): each value back to where the card started
 * where it still holds the suggested one. What the person changed by hand stays.
 */
export function withoutSuggestion(
  draft: RepositoryDraft,
  start: RepositoryDraft,
  s: RepositorySuggestion,
  targets: Targets,
): RepositoryDraft {
  const facts = { ...draft.facts };
  if (s.role && facts.role === s.role.value && start.facts.role === null)
    facts.role = null;
  facts.needs = facts.needs.filter(
    (n) =>
      start.facts.needs.some((m) => sameTool(m.tool, n.tool)) ||
      !s.needs.some((m) => sameTool(m.tool, n.tool) && m.range === n.range),
  );
  for (const r of s.relations) {
    const path = targets.get(r.repository);
    if (path && !start.facts[r.relation].includes(path))
      facts[r.relation] = facts[r.relation].filter((p) => p !== path);
  }
  return {
    facts,
    summary:
      s.summary && draft.summary === s.summary.value
        ? start.summary
        : draft.summary,
  };
}

/** One suggestion: what it says, then why, in quieter words. */
function Line({ what, why }: { what: string; why: string }) {
  return (
    <li>
      <span>{what}</span> <span className="muted">{why}</span>
    </li>
  );
}

/**
 * What the agent suggested for one repository, each with its reason, under the card's facts. The suggestions are already
 * laid into the card as an unsaved edit; Dismiss takes them out again.
 */
export function RepositorySuggestions({
  suggestion,
  name,
  nameOf,
  targets,
  summaryNow,
  busy,
  onUseSummary,
  onDismiss,
}: {
  suggestion: RepositorySuggestion;
  /** The repository's name on screen. */
  name: string;
  /** Another repository's name on screen, by identity; null when it is not in the view. */
  nameOf: (identity: string) => string | null;
  targets: Targets;
  /** The card's line on what the repository is for, as shown now. */
  summaryNow: string;
  busy: boolean;
  onUseSummary: (line: string) => void;
  onDismiss: () => void;
}) {
  const s = suggestion;
  const relations = s.relations.flatMap((r) => {
    const other = nameOf(r.repository);
    return other ? [{ ...r, other }] : [];
  });
  return (
    <div
      className="brain-project-suggested small"
      role="group"
      aria-label={`Suggested for ${name}`}
    >
      <div className="brain-project-suggested-head">
        <strong>Suggested by the agent</strong>
        <span className="muted">
          {' '}
          Nothing is saved until you save this repository.
        </span>
      </div>
      {!s.read && (
        <p className="muted">
          Not read: this repository is not on the computer that ran the pass.
        </p>
      )}
      <ul className="brain-project-list">
        {s.role && (
          <Line
            what={`Role: ${ROLE_WORDS[s.role.value]}.`}
            why={s.role.reason}
          />
        )}
        {s.summary && (
          <li>
            <span>What it is for: {s.summary.value}</span>{' '}
            <span className="muted">{s.summary.reason}</span>
            {summaryNow.trim() !== '' &&
              summaryNow.trim() !== s.summary.value && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onUseSummary(s.summary!.value)}
                >
                  Use this line
                </button>
              )}
          </li>
        )}
        {s.needs.map((n) => (
          <Line
            key={`${n.tool} ${n.range}`}
            what={`Needs ${n.tool} ${n.range}.`}
            why={n.reason}
          />
        ))}
        {relations.map((r) => (
          <li key={`${r.relation} ${r.repository}`}>
            <span>
              {FIELD_WORDS[r.relation]} {r.other}.
            </span>{' '}
            <span className="muted">
              {r.reason}
              {!targets.has(r.repository) &&
                ` ${r.other} is not in the brain yet, so this was left out.`}
            </span>
          </li>
        ))}
      </ul>
      <div className="actions actions-start">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy}
          onClick={onDismiss}
        >
          Dismiss suggestions
        </button>
      </div>
    </div>
  );
}

/** What the pass reads and what such a pass cost before on this brain. */
export const RELATE_READS =
  "An agent reads each repository's README, manifest files and top-level folders, from the folders on this computer, and suggests roles, what each is for, needs and relations. Nothing is saved until you save a repository.";

/** What the cost line is made of (the owner's rule: a screen says what its tokens and cost are). */
export const RELATE_COST_HELP =
  "The tokens are everything the agent used on the last pass on this brain (input, output and cache), as Shellie's cost ledger recorded them on this computer. The cost is those tokens priced with Shellie's rate table, in euros. A new pass costs about as much, more with more or larger repositories.";

/** The cost line: what the last pass on this brain cost here, or that there is no figure yet. */
export const lastPassWords = (last: RelateStatus['lastPass']): string =>
  last
    ? `The last one on this brain cost ${eur(last.costEur)} (${compact(last.tokens)} tokens).`
    : 'No figure yet.';

/**
 * The Project view's "Work out how these repositories relate": the button, what it reads and costs, the pass under way,
 * a refusal, and Dismiss all while suggestions wait.
 */
export function RelatePass({
  status,
  running,
  asking,
  error,
  failed = null,
  agent = 'claude',
  connectionId = null,
  waiting,
  onAsk,
  onDismissAll,
}: {
  status: RelateStatus | null;
  running: boolean;
  asking: boolean;
  /** A refusal of the pass's own, or why asking failed: shown as it is. */
  error: string | null;
  /** The last pass's job when it failed otherwise: shown by its reason, with its fix. */
  failed?: BrainJob | null;
  /** The brain's agent: a line under the button says when the last setup check found it cannot run here. */
  agent?: BrainAgent;
  connectionId?: string | null;
  /** How many repositories have suggestions waiting. */
  waiting: number;
  onAsk: () => void;
  onDismissAll: () => void;
}) {
  // Dismiss all asks once, in place.
  const [sure, setSure] = useState(false);
  return (
    <section
      className="brain-project-card brain-project-relate"
      aria-label="How these repositories relate"
    >
      <div className="actions actions-start">
        <button
          type="button"
          className="btn btn-sm"
          disabled={running || asking}
          onClick={onAsk}
        >
          Work out how these repositories relate
        </button>
        {running && (
          <span className="muted small" role="status">
            Working it out. Suggestions appear on the repositories below.
          </span>
        )}
      </div>
      {!running && <AgentSetupLine agent={agent} />}
      <p className="muted small">{RELATE_READS}</p>
      <p className="muted small">
        {status && `What a pass costs: ${lastPassWords(status.lastPass)} `}
        <HelpTip label="what the tokens and cost are made of">
          {RELATE_COST_HELP}
        </HelpTip>
      </p>
      {error ? (
        <p className="brain-error small" role="alert">
          {error}
        </p>
      ) : (
        failed && (
          <p role="alert">
            <JobFailure job={failed} connectionId={connectionId} />
          </p>
        )
      )}
      {waiting > 0 && (
        <div className="actions actions-start">
          {sure ? (
            <>
              <span className="small" role="status">
                Dismiss all suggestions?
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setSure(false);
                  onDismissAll();
                }}
              >
                Yes
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSure(false)}
              >
                No
              </button>
            </>
          ) : (
            <>
              <span className="small">
                {waiting === 1
                  ? 'Suggestions wait on 1 repository.'
                  : `Suggestions wait on ${waiting} repositories.`}
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSure(true)}
              >
                Dismiss all
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
