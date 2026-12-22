import { useEffect, useId, useRef, type ReactNode } from 'react';
import {
  FIELD_WORDS,
  RELATIONS,
  ROLE_WORDS,
  type RepositoryFacts,
  type RepositoryRole,
} from '../../../../shared/projectPages';
import type {
  ProjectViewRepository,
  RepositoryHere,
} from '../../../../shared/projectView';
import { HelpTip } from '../../ui';

/** What a person edits of a repository: its facts and the line on what it is for. */
export type RepositoryDraft = { facts: RepositoryFacts; summary: string };

type Relation = (typeof RELATIONS)[number];

const ROLES: { role: RepositoryRole; words: string; meaning: string }[] = [
  { role: 'work', words: ROLE_WORDS.work, meaning: 'Tasks change it.' },
  {
    role: 'reference',
    words: ROLE_WORDS.reference,
    meaning: 'Read only: agents read it to understand the work.',
  },
  {
    role: 'sample',
    words: ROLE_WORDS.sample,
    meaning: 'Read only: it shows how to use something.',
  },
];

const HERE_WORDS: Record<RepositoryHere, string> = {
  added: 'On this computer',
  discovered: 'On this computer, found by Shellie',
  'not-here': 'Not on this computer',
};

export const NEEDS_HELP =
  'Needs are the tools and versions this repository needs, such as node >= 22 or dotnet 9. They are written down only: a later release of Shellie checks them on each computer.';

/** A repository's facts as a draft, the way the view gave them. */
export const draftOf = (r: ProjectViewRepository): RepositoryDraft | null =>
  r.facts && { facts: r.facts, summary: r.summary };

/**
 * One repository of the Project view: a broken page with its problems, else the page's facts to edit (role, what it is
 * for, needs, relations to the repositories in the brain) and the button that saves them.
 */
export function ProjectRepository({
  repo,
  draft,
  edited,
  others,
  hiddenOthers,
  busy,
  error,
  note,
  onEdit,
  onUndo,
  onSave,
  onOpenPage,
  onLoadAgain,
  leftOut,
  onLeaveOut,
  suggestions,
  fetch,
  folder,
  settings,
}: {
  repo: ProjectViewRepository;
  /** What is shown: the person's edit, else the view's facts; null for a broken page. */
  draft: RepositoryDraft | null;
  edited: boolean;
  /** The other repositories with a page in the brain, the ones a relation can name. */
  others: { name: string; path: string }[];
  /** Whether some other repositories are left out because they are not in the brain yet. */
  hiddenOthers: boolean;
  busy: boolean;
  error: string | null;
  /** What the last save said beside "saved", as one quiet line. */
  note: string | null;
  onEdit: (next: RepositoryDraft) => void;
  onUndo: () => void;
  onSave: () => void;
  onOpenPage: () => void;
  /** Offered only after a refusal that reading the page again can help with. */
  onLoadAgain?: () => void;
  /** For a proposed repository: whether it is left out on this computer (Leave out, Propose again). */
  leftOut?: boolean;
  onLeaveOut?: (out: boolean) => void;
  /** What the agent suggested for this repository, with the reasons (`RepositorySuggestions`); shown above the buttons. */
  suggestions?: ReactNode;
  /** Its fetch: Fetch, its progress, Let Shellie keep it (`RepositoryFetch`); shown under the card's head. */
  fetch?: ReactNode;
  /** "Use another folder" (`UseAnotherFolder`), for a repository that is on this computer. */
  folder?: ReactNode;
  /** Its settings (`RepositorySettingsSection`), with a save of their own; shown under the card's facts. */
  settings?: ReactNode;
}) {
  const id = useId();
  // Where focus goes after a need row is added (its Tool field) or removed (Add a need).
  const focusNext = useRef<'tool' | 'add' | null>(null);
  const addNeed = useRef<HTMLButtonElement>(null);
  const needCount = draft?.facts.needs.length ?? 0;
  useEffect(() => {
    const to = focusNext.current;
    focusNext.current = null;
    if (to === 'add') addNeed.current?.focus();
    if (to === 'tool')
      document.getElementById(`${id}-tool-${needCount - 1}`)?.focus();
  }, [needCount, id]);
  const proposed = repo.state === 'proposed';
  const facts = draft?.facts;
  const set = (over: Partial<RepositoryFacts>) =>
    draft && onEdit({ ...draft, facts: { ...draft.facts, ...over } });
  const setNeed = (i: number, over: { tool?: string; range?: string }) =>
    facts &&
    set({
      needs: facts.needs.map((n, j) => (j === i ? { ...n, ...over } : n)),
    });
  const toggle = (key: Relation, path: string) => {
    if (!facts) return;
    const now = facts[key];
    set({
      [key]: now.includes(path)
        ? now.filter((p) => p !== path)
        : [...now, path].sort(),
    });
  };

  return (
    <section
      className="brain-project-card"
      aria-label={`Repository ${repo.name}`}
      data-repo-id={repo.repoId}
    >
      <div className="brain-project-card-head">
        <h3>{repo.name}</h3>
        {proposed && (
          <span className="brain-project-mark is-proposed">
            Not in the brain yet
          </span>
        )}
        {repo.state === 'broken' && (
          <span className="brain-project-mark is-broken">
            Does not fit the form
          </span>
        )}
        <span className="muted small">{HERE_WORDS[repo.here]}</span>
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
      {fetch}
      {folder}

      {repo.state !== 'broken' &&
        facts &&
        draft &&
        repo.problems.length > 0 && (
          <ul className="brain-problems small">
            {repo.problems.map((p, i) => (
              <li key={i}>{p.message}</li>
            ))}
          </ul>
        )}
      {repo.state === 'broken' || !facts || !draft ? (
        <ul className="brain-problems small">
          {repo.problems.map((p, i) => (
            <li key={i}>{p.message}</li>
          ))}
        </ul>
      ) : (
        <>
          <dl className="brain-project-facts small">
            <dt>Address</dt>
            <dd className="brain-project-address">{facts.address}</dd>
            <dt>Default branch</dt>
            <dd>{facts.defaultBranch}</dd>
          </dl>

          <fieldset className="brain-project-roles">
            <legend className="small">Role</legend>
            {ROLES.map((r) => (
              <label key={r.role} className="brain-project-role">
                <input
                  type="radio"
                  name={`${id}-role`}
                  checked={facts.role === r.role}
                  onChange={() => set({ role: r.role })}
                />
                <span>
                  {r.words}
                  <span className="muted small"> {r.meaning}</span>
                </span>
              </label>
            ))}
          </fieldset>

          <label className="brain-project-field small">
            <span>What {repo.name} is for</span>
            <input
              className="field"
              value={draft.summary}
              placeholder="One line, such as: the shop's backend API."
              onChange={(e) => onEdit({ ...draft, summary: e.target.value })}
            />
          </label>

          <div className="brain-project-needs">
            <span className="small">
              Needs <HelpTip label="what needs are">{NEEDS_HELP}</HelpTip>
            </span>
            {facts.needs.map((n, i) => (
              <div key={i} className="brain-project-need">
                <input
                  id={`${id}-tool-${i}`}
                  className="field"
                  aria-label={`Tool ${i + 1}`}
                  placeholder="Tool, such as node"
                  value={n.tool}
                  onChange={(e) => setNeed(i, { tool: e.target.value })}
                />
                <input
                  className="field"
                  aria-label={`Version ${i + 1}`}
                  placeholder="Version, such as >= 22"
                  value={n.range}
                  onChange={(e) => setNeed(i, { range: e.target.value })}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label={`Remove need ${i + 1}`}
                  onClick={() => {
                    focusNext.current = 'add';
                    set({ needs: facts.needs.filter((_, j) => j !== i) });
                  }}
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              ref={addNeed}
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                focusNext.current = 'tool';
                set({ needs: [...facts.needs, { tool: '', range: '' }] });
              }}
            >
              Add a need
            </button>
          </div>

          <div className="brain-project-relations">
            <span className="small">Relations to other repositories</span>
            {others.length > 0 && (
              <table className="small">
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="visually-hidden">Repository</span>
                    </th>
                    {RELATIONS.map((k) => (
                      <th key={k} scope="col">
                        {FIELD_WORDS[k]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {others.map((o) => (
                    <tr key={o.path}>
                      <th scope="row">{o.name}</th>
                      {RELATIONS.map((k) => (
                        <td key={k}>
                          <input
                            type="checkbox"
                            aria-label={`${FIELD_WORDS[k]} ${o.name}`}
                            checked={facts[k].includes(o.path)}
                            onChange={() => toggle(k, o.path)}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {others.length === 0 && !hiddenOthers && (
              <span className="muted small">
                The brain has no other repositories yet.
              </span>
            )}
            {hiddenOthers && others.length === 0 && (
              <span className="muted small">
                A repository can be chosen here once it is in the brain.
              </span>
            )}
          </div>

          {suggestions}

          <div className="actions actions-start">
            {proposed ? (
              <>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy || facts.role === null}
                  onClick={onSave}
                >
                  Add to the brain
                </button>
                {facts.role === null && (
                  <span className="muted small">Choose a role first.</span>
                )}
                {leftOut !== undefined && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onLeaveOut?.(!leftOut)}
                  >
                    {leftOut ? 'Propose again' : 'Leave out'}
                  </button>
                )}
              </>
            ) : (
              edited && (
                <>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={onSave}
                  >
                    Save changes
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={onUndo}
                  >
                    Undo changes
                  </button>
                </>
              )
            )}
          </div>
        </>
      )}
      {note && (
        <p className="brain-project-note muted small" role="status">
          {note}
        </p>
      )}
      {error && <SaveRefused text={error} onLoadAgain={onLoadAgain} />}
      {settings}
    </section>
  );
}

/** A refusal Load again can help with: the page changed or went away while the person edited it. */
export const LOAD_AGAIN =
  /while you were editing|was removed|(open|load) it again/i;

/**
 * A refused save, in the save's own words. After a refusal about a colleague's change, Load again reads the page anew
 * and keeps what the person changed; any other refusal keeps the edit as it is.
 */
export function SaveRefused({
  text,
  onLoadAgain,
}: {
  text: string;
  onLoadAgain?: () => void;
}) {
  return (
    <div className="brain-project-note small">
      <p className="brain-error" role="alert">
        {text}
      </p>
      {onLoadAgain && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onLoadAgain}
        >
          Load again
        </button>
      )}
    </div>
  );
}
