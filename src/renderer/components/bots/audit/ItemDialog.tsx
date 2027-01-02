import { useEffect, useRef, useState } from 'react';
import { type Finding, itemDraft } from '../../../../shared/botAudit';
import {
  ITEM_FIELD_MAX,
  ITEM_TEXT_MAX,
  ITEM_TITLE_MAX,
  type ItemField,
  refusedFields,
} from '../../../../shared/workItemForm';
import { startName } from '../../../../shared/botStart';
import type { AuditItemForm } from '../../../../shared/botView';
import { api } from '../../../api';
import { useStore } from '../../../store';
import { ConfirmBar } from '../../ui';
import { Refused } from '../BotBits';
import { botError } from '../useBotActions';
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
  const [form, setForm] = useState<AuditItemForm | null>(null);
  const [draft] = useState(() => itemDraft(finding));
  const [title, setTitle] = useState(draft.title);
  const [text, setText] = useState(draft.text);
  const [type, setType] = useState('');
  const [repo, setRepo] = useState<string | null>(null);
  const [publicOk, setPublicOk] = useState(false);
  /** What the project asks for, and of which type that is said; null while it is asked. */
  const [asks, setAsks] = useState<ItemField[] | null>(null);
  const [refused, setRefused] = useState<ReadonlySet<string>>(new Set());
  const [filled, setFilled] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const findingId = finding.id;

  useEffect(() => {
    let live = true;
    void api()
      .invoke('bot:auditItemForm', project, botId, findingId)
      .then(
        (f) => {
          if (!live) return;
          setForm(f);
          setType(f.type);
          setRepo(f.repo);
        },
        (e: unknown) => live && setError(botError(e)),
      );
    return () => {
      live = false;
    };
  }, [project, botId, findingId]);

  useEffect(() => {
    if (type === '') return;
    let live = true;
    setAsks(null);
    void api()
      .invoke('bot:auditItemFields', project, botId, findingId, type)
      .then(
        (f) => live && setAsks(f),
        // The item can still be made: the tracker says what is missing.
        () => live && setAsks([]),
      );
    return () => {
      live = false;
    };
  }, [project, botId, findingId, type]);

  const shown = (asks ?? []).filter((f) => f.required || refused.has(f.id));
  const inRepos = form?.places.some((p) => p.repo !== null) ?? false;
  const place = form?.places.find((p) => p.repo === repo);
  const isPublic = place?.isPublic === true;
  const isReady =
    place !== undefined &&
    title.trim() !== '' &&
    text.trim() !== '' &&
    asks !== null &&
    shown.every((f) => (filled[f.id] ?? '').trim() !== '') &&
    (!isPublic || publicOk);
  const bot = form?.implementer ?? null;

  const make = async (start: boolean) => {
    setBusy(true);
    setError(null);
    let made;
    try {
      made = await api().invoke('bot:auditItem', project, botId, findingId, {
        title,
        text,
        type,
        repo,
        publicOk,
        ...(shown.length
          ? {
              fields: Object.fromEntries(
                shown.map((f) => [f.id, filled[f.id]]),
              ),
            }
          : {}),
        ...(finding.item ? { instead: finding.item.id } : {}),
      });
    } catch (e) {
      const why = botError(e);
      const more = refusedFields(why, asks ?? []).filter(
        (f) => !shown.includes(f),
      );
      setRefused(new Set([...refused, ...more.map((f) => f.id)]));
      setError(
        more.length
          ? `The project also asks for ${more.map((f) => f.name).join(', ')}.`
          : why,
      );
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
      confirmDisabled={!isReady}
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
        <label className="has-note">
          Title
          <input
            ref={field}
            className="field"
            maxLength={ITEM_TITLE_MAX}
            readOnly={busy}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="has-note">
          Text
          <textarea
            className="field"
            rows={10}
            maxLength={ITEM_TEXT_MAX}
            readOnly={busy}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        {form ? (
          <div className="audit-item-choices">
            <label className="has-note">
              Type
              <select
                className="field"
                disabled={busy}
                value={type}
                onChange={(e) => setType(e.target.value)}
              >
                {form.types.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            {inRepos && (
              <label className="has-note">
                Repository
                <select
                  className="field"
                  disabled={busy}
                  value={repo ?? ''}
                  onChange={(e) => {
                    setRepo(e.target.value || null);
                    // Said of the other repository, not of this one.
                    setPublicOk(false);
                  }}
                >
                  {repo === null && <option value="">Choose one</option>}
                  {form.places.map((p) => (
                    <option key={p.repo}>{p.repo}</option>
                  ))}
                </select>
              </label>
            )}
            {shown.map((f) => {
              const field = {
                className: 'field',
                value: filled[f.id] ?? '',
                onChange: (e: { target: { value: string } }) => {
                  const { value } = e.target;
                  setFilled((was) => ({ ...was, [f.id]: value }));
                },
              };
              return (
                <label key={f.id} className="has-note">
                  {f.name}
                  {f.values.length ? (
                    <select {...field} disabled={busy}>
                      <option value="">Choose one</option>
                      {f.values.map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      {...field}
                      maxLength={ITEM_FIELD_MAX}
                      readOnly={busy}
                    />
                  )}
                </label>
              );
            })}
          </div>
        ) : (
          error === null && (
            <p className="muted" role="status">
              Asking what it can be…
            </p>
          )
        )}
        {place &&
          (isPublic ? (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={publicOk}
                disabled={busy}
                onChange={(e) => setPublicOk(e.target.checked)}
              />
              <span>
                <strong>Everyone on the internet can read this.</strong> I want
                it there all the same.
              </span>
            </label>
          ) : (
            <p>
              <strong>Everyone who sees the project can read this.</strong>{' '}
              <span className="muted">
                {place.isPublic === null &&
                  'Shellie could not tell whether that is everyone on the internet. '}
                It names the weak spot and its place. Change what they should
                not read.
              </span>
            </p>
          ))}
        {bot?.practising && (
          <p className="muted small">
            {bot.name} practises: it builds on this computer, and you open the
            pull request.
          </p>
        )}
      </div>
      <Refused why={error} />
    </ConfirmBar>
  );
}
