import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ranText } from '../../sessions/workDigest';
import { givenSeen, momentsNamed, placeMoments } from './momentFiles';
import type { MomentWays } from './offer';

const at = (moment: MomentWays['moment'], page = 'wiki/way-a.md') => ({
  moment,
  ways: [
    {
      page,
      when: 'a test is written',
      steps: [{ do: 'Copy a good one.', needs: '', outside: false }],
      ends: '',
      as: 'rule' as const,
      full: true,
      loose: false,
    },
  ],
});

describe('placeMoments', () => {
  let dir: string;
  let taskMd: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'moments-'));
    taskMd = path.join(dir, '.shellie', 'task.md');
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));
  const files = () =>
    fs.readdir(path.join(dir, '.shellie', 'ways')).catch(() => []);

  it('writes a file per moment, and the brief says when to open which', async () => {
    const { text } = await placeMoments(taskMd, [at('tests')], '/brain/');
    const file = path.join(dir, '.shellie', 'ways', 'tests.md');
    expect(text).toContain(`- Before you write tests: \`${file}\` (1 rule)`);
    expect(text).not.toContain('Copy a good one');
    expect(await fs.readFile(file, 'utf8')).toContain('1. Copy a good one.');
  });

  it('takes away those of an earlier setup, and nothing else', async () => {
    await placeMoments(taskMd, [at('tests'), at('code')], '');
    await fs.writeFile(path.join(dir, '.shellie', 'ways', 'mine.md'), 'x');
    expect(await placeMoments(taskMd, [at('code')], '')).toMatchObject({
      written: [{ moment: 'code' }],
    });
    expect((await files()).sort()).toEqual(['code.md', 'mine.md']);
    expect((await placeMoments(taskMd, [], '')).text).toBe('');
    expect(await files()).toEqual(['mine.md']);
  });

  it('names no file that could not be written', async () => {
    await fs.writeFile(path.join(dir, '.shellie'), 'a file in the way');
    expect(await placeMoments(taskMd, [at('tests')], '')).toEqual({
      text: '',
      written: [],
    });
  });
});

describe('givenSeen', () => {
  const given = [
    { page: 'a', steps: 1 },
    { page: 'b', steps: 1, moment: 'tests' },
    { page: 'c', steps: 1, moment: 'code' },
  ];
  const seen = (...ran: string[]) =>
    givenSeen(given, [
      ran.map((text) => ({ who: 'Ran' as const, text, at: null })),
    ]).map((w) => w.page);

  it('keeps those of the brief, and of a moment only when its file was opened', () => {
    expect(seen()).toEqual(['a']);
    expect(seen('Read: .shellie/ways/tests.md')).toEqual(['a', 'b']);
    expect(seen('Bash: cat /x/.shellie/ways/code.md')).toEqual(['a', 'c']);
    expect(seen('PowerShell: gc C:\\x\\.shellie\\ways\\code.md')).toEqual([
      'a',
      'c',
    ]);
    expect(seen('Bash: cat .shellie/ways/*.md')).toEqual(['a', 'b', 'c']);
    expect(seen('Bash: ls .shellie')).toEqual(['a']);
  });

  it('knows the file above the folder a session ran in', () => {
    for (const file of [
      '/tasks/7/.shellie/ways/tests.md',
      'C:\\tasks\\7\\.shellie\\ways\\tests.md',
    ])
      expect(
        momentsNamed(ranText('Read', { file_path: file }, '/tasks/7/shop')),
      ).toEqual(['tests']);
  });
});
