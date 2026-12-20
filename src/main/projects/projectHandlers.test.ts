import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { FetchItem } from '../../shared/projectFetch';
import { writeRepositoryPage } from '../../shared/projectPages';
import { createProjectHandlers } from './projectHandlers';

const scratch: string[] = [];
afterAll(() => {
  for (const dir of scratch.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

const page = (address: string, defaultBranch: string) =>
  writeRepositoryPage(
    'api',
    {
      address,
      role: 'work',
      defaultBranch,
      needs: [],
      callsRepository: [],
      dependsOnRepository: [],
      usesRepositoryAsReference: [],
      showsHowToUseRepository: [],
    },
    { summary: 'The repository.', body: '', today: '2026-12-20' },
  );

/** A brain folder with repository pages. */
function brain(pages: Record<string, string>): string {
  const dir = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-projecthandlers-')),
  );
  scratch.push(dir);
  mkdirSync(path.join(dir, 'wiki'));
  for (const [name, text] of Object.entries(pages))
    writeFileSync(path.join(dir, 'wiki', name), text);
  return dir;
}

function setup(dir: string | null) {
  const asked: { connectionId: string; items: FetchItem[] }[] = [];
  const cancelled: string[][] = [];
  const handlers = createProjectHandlers({
    queue: {
      fetch: async (connectionId, items) => {
        asked.push({ connectionId, items });
      },
      cancel: (c, i) => {
        cancelled.push([c, i]);
      },
      states: () => ({}),
    },
    brainDirOf: () => dir,
  });
  return { handlers, asked, cancelled };
}

describe('project handlers', () => {
  it('fetches by identity with the address and branch of the brain’s page', async () => {
    const t = setup(
      brain({
        'shellie-repo-api.md': page('https://github.com/acme/api.git', 'main'),
      }),
    );
    await t.handlers['project:fetch']('a', ['github.com/acme/api']);
    expect(t.asked).toEqual([
      {
        connectionId: 'a',
        items: [
          {
            identity: 'github.com/acme/api',
            address: 'https://github.com/acme/api.git',
            defaultBranch: 'main',
          },
        ],
      },
    ]);
  });

  it('refuses an identity no page names, and a project without a brain, asking nothing', async () => {
    const t = setup(
      brain({
        'shellie-repo-api.md': page('https://github.com/acme/api.git', 'main'),
      }),
    );
    await expect(
      t.handlers['project:fetch']('a', [
        'github.com/acme/api',
        'github.com/evil/thing',
      ]),
    ).rejects.toThrow('has no page');
    const none = setup(null);
    await expect(
      none.handlers['project:fetch']('a', ['github.com/acme/api']),
    ).rejects.toThrow('no brain');
    expect([...t.asked, ...none.asked]).toEqual([]);
  });

  it('refuses input that is not what the channels take', async () => {
    const t = setup(brain({}));
    await expect(
      t.handlers['project:fetch'](
        'a',
        Array.from({ length: 201 }, (_, i) => `github.com/acme/r${i}`),
      ),
    ).rejects.toThrow();
    await expect(
      t.handlers['project:fetch']('', ['github.com/acme/api']),
    ).rejects.toThrow();
    await expect(
      t.handlers['project:fetchCancel']('a', 'x'.repeat(501)),
    ).rejects.toThrow();
    expect(t.asked).toEqual([]);
    expect(t.cancelled).toEqual([]);
  });
});
