import { expect, it } from 'vitest';
import type { Connection } from '../shared/types';
import { addRepositoryScreen } from './addRepository';
import { project } from './test-helpers/addProjectFixture';

const ado = {
  ...project({ id: 'a1' }),
  provider: 'azure-devops',
  github: undefined,
} as Connection;

it('a GitHub project opens the list for it', () => {
  expect(
    addRepositoryScreen([project({ id: 'c1' })], 'c1', {
      returnTo: { kind: 'sprint' },
    }),
  ).toEqual({
    kind: 'add-project',
    step: 'choose',
    into: 'c1',
    returnTo: { kind: 'sprint' },
  });
});

it('starts with the repository that is asked for', () => {
  const c = project({ id: 'c1' });
  expect(addRepositoryScreen([c], 'c1', { repository: 'docs' })).toMatchObject({
    link: `https://github.com/${c.github!.owner}/docs`,
  });
});

it('an Azure DevOps project, or none, opens the page of today', () => {
  expect(addRepositoryScreen([ado], 'a1', {})).toEqual({
    kind: 'add-repo',
    from: 'settings',
    connectionId: 'a1',
  });
  expect(
    addRepositoryScreen([], null, { from: 'get-started', repository: 'x' }),
  ).toEqual({ kind: 'add-repo', from: 'get-started' });
});
