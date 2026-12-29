import { useState } from 'react';
import { findingText, SERIOUS } from '../../../../shared/botAudit';
import type { StartableBot } from '../../../../shared/botStart';
import type { FindingView } from '../../../../shared/botView';
import { useStore } from '../../../store';
import { pageName } from '../botNeeds';
import { useFocusBack } from '../useFocusBack';
import { FindingItem } from './FindingItem';
import { FineDialog } from './FineDialog';
import { ItemDialog } from './ItemDialog';
import { reopenedWords } from './auditWords';
import type { Answer, Answers } from './useAnswers';

/** A page of the brain by its name, which opens it there. */
export function BrainPageLink({
  brainId,
  page,
  label = pageName(page),
}: {
  brainId: string | null;
  page: string;
  label?: string;
}) {
  const openInBrain = useStore((s) => s.openInBrain);
  if (brainId === null) return label;
  return (
    <button
      type="button"
      className="link"
      onClick={() => openInBrain(brainId, page)}
    >
      {label}
    </button>
  );
}

/** One open finding: what it is, where, what could go wrong, how to fix it, and what a person does about it. */
export function FindingCard({
  project,
  botId,
  noun,
  bot,
  brainId,
  finding: f,
  answer,
  answers,
  isCopied,
  onCopy,
  onSaved,
  onCancelled,
}: {
  project: string;
  botId: string;
  /** What the tracker calls an item: "work item" or "issue". */
  noun: string;
  /** The project's Implementer; null when it has none. */
  bot: StartableBot | null;
  brainId: string | null;
  finding: FindingView;
  /** "This is fine" was pressed: it asks why. */
  answer: Answer | null;
  answers: Answers;
  isCopied: boolean;
  onCopy: (text: string) => void;
  onSaved: () => void;
  onCancelled: () => void;
}) {
  const [isMaking, setMaking] = useState(false);
  const make = useFocusBack(isMaking);
  const { button, takenBack } = useFocusBack(answer !== null);
  return (
    <article className="card audit-finding" aria-label={f.title}>
      <div className="audit-finding-head">
        <span
          className={`tag ${f.severity === 'high' ? 'tag-red' : 'tag-muted'}`}
        >
          <span className="visually-hidden">How serious: </span>
          {SERIOUS[f.severity]}
        </span>
        <h3>{f.title}</h3>
        <span className="audit-where muted small">
          <span>{f.repo}</span>{' '}
          <span className="mono">
            {f.file}:{f.line}
          </span>
        </span>
      </div>
      {f.reopened && <p className="muted small">{reopenedWords(f.reopened)}</p>}
      {f.decisionStands && (
        <p className="small">
          Its decision still stands in the brain, and says that this is fine:{' '}
          <BrainPageLink brainId={brainId} page={f.decisionStands} />. Take that
          page out if it is not true any more.
        </p>
      )}
      <dl className="audit-says">
        <div>
          <dt>What could go wrong</dt>
          <dd>{f.wrong}</dd>
        </div>
        <div>
          <dt>How to fix it</dt>
          <dd>{f.fix}</dd>
        </div>
      </dl>
      {f.page && (
        <p className="small">
          What the brain says about it:{' '}
          <BrainPageLink brainId={brainId} page={f.page} />
        </p>
      )}
      {f.item && (
        <FindingItem
          project={project}
          item={f.item}
          title={f.title}
          noun={noun}
          bot={bot}
        />
      )}
      {isMaking ? (
        <ItemDialog
          project={project}
          botId={botId}
          finding={f}
          noun={noun}
          onMade={() => {
            setMaking(false);
            onSaved();
          }}
          onCancel={() => {
            make.takenBack();
            setMaking(false);
          }}
        />
      ) : answer ? (
        <FineDialog
          answer={answer}
          answers={answers}
          onSaved={onSaved}
          onCancel={() => {
            takenBack();
            answers.close(f.id);
            onCancelled();
          }}
        />
      ) : (
        <div className="actions">
          <button
            ref={make.button}
            type="button"
            className="btn"
            aria-label={`Make ${f.item ? 'another ' : ''}${noun}…: ${f.title}`}
            onClick={() => setMaking(true)}
          >
            Make {f.item && 'another '}
            {noun}&hellip;
          </button>
          <button
            ref={button}
            type="button"
            className="btn"
            aria-label={`This is fine…: ${f.title}`}
            onClick={() => answers.open(f)}
          >
            This is fine&hellip;
          </button>
          <button
            type="button"
            className="btn"
            aria-label={isCopied ? undefined : `Copy as text: ${f.title}`}
            aria-live="polite"
            onClick={() => onCopy(findingText(f))}
          >
            {isCopied ? 'Copied' : 'Copy as text'}
          </button>
        </div>
      )}
    </article>
  );
}
