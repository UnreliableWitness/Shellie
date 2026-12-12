import { describe, expect, it } from 'vitest';
import { AzureConfigSchema, environmentSlug } from './brainAzure';

const env = (name: string) => ({
  name,
  subscriptionId: 'sub-1',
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
