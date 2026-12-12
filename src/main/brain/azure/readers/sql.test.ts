import { describe, expect, it } from 'vitest';
import { FORBIDDEN, fakeAz, resource } from './fakeAz.testhelper';
import { readerFor } from './index';
import { sqlReader } from './sql';

// Hand-written from Azure's documented shapes (Databases - List By Server, Firewall Rules - List By Server): no SQL
// server has been read for real on this project yet.
const id =
  '/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-orders-dev/providers/Microsoft.Sql/servers/sql-orders-dev';
const res = resource(id, 'Microsoft.Sql/servers');
const show = { properties: { publicNetworkAccess: 'Enabled' } };

describe('sql reader', () => {
  it('lists databases and firewall rules', async () => {
    const az = fakeAz({
      '/databases': {
        value: [
          { name: 'master', sku: { name: 'System' } },
          {
            name: 'orders',
            sku: { name: 'GP_S_Gen5', tier: 'GeneralPurpose' },
          },
        ],
      },
      '/firewallRules': {
        value: [
          {
            name: 'AllowAllWindowsAzureIps',
            properties: { endIpAddress: '0.0.0.0', startIpAddress: '0.0.0.0' },
          },
          {
            name: 'office',
            properties: {
              endIpAddress: '203.0.113.255',
              startIpAddress: '203.0.113.0',
            },
          },
        ],
      },
    });
    const read = await sqlReader.read(az.run, res, show);
    expect(readerFor('Microsoft.Sql/servers')).toBe(sqlReader);
    expect(az.calls).toEqual([`${id}/databases`, `${id}/firewallRules`]);
    expect(sqlReader.summary(res, show, read.extra)).toEqual([
      { label: 'Databases', text: 'master (System), orders (GP_S_Gen5)' },
      {
        label: 'Firewall',
        text: 'public network access Enabled; AllowAllWindowsAzureIps 0.0.0.0, office 203.0.113.0 to 203.0.113.255',
      },
    ]);
  });

  it('carries on when the firewall rules are forbidden', async () => {
    const read = await sqlReader.read(
      fakeAz({ '/databases': { value: [] }, '/firewallRules': FORBIDDEN }).run,
      res,
      show,
    );
    expect(read.notReadable).toEqual(['firewall']);
    expect(sqlReader.summary(res, show, read.extra)).toEqual([
      { label: 'Databases', text: 'none' },
    ]);
  });

  it('keeps no pause state or restore point of a database', async () => {
    const read = await sqlReader.read(
      fakeAz({
        '/databases': {
          value: [
            {
              name: 'orders',
              properties: {
                autoPauseDelay: 60,
                earliestRestoreDate: '2026-12-05T00:00:00Z',
                pausedDate: '2026-12-12T01:00:00Z',
                resumedDate: '2026-12-12T08:00:00Z',
                status: 'Paused',
              },
            },
          ],
        },
        '/firewallRules': { value: [] },
      }).run,
      res,
      show,
    );
    expect(read.extra.databases).toEqual([
      { name: 'orders', properties: { autoPauseDelay: 60 } },
    ]);
    expect(sqlReader.summary(res, show, read.extra)).toContainEqual({
      label: 'Firewall',
      text: 'public network access Enabled; no rules',
    });
  });

  it('never throws on partial properties', () => {
    expect(sqlReader.summary(res, {}, {})).toEqual([]);
  });
});
