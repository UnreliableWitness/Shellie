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

  describe('a project made from a repository', () => {
    const made = (repository: string) => ({
      organizationUrl: 'https://github.com/acme',
      project: repository,
      github: {
        owner: 'acme',
        ownerKind: 'organization' as const,
        board: null,
        repository,
      },
    });

    it('is the brain of the same repository, whatever the names', () => {
      const o = { ...origin('Shop'), repository: 'Kwito' };
      expect(matchProject(o, made('kwito'))).toBe('same');
      expect(matchProject(o, made('droog'))).toBe('no');
    });

    it('only may be one of a brain that names no repository', () => {
      expect(matchProject(origin('kwito'), made('kwito'))).toBe('maybe');
      expect(matchProject(origin('Roadmap', 3), made('kwito'))).toBe('maybe');
    });

    it('is compared as before with a project that names none', () => {
      const o = { ...origin('Roadmap'), repository: 'kwito' };
      expect(matchProject(o, github('Roadmap'))).toBe('same');
      expect(matchProject(o, github('acme'))).toBe('maybe');
    });
  });

  describe("by the brain's own id and repositories", () => {
    const API = 'github.com/acme/api';
    const WEB = 'github.com/acme/web';
    const o = { organizationUrl: 'https://github.com/Acme', project: 'Shop' };
    const c = (repository: string, project = 'Shop') => ({
      organizationUrl: 'https://github.com/acme',
      project,
      github: {
        owner: 'acme',
        ownerKind: 'organization' as const,
        board: null,
        repository,
      },
    });

    it('the same id is the same project, whatever the names; another id is another', () => {
      expect(
        matchProject(
          { ...o, projectId: 'a' },
          { ...c('web', 'Other'), projectId: 'a' },
        ),
      ).toBe('same');
      expect(
        matchProject(
          { ...o, projectId: 'a' },
          { ...c('web'), projectId: 'b' },
          [WEB],
        ),
      ).toBe('no');
    });

    it('without an id on one side, a repository both work on decides, whatever the project began with', () => {
      const mine = { ...c('web'), repositories: [WEB] };
      const team = { ...o, repository: 'api' };
      expect(matchProject(team, mine, [API, WEB])).toBe('same');
      expect(matchProject(team, mine, [API])).toBe('no');
      expect(matchProject({ ...team, repository: 'web' }, mine, [API])).toBe(
        'no',
      );
    });

    it('falls back on what it began with when the brain lists none or was not read', () => {
      const mine = { ...c('web'), repositories: [WEB] };
      for (const works of [[], null, undefined])
        expect(matchProject({ ...o, repository: 'web' }, mine, works)).toBe(
          'same',
        );
    });

    it('leaves a project of a board or a whole owner as it was', () => {
      const mine = { ...github('Roadmap', 3), repositories: [WEB] };
      expect(matchProject(origin('Roadmap', 4), mine, [WEB])).toBe('no');
      expect(matchProject(origin('Roadmap', 3), mine, [API])).toBe('same');
    });

    it('never makes another owner the same project', () => {
      expect(
        matchProject(
          { ...o, organizationUrl: 'https://github.com/other', projectId: 'a' },
          { ...c('web'), projectId: 'a' },
          [WEB],
        ),
      ).toBe('no');
    });

    it('leaves Azure DevOps to its organization and project', () => {
      const az = { organizationUrl: AZURE, project: 'Webshop' };
      expect(
        matchProject({ ...az, projectId: 'a' }, { ...az, projectId: 'b' }),
      ).toBe('same');
    });
  });
});
