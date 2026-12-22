import { describe, expect, it, vi } from 'vitest';
import type { ConnectionStore } from '../services/ConnectionStore';
import { adoClientOf, NO_WIKI_CLONES } from '../test-helpers/trackerParts';
import { TrackerRegistry } from './TrackerRegistry';

function registry(provider: 'azure-devops' | 'github', github = true) {
  const connections = {
    get: () => ({
      organizationUrl: 'https://dev.azure.com/o',
      provider,
      ...(provider === 'github' && github
        ? { github: { owner: 'acme', ownerKind: 'organization', board: null } }
        : {}),
    }),
    token: async () => 't',
  } as unknown as ConnectionStore;
  return new TrackerRegistry(
    connections,
    (async () => new Response('{}')) as typeof fetch,
    async () => [],
    NO_WIKI_CLONES,
  );
}

describe('TrackerRegistry.tracker', () => {
  it('returns the same tracker twice and a new one after invalidate', () => {
    const r = registry('azure-devops');
    const a = r.tracker('c1');
    expect(r.tracker('c1')).toBe(a);
    r.invalidate('c1');
    expect(r.tracker('c1')).not.toBe(a);
  });

  it('builds one GitHub tracker per connection and drops it on invalidate', () => {
    const r = registry('github');
    const a = r.tracker('c1');
    expect(r.tracker('c1')).toBe(a);
    expect(a.sprints).toBeNull();
    r.invalidate('c1');
    expect(r.tracker('c1')).not.toBe(a);
  });

  it('asks for a new sign-in when a GitHub connection has no github block', () => {
    expect(() => registry('github', false).tracker('c1')).toThrow(
      'This GitHub project needs to be connected again.',
    );
  });
});

describe('TrackerRegistry.github', () => {
  it('gives the same client twice and a new one after invalidate', () => {
    const r = registry('github');
    const a = r.github('c1').client;
    expect(r.github('c1').client).toBe(a);
    r.invalidate('c1');
    const b = r.github('c1').client;
    expect(b).not.toBe(a);
    r.invalidate();
    expect(r.github('c1').client).not.toBe(b);
  });

  it('gives the connection’s owner and repositories', async () => {
    const { scope } = registry('github').github('c1');
    expect(scope).toMatchObject({ owner: 'acme', ownerKind: 'organization' });
    await expect(scope.repos()).resolves.toEqual([]);
  });

  it('is the client the tracker calls', async () => {
    const r = registry('github');
    const rest = vi
      .spyOn(r.github('c1').client, 'rest')
      .mockResolvedValue({ login: 'dries' });
    await expect(r.tracker('c1').repos.myId()).resolves.toBe('dries');
    expect(rest).toHaveBeenCalled();
  });

  it('throws for an Azure DevOps connection', () => {
    expect(() => registry('azure-devops').github('c1')).toThrow(
      'A GitHub client was asked for an Azure DevOps connection.',
    );
  });
});

describe('adoClientOf', () => {
  it('returns the same client twice and a new one after invalidate', () => {
    const r = registry('azure-devops');
    const a = adoClientOf(r, 'c1');
    expect(adoClientOf(r, 'c1')).toBe(a);
    r.invalidate();
    expect(adoClientOf(r, 'c1')).not.toBe(a);
  });

  it('throws for a GitHub connection', () => {
    expect(() => adoClientOf(registry('github'), 'c1')).toThrow();
  });

  it('is the client the tracker calls', async () => {
    const r = registry('azure-devops');
    const me = vi.spyOn(adoClientOf(r, 'c1'), 'me').mockResolvedValue('id-1');
    await expect(r.tracker('c1').repos.myId()).resolves.toBe('id-1');
    expect(me).toHaveBeenCalled();
  });
});
