import { describe, expect, it } from 'vitest';
import {
  AZURE_WORDS,
  GITHUB_WORDS,
  hasSprints,
  onTracker,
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
