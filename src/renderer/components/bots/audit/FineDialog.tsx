import { useEffect, useRef, useState } from 'react';
import {
  DECISION_TEXT_MAX,
  DECISION_TITLE_MAX,
  decisionDraft,
  FINE_REASON_MAX,
} from '../../../../shared/botAudit';
import { dayKey } from '../../../../shared/time';
import { ConfirmBar } from '../../ui';
import { Refused } from '../BotBits';
import type { Answer, Answers } from './useAnswers';

/**
 * A person says why a finding is fine, and whether the brain keeps that. The page for the brain is written from the
 * reason until they change it: from then on it is theirs. What is sent is what is shown. A refusal leaves all of it.
 */
export function FineDialog({
  answer,
  answers,
  onSaved,
  onCancel,
}: {
  answer: Answer;
  answers: Answers;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { finding, reason, isForBrain, isSaving: busy, error } = answer;
  const { id } = finding;
  const change = (to: Partial<Answer>) => answers.change(id, to);
  const field = useRef<HTMLTextAreaElement>(null);
  // Shown again after another tab, it leaves the focus where the person has it.
  const [isBack] = useState(!answer.isNew);
  useEffect(() => {
    answers.change(id, { isNew: false });
    // Only as it is shown first.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const draft = decisionDraft(finding, reason, dayKey(new Date()));
  const title = answer.title ?? draft.title;
  const text = answer.text ?? draft.text;
  const isMissing =
    reason.trim() === '' ||
    (isForBrain && (title.trim() === '' || text.trim() === ''));
  const send = async () => {
    const inBrain = isForBrain ? { title, text } : null;
    if (await answers.send(id, { reason, inBrain })) onSaved();
  };
  return (
    <ConfirmBar
      calm
      field={field}
      keepFocus={isBack}
      message="This is fine"
      confirmLabel={
        busy
          ? 'Saving…'
          : isForBrain
            ? 'Save in the brain'
            : 'Keep on this computer'
      }
      busy={busy}
      confirmDisabled={isMissing}
      onConfirm={() => void send()}
      onCancel={onCancel}
    >
      <label className="has-note">
        Why is it fine?
        <textarea
          ref={field}
          className="field"
          rows={2}
          maxLength={FINE_REASON_MAX}
          readOnly={busy}
          value={reason}
          onChange={(e) => change({ reason: e.target.value })}
        />
      </label>
      <div
        className="bot-radios audit-fine-where"
        role="radiogroup"
        aria-label="Where your answer is kept"
      >
        <label className="checkbox">
          <input
            type="radio"
            name={`fine-${finding.id}`}
            checked={isForBrain}
            disabled={busy}
            onChange={() => change({ isForBrain: true })}
          />
          <span>
            Save this in the brain, so it is not asked again and colleagues know
          </span>
        </label>
        <label className="checkbox">
          <input
            type="radio"
            name={`fine-${finding.id}`}
            checked={!isForBrain}
            disabled={busy}
            onChange={() => change({ isForBrain: false })}
          />
          <span>Keep it on this computer only</span>
        </label>
      </div>
      {isForBrain && (
        <div
          className="audit-fine-page"
          role="group"
          aria-label="The page for the brain"
        >
          <p>
            <strong>Everyone who has the brain can read this.</strong>{' '}
            <span className="muted">
              It names the finding and its place. Change what they should not
              read.
            </span>
          </p>
          <label className="has-note">
            Title
            <input
              className="field"
              maxLength={DECISION_TITLE_MAX}
              readOnly={busy}
              value={title}
              onChange={(e) => change({ title: e.target.value })}
            />
          </label>
          <label className="has-note">
            Text
            <textarea
              className="field"
              rows={22}
              maxLength={DECISION_TEXT_MAX}
              readOnly={busy}
              value={text}
              onChange={(e) => change({ text: e.target.value })}
            />
          </label>
        </div>
      )}
      <Refused why={error} />
    </ConfirmBar>
  );
}
