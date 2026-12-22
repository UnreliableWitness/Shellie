import { useId, useLayoutEffect, useRef, useState } from 'react';
import {
  trackerSignIn,
  trackerWords,
  type ProjectFacts,
} from '../../../../shared/projectPages';
import type { ProjectView } from '../../../../shared/projectView';
import {
  looksLikeToken,
  TOKEN_LIKE_NAME,
} from '../../../../shared/remoteIdentity';
import { trackBrain } from '../brainActions';
import { SaveRefused } from './SaveRefused';

/** Why an account's name cannot be added, in the form's words; null when it can. */
export function accountProblem(name: string, listed: string[]): string | null {
  const n = name.trim();
  if (!n) return null;
  // The page's own rule (`signIns` in projectPages): a name, never a token.
  if (looksLikeToken(n))
    return "That looks like a token. Write the account's name only.";
  if (listed.some((s) => s.toLowerCase() === n.toLowerCase()))
    return 'That account is listed already.';
  return null;
}

/**
 * The project's form, opened with Change these under Good to know: where its work items come from (read-only: it
 * follows the project the brain belongs to), the accounts a computer needs (the page's sign-ins, added by name, never a
 * token) and the brain's bots that help (ticked by name; one the brain no longer has can be removed). Save, or Add to
 * the brain for a proposal; Cancel drops the change and closes. The focus goes to its heading when it opens.
 */
export function ProjectForm({
  project,
  bots,
  draft,
  edited,
  busy,
  note,
  error,
  onEdit,
  onUndo,
  onSave,
  onOpenPage,
  onLoadAgain,
  onClose,
}: {
  project: ProjectView['project'];
  /** The brain's bots, by name. */
  bots: ProjectView['bots'];
  /** What is shown: the person's edit, else the page's facts; null when there are none (a broken page, no proposal). */
  draft: ProjectFacts | null;
  edited: boolean;
  busy: boolean;
  note: string | null;
  error: string | null;
  onEdit: (next: ProjectFacts) => void;
  onUndo: () => void;
  onSave: () => void;
  onOpenPage: () => void;
  onLoadAgain?: () => void;
  /** Closes the form (after Cancel drops its change). */
  onClose: () => void;
}) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => heading.current?.focus(), []);
  const [adding, setAdding] = useState('');
  const proposed = project.state === 'proposed';
  const problem = draft && accountProblem(adding, draft.signIns);
  const canAdd = !!draft && !!adding.trim() && !problem;

  const addSignIn = () => {
    if (!draft || !canAdd) return;
    trackBrain('project-sign-in', { change: 'add' });
    onEdit({ ...draft, signIns: [...draft.signIns, adding.trim()] });
    setAdding('');
  };
  const removeSignIn = (name: string) => {
    if (!draft) return;
    trackBrain('project-sign-in', { change: 'remove' });
    onEdit({ ...draft, signIns: draft.signIns.filter((s) => s !== name) });
  };
  const toggleBot = (botId: string) => {
    if (!draft) return;
    const on = draft.bots.includes(botId);
    trackBrain('project-bot', { change: on ? 'remove' : 'add' });
    // A bot ticked again goes back where the page had it; a new one goes last. Ticking and unticking undoes itself.
    const page = project.facts?.bots ?? [];
    const at = (b: string) => {
      const i = page.indexOf(b);
      return i < 0 ? page.length : i;
    };
    onEdit({
      ...draft,
      bots: on
        ? draft.bots.filter((b) => b !== botId)
        : [...draft.bots, botId].sort((a, b) => at(a) - at(b)),
    });
  };
  const gone = draft
    ? draft.bots.filter((b) => !bots.some((x) => x.id === b))
    : [];

  return (
    <section className="brain-project-card" aria-label="Project">
      <div className="brain-project-card-head">
        <h2 ref={heading} tabIndex={-1}>
          Work items, accounts and bots
        </h2>
        {proposed && (
          <span className="brain-project-mark is-proposed">
            Not in the brain yet
          </span>
        )}
        {project.state === 'broken' && (
          <span className="brain-project-mark is-broken">Needs fixing</span>
        )}
        <span className="brain-project-spacer" />
        {!proposed && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onOpenPage}
          >
            Open the page
          </button>
        )}
      </div>
      {draft && (
        <>
          <dl className="brain-project-facts small">
            <dt>Work items come from</dt>
            <dd>
              {trackerWords(draft.tracker, project.boardTitle)}
              <span className="muted">
                {' '}
                It follows the project this brain belongs to.
              </span>
            </dd>
          </dl>

          <div className="brain-project-needs">
            <span className="small">Accounts you need</span>
            {draft.signIns.length ? (
              <ul className="brain-project-list brain-project-names small">
                {draft.signIns.map((s) => {
                  // A name that looks like a token is never shown: only removed.
                  const shown = looksLikeToken(s) ? TOKEN_LIKE_NAME : s;
                  return (
                    <li key={s}>
                      <span className={shown === s ? undefined : 'brain-error'}>
                        {shown}
                      </span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label={`Remove account ${shown}`}
                        onClick={() => removeSignIn(s)}
                      >
                        Remove
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <span className="muted small">None</span>
            )}
            <div className="brain-project-add">
              <input
                id={`${id}-sign-in`}
                className="field"
                aria-label="An account to add"
                aria-describedby={problem ? `${id}-sign-in-problem` : undefined}
                placeholder={`A name, such as ${trackerSignIn(draft.tracker)}`}
                value={adding}
                onChange={(e) => setAdding(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addSignIn();
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={!canAdd}
                onClick={addSignIn}
              >
                Add
              </button>
            </div>
            {problem && (
              <span id={`${id}-sign-in-problem`} className="brain-error small">
                {problem}
              </span>
            )}
          </div>

          <fieldset className="brain-project-roles">
            <legend className="small">Bots that help</legend>
            {bots.map((b) => (
              <label key={b.id} className="brain-project-role">
                <input
                  type="checkbox"
                  checked={draft.bots.includes(b.id)}
                  onChange={() => toggleBot(b.id)}
                />
                <span>{b.name}</span>
              </label>
            ))}
            {bots.length === 0 && gone.length === 0 && (
              <span className="muted small">This brain has no bots yet.</span>
            )}
          </fieldset>
          {gone.length > 0 && (
            <ul className="brain-project-list brain-project-names small">
              {gone.map((b) => (
                <li key={b}>
                  <span>
                    {b}
                    <span className="muted"> no longer in this brain</span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-label={`Remove bot ${b}`}
                    onClick={() => toggleBot(b)}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="muted small">
            Taking a bot off this list does not switch it off anywhere. A bot
            added here is not set up on any computer: This computer says it
            waits.
          </p>
        </>
      )}
      {project.problems.length > 0 && (
        <ul className="brain-problems small">
          {project.problems.map((p, i) => (
            <li key={i}>{p.message}</li>
          ))}
        </ul>
      )}
      {error && (
        <SaveRefused
          text={error}
          onLoadAgain={onLoadAgain}
          loadAgain="Load their version, keep my changes"
        />
      )}
      <div className="actions actions-start">
        {draft &&
          (proposed ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={onSave}
            >
              Add to the brain
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || !edited}
              onClick={onSave}
            >
              Save
            </button>
          ))}
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() => {
            if (edited) onUndo();
            onClose();
          }}
        >
          {edited ? 'Cancel' : 'Close'}
        </button>
      </div>
      {note && (
        <p className="brain-project-note muted small" role="status">
          {note}
        </p>
      )}
    </section>
  );
}
