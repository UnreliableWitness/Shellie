import { Dismiss16Regular } from '@fluentui/react-icons';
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

/** The attachments that can go in first, then the greyed ones (each a full row, so its reason reads in one go). */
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
  const mail = file.mail;
  const read = mail && !('error' in mail) ? mail : null;
  const error = mail && 'error' in mail ? mail.error : null;
  const subject = read?.subject.trim() || file.name;
  const meta = read
    ? [read.from && `From ${read.from}`, sentLabel(read.sent)]
        .filter(Boolean)
        .join(' · ') || formatBytes(file.bytes)
    : mail
      ? formatBytes(file.bytes)
      : 'Reading the mail…';
  const attachments = read ? inOrder(read.attachments) : [];
  return (
    <div
      className="brain-chip brain-mail"
      role="group"
      aria-label={file.name}
      aria-busy={!mail || undefined}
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
            <span className="brain-mail-meta-text" title={meta}>
              {meta}
            </span>
            {file.ownNote === null && !error && (
              <span className="brain-mail-meta-own">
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
          disabled={disabled}
          onClick={onRemove}
        >
          <Dismiss16Regular />
        </button>
      </div>
      {error && <p className="brain-mail-problem small">{error}</p>}
      {attachments.length > 0 && (
        <ul
          className="brain-mail-files"
          aria-label={`Attachments of ${subject}`}
        >
          {attachments.map((a) => (
            <li
              key={a.name}
              className={`brain-mail-file${a.reason ? ' is-off' : ''}`}
            >
              <label className="brain-mail-file-row">
                <input
                  type="checkbox"
                  aria-label={a.name}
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
                <span className="brain-mail-file-reason">{a.reason}</span>
              )}
            </li>
          ))}
        </ul>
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
