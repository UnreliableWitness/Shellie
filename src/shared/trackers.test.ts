import { describe, expect, it } from 'vitest';
import { hasSprints } from './trackers';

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
