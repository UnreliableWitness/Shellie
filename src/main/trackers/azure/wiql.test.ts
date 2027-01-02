import { describe, expect, it } from 'vitest';
import { buildNumberWiql, buildWiql } from './wiql';

describe('buildWiql', () => {
  it('scopes to the sprint and excludes closed states', () => {
    const q = buildWiql({
      scope: 'sprint',
      text: '',
      iterationPath: 'Shellie\\Sprint 1',
    });
    expect(q).toContain("[System.IterationPath] = 'Shellie\\Sprint 1'");
    expect(q).toContain(
      "[System.State] NOT IN ('Closed', 'Removed', 'Done', 'Resolved')",
    );
    expect(q).toContain('ORDER BY [System.ChangedDate] DESC');
    expect(q).not.toContain('@Me');
  });
  it('scopes to me', () => {
    expect(
      buildWiql({ scope: 'mine', text: '', iterationPath: null }),
    ).toContain('[System.AssignedTo] = @Me');
  });
  it('matches an all-digit text as id or title', () => {
    const q = buildWiql({ scope: 'mine', text: '48231', iterationPath: null });
    expect(q).toContain(
      "([System.Id] = 48231 OR [System.Title] CONTAINS '48231')",
    );
  });
  it('doubles single quotes in the text', () => {
    expect(
      buildWiql({ scope: 'mine', text: "O'Brien", iterationPath: null }),
    ).toContain("[System.Title] CONTAINS 'O''Brien'");
  });
});

describe('buildWiql id guard', () => {
  it('searches title only for digits beyond int32', () => {
    const q = buildWiql({
      scope: 'mine',
      text: '123456789012345678901',
      iterationPath: null,
    });
    expect(q).toContain("[System.Title] CONTAINS '123456789012345678901'");
    expect(q).not.toContain('[System.Id] =');
  });
});

describe('buildWiql for everything open', () => {
  it('asks for no sprint or person, and counts Resolved as open', () => {
    const q = buildWiql({ scope: 'all', text: 'login', iterationPath: null });
    expect(q).not.toContain('AssignedTo');
    expect(q).not.toContain('IterationPath');
    expect(q).toContain("[System.State] NOT IN ('Closed', 'Removed', 'Done')");
    expect(q).toContain("[System.Title] CONTAINS 'login'");
    expect(q).toContain('ORDER BY [System.ChangedDate] DESC');
  });
});

describe('buildNumberWiql', () => {
  it('asks for the one item of the project, whatever its state', () => {
    expect(buildNumberWiql(412)).toBe(
      'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Id] = 412',
    );
  });
});

describe('buildWiql with the finished states of each type', () => {
  it('leaves them out for that type only, and quotes them', () => {
    const q = buildWiql({
      scope: 'all',
      text: '',
      iterationPath: null,
      closedStates: {
        Bug: ['Closed', "Won't fix", 'Accepted'],
        Task: ['Done'],
      },
    });
    expect(q).toContain(
      "NOT ([System.WorkItemType] = 'Bug' AND [System.State] IN ('Won''t fix', 'Accepted'))",
    );
    // Its only finished state is one that no type is asked for.
    expect(q).not.toContain("= 'Task'");
  });
});
