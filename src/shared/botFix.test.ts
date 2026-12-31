import { describe, expect, it } from 'vitest';
import { CLAUDE_PROTECTED } from './claudeProtected';
import {
  BOT_MARKS_PREFIX,
  buildMark,
  buildMarks,
  buildOfFixBranch,
  fixBranch,
  isFixProtected,
  parseBuildMark,
} from './botFix';

describe('build marks and fix branches', () => {
  it('reads back the mark a bot leaves, with or without refs/', () => {
    expect(parseBuildMark(buildMark('ci-fixer', 31))).toEqual({
      botId: 'ci-fixer',
      buildId: 31,
    });
    expect(parseBuildMark(`${buildMarks('ci-fixer')}31`)).toEqual({
      botId: 'ci-fixer',
      buildId: 31,
    });
    expect(buildMarks('ci-fixer').startsWith(BOT_MARKS_PREFIX)).toBe(true);
  });

  it('reads no mark from other names', () => {
    expect(parseBuildMark('shellie/bots/wiki-keeper/pr-12')).toBeNull();
    expect(parseBuildMark('shellie/bots/ci-fixer/build-')).toBeNull();
    expect(parseBuildMark('shellie/bots/Ci/build-3')).toBeNull();
    expect(parseBuildMark('heads/main')).toBeNull();
  });

  it('reads back the build a fix branch names', () => {
    expect(buildOfFixBranch(fixBranch(4021))).toBe(4021);
    expect(buildOfFixBranch('bot/ci-fix-')).toBeNull();
    expect(buildOfFixBranch('feature/ci-fix-12')).toBeNull();
  });
});

describe('what a fix may not change', () => {
  it.each(CLAUDE_PROTECTED)('is %s, at any depth and in any case', (name) => {
    for (const p of [name, `${name}/x`, `a/b/${name}`, `a/b/${name}/c/x`])
      for (const spelled of [p, p.toUpperCase(), p.replaceAll('/', '\\')])
        expect([spelled, isFixProtected(spelled)]).toEqual([spelled, true]);
  });

  it('is one of the pipeline’s or an agent’s names in such letters too', () => {
    for (const p of [
      '.gi\u200cthub/x',
      '.az\uff55redevops/x.yml',
      'a/opencode.j\u017fon',
      '.a/hoo\u212as/x',
    ])
      expect(isFixProtected(p), p).toBe(true);
    expect(isFixProtected('ci/\u212ain.yml', 'CI/kin.yml')).toBe(true);
    expect(isFixProtected('ci/kin.yaml', 'CI/kin.yml')).toBe(false);
  });

  it('is such a name in letters that the disk reads as the same', () => {
    // A long s and the sign for kelvin: macOS opens `.vscode` and `.husky` for these.
    for (const p of ['.v\u017fcode/tasks.json', '.hus\u212ay/pre-commit'])
      expect([p, isFixProtected(p)]).toEqual([p, true]);
  });

  it.each([
    'package.json',
    '.gitignore',
    '.gitattributes',
    '.npmrc.md',
    'my.npmrc',
    'vscode/settings.json',
    '.vscode-test/a.js',
    '.config/other/git',
    '.config/a/git/x',
    'git/config',
    'src/profile',
    'gradle.properties',
    'tsconfig.json',
    '.editorconfig',
  ])('is not %s', (p) => {
    expect(isFixProtected(p)).toBe(false);
    expect(isFixProtected(p.replaceAll('/', '\\'))).toBe(false);
  });
});
