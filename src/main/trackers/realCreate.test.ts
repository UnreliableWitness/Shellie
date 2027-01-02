import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { fixTypes } from '../../shared/workItemForm';
import { realSide, ON_GITHUB } from '../test-helpers/realSide';

/**
 * Makes one item in a real test project as "Make work item" does, reads it back and closes it. Never part of the suite;
 * on the owner's Mac, the two side by side if wanted:
 *
 *   SHELLIE_REAL_ITEM=1 npx vitest run src/main/trackers/realCreate.test.ts
 *   SHELLIE_REAL_ITEM=1 SHELLIE_REAL_TRACKER=github npx vitest run src/main/trackers/realCreate.test.ts
 */
it.runIf(process.env.SHELLIE_REAL_ITEM)(
  'makes an item a person and a bot can read',
  async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-realcreate-'));
    const side = await realSide(dir);
    const { items } = side.tracker;
    const place = side.conn.project;
    const { type } = fixTypes((await items.types(place)).map((t) => t.name));
    const repo = (await items.newIn())?.[0] ?? null;
    const me = (await side.tracker.repos.whoAmI()).uniqueName!;
    expect(me).toBeTruthy();
    const made = await items.create(place, {
      title: 'Made by a test: a <b> & c',
      text: 'Line 1 <i>\nLine 2\n\nA new paragraph.',
      type,
      repo,
      assignTo: me,
    });
    try {
      const item = await items.forBot(place, made.id, repo);
      expect(item).toMatchObject({ title: 'Made by a test: a <b> & c', type });
      const { assignedTo } = await items.forStart(made, { fresh: true });
      expect(assignedTo?.toLowerCase()).toBe(me.toLowerCase());
      const { texts, url } = await items.details(made);
      const said = JSON.stringify(texts);
      console.log(ON_GITHUB ? 'github' : 'azure', type, url, said);
      expect(said).toContain('Line 2');
      expect(said).toContain('A new paragraph.');
    } finally {
      await side.close(made.id);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
  60_000,
);
