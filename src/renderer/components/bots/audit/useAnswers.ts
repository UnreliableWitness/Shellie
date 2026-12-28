import { useState } from 'react';
import type { Finding } from '../../../../shared/botAudit';
import { api } from '../../../api';
import { botError } from '../useBotActions';

/** Why a finding is fine, as a person is writing it. */
export type Answer = {
  /** As it was when they began: one that goes meanwhile stays with what was typed. */
  finding: Finding;
  reason: string;
  isForBrain: boolean;
  /** What they made of the title and the text of the page for the brain; null while it is Shellie's. */
  title: string | null;
  text: string | null;
  isSaving: boolean;
  /** Why it was refused. */
  error: string | null;
  /** The question was not shown yet: only then it takes the focus. */
  isNew: boolean;
};

/**
 * The answers a person is writing. Kept by the bot's page and not by the list of findings, so that they outlive a look
 * at another tab, a file that cannot be read any more, and a bot that goes to another computer.
 */
export function useAnswers(project: string, botId: string) {
  const [answers, setAnswers] = useState<Answer[]>([]);
  const change = (id: string, to: Partial<Answer>) =>
    setAnswers((was) =>
      was.map((a) => (a.finding.id === id ? { ...a, ...to } : a)),
    );
  const close = (id: string) =>
    setAnswers((was) => was.filter((a) => a.finding.id !== id));
  return {
    answers,
    open: (finding: Finding) =>
      setAnswers((was) => [
        ...was.filter((a) => a.finding.id !== finding.id),
        {
          finding,
          reason: '',
          isForBrain: true,
          title: null,
          text: null,
          isSaving: false,
          error: null,
          isNew: true,
        },
      ]),
    change,
    close,
    /** Whether it was saved; the answer is then gone. */
    async send(
      id: string,
      o: { reason: string; inBrain: { title: string; text: string } | null },
    ): Promise<boolean> {
      change(id, { isSaving: true, error: null });
      try {
        await api().invoke('bot:auditFine', project, botId, id, o);
        close(id);
        return true;
      } catch (e) {
        change(id, { isSaving: false, error: botError(e) });
        return false;
      }
    },
  };
}
export type Answers = ReturnType<typeof useAnswers>;
