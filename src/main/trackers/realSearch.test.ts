import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { fixTypes } from '../../shared/workItemForm';
import { realSide, ON_GITHUB } from '../test-helpers/realSide';

/**
 * Finds a real item that is on no sprint, given to nobody and (on GitHub) on no board, by its title and its number, and
 * closes it. Never part of the suite; on the owner's Mac:
 *
 *   SHELLIE_REAL_ITEM=1 npx vitest run src/main/trackers/realSearch.test.ts
 *   SHELLIE_REAL_ITEM=1 SHELLIE_REAL_TRACKER=github npx vitest run src/main/trackers/realSearch.test.ts
 */
it.runIf(process.env.SHELLIE_REAL_ITEM)(
  'finds an item nobody planned',
  async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-realsearch-'));
    const side = await realSide(dir);
    const { items } = side.tracker;
    const place = side.conn.project;
    const title = `Found by a test ${Date.now()}`;
    let id: number;
    if (ON_GITHUB) {
      const repo = (await items.newIn())![0];
      // Not through `create`, which puts it on the board.
      const url = execFileSync(
        'gh',
        ['issue', 'create', '-R', `UnreliableWitness/${repo}`].concat([
          '--title',
          title,
          '--body',
          'Made by a test.',
        ]),
        { encoding: 'utf8' },
      );
      id = Number(url.trim().split('/').at(-1));
    } else {
      const { type } = fixTypes((await items.types(place)).map((t) => t.name));
      id = (await items.create(place, { title, text: 'x', type, repo: null }))
        .id;
    }
    const ids = async (scope: 'all' | 'mine' | 'open', text: string) =>
      (await items.search({ place, scope, text, iterationPath: null })).map(
        (i) => i.id,
      );
    try {
      // GitHub's list of issues runs some seconds behind (7 on 2027-01-02); the number is found at once.
      await expect
        .poll(() => ids('all', title), { timeout: 20_000, interval: 1000 })
        .toEqual([String(id)]);
      expect((await ids('all', ''))[0]).toBe(String(id));
      expect(await ids('mine', title)).toEqual([]);
      expect(await items.byNumber(place, id)).toMatchObject([
        { id: String(id), title, closed: false },
      ]);
      console.log(ON_GITHUB ? 'github' : 'azure', id, {
        alsoInOpen: await ids('open', title),
      });
    } finally {
      await side.close(id);
      fs.rmSync(dir, { recursive: true, force: true });
    }
    expect(await items.byNumber(place, id)).toMatchObject([{ closed: true }]);
    await expect
      .poll(() => ids('all', title), { timeout: 20_000, interval: 1000 })
      .toEqual([]);
  },
  60_000,
);
