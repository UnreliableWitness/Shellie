import { describe, expect, it } from 'vitest';
import type { GithubConnection } from '../../../shared/types';
import { matchProject } from './projectMatch';

const AZURE = 'https://dev.azure.com/customer';

const board = (number: number): GithubConnection => ({
  owner: 'acme',
  ownerKind: 'organization',
  board: {
    number,
    id: `b${number}`,
    title: 'Roadmap',
    statusFieldId: null,
    iterationFieldId: null,
  },
});
/** A GitHub connection as it is saved: without a board it is named after its owner. */
const github = (project: string, number?: number, owner = 'acme') => ({
  organizationUrl: `https://github.com/${owner}`,
  project,
  github:
    number === undefined
      ? { owner, ownerKind: 'organization' as const, board: null }
      : board(number),
});
const origin = (project: string, number?: number) => ({
  organizationUrl: 'https://github.com/Acme',
  project,
  ...(number === undefined ? {} : { board: number }),
});

describe('matchProject', () => {
  it('Azure DevOps: the same organization and project, else none', () => {
    const o = { organizationUrl: AZURE, project: 'Webshop' };
    const c = (organizationUrl: string, project: string) => ({
      organizationUrl,
      project,
    });
    expect(
      matchProject(o, c('https://customer.visualstudio.com', 'webshop')),
    ).toBe('same');
    expect(matchProject(o, c(AZURE, 'Intranet'))).toBe('no');
    expect(matchProject(o, c('https://dev.azure.com/other', 'Webshop'))).toBe(
      'no',
    );
  });

  it('never matches Azure DevOps with GitHub, whatever the names', () => {
    expect(
      matchProject(
        { organizationUrl: 'https://dev.azure.com/acme', project: 'Roadmap' },
        github('Roadmap', 3),
      ),
    ).toBe('no');
    expect(
      matchProject(origin('Roadmap', 3), {
        organizationUrl: 'https://dev.azure.com/acme',
        project: 'Roadmap',
      }),
    ).toBe('no');
  });

  it('GitHub: another owner is none, and the casing of an owner says nothing', () => {
    expect(
      matchProject(origin('Roadmap', 3), github('Roadmap', 3, 'other')),
    ).toBe('no');
    expect(
      matchProject(origin('Roadmap', 3), github('Roadmap', 3, 'ACME')),
    ).toBe('same');
  });

  it('GitHub: the board number tells, not its name', () => {
    expect(matchProject(origin('Roadmap', 3), github('Renamed', 3))).toBe(
      'same',
    );
    expect(matchProject(origin('Roadmap', 3), github('Roadmap', 4))).toBe('no');
  });

  it('GitHub: without a number on a side, the same name is the same project and another name may be', () => {
    expect(matchProject(origin('Roadmap'), github('roadmap', 3))).toBe('same');
    expect(matchProject(origin('Roadmap'), github('Renamed', 3))).toBe('maybe');
    expect(matchProject(origin('Roadmap', 3), github('acme'))).toBe('maybe');
    expect(matchProject(origin('acme'), github('acme'))).toBe('same');
  });
});
