import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildMsg } from './__fixtures__/mail/makeMsg';
import { convertFile } from './index';
import { attachmentChoices } from '../mailAttachments';
import {
  bodyPictures,
  mailToMarkdown,
  NOT_A_MAIL_MESSAGE,
  readMail,
  splitThread,
  type MailMessage,
} from './mail';

const DIR = path.join(__dirname, '__fixtures__', 'mail');
const fixture = (name: string) => path.join(DIR, name);

async function markdownOf(name: string) {
  const c = await convertFile(fixture(name));
  if (typeof c === 'string') throw new Error(`not converted: ${c}`);
  return c;
}

describe('readMail', () => {
  it('reads a plain text .eml', async () => {
    const m = await readMail(await fs.readFile(fixture('plain.eml')), '.eml');
    expect(m).toMatchObject({
      from: 'Anna Example <anna@customer.example>',
      to: ['Bob Example <bob@example.com>'],
      cc: ['Carl Sample <carl@customer.example>', 'dora@customer.example'],
      sent: '2026-12-22T09:00:00.000Z',
      subject: 'Quote for the new portal',
      messageId: '<plain-1@customer.example>',
      inReplyTo: null,
      html: null,
    });
  });

  it('reads the attachments of an .eml with their bytes, the signature picture as inline', async () => {
    const m = await readMail(
      await fs.readFile(fixture('attachments.eml')),
      'eml',
    );
    if (m === 'not-a-mail') throw new Error('should be a mail');
    expect(
      m.attachments.map((a) => [a.name, a.contentType, a.inline, a.contentId]),
    ).toEqual([
      ['signature.png', 'image/png', true, 'sig@customer'],
      ['quote.pdf', 'application/pdf', false, null],
      [
        'spec.docx',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        false,
        null,
      ],
    ]);
    expect(m.attachments[1].bytes.toString('latin1')).toContain('%PDF-1.4');
  });

  it('reads a .msg', async () => {
    const m = await readMail(Buffer.from(buildMsg()), '.msg');
    if (m === 'not-a-mail') throw new Error('should be a mail');
    expect(m).toMatchObject({
      from: 'Anna Example <anna@customer.example>',
      to: ['Bob Example <bob@example.com>'],
      cc: ['Carl Sample <carl@customer.example>'],
      sent: '2026-12-22T09:00:00.000Z',
      subject: 'Meeting notes',
      messageId: '<msg-1@customer.example>',
      inReplyTo: '<msg-0@example.com>',
    });
    expect(
      m.attachments.map((a) => [a.name, a.inline, a.bytes.length]),
    ).toEqual([
      ['notes.txt', false, 13],
      ['signature.png', true, 70],
    ]);
  });

  it('refuses the page the new Outlook hands over instead of the mail', async () => {
    expect(
      await readMail(await fs.readFile(fixture('outlook-page.eml')), '.eml'),
    ).toBe('not-a-mail');
    expect(await convertFile(fixture('outlook-page.eml'))).toBe('not-a-mail');
    expect(NOT_A_MAIL_MESSAGE).toBe(
      "This file is Outlook's page, not the mail. In Outlook choose Save as, then drop the file.",
    );
  });

  it('does not take a plain mail without sender or id for the Outlook page', async () => {
    const m = await readMail(
      Buffer.from('Subject: Note\r\n\r\nJust words.\r\n'),
      '.eml',
    );
    expect(m).toMatchObject({
      from: null,
      subject: 'Note',
      text: 'Just words.\n',
    });
  });

  it('keeps the committed sample.msg what makeMsg builds', async () => {
    // UPDATE_FIXTURES=1 rewrites the file after a change to makeMsg.
    if (process.env.UPDATE_FIXTURES)
      await fs.writeFile(fixture('sample.msg'), buildMsg());
    const committed = await fs.readFile(fixture('sample.msg'));
    expect(Buffer.from(buildMsg()).equals(committed)).toBe(true);
  });
});

describe('convertFile on mails', () => {
  it('turns a plain text mail into its words and carries the fields out', async () => {
    const c = await markdownOf('plain.eml');
    expect(c.markdown).toBe(
      'Hello Bob,\n\nPlease send the quote for the new portal before Friday.\n\nThanks,\nAnna',
    );
    expect(c.title).toBe('Quote for the new portal');
    expect(c.empty).toBe(false);
    expect(c.mail).toMatchObject({
      from: 'Anna Example <anna@customer.example>',
      messageId: '<plain-1@customer.example>',
      attachments: [],
    });
  });

  it('turns an HTML mail with a list and a link into Markdown', async () => {
    const c = await markdownOf('html.eml');
    expect(c.markdown).toBe(
      [
        'Hi Anna,',
        '',
        'The plan for January:',
        '',
        '- Design review on **5 January**',
        '- Build starts 12 January',
        '',
        'Details are in the [shared plan](https://customer.example/plan).',
        '',
        'Bob',
      ].join('\n'),
    );
  });

  it('splits an English Outlook reply chain into the newest and the earlier messages', async () => {
    const c = await markdownOf('reply-en.eml');
    expect(c.markdown).toBe(
      [
        'Hi Anna, the quote is 12,000 euro. Bob',
        '',
        '## Earlier in this thread',
        '',
        '### From: Anna Example <anna@customer.example> · Sent: Tuesday, 22 December 2026 09:00',
        '',
        'Hello Bob, please send the quote.',
        '',
        'Anna',
        '',
        '### From: Bob Example <bob@example.com> · Sent: Monday, 21 December 2026 16:45',
        '',
        'Anna, can we talk about the portal?',
      ].join('\n'),
    );
    expect(c.mail?.inReplyTo).toBe('<reply-en-1@customer.example>');
  });

  it('splits a Dutch Outlook reply', async () => {
    const c = await markdownOf('reply-nl.eml');
    expect(c.markdown).toBe(
      [
        'Dag Anna, de offerte is 12.000 euro. Bob',
        '',
        '## Earlier in this thread',
        '',
        '### From: Anna Voorbeeld <anna@customer.example> · Sent: dinsdag 22 december 2026 09:00',
        '',
        'Dag Bob, stuur je de offerte?',
        '',
        'Anna',
      ].join('\n'),
    );
  });

  it('lists attachments without bytes and leaves the signature picture out of the words', async () => {
    const c = await markdownOf('attachments.eml');
    expect(c.markdown).toBe(
      'Hi Bob, the signed quote and the spec are attached.\n\nAnna',
    );
    expect(c.mail?.attachments).toEqual([
      {
        name: 'signature.png',
        contentType: 'image/png',
        inline: true,
        contentId: 'sig@customer',
        size: 70,
      },
      expect.objectContaining({ name: 'quote.pdf', inline: false }),
      expect.objectContaining({ name: 'spec.docx', inline: false }),
    ]);
    expect(c.mail?.attachments.every((a) => !('bytes' in a))).toBe(true);
    expect(c.images).toEqual([]);
  });

  describe('pictures in the words', () => {
    const png = (size: number, cid: string) => ({
      name: `${cid}.png`,
      bytes: Buffer.alloc(size, 7),
      contentType: 'image/png',
      inline: true,
      contentId: cid,
    });
    const msgWith = (html: string, attachments: MailMessage['attachments']) =>
      ({
        from: 'Anna <anna@customer.example>',
        to: [],
        cc: [],
        sent: null,
        subject: 'Screens',
        messageId: null,
        inReplyTo: null,
        html,
        text: null,
        attachments,
      }) as MailMessage;
    const BIG = 60 * 1024;

    it('keeps a screenshot of 50 KB or more as a picture of the mail, and drops small and signature pictures', async () => {
      const msg = msgWith(
        '<p>The error:</p><p><img src="cid:shot" alt="Error dialog"></p>' +
          '<p><img src="cid:icon"></p>' +
          '<div id="Signature"><p>Anna</p><img src="cid:logo"></div>',
        [png(BIG, 'shot'), png(100, 'icon'), png(BIG, 'logo')],
      );
      expect([...bodyPictures(msg).keys()]).toEqual(['shot']);
      const c = await mailToMarkdown(msg);
      expect(c.images.map((i) => [i.name, i.data.length])).toEqual([
        ['image-1.png', BIG],
      ]);
      expect(c.markdown).toBe(
        'The error:\n\n![Error dialog]({{assets}}/image-1.png)\n\nAnna',
      );
      // The pictures stay attachments of the mail, but none is offered on its own.
      expect(attachmentChoices(msg).every((a) => a.hidden)).toBe(true);
    });

    it('ends the signature where the earlier messages start: a screenshot in an earlier one is kept', async () => {
      const msg = msgWith(
        '<p>See below.</p><p>-- </p><p>Anna</p><img src="cid:logo">' +
          '<hr><p>From: Bob</p><p><img src="cid:shot"></p>',
        [png(BIG, 'logo'), png(BIG, 'shot')],
      );
      expect([...bodyPictures(msg).keys()]).toEqual(['shot']);
    });

    it('reads a body screenshot from an .eml all the way to the assets', async () => {
      const shot = Buffer.alloc(BIG, 9).toString('base64');
      const eml = [
        'From: Anna Example <anna@customer.example>',
        'To: Bob Example <bob@example.com>',
        'Subject: The error',
        'Message-ID: <shot-1@customer.example>',
        'MIME-Version: 1.0',
        'Content-Type: multipart/related; boundary="REL"',
        '',
        '--REL',
        'Content-Type: text/html; charset=utf-8',
        '',
        '<p>It fails here:</p><img src="cid:shot@customer"><p>Anna</p>',
        '--REL',
        'Content-Type: image/png; name="image001.png"',
        'Content-Transfer-Encoding: base64',
        'Content-ID: <shot@customer>',
        'Content-Disposition: inline; filename="image001.png"',
        '',
        ...(shot.match(/.{1,76}/g) ?? []),
        '--REL--',
        '',
      ].join('\r\n');
      const msg = await readMail(Buffer.from(eml), '.eml');
      if (msg === 'not-a-mail') throw new Error('not a mail');
      const c = await mailToMarkdown(msg);
      expect(c.markdown).toBe(
        'It fails here:\n\n![]({{assets}}/image-1.png)\n\nAnna',
      );
      expect(c.images).toHaveLength(1);
      expect(c.images[0].data.length).toBe(BIG);
    });
  });

  it('turns a .msg into Markdown', async () => {
    const c = await markdownOf('sample.msg');
    expect(c.markdown).toBe(
      'Hi Bob, the notes of the meeting are attached.\n\n- Go-live 2 February\n\nAnna',
    );
    expect(c.title).toBe('Meeting notes');
  });

  it('titles a mail without a subject', async () => {
    const c = await mailToMarkdown({
      from: null,
      to: [],
      cc: [],
      sent: null,
      subject: '',
      messageId: null,
      inReplyTo: null,
      html: null,
      text: 'Hi',
      attachments: [],
    });
    expect(c.title).toBe('Mail without a subject');
  });
});

describe('splitThread', () => {
  it('leaves a single message alone', () => {
    expect(splitThread('Hello\n\nBye\n')).toEqual({
      newest: 'Hello\n\nBye',
      earlier: [],
    });
  });

  it('reads Outlook blocks written as bold labels after a rule', () => {
    const md = [
      'Thanks!',
      '',
      '---',
      '',
      '**From:** Anna Example <anna@customer.example>  ',
      '**Sent:** Tuesday, 22 December 2026 09:00  ',
      '**To:** Bob <bob@example.com>  ',
      '**Subject:** Quote',
      '',
      'Please send it.',
    ].join('\n');
    expect(splitThread(md)).toEqual({
      newest: 'Thanks!',
      earlier: [
        {
          header:
            'From: Anna Example <anna@customer.example> · Sent: Tuesday, 22 December 2026 09:00',
          body: 'Please send it.',
        },
      ],
    });
  });

  it('reads Date: as the sent line', () => {
    const r = splitThread(
      'Ok\n\nFrom: Anna\nDate: Mon 1 Dec\nTo: Bob\n\nBefore.',
    );
    expect(r.earlier).toEqual([
      { header: 'From: Anna · Sent: Mon 1 Dec', body: 'Before.' },
    ]);
  });

  it('reads "On … wrote:" with its quoted lines', () => {
    const md = [
      'Sounds good.',
      '',
      'On Tue, 22 Dec 2026 at 09:00, Anna Example <anna@customer.example> wrote:',
      '',
      '> Can you send the quote?',
      '>',
      '> Anna',
    ].join('\n');
    expect(splitThread(md)).toEqual({
      newest: 'Sounds good.',
      earlier: [
        {
          header:
            'On Tue, 22 Dec 2026 at 09:00, Anna Example <anna@customer.example> wrote',
          body: 'Can you send the quote?\n\nAnna',
        },
      ],
    });
  });

  it('reads a wrapped attribution and the Dutch "Op … schreef …:"', () => {
    const wrapped = splitThread(
      'Yes.\n\nOn Tue, 22 Dec 2026 at 09:00, Anna Example\n<anna@customer.example> wrote:\n\n> Ready?',
    );
    expect(wrapped.earlier).toHaveLength(1);
    expect(wrapped.earlier[0].body).toBe('Ready?');
    const nl = splitThread(
      'Ja.\n\nOp di 22 dec. 2026 om 09:00 schreef Anna <anna@customer.example>:\n\n> Klaar?',
    );
    expect(nl.earlier).toEqual([
      {
        header:
          'Op di 22 dec. 2026 om 09:00 schreef Anna <anna@customer.example>',
        body: 'Klaar?',
      },
    ]);
  });

  it('reads leading > quotes without an attribution', () => {
    expect(splitThread('Agreed.\n\n> Shall we start?\n> Monday?')).toEqual({
      newest: 'Agreed.',
      earlier: [
        { header: 'Earlier message', body: 'Shall we start?\nMonday?' },
      ],
    });
  });

  it('finds the older messages nested in a quote', () => {
    const md = [
      'Newest.',
      '',
      'On Wed, Bob wrote:',
      '> Middle.',
      '>',
      '> On Tue, Anna wrote:',
      '> > Oldest.',
    ].join('\n');
    const r = splitThread(md);
    expect(r.newest).toBe('Newest.');
    expect(r.earlier).toEqual([
      { header: 'On Wed, Bob wrote', body: 'Middle.' },
      { header: 'On Tue, Anna wrote', body: 'Oldest.' },
    ]);
  });

  it('keeps everything in the newest message when it is unsure', () => {
    // Words below the quote: who wrote them cannot be told.
    const bottom = 'On Tue, Anna wrote:\n> Ready?\n\nYes, ready.';
    expect(splitThread('Hi\n\n' + bottom).earlier).toEqual([]);
    expect(splitThread('Hi\n\n' + bottom).newest).toBe('Hi\n\n' + bottom);
    // Nothing above the header: a forward, not a reply.
    const fwd = 'From: Anna\nSent: Monday\nTo: Bob\n\nLook at this.';
    expect(splitThread(fwd)).toEqual({ newest: fwd, earlier: [] });
    // A From: line with no Sent: line near it is just text.
    const text = 'Notes\n\nFrom: the start\nwe agreed.\n\nTo: do\nmore';
    expect(splitThread(text).earlier).toEqual([]);
    // An attribution with nothing quoted under it: the sender's own words.
    const own =
      'Summary below.\n\nOn the call, Anna wrote:\n\nWe go live in February. Bob decides.';
    expect(splitThread(own)).toEqual({ newest: own, earlier: [] });
    // From:/Date: inside a paragraph, with no recipient or subject line.
    const sales =
      'Agreed, go.\n\nBob\nFrom: Sales team\nDate: 2026\n\nNext steps: Carl signs.';
    expect(splitThread(sales)).toEqual({ newest: sales, earlier: [] });
    // "On … wrote" that is not an attribution.
    expect(splitThread('On Monday I wrote the plan.').earlier).toEqual([]);
  });
});
