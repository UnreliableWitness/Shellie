import { describe, expect, it } from 'vitest';
import { FAMILY_ORDER, kindCount, kindOf } from './systemKinds';

const TYPES = [
  'microsoft.resources/resourcegroups',
  'microsoft.app/containerapps',
  'microsoft.app/managedenvironments',
  'microsoft.sql/servers',
  'microsoft.storage/storageaccounts',
  'microsoft.servicebus/namespaces',
  'microsoft.keyvault/vaults',
  'microsoft.apimanagement/service',
  'microsoft.containerregistry/registries',
  'microsoft.insights/components',
  'microsoft.operationalinsights/workspaces',
  'microsoft.web/sites',
  'microsoft.web/serverfarms',
];

/** The part kinds `src/main/brain/azure/map.ts` writes. */
const PART_KINDS = [
  'container',
  'setting',
  'scale rule',
  'database',
  'firewall rule',
  'blob container',
  'queue',
  'topic',
  'subscription',
  'API',
  'backend',
];

describe('kindOf', () => {
  it.each([...TYPES, ...PART_KINDS])('knows %s', (key) => {
    const k = kindOf(key);
    expect(k.label).not.toBe('');
    expect(k.icon).not.toBe('');
    expect(FAMILY_ORDER).toContain(k.family);
    expect(k.icon).not.toBe(kindOf('microsoft.unknown/things').icon);
  });

  it('names the kinds as the mock does', () => {
    expect(kindOf('microsoft.app/containerapps')).toMatchObject({
      label: 'container app',
      family: 'compute',
    });
    expect(kindOf('microsoft.servicebus/namespaces')).toMatchObject({
      label: 'Service Bus',
      family: 'messaging',
    });
    expect(kindOf('microsoft.keyvault/vaults').family).toBe('security');
    expect(kindOf('microsoft.apimanagement/service').family).toBe('api');
    expect(kindOf('microsoft.insights/components').family).toBe('monitoring');
    expect(kindOf('microsoft.sql/servers').family).toBe('data');
    expect(kindOf('microsoft.web/serverfarms').icon).toBe(
      kindOf('microsoft.app/managedenvironments').icon,
    );
  });

  it('gives the resource group the neutral family and its own icon', () => {
    const k = kindOf('microsoft.resources/resourcegroups');
    expect(k).toMatchObject({ label: 'resource group', family: 'neutral' });
    expect(k.icon).not.toBe(kindOf('microsoft.unknown/things').icon);
  });

  it('matches a type whatever its case', () => {
    expect(kindOf('Microsoft.App/containerApps').label).toBe('container app');
  });

  it('shows an unknown type as its last segment, neutral, in a plain box', () => {
    expect(kindOf('microsoft.network/virtualnetworks')).toEqual({
      label: 'virtualnetworks',
      icon: 'M4 4h16v16H4z',
      family: 'neutral',
    });
    expect(kindOf('mystery part').label).toBe('mystery part');
  });
});

describe('kindCount', () => {
  it('counts with the kind’s plural', () => {
    expect(kindCount(7, 'microsoft.storage/storageaccounts')).toBe(
      '7 storage accounts',
    );
    expect(kindCount(1, 'microsoft.keyvault/vaults')).toBe('1 key vault');
    expect(kindCount(4, 'microsoft.servicebus/namespaces')).toBe(
      '4 Service Bus namespaces',
    );
    expect(kindCount(5, 'microsoft.network/virtualnetworks')).toBe(
      '5 × virtualnetworks',
    );
  });
});
