import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitClient } from '../services/GitClient';
import { NOT_A_MAIL_MESSAGE } from './convert';
import { addMail } from './mailAdd';
import { scaffoldBrain } from './scaffold';
import { parseSourceFrontmatter } from './sourceFile';

const eml = (body: string[], parts: Record<string, string> = {}) =>
  [
    'From: Anna Example <anna@customer.example>',
    'To: Bob Example <bob@example.com>',
    'Subject: Quote',
    'Date: Thu, 24 Dec 2026 08:15:00 +0000',
    'Message-ID: <m-1@customer.example>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="MIX"',
    '',
    '--MIX',
    ...body,
    ...Object.entries(parts).flatMap(([name, text]) => [
      '--MIX',
      `Content-Type: text/plain; name="${name}"`,
      `Content-Disposition: attachment; filename="${name}"`,
      '',
      text,
    ]),
    '--MIX--',
    '',
  ].join('\r\n');

describe('addMail', () => {
  let root: string;
  let dir: string;
  const git = new GitClient();

  beforeEach(async () => {
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-mail-add-')),
    );
    dir = path.join(root, 'brain');
    await scaffoldBrain(git, dir, 'Acme');
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  const drop = async (text: string, name = 'quote.eml') => {
    const file = path.join(root, name);
    await fs.writeFile(file, text);
    return file;
  };

  it('says a file that is gone or no mail cannot go in, and adds nothing', async () => {
    const gone = await addMail(git, dir, { path: path.join(root, 'x.eml') });
    expect(gone).toEqual({
      results: [
        {
          ok: false,
          reason: 'unsupported',
          message: "x.eml: Shellie can't read this mail.",
        },
      ],
      queued: [],
      outcome: 'unsupported',
      offered: 0,
      ticked: 0,
      attached: 0,
    });
    const page = await drop(
      await fs.readFile(
        path.join(
          __dirname,
          'convert',
          '__fixtures__',
          'mail',
          'outlook-page.eml',
        ),
        'utf8',
      ),
      'page.eml',
    );
    const notMail = await addMail(git, dir, { path: page });
    expect(notMail.results).toEqual([
      {
        ok: false,
        reason: 'unsupported',
        message: `page.eml: ${NOT_A_MAIL_MESSAGE}`,
      },
    ]);
    expect(notMail.outcome).toBe('unsupported');
  });

  it('refuses a mail whose hidden HTML holds a credential, with its attachments counted', async () => {
    const file = await drop(
      eml(
        [
          'Content-Type: text/html',
          '',
          '<p>See attached.</p><!-- key AKIAIOSFODNN7EXAMPLE -->',
        ],
        { 'a.md': '# A\n\nalpha\n' },
      ),
    );
    const added: string[] = [];
    const m = await addMail(
      git,
      dir,
      { path: file },
      {
        onAdded: async (p) => {
          added.push(p);
        },
      },
    );
    expect(m.outcome).toBe('secret');
    expect(m.results).toHaveLength(1);
    expect(!m.results[0].ok && m.results[0].reason).toBe('secret');
    expect(m.mail).toBeUndefined();
    expect([m.offered, m.ticked, m.attached]).toEqual([1, 1, 0]);
    expect(added).toEqual([]);
  });

  it('adds the mail first, notes an attachment left out and queues only the ones that went in', async () => {
    const file = await drop(
      eml(['Content-Type: text/plain', '', 'See attached.'], {
        'a.md': '# A\n\nalpha\n',
        'b.md': '# B\n\nbeta\n',
      }),
    );
    const added: string[] = [];
    const m = await addMail(
      git,
      dir,
      { path: file, note: 'Signed', attachments: ['b.md'] },
      {
        onAdded: async (p, type) => {
          added.push(`${type} ${path.basename(p)}`);
        },
      },
    );
    expect(m.outcome).toBe('ok');
    expect([m.offered, m.ticked, m.attached]).toEqual([2, 1, 1]);
    expect(added).toEqual(['mail quote.eml', 'doc b.md']);
    expect(m.results.map((r) => r.ok)).toEqual([true, true]);
    expect(m.mail).toBe(m.results[0]);
    expect(m.queued).toEqual([m.results[1].ok ? m.results[1].path : '']);
    const fm = parseSourceFrontmatter(
      await fs.readFile(path.join(dir, m.mail!.path), 'utf8'),
    );
    expect(fm?.attachments).toEqual([
      { name: 'a.md', added: false, reason: expect.any(String) },
      { name: 'b.md', added: true, source: m.queued[0] },
    ]);
  });
});
