import { Dismiss16Regular } from '@fluentui/react-icons';
import { useId } from 'react';
import type { DraftFile, DraftMailAttachment } from './draft';
import { formatBytes } from './FileChip';

const SENT = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** When the mail was sent, in the person's own way of writing dates; null when the mail does not say. */
export function sentLabel(sent: string | null): string | null {
  if (!sent) return null;
  const t = new Date(sent);
  return Number.isNaN(t.getTime()) ? null : SENT.format(t);
}

/** Who sent the mail, as the card shows it: the name in `Name <address>`, else the whole value. */
export function senderLabel(from: string): string {
  const m = /^(.*?)\s*<([^<>]*)>\s*$/.exec(from);
  const name = m?.[1]?.trim().replace(/^"(.*)"$/, '$1');
  return name || m?.[2]?.trim() || from.trim();
}

/** The attachments that can go in first, then the greyed ones. */
const inOrder = (list: DraftMailAttachment[]) => [
  ...list.filter((a) => !a.reason),
  ...list.filter((a) => a.reason),
];

/**
 * A mail in the composer, where a file chip would be: its subject, who sent it and when, and its attachments to tick.
 * While the mail is read it shows its file name; a mail that cannot be read shows why, and Add leaves it here.
 */
export function MailCard({
  file,
  disabled,
  onTick,
  onOwnNote,
  onRemove,
}: {
  file: DraftFile;
  disabled: boolean;
  onTick(name: string, ticked: boolean): void;
  /** null takes the shared note again. */
  onOwnNote(note: string | null): void;
  onRemove(): void;
}) {
  const id = useId();
  const mail = file.mail;
  const read = mail && !('error' in mail) ? mail : null;
  const error = mail && 'error' in mail ? mail.error : null;
  const subject = read?.subject.trim() || file.name;
  const sent = read ? sentLabel(read.sent) : null;
  const attachments = read ? inOrder(read.attachments) : [];
  const going = attachments.filter((a) => a.ticked && !a.reason).length;
  const problemId = `${id}-problem`;
  return (
    <div
      className="brain-chip brain-mail"
      role="group"
      aria-label={file.name}
      aria-busy={!mail || undefined}
      aria-describedby={error ? problemId : undefined}
    >
      <div className="brain-chip-row">
        <span className="brain-chip-kind is-mail" aria-hidden="true">
          MAIL
        </span>
        <span className="brain-chip-name">
          <span
            className="brain-chip-title"
            title={read ? `${subject}\n${file.path}` : file.path}
          >
            {subject}
          </span>
          <span className="muted small brain-mail-meta">
            {!mail ? (
              <span className="brain-mail-meta-from">Reading the mail…</span>
            ) : (
              <>
                {read?.from && (
                  <>
                    <span className="brain-mail-meta-from" title={read.from}>
                      From {senderLabel(read.from)}
                    </span>
                    <span className="brain-mail-meta-fixed"> · </span>
                  </>
                )}
                {sent && (
                  <span className="brain-mail-meta-fixed">{sent} · </span>
                )}
                <span className="brain-mail-meta-fixed">
                  {formatBytes(file.bytes)}
                </span>
              </>
            )}
            {file.ownNote === null && !error && (
              <span className="brain-mail-meta-fixed">
                {' · '}
                <button
                  type="button"
                  className="link small"
                  disabled={disabled}
                  onClick={() => onOwnNote('')}
                >
                  Own note
                </button>
              </span>
            )}
          </span>
        </span>
        <button
          type="button"
          className="btn btn-ghost btn-sm brain-chip-remove"
          aria-label={`Remove ${file.name}`}
          aria-describedby={error ? problemId : undefined}
          disabled={disabled}
          onClick={onRemove}
        >
          <Dismiss16Regular />
        </button>
      </div>
      {error && (
        <p id={problemId} className="brain-mail-problem small">
          {error}
        </p>
      )}
      {attachments.length > 0 && (
        <div className="brain-mail-attachments">
          <span id={`${id}-files`} className="muted small">
            Attachments · {going} of {attachments.length} go in
          </span>
          <ul className="brain-mail-files" aria-labelledby={`${id}-files`}>
            {attachments.map((a, i) => {
              const reasonId = `${id}-reason-${i}`;
              return (
                <li
                  key={a.name}
                  className={`brain-mail-file${a.reason ? ' is-off' : ''}`}
                >
                  <label className="brain-mail-file-row">
                    <input
                      type="checkbox"
                      aria-label={a.name}
                      aria-describedby={a.reason ? reasonId : undefined}
                      checked={a.ticked && !a.reason}
                      disabled={disabled || !!a.reason}
                      onChange={(e) => onTick(a.name, e.target.checked)}
                    />
                    <span className="brain-mail-file-name" title={a.name}>
                      {a.name}
                    </span>
                    <span className="brain-mail-file-size">
                      {formatBytes(a.bytes)}
                    </span>
                  </label>
                  {a.reason && (
                    <span id={reasonId} className="brain-mail-file-reason">
                      {a.reason}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {file.ownNote !== null && (
        <div className="brain-chip-note">
          <input
            className="field"
            aria-label={`Own note for ${file.name}`}
            placeholder="Goes with this mail instead of the shared note"
            value={file.ownNote}
            disabled={disabled}
            // An Own note left empty and blurred goes back to the shared note.
            onBlur={(e) => {
              if (!e.target.value.trim()) onOwnNote(null);
            }}
            autoFocus
            onChange={(e) => onOwnNote(e.target.value)}
          />
        </div>
      )}
    </div>
  );
}
