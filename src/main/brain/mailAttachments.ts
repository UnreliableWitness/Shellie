import path from 'node:path';
import { SMALL_PICTURE, type MailMessage } from './convert/mail';

/** What the person can tick for one attachment of a mail. */
export type AttachmentChoice = {
  name: string;
  bytes: number;
  ticked: boolean;
  /** Not offered at all: a signature picture or a tiny picture. */
  hidden: boolean;
  /** Why it is not ticked, in plain words. */
  reason?: string;
};

/** The types `convertFile` reads on their own (a mail is told apart below). */
const READABLE = new Set([
  '.pdf',
  '.docx',
  '.pptx',
  '.xlsx',
  '.drawio',
  '.vtt',
  '.xml',
  '.md',
  '.txt',
]);
const PICTURES = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.tif',
  '.tiff',
]);

export const PICTURE_REASON = "Pictures can't go in on their own yet";
export const MAIL_IN_MAIL_REASON =
  'A mail inside a mail: save it from Outlook and drop it on its own';
export const UNREADABLE_REASON = "Shellie can't read this kind of file";
export const NOT_CHOSEN_REASON = 'Not chosen when the mail was added';

/** A second attachment with the same name gets ` (2)` before its extension, a third ` (3)`. */
function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  const taken = new Set(names.map((n) => n.toLowerCase()));
  return names.map((name) => {
    const key = name.toLowerCase();
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n === 1) return name;
    const ext = path.extname(name);
    const stem = name.slice(0, name.length - ext.length);
    let k = n;
    let next = `${stem} (${k})${ext}`;
    while (taken.has(next.toLowerCase())) next = `${stem} (${++k})${ext}`;
    taken.add(next.toLowerCase());
    return next;
  });
}

export function attachmentChoices(msg: MailMessage): AttachmentChoice[] {
  const names = uniqueNames(msg.attachments.map((a) => a.name));
  return msg.attachments.map((a, i) => {
    const name = names[i];
    const ext = path.extname(name).toLowerCase();
    const bytes = a.bytes.length;
    const picture =
      PICTURES.has(ext) || a.contentType.toLowerCase().startsWith('image/');
    // Shown in the words: kept with the mail (bodyPictures), or a signature or small picture left out.
    const shown =
      !!a.contentId && !!msg.html && msg.html.includes(`cid:${a.contentId}`);
    const base = { name, bytes };
    if (picture) {
      if (shown || bytes < SMALL_PICTURE)
        return { ...base, ticked: false, hidden: true };
      return { ...base, ticked: false, hidden: false, reason: PICTURE_REASON };
    }
    if (ext === '.eml' || ext === '.msg')
      return {
        ...base,
        ticked: false,
        hidden: false,
        reason: MAIL_IN_MAIL_REASON,
      };
    if (READABLE.has(ext)) return { ...base, ticked: true, hidden: false };
    return { ...base, ticked: false, hidden: false, reason: UNREADABLE_REASON };
  });
}

/** The same attachments with their names as the mail has them, for a caller that needs the bytes by choice name. */
export function namedAttachments(
  msg: MailMessage,
): { name: string; bytes: Buffer }[] {
  const names = uniqueNames(msg.attachments.map((a) => a.name));
  return msg.attachments.map((a, i) => ({ name: names[i], bytes: a.bytes }));
}

/** A name a file can be written under on any system: no separators or control characters, never only dots, not too long. */
export function safeFileName(name: string, n: number): string {
  // Control characters are exactly what is being removed.
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();
  const ext = path.extname(clean);
  const stem = clean.slice(0, clean.length - ext.length);
  if (/^[.\s_]*$/.test(stem) && !/[^.\s_]/.test(stem))
    return `attachment-${n}${ext.length <= 20 ? ext : ''}`;
  const keep = ext.length <= 20 ? ext : '';
  let s = stem;
  while (Buffer.byteLength(s + keep) > 200) s = s.slice(0, -1);
  return s + keep;
}
