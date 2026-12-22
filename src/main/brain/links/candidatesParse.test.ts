import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PageLinksFileSchema } from '../../../shared/pageLinks';
import { candidatesOf, readLinkPages } from './candidates';

const parsed = vi.hoisted(() => ({ n: 0 }));
vi.mock('yaml', async (original) => {
  const yaml = await original<typeof import('yaml')>();
  return {
    ...yaml,
    parse: (...a: Parameters<typeof yaml.parse>) => {
      parsed.n++;
      return yaml.parse(...a);
    },
  };
});

let dir: string;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'link-parse-'));
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

it('reads each page’s front matter once to tell which pages a pass would ask about', async () => {
  await fs.mkdir(path.join(dir, 'wiki'), { recursive: true });
  await fs.writeFile(
    path.join(dir, 'wiki', 'shellie-repo-api.md'),
    '---\ntype: shellieRepository\ntitle: api\n---\n# api\n',
  );
  for (const n of ['a', 'b', 'c'])
    await fs.writeFile(
      path.join(dir, 'wiki', `${n}.md`),
      `---\ntitle: ${n}\nsummary: About ${n}.\n---\n# ${n}\n\nThe orders API.\n`,
    );
  // A page whose front matter cannot be read is still left out.
  await fs.writeFile(
    path.join(dir, 'wiki', 'broken.md'),
    '---\ntitle: [broken\n---\n# Broken\n',
  );
  parsed.n = 0;
  const read = await readLinkPages(dir);
  const out = candidatesOf(read, PageLinksFileSchema.parse({}));
  expect(out.map((c) => c.page)).toEqual([
    'wiki/a.md',
    'wiki/b.md',
    'wiki/c.md',
  ]);
  expect(parsed.n).toBe(5);
  // Asked again, as Home does on every change of the brain: only the page that changed is parsed.
  await fs.writeFile(
    path.join(dir, 'wiki', 'a.md'),
    '---\ntitle: Another a\nsummary: About it.\n---\n# a\n',
  );
  const again = await readLinkPages(dir);
  expect(again.pages.get('wiki/a.md')?.parsed.title).toBe('Another a');
  expect(parsed.n).toBe(6);
});
