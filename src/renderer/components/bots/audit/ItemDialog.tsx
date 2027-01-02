import { useRef, useState } from 'react';
import { type Finding, itemDraft } from '../../../../shared/botAudit';
import { startName } from '../../../../shared/botStart';
import { api } from '../../../api';
import { useItemForm } from '../../../hooks/useItemForm';
import { ItemFormFields } from '../../ItemFormFields';
import { useStore } from '../../../store';
import { ConfirmBar } from '../../ui';
import { Refused } from '../BotBits';
import { startOnItem } from './FindingItem';

/**
 * A finding as a work item: the person sees and can change all of it before it is made, and is told who can read it.
 * They can start the Implementer on it in the same press. A refusal leaves what they wrote. What the project asks for on
 * a type is asked here too; one it only asks for in some cases shows once the tracker refuses because of it.
 */
export function ItemDialog({
  project,
  botId,
  finding,
  noun,
  onMade,
  onCancel,
}: {
  project: string;
  botId: string;
  finding: Finding;
  /** "work item", or "issue" on GitHub. */
  noun: string;
  onMade: () => void;
  onCancel: () => void;
}) {
  const notify = useStore((s) => s.notify);
  const [draft] = useState(() => itemDraft(finding));
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const findingId = finding.id;
  const f = useItemForm({
    ...draft,
    of: `${project} ${botId} ${findingId}`,
    load: () => api().invoke('bot:auditItemForm', project, botId, findingId),
    loadFields: (type) =>
      api().invoke('bot:auditItemFields', project, botId, findingId, type),
  });
  const bot = f.form?.implementer ?? null;

  const make = async (start: boolean) => {
    setBusy(true);
    f.clearError();
    let made;
    try {
      made = await api().invoke('bot:auditItem', project, botId, findingId, {
        ...f.asked(),
        ...(finding.item ? { instead: finding.item.id } : {}),
      });
    } catch (e) {
      f.refusedWith(e);
      setBusy(false);
      return;
    }
    onMade();
    if (!start || !bot) return;
    const why = await startOnItem(project, bot, made);
    if (why !== null)
      notify(
        'error',
        `The ${noun} was made, but ${bot.name} was not started. ${why}`,
      );
  };

  return (
    <ConfirmBar
      calm
      field={field}
      message={`Make ${noun === 'issue' ? 'an issue' : 'a work item'}`}
      confirmLabel={busy ? 'Making it…' : `Make ${noun}`}
      busy={busy}
      confirmDisabled={!f.isReady}
      second={
        bot
          ? {
              label: `Make it and start ${startName(bot)}`,
              onClick: () => void make(true),
            }
          : undefined
      }
      onConfirm={() => void make(false)}
      onCancel={onCancel}
    >
      <div className="audit-fine-page" role="group" aria-label={`The ${noun}`}>
        <ItemFormFields
          f={f}
          busy={busy}
          titleRef={field}
          note="It names the weak spot and its place. Change what they should not read."
        />
        {bot?.practising && (
          <p className="muted small">
            {bot.name} practises: it builds on this computer, and you open the
            pull request.
          </p>
        )}
      </div>
      <Refused why={f.error} />
    </ConfirmBar>
  );
}
