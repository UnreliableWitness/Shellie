import { describe, expect, it } from 'vitest';
import type { AdoClient } from '../services/AdoClient';
import { AzureDevOpsTracker } from '../trackers/AzureDevOpsTracker';
import { inParts, overlay } from './trackerParts';

const real = () =>
  new AzureDevOpsTracker({
    workItemDetails: async () => 'real details',
    workItemEstimate: async () => 'real estimate',
  } as unknown as AdoClient);

describe('the tracker parts helper', () => {
  it('throws for a mistyped part key', () => {
    expect(() => overlay(real(), { item: {} } as never)).toThrow('item');
  });

  it('throws for a method put in the wrong part', () => {
    expect(() =>
      overlay(real(), { pulls: { itemDetails: async () => 1 } } as never),
    ).toThrow('itemDetails');
  });

  it('replaces only the method given, the others keep delegating', async () => {
    const t = overlay(real(), { items: { itemDetails: async () => 'fake' } });
    expect(await t.items.itemDetails(1)).toBe('fake');
    expect(await t.items.itemEstimate(1)).toBe('real estimate');
  });

  it('sorts flat methods into parts and throws for a name in no part', () => {
    expect(Object.keys(inParts({ itemDetails: 1, wikis: 2 })).sort()).toEqual([
      'items',
      'wiki',
    ]);
    expect(() => inParts({ nope: 1 })).toThrow('nope');
  });
});
