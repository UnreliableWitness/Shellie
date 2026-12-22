import { describe, expect, it } from 'vitest';
import {
  guessSourceType,
  parseSourceFrontmatter,
  renderSource,
  sha256,
  slugify,
  sourceFileName,
} from './sourceFile';

describe('sourceFile', () => {
  it('names a source by date and slug and avoids collisions', () => {
    const d = new Date('2026-10-02T10:00:00Z');
    expect(sourceFileName(d, 'acme-sow', new Set())).toBe(
      '2026-10-02-acme-sow.md',
    );
    expect(
      sourceFileName(d, 'acme-sow', new Set(['2026-10-02-acme-sow.md'])),
    ).toBe('2026-10-02-acme-sow-2.md');
    expect(
      sourceFileName(
        d,
        'acme-sow',
        new Set(['2026-10-02-acme-sow.md', '2026-10-02-acme-sow-2.md']),
      ),
    ).toBe('2026-10-02-acme-sow-3.md');
  });

  it('slugify strips the extension and odd characters', () => {
    expect(slugify('Acme SOW (final).PDF')).toBe('acme-sow-final');
    expect(slugify('a'.repeat(100)).length).toBe(60);
  });

  it('renders and parses frontmatter round trip', () => {
    const fm = {
      title: 'Acme: SOW "final"',
      source_url: 'https://example.com/a?b=1#c',
      ingested_at: '2026-10-02T10:00:00.000Z',
      content_type: 'sow' as const,
      sha256: sha256('hello'),
    };
    const text = renderSource(fm, 'Body text\n');
    expect(text.startsWith('---\ntitle:')).toBe(true);
    expect(text).toContain('---\n\nBody text\n');
    expect(parseSourceFrontmatter(text)).toEqual(fm);
  });

  it('keeps a note through the round trip and drops a blank one', () => {
    const fm = {
      title: 'Deck',
      source_url: 'deck.pptx',
      ingested_at: '2026-11-05T10:00:00.000Z',
      content_type: 'deck' as const,
      sha256: sha256('x'),
      note: 'Kickoff deck: slide 7 pricing is outdated',
    };
    const text = renderSource(fm, 'Body\n');
    expect(text).toContain('note: "Kickoff deck: slide 7 pricing is outdated"');
    expect(parseSourceFrontmatter(text)).toEqual(fm);
    expect(
      parseSourceFrontmatter(renderSource({ ...fm, note: '' }, 'Body\n')),
    ).toEqual({ ...fm, note: undefined });
  });

  it("keeps a mail's fields through the round trip and ignores wrong shapes", () => {
    const fm = {
      title: 'Quote: new portal',
      source_url: 'quote.eml',
      ingested_at: '2026-12-22T10:00:00.000Z',
      content_type: 'mail' as const,
      sha256: sha256('mail'),
      from: 'Anna Example <anna@customer.example>',
      to: ['Bob Example <bob@example.com>', 'carl@example.com'],
      cc: ['Dora <dora@customer.example>'],
      sent: '2026-12-22T09:00:00.000Z',
      subject: 'Quote: new portal',
      message_id: '<1@customer.example>',
      in_reply_to: '<0@example.com>',
      attachments: [
        {
          name: 'quote.pdf',
          added: true,
          source: 'sources/2026-12-22-quote.md',
        },
        { name: 'logo.png', added: false, reason: 'A picture' },
      ],
      original_kept: false,
      attached_to: 'sources/2026-12-22-parent.md',
    };
    const text = renderSource(fm, 'Body\n');
    expect(text.indexOf('from:')).toBeGreaterThan(text.indexOf('sha256:'));
    expect(parseSourceFrontmatter(text)).toEqual(fm);
    const bad = text
      .replace(/^to:[\s\S]*?(?=^cc:)/m, 'to: nope\n')
      .replace(/^from:.*$/m, 'from: 5')
      .replace(/^attachments:[\s\S]*?(?=^attached_to:)/m, 'attachments: x\n');
    const parsed = parseSourceFrontmatter(bad);
    expect(parsed?.to).toBeUndefined();
    expect(parsed?.attachments).toBeUndefined();
    expect(parsed?.cc).toEqual(fm.cc);
    expect(parsed?.message_id).toBe(fm.message_id);
    // Kept is the default: only a left-out original is written.
    const kept = renderSource({ ...fm, original_kept: true }, 'Body\n');
    expect(kept).not.toContain('original_kept');
    expect(parseSourceFrontmatter(kept)?.original_kept).toBeUndefined();
  });

  it('returns null without usable frontmatter', () => {
    expect(parseSourceFrontmatter('just text')).toBeNull();
    expect(parseSourceFrontmatter('---\ntitle: x\n---\n\nbody')).toBeNull();
  });

  it('guesses the content type', () => {
    expect(guessSourceType('a.vtt')).toBe('transcript');
    expect(guessSourceType('a.pptx')).toBe('deck');
    expect(guessSourceType('a.eml')).toBe('mail');
    expect(guessSourceType('A.MSG')).toBe('mail');
    expect(guessSourceType('a.pdf')).toBe('doc');
    expect(guessSourceType('A.DOCX')).toBe('doc');
    expect(guessSourceType('a.xyz')).toBe('doc');
  });

  it('hashes strings and buffers identically', () => {
    expect(sha256('abc')).toBe(sha256(Buffer.from('abc')));
    expect(sha256('abc')).toHaveLength(64);
  });
});
