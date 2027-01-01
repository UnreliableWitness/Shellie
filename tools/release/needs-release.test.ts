import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { needsRelease } from './needs-release.mjs';

describe('needsRelease', () => {
  it('releases for anything that goes into the app', () => {
    for (const f of [
      'src/main/ipc/handlers.ts',
      'src/renderer/App.tsx',
      'package.json',
      'package-lock.json',
      'forge.config.mts',
      'vite.main.config.mts',
      'index.html',
      'splash.html',
      'assets/icon/shellie.svg',
      'assets/entitlements.mac.plist',
      'scripts/fix-node-pty-perms.mjs',
      'tools/forge/smoke.mjs',
    ])
      expect(needsRelease([f]), f).toBe(true);
  });

  it('does not release for the agent pipeline, docs, art sources, design, tests or dev tools', () => {
    expect(
      needsRelease([
        '.github/workflows/agents-pr.yml',
        '.github/agents/config.yml',
        '.claude/skills/sdlc-fix/SKILL.md',
        'tools/agents/pr.mjs',
        'tools/art/prompts.md',
        'tools/ado/seed-test-items.mjs',
        'tools/release/next-version.mjs',
        'tools/wiki/check.mjs',
        'tools/ci/test-timings.json',
        'docs/changes/2026-10-26-x.md',
        'CLAUDE.md',
        'README.md',
        'assets/ART.md',
        'assets/agents/avatar.png',
        'design/mockups/home.png',
        'src/main/ipc/handlers.part1.test.ts',
        'src/renderer/components/review/ChangesTab.test.tsx',
        'src/main/test-helpers/gitRepo.ts',
        'src/main/ipc/handlersHarness.ts',
        'vitest.config.mts',
        'reader/server/server.ts',
        'reader/site/src/App.tsx',
        'deploy/aktse/docker-compose.yml',
        'tools/reader/build.mjs',
      ]),
    ).toBe(false);
  });

  it('releases when any one file goes into the app', () => {
    expect(
      needsRelease(['docs/agents.md', 'src/main/services/SetupRunner.ts']),
    ).toBe(true);
  });

  it('releases when it cannot tell', () => {
    expect(needsRelease([])).toBe(false);
    expect(needsRelease(['some/new/folder/thing.ts'])).toBe(true);
  });
});

describe('needs-release on a real repository', () => {
  let repo = '';
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  const commit = (file: string) => {
    mkdirSync(join(repo, 'src'), { recursive: true });
    writeFileSync(join(repo, file), file);
    git('add', '.');
    git('commit', '-qm', file);
    return git('rev-parse', 'HEAD');
  };
  const ask = (at: string) => {
    git('checkout', '-q', at);
    return execFileSync(
      process.execPath,
      [resolve('tools/release/needs-release.mjs')],
      { cwd: repo, encoding: 'utf8' },
    ).trim();
  };
  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), 'needs-release-'));
    git('init', '-q');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'Test');
    git('config', 'commit.gpgsign', 'false');
  });
  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  it('asks for one after app changes only, and never for a commit already released', () => {
    const first = commit('src/a.ts');
    expect(ask(first)).toBe('true');
    git('tag', 'v1.0.0', first);
    expect(ask(first)).toBe('false');
    const second = commit('src/b.ts');
    expect(ask(second)).toBe('true');
    const third = commit('src/c.ts');
    git('tag', 'v1.1.0', third);
    // an older run whose turn comes after a newer commit was released
    expect(ask(second)).toBe('false');
    expect(ask(third)).toBe('false');
    expect(ask(commit('README.md'))).toBe('false');
    expect(ask(commit('src/d.ts'))).toBe('true');
  });
});
