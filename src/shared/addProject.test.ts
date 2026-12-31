import { describe, expect, it } from 'vitest';
import { parseProjectLink } from './addProject';

describe('parseProjectLink', () => {
  it.each([
    'https://github.com/acme/kwito',
    'https://github.com/acme/kwito.git',
    'https://github.com/acme/kwito/',
    'https://github.com/acme/kwito/issues/3?q=1#x',
    'http://www.github.com/acme/kwito',
    'github.com/acme/kwito',
    'git@github.com:acme/kwito.git',
    'ssh://git@github.com/acme/kwito.git',
    '  https://github.com/acme/kwito  ',
    'https://anna:ghp_secret@github.com/acme/kwito.git',
  ])('reads %s', (text) => {
    expect(parseProjectLink(text)).toEqual({
      kind: 'github',
      owner: 'acme',
      name: 'kwito',
    });
  });

  it.each([
    [
      'https://dev.azure.com/contoso/Web%20shop/_git/api',
      'contoso',
      'Web shop',
      'api',
    ],
    [
      'https://contoso@dev.azure.com/contoso/Shop/_git/api',
      'contoso',
      'Shop',
      'api',
    ],
    ['git@ssh.dev.azure.com:v3/contoso/Shop/api', 'contoso', 'Shop', 'api'],
    ['https://dev.azure.com/contoso/Shop/_boards', 'contoso', 'Shop', null],
    ['dev.azure.com/contoso', 'contoso', null, null],
    ['https://contoso.visualstudio.com/Shop', 'contoso', 'Shop', null],
    ['https://dev.azure.com/contoso/_git/api', 'contoso', 'api', 'api'],
  ])('reads %s', (text, org, project, repository) => {
    expect(parseProjectLink(text)).toEqual({
      kind: 'azure-devops',
      organizationUrl: `https://dev.azure.com/${org}`,
      project,
      repository,
    });
  });

  it.each([
    'https://gitlab.com/acme/kwito',
    'git@bitbucket.org:acme/kwito.git',
    'https://github.com/acme',
    'https://github.com.evil.com/acme/kwito',
    'https://',
  ])('says other for %s', (text) => {
    expect(parseProjectLink(text)).toBe('other');
  });

  it.each(['kwito', 'acme/kwito', 'web shop', 'shop.web', ''])(
    'takes %j as a search',
    (text) => {
      expect(parseProjectLink(text)).toBeNull();
    },
  );
});
