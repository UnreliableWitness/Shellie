import { describe, expect, it } from 'vitest';
import { fakeAz, resource } from './fakeAz.testhelper';
import { readerFor } from './index';
import { keyVaultReader } from './keyVault';

// Hand-written from Azure's documented shape (Vaults - Get): no key vault has been read for real on this project yet.
const id =
  '/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-orders-dev/providers/Microsoft.KeyVault/vaults/kv-orders-dev';
const res = resource(id, 'Microsoft.KeyVault/vaults');

describe('key vault reader', () => {
  it('makes no extra call and gives the access model and network', async () => {
    const show = {
      properties: {
        enableRbacAuthorization: true,
        networkAcls: {
          bypass: 'AzureServices',
          defaultAction: 'Deny',
          ipRules: [{ value: '203.0.113.7/32' }],
          virtualNetworkRules: [],
        },
        publicNetworkAccess: 'Enabled',
      },
    };
    const az = fakeAz({});
    const read = await keyVaultReader.read(az.run, res, show);
    expect(readerFor('microsoft.keyvault/vaults')).toBe(keyVaultReader);
    expect(az.calls).toEqual([]);
    expect(read).toEqual({ extra: {}, notReadable: [] });
    expect(keyVaultReader.summary(res, show, read.extra)).toEqual([
      { label: 'Access model', text: 'Azure RBAC' },
      {
        label: 'Network',
        text: 'public network access Enabled, default action Deny, bypass AzureServices, IP rules 203.0.113.7/32',
      },
    ]);
  });

  it('counts access policies', () => {
    const show = {
      properties: {
        accessPolicies: [{ objectId: 'a' }, { objectId: 'b' }],
        enableRbacAuthorization: false,
      },
    };
    expect(keyVaultReader.summary(res, show, {})).toEqual([
      { label: 'Access model', text: 'access policies (2)' },
    ]);
  });

  it('never throws on partial properties', () => {
    expect(keyVaultReader.summary(res, {}, {})).toEqual([]);
  });
});
