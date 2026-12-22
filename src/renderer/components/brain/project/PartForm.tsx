import { useEffect, useId, useRef, useState } from 'react';
import { KNOWN_TOOLS, knownTool } from '../../../../shared/projectNeeds';
import {
  RELATIONS,
  type RepositoryFacts,
  type RepositoryRole,
} from '../../../../shared/projectPages';
import type { ProjectViewRepository } from '../../../../shared/projectView';
import {
  hasUnfinishedLine,
  linesOf,
  withLines,
  type PartLine,
  type RepositoryDraft,
} from './partDraft';
import { RELATION_PHRASE, ROLE_PHRASE, type Relation } from './partWords';
import { SaveRefused } from './SaveRefused';
import { SuggestionQuestions, type Question } from './SuggestionQuestions';
import { readVersion, writeVersion, type VersionChoice } from './versionChoice';

const ROLES: RepositoryRole[] = ['work', 'reference', 'sample'];

/** The words of the program list's last choice: a program Shellie does not know, named by hand. */
const OTHER = 'other';

type Kind = 'newer' | 'exactly' | 'any';
const KIND_WORDS: Record<Kind, string> = {
  newer: 'or newer',
  exactly: 'exactly',
  any: 'any version',
};

/** The leading version number of a range written by hand, to start the controls from. */
const leadingVersion = (text: string) => /\d+(?:\.\d+)*/.exec(text)?.[0] ?? '';

/**
 * One program a part needs: the program (one Shellie knows, or something else named by hand), its version, and which
 * versions are fine. A range the controls cannot say shows as written, "Written by hand", and is only written back
 * when the person changes it.
 */
function NeedRow({
  index,
  programId,
  need,
  fresh,
  onChange,
  onRemove,
}: {
  index: number;
  /** The id of its program list, where the focus goes when the row is added. */
  programId: string;
  need: RepositoryFacts['needs'][number];
  /** Added just now: the versions start at "or newer". */
  fresh: boolean;
  onChange: (next: { tool?: string; range?: string }) => void;
  onRemove: () => void;
}) {
  const n = index + 1;
  const known = knownTool(need.tool);
  const [other, setOther] = useState(() => need.tool.trim() !== '' && !known);
  // While the version is empty, the range says any version ('*'); the choice of "or newer" or "exactly" lives here.
  const [emptyKind, setEmptyKind] = useState<Kind | null>(
    fresh ? 'newer' : null,
  );
  const program = other ? OTHER : (known?.id ?? '');
  const read = readVersion(need.range);
  const choice: VersionChoice =
    read.kind === 'any' && emptyKind
      ? emptyKind === 'any'
        ? { kind: 'any' }
        : { kind: emptyKind, version: '' }
      : read;
  const name = known?.name ?? (need.tool.trim() || `program ${n}`);

  const setVersion = (kind: Kind, version: string) => {
    if (kind === 'any') {
      setEmptyKind(null);
      onChange({ range: writeVersion({ kind: 'any' }) });
    } else if (version.trim() === '') {
      // Nothing typed yet: any version will do until a number is.
      setEmptyKind(kind);
      onChange({ range: writeVersion({ kind: 'any' }) });
    } else {
      setEmptyKind(null);
      onChange({ range: writeVersion({ kind, version }) });
    }
  };

  return (
    <div className="part-form-row">
      <select
        id={programId}
        className="field"
        aria-label={`Program ${n}`}
        value={program}
        onChange={(e) => {
          const v = e.target.value;
          setOther(v === OTHER);
          onChange({ tool: v === OTHER ? '' : v });
        }}
      >
        <option value="">Choose…</option>
        {KNOWN_TOOLS.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
        <option value={OTHER}>Something else…</option>
      </select>
      {other && (
        <input
          className="field"
          aria-label={`Program ${n} name`}
          placeholder="Its name, such as pnpm"
          value={need.tool}
          onChange={(e) => onChange({ tool: e.target.value })}
        />
      )}
      {choice.kind !== 'any' && (
        <input
          className="field part-form-version"
          aria-label={`Version ${n}`}
          value={choice.kind === 'written' ? choice.text : choice.version}
          onChange={(e) =>
            choice.kind === 'written'
              ? onChange({ range: e.target.value })
              : setVersion(choice.kind, e.target.value)
          }
        />
      )}
      <select
        className="field"
        aria-label={`Which versions are fine ${n}`}
        value={choice.kind}
        onChange={(e) => {
          const kind = e.target.value as Kind;
          const from =
            choice.kind === 'written'
              ? leadingVersion(choice.text)
              : choice.kind === 'any'
                ? ''
                : choice.version;
          setVersion(kind, from);
        }}
      >
        {choice.kind === 'written' && (
          <option value="written">Written by hand</option>
        )}
        {(Object.keys(KIND_WORDS) as Kind[]).map((k) => (
          <option key={k} value={k}>
            {KIND_WORDS[k]}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        aria-label={`Remove ${name}`}
        onClick={onRemove}
      >
        Remove
      </button>
    </div>
  );
}

/**
 * The form of a part, in the place of its read: what it is for, what we do with it, how it fits with the other parts
 * (lines of a phrase and a part), what must be installed (programs and versions), and Shellie's questions beside what
 * they are about. Save, or Add to the brain for a found part; Cancel drops the change and closes.
 */
export function PartForm({
  part,
  draft,
  edited,
  others,
  hiddenOthers,
  nameOf,
  busy,
  error,
  note,
  questions,
  notRead,
  notInBrain,
  onAnswer,
  onNoToAll,
  onEdit,
  onUndo,
  onSave,
  onClose,
  onOpenPage,
  onLoadAgain,
  leftOut,
  onLeaveOut,
}: {
  /** The part, with the name it is shown by. */
  part: ProjectViewRepository;
  draft: RepositoryDraft;
  edited: boolean;
  /** The other parts with a page in the brain, the ones a line can name. */
  others: { name: string; path: string }[];
  /** Some other parts are left out because they are not in the brain yet. */
  hiddenOthers: boolean;
  /** A part's name by its page path. */
  nameOf: (path: string) => string;
  busy: boolean;
  error: string | null;
  note: string | null;
  questions: Question[];
  notRead: boolean;
  notInBrain: string[];
  onAnswer: (q: Question, yes: boolean) => void;
  onNoToAll: () => void;
  onEdit: (next: RepositoryDraft) => void;
  onUndo: () => void;
  onSave: () => void;
  /** Closes the form; absent for a found part. */
  onClose?: () => void;
  onOpenPage: () => void;
  onLoadAgain?: () => void;
  leftOut?: boolean;
  onLeaveOut?: (out: boolean) => void;
}) {
  const id = useId();
  const name = part.name;
  const proposed = part.state === 'proposed';
  const facts = draft.facts;
  const lines = linesOf(draft);
  const unfinished = hasUnfinishedLine(draft);
  const set = (over: Partial<RepositoryFacts>) =>
    onEdit({ ...draft, facts: { ...facts, ...over } });
  const setLines = (next: PartLine[]) => onEdit(withLines(draft, next));

  // Stable keys for the program rows, so a row's own choices stay with it when another is removed.
  const nextKey = useRef(0);
  const keys = useRef<number[]>([]);
  const fresh = useRef(new Set<number>());
  while (keys.current.length < facts.needs.length)
    keys.current.push(nextKey.current++);
  keys.current.length = facts.needs.length;

  // Where focus goes after a row is added (its first control) or removed (the add button).
  const focusNext = useRef<
    'program' | 'add-program' | 'line' | 'add-line' | null
  >(null);
  const addProgram = useRef<HTMLButtonElement>(null);
  // Saved from Save: once the change is in the page, Save is disabled, so the focus goes to the form's heading.
  const heading = useRef<HTMLHeadingElement>(null);
  const savedFromHere = useRef(false);
  useEffect(() => {
    if (!savedFromHere.current || edited) return;
    savedFromHere.current = false;
    const now = document.activeElement;
    if (!now || now === document.body || (now as HTMLButtonElement).disabled)
      heading.current?.focus();
  }, [edited]);
  const addLine = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const to = focusNext.current;
    focusNext.current = null;
    if (to === 'add-program') addProgram.current?.focus();
    if (to === 'add-line') addLine.current?.focus();
    if (to === 'program')
      document.getElementById(`${id}-program-${facts.needs.length}`)?.focus();
    if (to === 'line')
      document.getElementById(`${id}-line-${lines.length}`)?.focus();
  });

  const asked = (prefix: string) =>
    questions.filter((q) => q.id === prefix || q.id.startsWith(`${prefix} `));
  const ask = (prefix: string) => (
    <SuggestionQuestions
      questions={asked(prefix)}
      busy={busy}
      onAnswer={onAnswer}
    />
  );
  const partOptions = (to: string | null) => [
    ...others,
    ...(to && !others.some((o) => o.path === to)
      ? [{ name: nameOf(to), path: to }]
      : []),
  ];

  return (
    <div className="part-form">
      <div>
        <h2 ref={heading} tabIndex={-1} data-form-heading>
          {proposed ? `Add ${name} to the brain` : `Change ${name}`}
        </h2>
        <p className="muted">
          Your team sees these answers too. Nothing changes until you save.
        </p>
      </div>
      {(questions.length > 0 || notInBrain.length > 0) && (
        <div className="part-questions-head small">
          {notRead && (
            <p className="muted">
              Shellie did not read this part: it was not on the computer that
              asked.
            </p>
          )}
          {notInBrain.length > 0 && (
            <p className="muted">
              {notInBrain.join(', ')} {notInBrain.length === 1 ? 'is' : 'are'}{' '}
              not in the brain yet, so Shellie does not ask about{' '}
              {notInBrain.length === 1 ? 'it' : 'them'}.
            </p>
          )}
          {questions.length > 1 && (
            <p>
              Shellie asks {questions.length} questions below.{' '}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busy}
                onClick={onNoToAll}
              >
                No to all
              </button>
            </p>
          )}
        </div>
      )}

      <div className="part-form-grid">
        <div className="part-form-column">
          <div className="part-form-field">
            <label htmlFor={`${id}-summary`}>What is {name} for?</label>
            <input
              id={`${id}-summary`}
              className="field"
              value={draft.summary}
              placeholder="One line, such as: the shop's backend API."
              onChange={(e) => onEdit({ ...draft, summary: e.target.value })}
            />
            <span className="muted small">
              One line, in your own words. Agents read it too.
            </span>
            {ask('summary')}
          </div>

          <fieldset className="part-form-roles">
            <legend>What do you do with it?</legend>
            {ROLES.map((role) => (
              <label key={role} className="brain-project-role">
                <input
                  type="radio"
                  name={`${id}-role`}
                  checked={facts.role === role}
                  onChange={() => set({ role })}
                />
                <span>
                  <strong>{ROLE_PHRASE[role].we}</strong>
                  <span className="muted small">
                    {' '}
                    {ROLE_PHRASE[role].meaning}
                  </span>
                </span>
              </label>
            ))}
            {ask('role')}
          </fieldset>

          <dl className="part-detail-facts small">
            <dt>Address</dt>
            <dd className="brain-project-address">{facts.address}</dd>
            <dt>Main branch</dt>
            <dd>{facts.defaultBranch}</dd>
          </dl>
        </div>

        <div className="part-form-column">
          <div className="part-form-field">
            <h3>How does it fit with the other parts?</h3>
            {lines.map((l, i) => (
              <div key={i} className="part-form-row">
                <span>{name}</span>
                <select
                  id={`${id}-line-${i + 1}`}
                  className="field"
                  aria-label={`How ${name} uses the other part, line ${i + 1}`}
                  value={l.relation ?? ''}
                  onChange={(e) =>
                    setLines(
                      lines.map((x, j) =>
                        j === i
                          ? {
                              ...x,
                              relation: (e.target.value ||
                                null) as Relation | null,
                            }
                          : x,
                      ),
                    )
                  }
                >
                  <option value="">Choose…</option>
                  {RELATIONS.map((k) => (
                    <option key={k} value={k}>
                      {RELATION_PHRASE[k]}
                    </option>
                  ))}
                </select>
                <select
                  className="field"
                  aria-label={`The other part, line ${i + 1}`}
                  value={l.to ?? ''}
                  onChange={(e) =>
                    setLines(
                      lines.map((x, j) =>
                        j === i ? { ...x, to: e.target.value || null } : x,
                      ),
                    )
                  }
                >
                  <option value="">Choose…</option>
                  {partOptions(l.to).map((o) => (
                    <option key={o.path} value={o.path}>
                      {o.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label={
                    l.to
                      ? `Remove the line about ${nameOf(l.to)}`
                      : `Remove line ${i + 1}`
                  }
                  onClick={() => {
                    focusNext.current = 'add-line';
                    setLines(lines.filter((_, j) => j !== i));
                  }}
                >
                  Remove
                </button>
              </div>
            ))}
            {ask('relation')}
            {others.length > 0 ? (
              <div>
                <button
                  ref={addLine}
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    focusNext.current = 'line';
                    setLines([...lines, { relation: null, to: null }]);
                  }}
                >
                  Add a line
                </button>
              </div>
            ) : (
              !hiddenOthers && (
                <span className="muted small">
                  The brain has no other parts yet.
                </span>
              )
            )}
            {hiddenOthers && (
              <span className="muted small">
                A part can be chosen here once it is in the brain.
              </span>
            )}
          </div>

          <div className="part-form-field">
            <div>
              <h3>What must be installed to run it?</h3>
              <span className="muted small">
                Shellie checks this on each colleague’s computer.
              </span>
            </div>
            {facts.needs.map((need, i) => {
              const key = keys.current[i];
              return (
                <NeedRow
                  key={key}
                  index={i}
                  programId={`${id}-program-${i + 1}`}
                  need={need}
                  fresh={fresh.current.has(key)}
                  onChange={(over) =>
                    set({
                      needs: facts.needs.map((m, j) =>
                        j === i ? { ...m, ...over } : m,
                      ),
                    })
                  }
                  onRemove={() => {
                    focusNext.current = 'add-program';
                    keys.current.splice(i, 1);
                    set({ needs: facts.needs.filter((_, j) => j !== i) });
                  }}
                />
              );
            })}
            {ask('need')}
            <div>
              <button
                ref={addProgram}
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  focusNext.current = 'program';
                  const key = nextKey.current++;
                  keys.current.push(key);
                  fresh.current.add(key);
                  set({
                    needs: [
                      ...facts.needs,
                      { tool: '', range: writeVersion({ kind: 'any' }) },
                    ],
                  });
                }}
              >
                Add a program
              </button>
            </div>
          </div>
        </div>
      </div>

      {error && <SaveRefused text={error} onLoadAgain={onLoadAgain} />}
      {unfinished && (
        <p className="brain-error small">
          Choose what {name} gets, or remove the line.
        </p>
      )}
      <div className="actions actions-start part-form-actions">
        {proposed ? (
          <>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || facts.role === null || unfinished}
              onClick={onSave}
            >
              Add to the brain
            </button>
            {facts.role === null && (
              <span className="muted small">
                Choose what you do with it first.
              </span>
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
          <>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || !edited || unfinished}
              onClick={() => {
                savedFromHere.current = true;
                onSave();
              }}
            >
              Save
            </button>
            {onClose && (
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
            )}
            <span className="brain-project-spacer" />
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onOpenPage}
            >
              Open the page
            </button>
          </>
        )}
      </div>
      {note && (
        <p className="brain-project-note muted small" role="status">
          {note}
        </p>
      )}
    </div>
  );
}
