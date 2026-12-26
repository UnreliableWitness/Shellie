import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { codexModels } from './codexModels';

let home: string;
beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'codex-models-'));
});
afterEach(() => rm(home, { recursive: true, force: true }));
const write = (text: string) =>
  writeFile(path.join(home, 'models_cache.json'), text);

it('lists the models Codex shows, in its order', async () => {
  await write(
    JSON.stringify({
      models: [
        { slug: 'gpt-6.3-astra', visibility: 'list' },
        { slug: 'codex-auto-review', visibility: 'hide' },
        { slug: 'gpt-6-sol' },
      ],
    }),
  );
  expect(await codexModels(home)).toEqual(['gpt-6.3-astra', 'gpt-6-sol']);
});

it('says nothing without a list it can read', async () => {
  expect(await codexModels(home)).toBeNull();
  await write('{"models": 3');
  expect(await codexModels(home)).toBeNull();
});
