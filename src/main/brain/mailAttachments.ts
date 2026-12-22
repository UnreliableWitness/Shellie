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

/** Names Windows keeps for devices, with or without an extension. */
const DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
/** Short enough that the temp folder, its subfolder and the name stay under Windows' path limit. */
const MAX_NAME_BYTES = 80;

/**
 * A name a file can be written under on any system: no separators or control characters, never only dots, no
 * trailing dot or space, no Windows device name, at most 80 bytes (the extension kept, cut between characters).
 */
export function safeFileName(name: string, n: number): string {
  const clean = name
    // Control characters are exactly what is being removed.
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .trim()
    .replace(/[. ]+$/, '');
  const ext = path.extname(clean);
  const keep = Buffer.byteLength(ext) <= 20 ? ext : '';
  let stem = clean.slice(0, clean.length - ext.length).trim();
  const fallback = `attachment-${n}${keep}`;
  if (/^[.\s_]*$/.test(stem)) return fallback;
  if (DEVICE.test(stem.split('.')[0].trim())) stem = `_${stem}`;
  // Cut by code point, so no half of an emoji is left.
  const chars = [...stem];
  while (
    chars.length &&
    Buffer.byteLength(chars.join('') + keep) > MAX_NAME_BYTES
  )
    chars.pop();
  stem = chars.join('').replace(/[. ]+$/, '');
  return stem ? stem + keep : fallback;
}
