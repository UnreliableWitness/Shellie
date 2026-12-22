import { Fragment, useId, useState } from 'react';
import type { RelateStatus } from '../../../../shared/projectRelations';
import { compact, eur } from '../../../format';
import { HelpTip } from '../../ui';
import { AgentSetupLine, JobFailure } from '../JobFailure';
import type { BrainAgent, BrainJob } from '../../../../shared/brain';

/** What the pass reads and what such a pass cost before on this brain. */
export const RELATE_READS =
  "An agent reads each part's README, manifest files and top-level folders, from the folders on this computer, and suggests roles, what each is for, needs and relations. Nothing is saved until you save a part.";

/** What the cost line is made of (the owner's rule: a screen says what its tokens and cost are). */
export const RELATE_COST_HELP =
  "The tokens are everything the agent used on the last pass on this brain (input, output and cache), as Shellie's cost ledger recorded them on this computer. The cost is those tokens priced with Shellie's rate table, in euros. A new pass costs about as much, more with more or larger parts.";

/** The cost line: what the last pass on this brain cost here, or that there is no figure yet. */
export const lastPassWords = (last: RelateStatus['lastPass']): string =>
  last
    ? `The last one on this brain cost ${eur(last.costEur)} (${compact(last.tokens)} tokens).`
    : 'No figure yet.';

type PassProps = {
  status: RelateStatus | null;
  running: boolean;
  /** A refusal of the pass's own, or why asking failed: shown as it is. */
  error: string | null;
  /** The last pass's job when it failed otherwise: shown by its reason, with its fix. */
  failed?: BrainJob | null;
  /** The brain's agent: a line under the header says when the last setup check found it cannot run here. */
  agent?: BrainAgent;
  connectionId?: string | null;
  /** The parts that have suggestions waiting. */
  waiting: { path: string; name: string }[];
  /** A waiting part's name was clicked: choose it. */
  onPick: (path: string) => void;
  onDismissAll: () => void;
};

/** The suggest pass's button, for the map's header beside "Add a part". */
export function SuggestButton({
  running,
  asking,
  onAsk,
}: {
  running: boolean;
  asking: boolean;
  onAsk: () => void;
}) {
  return (
    <button
      type="button"
      className="btn btn-sm"
      disabled={running || asking}
      onClick={onAsk}
    >
      Work out how they fit
    </button>
  );
}

/**
 * What the suggest pass says under the map's header, in one line that wraps: that it is working, a refusal or
 * failure, the parts with questions, what it reads and costs (its words folded under the line, so the map comes up
 * on a small window), and Dismiss all while suggestions wait.
 */
export function SuggestPass({
  status,
  running,
  error,
  failed = null,
  agent = 'claude',
  connectionId = null,
  waiting,
  onPick,
  onDismissAll,
}: PassProps) {
  // Dismiss all asks once, in place.
  const [sure, setSure] = useState(false);
  const [open, setOpen] = useState(false);
  const foldId = useId();
  return (
    <section className="brain-project-relate" aria-label="How the parts fit">
      {!running && <AgentSetupLine agent={agent} />}
      <div className="brain-project-questions small">
        {running && (
          <span className="muted" role="status">
            Working it out. Suggestions appear on the parts below.
          </span>
        )}
        {error ? (
          <span className="brain-error" role="alert">
            {error}
          </span>
        ) : (
          failed && (
            <span role="alert">
              <JobFailure job={failed} connectionId={connectionId} />
            </span>
          )
        )}
        {waiting.length > 0 && !sure && (
          <span>
            {waiting.length === 1
              ? 'Shellie has a question about '
              : `Shellie has a question about ${waiting.length} parts: `}
            {waiting.map((w, i) => (
              <Fragment key={w.path}>
                {i > 0 && (i === waiting.length - 1 ? ' and ' : ', ')}
                <button
                  type="button"
                  className="link"
                  onClick={() => onPick(w.path)}
                >
                  {w.name}
                </button>
              </Fragment>
            ))}
            .
          </span>
        )}
        <button
          type="button"
          className="link"
          aria-expanded={open}
          aria-controls={foldId}
          onClick={() => setOpen((v) => !v)}
        >
          What it reads and costs
        </button>
        {waiting.length > 0 &&
          (sure ? (
            <>
              <span role="status">Dismiss all suggestions?</span>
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
            <button
              type="button"
              className="link"
              onClick={() => setSure(true)}
            >
              Dismiss all
            </button>
          ))}
      </div>
      <div id={foldId} hidden={!open} className="brain-project-relate-fold">
        {open && (
          <>
            <p className="muted small">{RELATE_READS}</p>
            <p className="muted small">
              {status &&
                `What a pass costs: ${lastPassWords(status.lastPass)} `}
              <HelpTip label="what the tokens and cost are made of">
                {RELATE_COST_HELP}
              </HelpTip>
            </p>
          </>
        )}
      </div>
    </section>
  );
}
