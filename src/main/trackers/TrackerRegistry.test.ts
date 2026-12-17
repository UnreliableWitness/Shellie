import { describe, expect, it } from 'vitest';
import type { ConnectionStore } from '../services/ConnectionStore';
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

describe('TrackerRegistry.adoClient', () => {
  it('returns the same client twice and a new one after invalidate', () => {
    const r = registry('azure-devops');
    const a = r.adoClient('c1');
    expect(r.adoClient('c1')).toBe(a);
    r.invalidate();
    expect(r.adoClient('c1')).not.toBe(a);
  });

  it('throws for a GitHub connection', () => {
    expect(() => registry('github').adoClient('c1')).toThrow();
  });
});
