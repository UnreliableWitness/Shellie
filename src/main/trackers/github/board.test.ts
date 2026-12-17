import { describe, expect, it, vi } from 'vitest';
import type { GithubBoard } from '../../../shared/types';
import type { GitHubClient } from './GitHubClient';
import { BoardReader } from './board';

const BOARD: GithubBoard = {
  number: 3,
  id: 'PVT_board',
  title: 'Shellie Test',
  statusFieldId: 'F_status',
  iterationFieldId: null,
};

const page = {
  organization: {
    projectV2: {
      id: 'PVT_board',
      title: 'Shellie Test',
      fields: { nodes: [] },
      items: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] },
    },
  },
};

describe('BoardReader.drop', () => {
  it('keeps a read that was already in flight out of the cache', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const graphql = vi
      .fn()
      .mockImplementationOnce(async () => {
        await gate;
        return page;
      })
      .mockResolvedValue(page);
    const reader = new BoardReader(
      { graphql } as unknown as GitHubClient,
      'Acme',
      'organization',
      BOARD,
    );
    const first = reader.read();
    reader.drop();
    release();
    await expect(first).resolves.toBeTruthy();
    await reader.read();
    expect(graphql).toHaveBeenCalledTimes(2);
  });

  it('still caches a read that no drop interrupted', async () => {
    const graphql = vi.fn().mockResolvedValue(page);
    const reader = new BoardReader(
      { graphql } as unknown as GitHubClient,
      'Acme',
      'organization',
      BOARD,
    );
    await reader.read();
    await reader.read();
    expect(graphql).toHaveBeenCalledTimes(1);
  });
});
