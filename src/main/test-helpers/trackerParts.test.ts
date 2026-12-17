import { describe, expect, it } from 'vitest';
import type { AdoClient } from '../services/AdoClient';
import { AzureDevOpsTracker } from '../trackers/AzureDevOpsTracker';
import { TRACKER_PARTS, inParts, overlay } from './trackerParts';

const real = () =>
  new AzureDevOpsTracker(
    {
      workItemDetails: async () => 'real details',
      workItemEstimate: async () => 'real estimate',
    } as unknown as AdoClient,
    '',
  );

describe('the tracker parts helper', () => {
  it('names the parts and methods of the Azure DevOps tracker', () => {
    const actual = Object.fromEntries(
      Object.entries(real()).map(([part, o]) => [part, Object.keys(o)]),
    );
    expect(Object.keys(TRACKER_PARTS).sort()).toEqual(
      Object.keys(actual).sort(),
    );
    for (const part of Object.keys(actual))
      expect(TRACKER_PARTS[part].slice().sort()).toEqual(
        actual[part].slice().sort(),
      );
  });

  it('throws for a mistyped part key', () => {
    expect(() => overlay(real(), { item: {} } as never)).toThrow('item');
  });

  it('throws for a method put in the wrong part', () => {
    expect(() =>
      overlay(real(), { pulls: { details: async () => 1 } } as never),
    ).toThrow('details');
  });

  it('replaces only the method given, the others keep delegating', async () => {
    const t = overlay(real(), { items: { details: async () => 'fake' } });
    expect(await t.items.details({ place: 'P', id: 1 })).toBe('fake');
    expect(await t.items.estimate({ place: 'P', id: 1 })).toBe('real estimate');
  });

  it('sorts flat methods into parts and throws for a name in no part', () => {
    expect(Object.keys(inParts({ details: 1, wikis: 2 })).sort()).toEqual([
      'items',
      'wiki',
    ]);
    expect(() => inParts({ nope: 1 })).toThrow('nope');
  });

  it('asks for the part of a name two parts have', () => {
    expect(() => inParts({ forBot: 1 })).toThrow('say which part');
    expect(inParts({ 'pulls.forBot': 1, 'repos.list': 2 })).toEqual({
      pulls: { forBot: 1 },
      repos: { list: 2 },
    });
    expect(() => inParts({ 'repos.forBot': 1 })).toThrow('repos.forBot');
  });
});
