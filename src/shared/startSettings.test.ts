import { describe, expect, it } from 'vitest';
import type { Connection } from './types';
import {
  appliedStartSettings,
  effectiveStartSettings,
  startOf,
  startSettingsSource,
} from './startSettings';

const own = {
  moveToInProgress: false,
  assignToMe: true,
  stateOverrides: { Bug: 'Doing' },
};
const proj = { moveToInProgress: true, assignToMe: false, stateOverrides: {} };

describe('effectiveStartSettings', () => {
  it('a repo without its own value inherits the project', () => {
    expect(effectiveStartSettings({}, { workItemOnStart: proj })).toEqual(proj);
    expect(startSettingsSource({}, { workItemOnStart: proj })).toBe('project');
  });
  it('a repo with its own value wins', () => {
    expect(
      effectiveStartSettings(
        { workItemOnStart: own },
        { workItemOnStart: proj },
      ),
    ).toEqual(own);
    expect(
      startSettingsSource({ workItemOnStart: own }, { workItemOnStart: proj }),
    ).toBe('repo');
  });
  it('no project and no own value gives the schema default', () => {
    expect(effectiveStartSettings({}, null)).toEqual({
      moveToInProgress: true,
      assignToMe: true,
      stateOverrides: {},
    });
    expect(startSettingsSource({}, null)).toBe('default');
  });
  it('no project but an own value keeps it', () => {
    expect(effectiveStartSettings({ workItemOnStart: own }, null)).toEqual(own);
  });
});

describe('appliedStartSettings', () => {
  const gh = (statusFieldId: string | null, board = true) =>
    ({
      workItemOnStart: proj,
      project: 'Board',
      provider: 'github',
      github: {
        owner: 'acme',
        ownerKind: 'organization',
        board: board
          ? {
              number: 1,
              id: 'P',
              title: 'Board',
              statusFieldId,
              iterationFieldId: null,
            }
          : null,
      },
    }) as Connection;
  it('never moves on a GitHub project without a board or without a Status field', () => {
    expect(appliedStartSettings({}, gh(null, false)).moveToInProgress).toBe(
      false,
    );
    expect(appliedStartSettings({}, gh(null)).moveToInProgress).toBe(false);
    expect(
      appliedStartSettings({ workItemOnStart: proj }, gh(null))
        .moveToInProgress,
    ).toBe(false);
    expect(startOf({}, gh(null)).start.moveToInProgress).toBe(false);
  });
  it('keeps the setting on a board with a Status field, and for Azure DevOps', () => {
    expect(appliedStartSettings({}, gh('F1')).moveToInProgress).toBe(true);
    expect(
      appliedStartSettings({}, { workItemOnStart: proj } as Connection),
    ).toEqual(proj);
  });
});
