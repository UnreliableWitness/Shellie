import { describe, expect, it } from 'vitest';
import { connectionInUse, type ConnectionUses } from './connectionInUse';

const none: ConnectionUses = {
  repos: [{ id: 'r0', connectionId: 'other' }],
  tasks: [{ connectionId: 'other', repoId: null }],
  brains: [{ connectionId: 'other' }],
  botProjects: { other: {} },
  fetchStates: async () => ({}),
};

describe('connectionInUse', () => {
  it('is false for a connection nothing uses', async () => {
    expect(await connectionInUse('made', none)).toBe(false);
    expect(
      await connectionInUse('made', { ...none, fetchStates: undefined }),
    ).toBe(false);
  });
  it.each<[string, Partial<ConnectionUses>]>([
    ['a repository', { repos: [{ id: 'r1', connectionId: 'made' }] }],
    ['a task of its own', { tasks: [{ connectionId: 'made', repoId: null }] }],
    [
      "a task through its repository's connection",
      {
        repos: [{ id: 'r1', connectionId: 'made' }],
        tasks: [{ connectionId: null, repoId: 'r1' }],
      },
    ],
    ['a brain', { brains: [{ connectionId: 'made' }] }],
    ['its bots’ settings', { botProjects: { made: {} } }],
    [
      'a fetch of its repositories',
      { fetchStates: async (id) => (id === 'made' ? { x: {} } : {}) },
    ],
  ])('is true when %s uses it', async (_, uses) => {
    expect(await connectionInUse('made', { ...none, ...uses })).toBe(true);
  });
  it('takes fetches that cannot be read for none', async () => {
    expect(
      await connectionInUse('made', {
        ...none,
        fetchStates: () => Promise.reject(new Error('gone')),
      }),
    ).toBe(false);
  });
  it('does not take a name inherited by an object for bot settings', async () => {
    expect(await connectionInUse('toString', none)).toBe(false);
  });
});
