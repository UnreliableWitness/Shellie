import { slugify } from '../../shared/text';
import { createHash } from 'node:crypto';
import { parse, stringify } from 'yaml';
import { SourceTypeSchema, type SourceType } from '../../shared/brain';

/**
 * What happened to one attachment of a mail: put in the brain as its own source (`source`, the path of that source,
 * also when it was already in the brain), or left out and why.
 */
export type MailAttachmentNote = {
  name: string;
  added: boolean;
  source?: string;
  reason?: string;
};

type SourceFrontmatter = {
  source_url: string;
  ingested_at: string;
  content_type: SourceType;
  sha256: string;
  title: string;
  /** One line on what the source holds (describeContents); absent on wiki pages and older sources. */
  contents?: string;
  /** What the person who added the source said about it, written once at ingest; the skills read it as their instruction. */
  note?: string;
  /** Mail only: who wrote it, to whom, when (ISO), about what; addresses are `Name <address>` or the bare address. */
  from?: string;
  to?: string[];
  cc?: string[];
  sent?: string;
  subject?: string;
  /** Mail only: the ids the mail carries, to tell a mail already in the brain and which mail answers which. */
  message_id?: string;
  in_reply_to?: string;
  /** Mail only: its attachments by name, each added as its own source or left out with a reason. */
  attachments?: MailAttachmentNote[];
  /** Mail only: false when the mail's own file (.eml/.msg) was left out of the brain because an attachment stayed out. */
  original_kept?: boolean;
  /** An attachment's source names the source of the mail it came with. */
  attached_to?: string;
};

export { slugify };

export function sourceFileName(
  date: Date,
  slug: string,
  existing: Set<string>,
): string {
  const day = date.toISOString().slice(0, 10);
  let name = `${day}-${slug}.md`;
  for (let n = 2; existing.has(name); n++) name = `${day}-${slug}-${n}.md`;
  return name;
}

export function renderSource(fm: SourceFrontmatter, body: string): string {
  const ordered = {
    title: fm.title,
    source_url: fm.source_url,
    ingested_at: fm.ingested_at,
    content_type: fm.content_type,
    sha256: fm.sha256,
    ...(fm.contents ? { contents: fm.contents } : {}),
    ...(fm.note ? { note: fm.note } : {}),
    ...(fm.from ? { from: fm.from } : {}),
    ...(fm.to?.length ? { to: fm.to } : {}),
    ...(fm.cc?.length ? { cc: fm.cc } : {}),
    ...(fm.sent ? { sent: fm.sent } : {}),
    ...(fm.subject ? { subject: fm.subject } : {}),
    ...(fm.message_id ? { message_id: fm.message_id } : {}),
    ...(fm.in_reply_to ? { in_reply_to: fm.in_reply_to } : {}),
    ...(fm.attachments?.length ? { attachments: fm.attachments } : {}),
    ...(fm.original_kept === false ? { original_kept: false } : {}),
    ...(fm.attached_to ? { attached_to: fm.attached_to } : {}),
  };
  return `---\n${stringify(ordered)}---\n\n${body}`;
}

const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v ? v : undefined;

const textList = (v: unknown): string[] | undefined =>
  Array.isArray(v) && v.length && v.every((x) => typeof x === 'string')
    ? (v as string[])
    : undefined;

function attachmentNotes(v: unknown): MailAttachmentNote[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: MailAttachmentNote[] = [];
  for (const x of v) {
    if (!x || typeof x !== 'object') continue;
    const a = x as Record<string, unknown>;
    if (typeof a.name !== 'string' || typeof a.added !== 'boolean') continue;
    out.push({
      name: a.name,
      added: a.added,
      ...(typeof a.source === 'string' && a.source ? { source: a.source } : {}),
      ...(typeof a.reason === 'string' && a.reason ? { reason: a.reason } : {}),
    });
  }
  return out.length ? out : undefined;
}

export function parseSourceFrontmatter(text: string): SourceFrontmatter | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!m) return null;
  let data: unknown;
  try {
    data = parse(m[1]);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const type = SourceTypeSchema.safeParse(d.content_type);
  if (
    !type.success ||
    typeof d.title !== 'string' ||
    typeof d.source_url !== 'string' ||
    typeof d.ingested_at !== 'string' ||
    typeof d.sha256 !== 'string'
  ) {
    return null;
  }
  return {
    title: d.title,
    source_url: d.source_url,
    ingested_at: d.ingested_at,
    content_type: type.data,
    sha256: d.sha256,
    ...(typeof d.contents === 'string' ? { contents: d.contents } : {}),
    ...(typeof d.note === 'string' && d.note ? { note: d.note } : {}),
    ...(str(d.from) ? { from: str(d.from) } : {}),
    ...(textList(d.to) ? { to: textList(d.to) } : {}),
    ...(textList(d.cc) ? { cc: textList(d.cc) } : {}),
    ...(str(d.sent) ? { sent: str(d.sent) } : {}),
    ...(str(d.subject) ? { subject: str(d.subject) } : {}),
    ...(str(d.message_id) ? { message_id: str(d.message_id) } : {}),
    ...(str(d.in_reply_to) ? { in_reply_to: str(d.in_reply_to) } : {}),
    ...(attachmentNotes(d.attachments)
      ? { attachments: attachmentNotes(d.attachments) }
      : {}),
    ...(d.original_kept === false ? { original_kept: false } : {}),
    ...(str(d.attached_to) ? { attached_to: str(d.attached_to) } : {}),
  };
}

export function guessSourceType(fileName: string): SourceType {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.vtt')) return 'transcript';
  if (lower.endsWith('.pptx')) return 'deck';
  if (lower.endsWith('.eml') || lower.endsWith('.msg')) return 'mail';
  return 'doc';
}

export function sha256(buf: Buffer | string): string {
  return createHash('sha256').update(buf).digest('hex');
}
