import { describe, expect, it, vi } from 'vitest';
import type { GitHubClient } from './github/GitHubClient';
import { GitHubTracker } from './GitHubTracker';

describe('GitHubTracker stand-ins', () => {
  const tracker = new GitHubTracker(
    {
      rest: vi.fn(),
      restAll: vi.fn(),
      graphql: vi.fn(),
    } as unknown as GitHubClient,
    {
      owner: 'Acme',
      ownerKind: 'organization',
      board: null,
      repos: async () => [],
    },
  );
  it('says the wiki comes, and that bots come', async () => {
    await expect(tracker.wiki.wikis('x')).rejects.toThrow(
      'The wiki for GitHub projects comes in a later release.',
    );
    await expect(tracker.builds.failedBuilds('x', 'y')).rejects.toThrow(
      'Bots for GitHub projects come in a later release.',
    );
  });
});
