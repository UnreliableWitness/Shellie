import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLAUDE_PROTECTED } from '../../shared/claudeProtected';
import { fileTools } from '../agents/fileTools';
import { judge } from '../agents/folderRules';
import { brainCodexRules } from './codexBrain';
import { brainOpencodePermission, templateFiles } from './templates';

/** A path that a pattern fits. */
const example = (pattern: string) =>
  pattern.replace('/**', '/deep/x.md').replaceAll('*', 'x');

describe('what a job may touch in a brain', () => {
  let dir: string;
  const ok = async (use: 'read' | 'write', p: string) =>
    (await judge(brainCodexRules(dir), use, path.join(dir, p))).ok;
  beforeEach(() => {
    dir = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-rules-')),
    );
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const settings = JSON.parse(
    templateFiles('x').find((f) => f.path === '.claude/settings.json')!.content,
  ) as { permissions: { deny: string[] } };
  const closed = new Set([
    ...Object.entries(brainOpencodePermission().edit)
      .filter(([, v]) => v === 'deny')
      .map(([k]) => k),
    ...settings.permissions.deny.map((d) => /\((.*)\)$/.exec(d)![1]),
  ]);

  it('is as closed as the settings of a brain, on one list', async () => {
    expect(closed.size).toBeGreaterThan(10);
    for (const p of closed)
      expect(await ok('write', example(p)), p).toBe(false);
  });

  it('leaves alone what starts a program or says what an agent may do', async () => {
    for (const n of [
      ...CLAUDE_PROTECTED,
      '.git/HEAD',
      'opencode.json',
      '.opencode/plugin/x.js',
      '.codex/config.toml',
    ])
      expect(await ok('write', n), n).toBe(false);
  });

  it('has the pages, the lists of a job and the whole brain to read', async () => {
    for (const p of [
      'wiki/a.md',
      'index.md',
      'log.md',
      'reads/letters/x.md',
      'brain/state.json',
      'brain/book.json',
    ])
      expect(await ok('write', p), p).toBe(true);
    expect(await ok('read', 'sources/a.md')).toBe(true);
    expect(await ok('read', '../x.md')).toBe(false);
  });

  it('removes a page, and nothing that is closed', async () => {
    const remove = fileTools(brainCodexRules(dir)).find(
      (t) => t.name === 'remove_file',
    )!;
    for (const p of ['wiki/a.md', 'sources/a.md', '.claude/settings.json']) {
      fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
      fs.writeFileSync(path.join(dir, p), 'x');
      const said = await remove.call({ path: p }, new AbortController().signal);
      expect(fs.existsSync(path.join(dir, p)), p).toBe(p !== 'wiki/a.md');
      expect('isError' in said && said.isError === true, p).toBe(
        p !== 'wiki/a.md',
      );
    }
  });
});
