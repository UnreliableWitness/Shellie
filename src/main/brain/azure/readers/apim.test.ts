import { describe, expect, it } from 'vitest';
import { SECRET_NOTE } from '../clean';
import { apimReader } from './apim';
import { FORBIDDEN, fakeAz, resource } from './fakeAz.testhelper';
import { readerFor } from './index';

// Hand-written from Azure's documented shapes (Api - List By Service, Backend - List By Service): no API Management
// service has been read for real on this project yet.
const id =
  '/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-orders-dev/providers/Microsoft.ApiManagement/service/apim-orders-dev';
const res = resource(id, 'Microsoft.ApiManagement/service');

describe('api management reader', () => {
  it('lists current APIs and backends, a keyed URL as the note', async () => {
    const az = fakeAz({
      '/apis': {
        value: [
          {
            name: 'orders',
            properties: {
              displayName: 'Orders',
              isCurrent: true,
              path: 'orders',
            },
          },
          {
            name: 'orders;rev=2',
            properties: {
              displayName: 'Orders',
              isCurrent: false,
              path: 'orders',
            },
          },
        ],
      },
      '/backends': {
        value: [
          {
            name: 'orders-api',
            properties: {
              protocol: 'http',
              url: 'https://ca-orders-api.example',
            },
          },
          {
            name: 'func',
            properties: { url: 'https://func.example/api/x?code=abc123' },
          },
        ],
      },
    });
    const read = await apimReader.read(az.run, res, {});
    expect(readerFor('Microsoft.ApiManagement/service')).toBe(apimReader);
    expect(az.calls).toEqual([`${id}/apis`, `${id}/backends`]);
    expect(apimReader.summary(res, {}, read.extra)).toEqual([
      { label: 'APIs', text: 'Orders (/orders)' },
      {
        label: 'Backends',
        text: `orders-api (https://ca-orders-api.example), func (${SECRET_NOTE})`,
      },
    ]);
    expect(JSON.stringify(read.extra)).not.toContain('abc123');
  });

  it('carries on when backends are forbidden', async () => {
    const read = await apimReader.read(
      fakeAz({ '/apis': { value: [] }, '/backends': FORBIDDEN }).run,
      res,
      {},
    );
    expect(read.notReadable).toEqual(['backends']);
  });

  it('never throws on partial properties', () => {
    expect(apimReader.summary(res, {}, {})).toEqual([]);
  });
});
