import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PageLinksFileSchema } from '../../../shared/pageLinks';
import { pageRows } from '../browse';
import { parsePage } from '../pages';
import { candidatesOf, readLinkPages } from './candidates';
import {
  addRepositories,
  canNoteRepositories,
  removeRepository,
} from './frontMatter';

const A = 'wiki/shellie-repo-a.md';
const B = 'wiki/shellie-repo-b.md';
const BODY = '\n# Title\n\nSome body: text, with [brackets] and --- inside.\n';
const page = (fm: string, body = BODY) => `---\n${fm}\n---\n${body}`;

describe('addRepositories', () => {
  it('adds the key to a page without it, as a flow list', () => {
    const t = page('type: note\nlast_updated: 2026-12-01');
    expect(addRepositories(t, [A])).toBe(
      page(`type: note\nlast_updated: 2026-12-01\nlivesInRepository: [${A}]`),
    );
  });

  it('adds to a list written as block lines', () => {
    const t = page(`type: note\nlivesInRepository:\n  - ${A}\ntitle: X`);
    expect(addRepositories(t, [B])).toBe(
      page(`type: note\nlivesInRepository: [${A}, ${B}]\ntitle: X`),
    );
  });

  it('turns a single string into a list that keeps it', () => {
    const t = page(`livesInRepository: ${A}\ntype: note`);
    expect(addRepositories(t, [B])).toBe(
      page(`livesInRepository: [${A}, ${B}]\ntype: note`),
    );
  });

  it('never writes a duplicate, and leaves the text as it was when nothing is new', () => {
    const t = page(`livesInRepository: [${A}]`);
    expect(addRepositories(t, [A, A])).toBe(t);
    expect(addRepositories(page('type: note'), [A, A])).toBe(
      page(`type: note\nlivesInRepository: [${A}]`),
    );
  });

  it('gives null for a page without front matter or with a broken block', () => {
    expect(addRepositories('# Just text\n', [A])).toBeNull();
    expect(addRepositories(page('a: [unclosed\n  b: : :'), [A])).toBeNull();
  });

  it('keeps the body, other keys and last_updated byte for byte, and CRLF', () => {
    const t = page('type: note\nlast_updated: 2026-12-01', BODY).replace(
      /\n/g,
      '\r\n',
    );
    const out = addRepositories(t, [A])!;
    expect(out).toBe(
      page(
        `type: note\nlast_updated: 2026-12-01\nlivesInRepository: [${A}]`,
      ).replace(/\n/g, '\r\n'),
    );
    expect(out.endsWith(BODY.replace(/\n/g, '\r\n'))).toBe(true);
  });

  it('is read back by pageRows as that repository', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fm-'));
    try {
      await fs.mkdir(path.join(dir, 'wiki'), { recursive: true });
      await fs.writeFile(
        path.join(dir, A),
        page('type: shellieRepository\ntitle: A'),
      );
      await fs.writeFile(
        path.join(dir, 'wiki/note.md'),
        addRepositories(page('type: note\ntitle: N'), [A, B])!,
      );
      await fs.writeFile(
        path.join(dir, B),
        page('type: shellieRepository\ntitle: B'),
      );
      const rows = await pageRows(dir);
      expect(rows.find((r) => r.path === 'wiki/note.md')?.repositories).toEqual(
        [A, B],
      );
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('removeRepository', () => {
  it('takes one value out of a list', () => {
    const t = page(`type: note\nlivesInRepository: [${A}, ${B}]`);
    expect(removeRepository(t, A)).toBe(
      page(`type: note\nlivesInRepository: [${B}]`),
    );
  });

  it('drops the key when the last value goes', () => {
    const t = page(`type: note\nlivesInRepository:\n  - ${A}\ntitle: X`);
    expect(removeRepository(t, A)).toBe(page('type: note\ntitle: X'));
    expect(removeRepository(page(`livesInRepository: ${A}`), A)).toBe(page(''));
  });

  it('leaves the text alone when the value or key is not there', () => {
    const t = page(`livesInRepository: [${A}]`);
    expect(removeRepository(t, B)).toBe(t);
    expect(removeRepository(page('type: note'), A)).toBe(page('type: note'));
  });

  it('gives null for a page without front matter', () => {
    expect(removeRepository('# Text', A)).toBeNull();
  });

  it('matches a value written with ./ or an anchor', () => {
    expect(
      removeRepository(page(`type: note\nlivesInRepository: ./${A}#x`), A),
    ).toBe(page('type: note'));
  });

  it('keeps CRLF line ends', () => {
    const crlf = (t: string) => t.replace(/\n/g, '\r\n');
    const t = crlf(page(`type: note\nlivesInRepository: [${A}, ${B}]`));
    expect(removeRepository(t, A)).toBe(
      crlf(page(`type: note\nlivesInRepository: [${B}]`)),
    );
    expect(removeRepository(crlf(page(`livesInRepository: ${A}`)), A)).toBe(
      crlf(page('')),
    );
  });

  it('an emptied block takes the key again', () => {
    const emptied = removeRepository(page(`livesInRepository: ${A}`), A)!;
    expect(addRepositories(emptied, [B])).toBe(
      page(`\nlivesInRepository: [${B}]`),
    );
  });
});

describe('a page that starts with a byte order mark', () => {
  // The app's page reading (`splitFrontmatter`, `parsePage`) finds no front matter after a BOM: Shellie neither reads
  // nor writes `livesInRepository` there, so a pass never asks about the page and its bytes stay as they are.
  const bom = `\uFEFF${page(`type: note\nlivesInRepository: [${A}]`)}`;

  it('has no front matter for the app', () => {
    expect(parsePage('wiki/bom.md', bom).hasFrontmatter).toBe(false);
  });

  it('is never changed: adding, removing and the pass’s check all give it up', () => {
    expect(addRepositories(bom, [B])).toBeNull();
    expect(removeRepository(bom, A)).toBeNull();
    expect(canNoteRepositories(bom, null)).toBe(false);
  });

  it('is not a page a pass asks about', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'link-bom-'));
    try {
      await fs.mkdir(path.join(dir, 'wiki'), { recursive: true });
      await fs.writeFile(
        path.join(dir, 'wiki', 'shellie-repo-a.md'),
        '---\ntype: shellieRepository\ntitle: a\n---\n# a\n',
      );
      await fs.writeFile(
        path.join(dir, 'wiki', 'bom.md'),
        `\uFEFF${page('type: note')}`,
      );
      await fs.writeFile(
        path.join(dir, 'wiki', 'plain.md'),
        page('type: note'),
      );
      const read = await readLinkPages(dir);
      expect(
        candidatesOf(read, PageLinksFileSchema.parse({})).map((c) => c.page),
      ).toEqual(['wiki/plain.md']);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
