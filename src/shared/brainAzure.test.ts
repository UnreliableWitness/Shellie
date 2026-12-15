import { describe, expect, it } from 'vitest';
import {
  AzureConfigSchema,
  environmentSlug,
  isResourceGroup,
  isSubscriptionId,
} from './brainAzure';

const env = (name: string) => ({
  name,
  subscriptionId: '11111111-2222-3333-4444-555555555555',
  resourceGroups: ['rg-a'],
});

describe('environmentSlug', () => {
  it('lowercases and keeps letters, digits and dashes', () => {
    expect(environmentSlug('QA')).toBe('qa');
    expect(environmentSlug('Prod (EU)')).toBe('prod-eu');
  });

  it('never returns an empty name', () => {
    expect(environmentSlug('///')).toBe('environment');
  });
});

describe('AzureConfigSchema', () => {
  it('defaults to no environments and an empty subscription name', () => {
    expect(AzureConfigSchema.parse({})).toEqual({ environments: [] });
    expect(
      AzureConfigSchema.parse({ environments: [env('dev')] }).environments[0]
        .subscriptionName,
    ).toBe('');
  });

  it('rejects two environments whose folder names collide', () => {
    expect(
      AzureConfigSchema.safeParse({
        environments: [env('Prod (EU)'), env('prod eu')],
      }).success,
    ).toBe(false);
  });

  it('rejects an environment without resource groups', () => {
    expect(
      AzureConfigSchema.safeParse({
        environments: [{ ...env('dev'), resourceGroups: [] }],
      }).success,
    ).toBe(false);
  });
});

describe('names that reach a command line', () => {
  it('a subscription id is a GUID', () => {
    expect(isSubscriptionId('11111111-2222-3333-4444-555555555555')).toBe(true);
    expect(isSubscriptionId('sub-1')).toBe(false);
    expect(isSubscriptionId('11111111-2222-3333-4444-555555555555&calc')).toBe(
      false,
    );
  });
  it("a resource group follows Azure's rule and never starts with a dash", () => {
    for (const ok of ['rg-a', 'RG_b.1', 'rg(prod)'])
      expect(isResourceGroup(ok)).toBe(true);
    for (const bad of ['x&calc', '-x', 'rg.', 'a b', '', 'x'.repeat(91), 'a%b'])
      expect(isResourceGroup(bad)).toBe(false);
  });
});
