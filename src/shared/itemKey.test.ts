import { describe, expect, it } from 'vitest';
import { itemKey, keyOf, sameItem } from './itemKey';

describe('itemKey', () => {
  it('is the id alone for Azure DevOps, whatever the place', () => {
    expect(itemKey('azure-devops', 'Shellie', '42')).toBe('42');
    expect(itemKey('azure-devops', null, '42')).toBe('42');
  });
  it('carries the repository for GitHub', () => {
    expect(itemKey('github', 'web', '42')).toBe('web#42');
    expect(itemKey('github', 'api', '42')).toBe('api#42');
  });
  it('falls back to the id for a GitHub item with no place', () => {
    expect(itemKey('github', null, '42')).toBe('42');
  });
});

describe('sameItem', () => {
  it('ignores the place for Azure DevOps', () => {
    expect(
      sameItem(
        'azure-devops',
        { id: '42', project: 'A' },
        { id: '42', project: null },
      ),
    ).toBe(true);
  });
  it('tells two repositories apart for GitHub', () => {
    expect(
      sameItem(
        'github',
        { id: '42', project: 'web' },
        { id: '42', project: 'api' },
      ),
    ).toBe(false);
    expect(
      sameItem(
        'github',
        { id: '42', project: 'web' },
        { id: '42', project: 'web' },
      ),
    ).toBe(true);
  });
});

describe('keyOf', () => {
  it('is place#id on GitHub and the bare id on Azure DevOps', () => {
    expect(keyOf('github', { place: 'web', id: 4 })).toBe('web#4');
    expect(keyOf('azure-devops', { place: 'web', id: 4 })).toBe('4');
    expect(keyOf('github', { place: null, id: '4' })).toBe('4');
  });
});
