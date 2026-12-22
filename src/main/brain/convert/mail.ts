import MsgReader from '@kenjiuno/msgreader';
import PostalMime from 'postal-mime';
import { htmlToMarkdown } from '../../../shared/htmlToMarkdown';
import type { Converted } from './types';

/** An attachment as read from the mail, with its bytes. */
export type MailAttachment = {
  name: string;
  bytes: Buffer;
  contentType: string;
  /** Shown in the body (a signature picture) rather than attached by the sender. */
  inline: boolean;
  contentId: string | null;
};

export type MailMessage = {
  /** `Name <address>` or just the address. */
  from: string | null;
  to: string[];
  cc: string[];
  /** ISO time. */
  sent: string | null;
  subject: string;
  messageId: string | null;
  inReplyTo: string | null;
  html: string | null;
  text: string | null;
  attachments: MailAttachment[];
};

/** What the person is told when the file they dropped is Outlook's page and not the mail. */
export const NOT_A_MAIL_MESSAGE =
  "This file is Outlook's page, not the mail. In Outlook choose Save as, then drop the file.";

const NO_SUBJECT = 'Mail without a subject';

function address(
  name: string | undefined,
  addr: string | undefined,
): string | null {
  const a = addr?.trim();
  const n = name?.trim();
  if (a && n && n.toLowerCase() !== a.toLowerCase()) return `${n} <${a}>`;
  return a || n || null;
}

function iso(date: string | Date | undefined | null): string | null {
  if (!date) return null;
  const t = new Date(date);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
}

type PostalAddress = {
  name?: string;
  address?: string;
  group?: PostalAddress[];
};

function addresses(list: PostalAddress[] | undefined): string[] {
  const out: string[] = [];
  for (const a of list ?? []) {
    if (a.group?.length) out.push(...addresses(a.group));
    else {
      const one = address(a.name, a.address);
      if (one) out.push(one);
    }
  }
  return out;
}

/** The page Outlook on the web hands over when a mail is dragged out of it, instead of the mail itself. */
const OUTLOOK_PAGE = /outlook|office\.net|office365|office\.com|\bowa\b/i;

async function readEml(buf: Buffer): Promise<MailMessage | 'not-a-mail'> {
  const m = await PostalMime.parse(buf);
  if (!m.from && !m.messageId && m.html && OUTLOOK_PAGE.test(m.html))
    return 'not-a-mail';
  return {
    from: m.from ? (addresses([m.from])[0] ?? null) : null,
    to: addresses(m.to),
    cc: addresses(m.cc),
    sent: iso(m.date),
    subject: m.subject?.trim() ?? '',
    messageId: m.messageId?.trim() || null,
    inReplyTo: m.inReplyTo?.trim() || null,
    html: m.html || null,
    text: m.text || null,
    attachments: m.attachments.map((a, i) => {
      const bytes =
        typeof a.content === 'string'
          ? Buffer.from(a.content, 'utf8')
          : Buffer.from(new Uint8Array(a.content));
      return {
        name: a.filename?.trim() || `attachment-${i + 1}`,
        bytes,
        contentType: a.mimeType || 'application/octet-stream',
        inline: a.disposition === 'inline' || !!a.related,
        contentId: a.contentId?.replace(/^<|>$/g, '') || null,
      };
    }),
  };
}

/** The value of a header from a mail's raw header block (unfolded). */
function headerValue(headers: string | undefined, name: string): string | null {
  if (!headers) return null;
  const unfolded = headers.replace(/\r?\n[ \t]+/g, ' ');
  const m = new RegExp(`^${name}:[ \\t]*(.*)$`, 'im').exec(unfolded);
  return m?.[1].trim() || null;
}

function readMsg(buf: Buffer): MailMessage {
  const reader = new MsgReader(
    buf.buffer.slice(
      buf.byteOffset,
      buf.byteOffset + buf.byteLength,
    ) as ArrayBuffer,
  );
  const d = reader.getFileData();
  if (d.error) throw new Error(`Could not read this Outlook file: ${d.error}`);
  const smtp = (a?: string) =>
    a && /^[^\s@]+@[^\s@]+$/.test(a) ? a : undefined;
  const recipients = d.recipients ?? [];
  const who = (type: 'to' | 'cc') =>
    recipients
      .filter((r) => (r.recipType ?? 'to') === type)
      .flatMap((r) => {
        const one = address(r.name, smtp(r.smtpAddress) ?? smtp(r.email));
        return one ? [one] : [];
      });
  const html =
    d.html && d.html.length
      ? Buffer.from(d.html).toString('utf8')
      : d.bodyHtml || null;
  const attachments: MailAttachment[] = [];
  for (const [i, a] of (d.attachments ?? []).entries()) {
    const got = reader.getAttachment(a);
    attachments.push({
      name:
        got.fileName || a.fileName || a.fileNameShort || `attachment-${i + 1}`,
      bytes: Buffer.from(got.content),
      contentType: a.attachMimeTag || 'application/octet-stream',
      inline:
        !!a.pidContentId && !!html && html.includes(`cid:${a.pidContentId}`),
      contentId: a.pidContentId || null,
    });
  }
  return {
    from: address(
      d.senderName,
      smtp(d.senderSmtpAddress) ?? smtp(d.senderEmail),
    ),
    to: who('to'),
    cc: who('cc'),
    sent: iso(d.clientSubmitTime ?? d.messageDeliveryTime),
    subject: d.subject?.trim() ?? '',
    messageId: d.messageId?.trim() || headerValue(d.headers, 'Message-ID'),
    inReplyTo: headerValue(d.headers, 'In-Reply-To'),
    html,
    text: d.body || null,
    attachments,
  };
}

/** Reads a mail file: `.eml` through postal-mime, `.msg` through msgreader. Both are plain JavaScript. */
export async function readMail(
  buf: Buffer,
  ext: string,
): Promise<MailMessage | 'not-a-mail'> {
  return ext.toLowerCase().replace(/^\./, '') === 'msg'
    ? readMsg(buf)
    : readEml(buf);
}

// ---- thread splitting ------------------------------------------------------------------------------------------

type Earlier = { header: string; body: string };

const FROM = /^(?:From|Van)\s*:\s*(.*)$/i;
const SENT = /^(?:Sent|Verzonden|Date|Datum)\s*:\s*(.*)$/i;
const HEADER_LABEL =
  /^(?:From|Van|Sent|Verzonden|Date|Datum|To|Aan|Cc|Bcc|Subject|Onderwerp|Importance|Belangrijkheid)\s*:/i;
const WROTE = /^(?:On\s.+\swrote|Op\s.+\sschreef\b.*):\s*$/i;
const SEPARATOR =
  /^\s*(?:[-_*=]{3,}|(?:\*\s+){2,}\*|-+\s*(?:Original Message|Oorspronkelijk bericht|Forwarded message)\s*-+)\s*$/i;

/** A line without quote marks, bold marks and edge blanks, to read a `**From:** x` header as `From: x`. */
const bare = (line: string): string =>
  line
    .replace(/^[\s>]*/, '')
    .replace(/\*\*|__/g, '')
    .trim();
const isQuoted = (line: string): boolean => /^\s*>/.test(line);
const isBlank = (line: string): boolean => line.trim() === '';
const isSeparator = (line: string): boolean =>
  isBlank(line) || SEPARATOR.test(line);
const unquote = (line: string): string => line.replace(/^\s*> ?/, '');

type Boundary = {
  /** First line that belongs to the boundary, separators in front of it included. */
  start: number;
  /** First line of the earlier message's body. */
  body: number;
  header: string;
  quoted: boolean;
};

/** An Outlook header block at line `i` (From … Sent …, a few lines apart), or null. */
function outlookHeader(lines: string[], i: number): Boundary | null {
  if (isQuoted(lines[i])) return null;
  const from = FROM.exec(bare(lines[i]));
  if (!from) return null;
  // A real header block starts after a rule or a blank line, not in the middle of a paragraph.
  if (i > 0 && !isSeparator(lines[i - 1])) return null;
  // The block runs to the first blank line that no header line follows.
  let end = i;
  while (end + 1 < lines.length && end - i < 14) {
    const next = lines[end + 1];
    if (isBlank(next)) {
      const after = lines.slice(end + 2).find((l) => !isBlank(l));
      if (after && HEADER_LABEL.test(bare(after)) && !isQuoted(after)) {
        end++;
        continue;
      }
      break;
    }
    if (isQuoted(next)) break;
    end++;
  }
  let sent: string | null = null;
  for (let k = i + 1; k <= Math.min(end, i + 5); k++) {
    const m = SENT.exec(bare(lines[k]));
    if (m) {
      sent = m[1].trim();
      break;
    }
  }
  if (sent === null) return null;
  // And it says more than who and when: a recipient, a copy or a subject line is there too.
  const THIRD = /^(?:To|Aan|Cc|Subject|Onderwerp)\s*:/i;
  if (!lines.slice(i + 1, end + 1).some((l) => THIRD.test(bare(l))))
    return null;
  let body = end + 1;
  while (body < lines.length && isBlank(lines[body])) body++;
  const who = from[1].trim();
  return {
    start: i,
    body,
    header: `From: ${who} · Sent: ${sent}`,
    quoted: false,
  };
}

/** `On <date>, <name> wrote:` (possibly wrapped onto a second line), or the Dutch form, at line `i`. */
function wroteHeader(lines: string[], i: number): Boundary | null {
  if (isQuoted(lines[i])) return null;
  const one = lines[i].trim();
  if (!/^(?:On|Op)\s/i.test(one)) return null;
  let text = one;
  let last = i;
  if (!WROTE.test(text) && i + 1 < lines.length && !isBlank(lines[i + 1])) {
    text = `${one} ${lines[i + 1].trim()}`;
    last = i + 1;
  }
  if (!WROTE.test(text)) return null;
  // Only what is quoted below it is the earlier message; words under a bare attribution are the sender's own.
  const firstBelow = lines.slice(last + 1).find((l) => !isBlank(l));
  if (firstBelow === undefined || !isQuoted(firstBelow)) return null;
  return {
    start: i,
    body: last + 1,
    header: text.replace(/:\s*$/, ''),
    quoted: true,
  };
}

/** The first earlier message at or after line `from`: a header block, an attribution line or a block of `>` lines. */
function findBoundary(
  lines: string[],
  from: number,
  allowQuote: boolean,
): Boundary | null {
  for (let i = from; i < lines.length; i++) {
    const found =
      outlookHeader(lines, i) ??
      wroteHeader(lines, i) ??
      (allowQuote && isQuoted(lines[i]) && !isBlank(unquote(lines[i]))
        ? { start: i, body: i, header: 'Earlier message', quoted: true }
        : null);
    if (!found) continue;
    let start = found.start;
    while (start > from && isSeparator(lines[start - 1])) start--;
    return { ...found, start };
  }
  return null;
}

/**
 * Splits a mail's text (Markdown after htmlToMarkdown, or plain text) into the newest message and the earlier ones
 * quoted below it. Cautious on purpose: when a block might not be an earlier message, or the newest message would
 * be left with nothing, everything stays in `newest`, because a wrong split credits words to the wrong person.
 */
export function splitThread(markdown: string): {
  newest: string;
  earlier: Earlier[];
} {
  const whole = { newest: markdown.trim(), earlier: [] as Earlier[] };
  const result = splitLines(markdown.replace(/\r\n?/g, '\n').split('\n'));
  return result ?? whole;
}

function splitLines(
  lines: string[],
): { newest: string; earlier: Earlier[] } | null {
  const first = findBoundary(lines, 0, true);
  if (!first) return { newest: lines.join('\n').trim(), earlier: [] };
  const newest = lines.slice(0, first.start).join('\n').trim();
  if (!newest) return null;
  const earlier: Earlier[] = [];
  let b: Boundary | null = first;
  while (b) {
    // A quoted message ends where the quote ends; an Outlook one where the next header starts.
    // Lines marked `>` inside a message stay in it.
    const next: Boundary | null = findBoundary(lines, b.body, false);
    const stop = next ? next.start : lines.length;
    let body = lines.slice(b.body, stop);
    if (b.quoted) {
      const text = body.filter((l) => !isBlank(l));
      // Words below the quote (bottom posting, replies between its lines) cannot be told apart from it.
      if (text.some((l) => !isQuoted(l))) return null;
      if (text.length) body = body.map(unquote);
    }
    while (body.length && isSeparator(body[body.length - 1])) body.pop();
    // A message quoted inside this one is an earlier message of the thread too.
    const inner = splitLines(body);
    if (inner && inner.earlier.length) {
      earlier.push({ header: b.header, body: inner.newest });
      earlier.push(...inner.earlier);
    } else {
      earlier.push({ header: b.header, body: body.join('\n').trim() });
    }
    b = next;
  }
  return { newest, earlier };
}

// ---- Markdown --------------------------------------------------------------------------------------------------

/** A picture the mail shows from its own parts (`cid:`) is no part of the words; the picture is not there. */
function dropInlinePictures(html: string): string {
  return html.replace(/<img\b[^>]*\bsrc\s*=\s*["']?cid:[^>]*>/gi, '');
}

/** The mail as Markdown: the newest message, then `## Earlier in this thread` with a `###` per earlier message. */
export function mailToMarkdown(msg: MailMessage): Converted {
  const body = msg.html
    ? htmlToMarkdown(dropInlinePictures(msg.html))
    : (msg.text ?? '').replace(/\r\n?/g, '\n').trim();
  const { newest, earlier } = splitThread(body);
  let markdown = newest;
  if (earlier.length) {
    markdown += '\n\n## Earlier in this thread';
    for (const e of earlier) markdown += `\n\n### ${e.header}\n\n${e.body}`;
  }
  markdown = markdown.trim();
  const attachments = msg.attachments.map((a) => ({
    name: a.name,
    contentType: a.contentType,
    inline: a.inline,
    contentId: a.contentId,
    size: a.bytes.length,
  }));
  return {
    markdown,
    title: msg.subject || NO_SUBJECT,
    images: [],
    warnings: [],
    dropped: [],
    tiny: 0,
    empty: markdown === '' && attachments.length === 0,
    mail: {
      from: msg.from,
      to: msg.to,
      cc: msg.cc,
      sent: msg.sent,
      subject: msg.subject,
      messageId: msg.messageId,
      inReplyTo: msg.inReplyTo,
      attachments,
    },
  };
}
