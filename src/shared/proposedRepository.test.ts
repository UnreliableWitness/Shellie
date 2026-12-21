import { describe, expect, it } from 'vitest';
import type { Connection, Repo, WorkItemRef } from './types';
import { proposedRepository, useReason } from './proposedRepository';

const repo = (id: string, name: string, connectionId: string | null): Repo => ({
  id,
  name,
  path: `/src/${name}`,
  baseBranch: 'main',
  connectionId,
  configFound: true,
  discovered: false,
  managed: false,
  overrides: {},
});

const connection = (
  id: string,
  provider: 'azure-devops' | 'github',
): Connection => ({
  id,
  name: id,
  organizationUrl: 'https://example.invalid/org',
  project: 'Shellie',
  user: null,
  status: 'ok',
  checkedAt: null,
  userUniqueName: null,
  provider,
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
});

const item = (project: string | null): WorkItemRef => ({
  id: '7',
  type: 'Issue',
  title: 'Faster search',
  url: null,
  project,
});

describe('proposedRepository', () => {
  const ado = connection('c1', 'azure-devops');
  const gh = connection('g1', 'github');

  it("proposes a GitHub issue's own repository", () => {
    const repos = [repo('r1', 'web', 'g1'), repo('r2', 'api-folder', 'g1')];
    // The picker found it by its name on GitHub.
    expect(proposedRepository(item('api'), gh, repos, new Map(), 'r2')).toBe(
      'r2',
    );
    // Without the picker's answer, a repository named like the issue's.
    expect(
      proposedRepository(
        item('WEB'),
        gh,
        repos,
        new Map([['r1', 'reference']]),
      ),
    ).toBe('r1');
    expect(proposedRepository(item('other'), gh, repos, new Map())).toBeNull();
  });

  it('proposes the single work repository of an Azure DevOps project', () => {
    const repos = [
      repo('r1', 'web', 'c1'),
      repo('r2', 'docs', 'c1'),
      repo('r3', 'elsewhere', 'c2'),
    ];
    const roles = new Map<string, string | null>([
      ['r1', 'work'],
      ['r2', 'reference'],
      ['r3', 'work'],
    ]);
    expect(proposedRepository(item('Shellie'), ado, repos, roles)).toBe('r1');
  });

  it('proposes nothing when the project has two work repositories', () => {
    const repos = [repo('r1', 'web', 'c1'), repo('r2', 'api', 'c1')];
    const roles = new Map<string, string | null>([
      ['r1', 'work'],
      ['r2', 'work'],
    ]);
    expect(proposedRepository(item('Shellie'), ado, repos, roles)).toBeNull();
  });

  it('proposes nothing when the project has no work repository', () => {
    const repos = [repo('r1', 'web', 'c1'), repo('r2', 'api', 'c1')];
    const roles = new Map<string, string | null>([
      ['r1', 'sample'],
      ['r2', null],
    ]);
    expect(proposedRepository(item('Shellie'), ado, repos, roles)).toBeNull();
    expect(
      proposedRepository(item('Shellie'), ado, repos, new Map()),
    ).toBeNull();
  });
});

describe('useReason', () => {
  it('says why a reference, a sample or a missing repository cannot be used', () => {
    expect(
      useReason({ repoId: 'a', name: 'docs', role: 'reference', here: true }),
    ).toBe('A reference repository: read it, do not change it.');
    expect(
      useReason({ repoId: 'a', name: 'demo', role: 'sample', here: true }),
    ).toBe('A sample repository: read it, do not change it.');
    expect(
      useReason({ repoId: 'a', name: 'api', role: 'work', here: false }),
    ).toBe('Not on this computer. Fetch it in the Project view.');
    expect(
      useReason({ repoId: 'a', name: 'api', role: null, here: true }),
    ).toBeNull();
  });
});
