import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readMail, type MailMessage } from './convert/mail';
import {
  MAIL_IN_MAIL_REASON,
  PICTURE_REASON,
  UNREADABLE_REASON,
  attachmentChoices,
  safeFileName,
} from './mailAttachments';

const fixtures = path.join(__dirname, 'convert', '__fixtures__', 'mail');

const att = (name: string, size: number, extra = {}) => ({
  name,
  bytes: Buffer.alloc(size),
  contentType: 'application/octet-stream',
  inline: false,
  contentId: null,
  ...extra,
});
const mailWith = (attachments: MailMessage['attachments'], html = null) =>
  ({
    from: null,
    to: [],
    cc: [],
    sent: null,
    subject: 's',
    messageId: null,
    inReplyTo: null,
    html,
    text: null,
    attachments,
  }) as MailMessage;

describe('attachmentChoices', () => {
  it('offers the PDF and the docx ticked and hides the signature picture', async () => {
    const msg = await readMail(
      await fs.readFile(path.join(fixtures, 'attachments.eml')),
      '.eml',
    );
    if (msg === 'not-a-mail') throw new Error('not a mail');
    const all = attachmentChoices(msg);
    expect(all.map((a) => [a.name, a.ticked, a.hidden])).toEqual([
      ['signature.png', false, true],
      ['quote.pdf', true, false],
      ['spec.docx', true, false],
    ]);
  });

  it('applies the rules for pictures, mails inside, unknown files and equal names', () => {
    const png = { contentType: 'image/png' };
    const out = attachmentChoices(
      mailWith(
        [
          att('small.png', 100, png),
          att('big.png', 60 * 1024, png),
          att('shown.png', 60 * 1024, { ...png, contentId: 'x' }),
          // Marked inline but not in the words: a picture like any other.
          att('loose.png', 60 * 1024, { ...png, inline: true, contentId: 'y' }),
          att('fwd.eml', 10),
          att('app.exe', 10),
          att('notes.txt', 10),
          att('notes.txt', 10),
        ],
        '<img src="cid:x">' as never,
      ),
    );
    expect(out.map((a) => [a.name, a.ticked, a.hidden, a.reason])).toEqual([
      ['small.png', false, true, undefined],
      ['big.png', false, false, PICTURE_REASON],
      ['shown.png', false, true, undefined],
      ['loose.png', false, false, PICTURE_REASON],
      ['fwd.eml', false, false, MAIL_IN_MAIL_REASON],
      ['app.exe', false, false, UNREADABLE_REASON],
      ['notes.txt', true, false, undefined],
      ['notes (2).txt', true, false, undefined],
    ]);
  });
});

describe('safeFileName', () => {
  it('makes any name writable', () => {
    expect(safeFileName('..', 2)).toBe('attachment-2');
    expect(safeFileName('...pdf', 1)).toBe('attachment-1.pdf');
    expect(safeFileName('a\u0000b/c.md', 1)).toBe('a_b_c.md');
    const long = safeFileName(`${'x'.repeat(300)}.md`, 1);
    expect(long.endsWith('.md')).toBe(true);
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(80);
  });

  it('keeps names Windows can write: 80 bytes, whole characters, no trailing dots or spaces, no device names', () => {
    const emoji = safeFileName(`${'😀'.repeat(40)}.pdf`, 1);
    expect(emoji.endsWith('.pdf')).toBe(true);
    expect(Buffer.byteLength(emoji)).toBeLessThanOrEqual(80);
    expect(emoji).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(emoji).toBe(`${'😀'.repeat(19)}.pdf`);
    expect(safeFileName('report.pdf. . ', 1)).toBe('report.pdf');
    expect(safeFileName('notes .txt', 1)).toBe('notes.txt');
    expect(safeFileName('CON', 1)).toBe('_CON');
    expect(safeFileName('nul.txt', 1)).toBe('_nul.txt');
    expect(safeFileName('Com1.tar.gz', 1)).toBe('_Com1.tar.gz');
    expect(safeFileName('LPT9.md', 1)).toBe('_LPT9.md');
    expect(safeFileName('console.md', 1)).toBe('console.md');
    expect(safeFileName('COM10.md', 1)).toBe('COM10.md');
    expect(safeFileName(`${'a'.repeat(76)}. .md`, 1)).toBe(
      `${'a'.repeat(76)}.md`,
    );
  });
});
