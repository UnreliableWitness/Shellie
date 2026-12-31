import { describe, expect, it } from 'vitest';
import {
  AZURE_WORDS,
  GITHUB_WORDS,
  hasSprints,
  onTracker,
  sameGithubProject,
  trackerWords,
} from './trackers';

const board = (iterationFieldId: string | null) => ({
  board: { iterationFieldId },
});

describe('hasSprints', () => {
  it('is true for Azure DevOps and for a GitHub board with an iteration field', () => {
    expect(hasSprints({ provider: 'azure-devops' })).toBe(true);
    expect(hasSprints({})).toBe(true);
    expect(hasSprints({ provider: 'github', github: board('F_iter') })).toBe(
      true,
    );
  });

  it('is false for GitHub without a board or without an iteration field', () => {
    expect(hasSprints({ provider: 'github' })).toBe(false);
    expect(hasSprints({ provider: 'github', github: { board: null } })).toBe(
      false,
    );
    expect(hasSprints({ provider: 'github', github: board(null) })).toBe(false);
  });
});

describe('the words for a tracker', () => {
  it('are GitHub’s for a GitHub project, and Azure DevOps’ for any other', () => {
    expect(onTracker({ provider: 'github' })).toBe('on GitHub');
    expect(onTracker({ provider: 'azure-devops' })).toBe('in Azure DevOps');
    expect(onTracker({})).toBe('in Azure DevOps');
    expect(trackerWords({ provider: 'github' })).toBe(GITHUB_WORDS);
    expect(trackerWords(null)).toBe(AZURE_WORDS);
  });
});

describe('sameGithubProject', () => {
  const of = (owner: string, repository?: string, number?: number) => ({
    owner,
    ...(repository && { repository }),
    board: number === undefined ? null : { number },
  });

  it('tells two repositories of one owner apart, any casing', () => {
    expect(sameGithubProject(of('acme', 'kwito'), of('Acme', 'Kwito'))).toBe(
      true,
    );
    expect(sameGithubProject(of('acme', 'kwito'), of('acme', 'droog'))).toBe(
      false,
    );
    expect(sameGithubProject(of('acme', 'kwito'), of('other', 'kwito'))).toBe(
      false,
    );
  });

  it('is the repository whatever the board', () => {
    expect(sameGithubProject(of('a', 'kwito', 1), of('a', 'kwito', 2))).toBe(
      true,
    );
  });

  it('compares the board when neither names a repository', () => {
    expect(sameGithubProject(of('a'), of('a'))).toBe(true);
    expect(sameGithubProject(of('a', undefined, 1), of('a'))).toBe(false);
  });

  it('is never the same when only one names a repository', () => {
    expect(sameGithubProject(of('a', 'kwito'), of('a'))).toBe(false);
  });
});
