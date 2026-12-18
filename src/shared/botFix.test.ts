import { describe, expect, it } from 'vitest';
import {
  BOT_MARKS_PREFIX,
  buildMark,
  buildMarks,
  buildOfFixBranch,
  fixBranch,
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
