import { describe, expect, it } from 'vitest';
import type { RoleAssignment } from './az';
import { identityLines } from './identity';
import { resource } from './readers/fakeAz.testhelper';

const sub = '/subscriptions/00000000-0000-0000-0000-000000000000';
const rg = `${sub}/resourceGroups/rg-orders-dev`;
const app = resource(
  `${rg}/providers/Microsoft.App/containerApps/ca-orders-api`,
  'Microsoft.App/containerApps',
);
const vault = resource(
  `${rg}/providers/Microsoft.KeyVault/vaults/kv-orders-dev`,
  'Microsoft.KeyVault/vaults',
);
const mine = 'aaaaaaaa-0000-0000-0000-000000000001';
const assignment = (
  role: string,
  scope: string,
  principalId = mine,
): RoleAssignment => ({
  principalId,
  principalType: 'ServicePrincipal',
  role,
  scope,
});

describe('identityLines', () => {
  it('system-assigned, with its own, inherited and outside assignments; subscription scope dropped', () => {
    const props = {
      identity: { principalId: mine, type: 'SystemAssigned' },
    };
    const assignments = [
      assignment('Key Vault Secrets User', vault.id.toUpperCase()),
      assignment('Reader', rg),
      assignment(
        'AcrPull',
        `${sub}/resourceGroups/rg-shared/providers/Microsoft.ContainerRegistry/registries/acrorders`,
      ),
      assignment('Contributor', sub),
      assignment('Owner', rg, 'someone-else'),
    ];
    expect(identityLines(app, props, assignments, [app, vault])).toEqual([
      { label: 'Identity', text: 'system-assigned' },
      { label: 'May', text: 'AcrPull on acrorders (resource)' },
      {
        label: 'May',
        text: 'Key Vault Secrets User on kv-orders-dev (resource)',
      },
      { label: 'May', text: 'Reader on rg-orders-dev (resource group)' },
    ]);
  });

  it('user-assigned identities by name, their assignments too', () => {
    const uami = resource(
      `${rg}/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id-orders`,
      'Microsoft.ManagedIdentity/userAssignedIdentities',
    );
    const props = {
      identity: {
        type: 'SystemAssigned, UserAssigned',
        principalId: mine,
        userAssignedIdentities: {
          [uami.id]: { clientId: 'c', principalId: 'uami-principal' },
        },
      },
    };
    expect(
      identityLines(
        app,
        props,
        [assignment('Reader', vault.id, 'uami-principal')],
        [app, vault, uami],
      ),
    ).toEqual([
      { label: 'Identity', text: 'system-assigned; user-assigned: id-orders' },
      { label: 'May', text: 'Reader on kv-orders-dev (resource)' },
    ]);
  });

  it('none, and nothing when the fact is missing', () => {
    expect(identityLines(app, { identity: null }, [], [])).toEqual([
      { label: 'Identity', text: 'none' },
    ]);
    expect(identityLines(app, { identity: { type: 'None' } }, [], [])).toEqual([
      { label: 'Identity', text: 'none' },
    ]);
    expect(identityLines(app, {}, [], [])).toEqual([]);
    expect(identityLines(app, null, [], [])).toEqual([]);
  });

  it('names a scope below a resource as part of that resource', () => {
    const props = { identity: { principalId: mine, type: 'SystemAssigned' } };
    const outside = `${sub}/resourceGroups/rg-shared/providers/Microsoft.Storage/storageAccounts/stshared`;
    expect(
      identityLines(
        app,
        props,
        [
          assignment(
            'Key Vault Secrets User',
            `${vault.id}/secrets/db-password`,
          ),
          assignment(
            'Storage Blob Data Reader',
            `${outside}/blobServices/default/containers/invoices`,
          ),
        ],
        [app, vault],
      ),
    ).toEqual([
      { label: 'Identity', text: 'system-assigned' },
      {
        label: 'May',
        text: 'Key Vault Secrets User on kv-orders-dev/secrets/db-password (part of a resource)',
      },
      {
        label: 'May',
        text: 'Storage Blob Data Reader on stshared/blobServices/default/containers/invoices (part of a resource)',
      },
    ]);
  });
});
