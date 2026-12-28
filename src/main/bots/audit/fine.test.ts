import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { GitClient } from '../../services/GitClient';
import { cleanupTempRepos, git, makeRepo } from '../../test-helpers/gitRepo';
import { keepDecision } from './fine';

const today = '2026-12-28';
let brain: string;
const keep = (o: { title: string; text: string }) =>
  keepDecision(
    { git: new GitClient(), person: { installId: 'i1', name: 'Robin' } },
    brain,
    { today, ...o },
  );

beforeEach(() => {
  brain = makeRepo('brain');
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanupTempRepos();
});

describe('a decision in the brain', () => {
  it('is a page with front matter, committed alone as the person', async () => {
    fs.writeFileSync(path.join(brain, 'mine.md'), 'not committed\n');
    const page = await keep({
      title: 'Security: Open orders is on purpose',
      text: '## Why\n\nA demo.\n',
    });
    expect(page).toBe(
      `wiki/decision-${today}-security-open-orders-is-on-purpose.md`,
    );
    const text = git(brain, 'show', `HEAD:${page}`);
    const [, front, body] = text.split('---\n');
    expect(parse(front)).toEqual({
      title: 'Security: Open orders is on purpose',
      summary: 'Security: Open orders is on purpose',
      sources: [],
      last_updated: today,
      confidence: 'high',
    });
    expect(body).toBe(
      '\n# Security: Open orders is on purpose\n\n## Why\n\nA demo.\n',
    );
    expect(git(brain, 'log', '-1', '--format=%s|%an').trim()).toBe(
      'Brain: decision kept|Robin',
    );
    expect(git(brain, 'show', '--name-only', '--format=', 'HEAD').trim()).toBe(
      page,
    );
  });

  it('never goes over a page that is there', async () => {
    const o = (text: string) => ({ title: 'Same', text });
    expect(await keep(o('One'))).toBe(`wiki/decision-${today}-same.md`);
    expect(await keep(o('Two'))).toBe(`wiki/decision-${today}-same-2.md`);
    // Two at once too: the name is chosen in the brain's git queue.
    expect(
      (await Promise.all([keep(o('Three')), keep(o('Four'))])).sort(),
    ).toEqual([
      `wiki/decision-${today}-same-3.md`,
      `wiki/decision-${today}-same-4.md`,
    ]);
  });

  it('that is there already, word for word, is not written twice', async () => {
    const o = { title: 'Same', text: 'One' };
    await keep({ ...o, text: 'Another' });
    const page = await keep(o);
    const head = git(brain, 'rev-parse', 'HEAD');
    expect(await keep(o)).toBe(page);
    expect(git(brain, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('with a secret in its title or its text it is refused', async () => {
    const secret = `AKIA${'ABCDEFGHIJKLMNOP'}`;
    for (const o of [
      { title: 'x', text: secret },
      { title: secret, text: 'x' },
    ])
      await expect(keep(o)).rejects.toThrow('This seems to hold a secret');
    expect(fs.existsSync(path.join(brain, 'wiki'))).toBe(false);
  });

  it('that cannot be written leaves only the code of the cause in the log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const o = { title: 'Orders are open', text: 'One' };
    const wiki = path.join(brain, 'wiki');
    // A file where the pages' folder must be.
    fs.writeFileSync(wiki, 'in the way');
    await expect(keep(o)).rejects.toThrow('could not be written');
    fs.rmSync(wiki);
    // Another git holds the brain.
    fs.writeFileSync(path.join(brain, '.git', 'index.lock'), '');
    await expect(keep(o)).rejects.toThrow('could not be written');
    const said = log.mock.calls.map((c) => c.join(' '));
    expect(said).toEqual([
      expect.stringMatching(
        /^\[bots\] a decision was not written in the brain: E[A-Z]+$/,
      ),
      '[bots] a decision was not written in the brain: git 128',
    ]);
  });
});
