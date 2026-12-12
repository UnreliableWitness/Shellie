import { describe, expect, it } from 'vitest';
import { FORBIDDEN, fakeAz, resource } from './fakeAz.testhelper';
import { readerFor } from './index';
import { storageReader } from './storage';

// Hand-written from Azure's documented shapes (Storage Accounts - Get Properties, Blob Containers - List, Queue -
// List): no storage account has been read for real on this project yet.
const id =
  '/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-orders-dev/providers/Microsoft.Storage/storageAccounts/storders';
const res = resource(id, 'Microsoft.Storage/storageAccounts');
const show = {
  properties: {
    allowBlobPublicAccess: false,
    networkAcls: { bypass: 'AzureServices', defaultAction: 'Deny' },
    publicNetworkAccess: 'Enabled',
  },
};

describe('storage reader', () => {
  it('lists containers and queues and says what is public', async () => {
    const az = fakeAz({
      '/blobServices/default/containers': {
        value: [
          { name: 'invoices', properties: { publicAccess: 'None' } },
          { name: 'logos', properties: { publicAccess: 'Blob' } },
        ],
      },
      '/queueServices/default/queues': { value: [{ name: 'thumbnails' }] },
    });
    const read = await storageReader.read(az.run, res, show);
    expect(readerFor('Microsoft.Storage/storageAccounts')).toBe(storageReader);
    expect(az.calls).toEqual([
      `${id}/blobServices/default/containers`,
      `${id}/queueServices/default/queues`,
    ]);
    expect(storageReader.summary(res, show, read.extra)).toEqual([
      { label: 'Containers', text: 'invoices, logos (public: Blob)' },
      { label: 'Queues', text: 'thumbnails' },
      {
        label: 'Public access',
        text: 'blob public access not allowed; public network access Enabled, default action Deny',
      },
    ]);
  });

  it('carries on when the listings are forbidden', async () => {
    const read = await storageReader.read(
      fakeAz({
        '/blobServices/default/containers': FORBIDDEN,
        '/queueServices/default/queues': FORBIDDEN,
      }).run,
      res,
      show,
    );
    expect(read.notReadable).toEqual(['containers', 'queues']);
    expect(storageReader.summary(res, show, read.extra)).toHaveLength(1);
  });

  it('asks only for the services the account kind has, and drops leases', async () => {
    const blobOnly = { ...show, kind: 'BlockBlobStorage' };
    const az = fakeAz({
      '/blobServices/default/containers': {
        value: [
          {
            name: 'azure-webjobs-hosts',
            properties: {
              leaseState: 'Leased',
              leaseStatus: 'Locked',
              publicAccess: 'None',
            },
          },
        ],
      },
    });
    const read = await storageReader.read(az.run, res, blobOnly);
    expect(az.calls).toEqual([`${id}/blobServices/default/containers`]);
    expect(JSON.stringify(read.extra)).not.toContain('lease');
    expect(JSON.stringify(read.extra)).toContain('publicAccess');
  });

  it('asks for no queues on a premium general-purpose account', async () => {
    const premium = {
      ...show,
      kind: 'StorageV2',
      sku: { name: 'Premium_LRS', tier: 'Premium' },
    };
    const az = fakeAz({ '/blobServices/default/containers': { value: [] } });
    await storageReader.read(az.run, res, premium);
    expect(az.calls).toEqual([`${id}/blobServices/default/containers`]);
  });

  it('never throws on partial properties', () => {
    expect(storageReader.summary(res, {}, {})).toEqual([]);
  });
});
