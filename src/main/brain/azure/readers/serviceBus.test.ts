import { describe, expect, it } from 'vitest';
import { FORBIDDEN, fakeAz, resource } from './fakeAz.testhelper';
import { readerFor } from './index';
import { serviceBusReader } from './serviceBus';

// Hand-written from Azure's documented shapes (Queues/Topics/Subscriptions - List By Namespace/Topic): no Service
// Bus namespace has been read for real on this project yet.
const id =
  '/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-orders-dev/providers/Microsoft.ServiceBus/namespaces/sb-orders-dev';
const res = resource(id, 'Microsoft.ServiceBus/namespaces');
const queues = {
  value: [
    { name: 'orders', properties: { maxDeliveryCount: 10 } },
    { name: 'payments', properties: {} },
  ],
};
const topics = { value: [{ name: 'order-events' }, { name: 'audit' }] };

describe('service bus reader', () => {
  it('lists queues, topics and each topic subscription', async () => {
    const az = fakeAz({
      '/queues': queues,
      '/topics/order-events/subscriptions': {
        value: [{ name: 'billing' }, { name: 'mail' }],
      },
      '/topics/audit/subscriptions': { value: [] },
      '/topics': topics,
    });
    const read = await serviceBusReader.read(az.run, res, {});
    expect(readerFor('microsoft.servicebus/namespaces')).toBe(serviceBusReader);
    expect(az.calls).toEqual([
      `${id}/queues`,
      `${id}/topics`,
      `${id}/topics/order-events/subscriptions`,
      `${id}/topics/audit/subscriptions`,
    ]);
    expect(serviceBusReader.summary(res, {}, read.extra)).toEqual([
      { label: 'Queues', text: 'orders, payments' },
      {
        label: 'Topics',
        text: 'order-events (subscriptions: billing, mail), audit (no subscriptions)',
      },
    ]);
  });

  it('skips the subscriptions of a topic whose name the URL would change', async () => {
    const az = fakeAz({
      '/queues': { value: [] },
      '/topics/audit/subscriptions': { value: [{ name: 'store' }] },
      '/topics': { value: [{ name: 'orders/eu' }, { name: 'audit' }] },
    });
    const read = await serviceBusReader.read(az.run, res, {});
    expect(az.calls).toEqual([
      `${id}/queues`,
      `${id}/topics`,
      `${id}/topics/audit/subscriptions`,
    ]);
    expect(read.notReadable).toEqual([]);
    expect(serviceBusReader.summary(res, {}, read.extra)).toEqual([
      { label: 'Queues', text: 'none' },
      {
        label: 'Topics',
        text: 'orders/eu (subscriptions not read), audit (subscriptions: store)',
      },
    ]);
  });

  it('says when a listing has more pages than were read', async () => {
    const read = await serviceBusReader.read(
      fakeAz({
        '/queues': { ...queues, nextLink: 'https://management.azure.com/x' },
        '/topics': { value: [] },
      }).run,
      res,
      {},
    );
    expect(serviceBusReader.summary(res, {}, read.extra)).toEqual([
      { label: 'Queues', text: 'orders, payments, and more not listed' },
      { label: 'Topics', text: 'none' },
    ]);
  });

  it('a forbidden subscription listing makes the topics not readable', async () => {
    const read = await serviceBusReader.read(
      fakeAz({
        '/queues': FORBIDDEN,
        '/subscriptions': FORBIDDEN,
        '/topics': topics,
      }).run,
      res,
      {},
    );
    expect(read.notReadable).toEqual(['queues', 'topics']);
    expect(serviceBusReader.summary(res, {}, read.extra)).toEqual([]);
  });

  it('keeps no message counters, so a busy queue does not change the file', async () => {
    const read = await serviceBusReader.read(
      fakeAz({
        '/queues': {
          value: [
            {
              name: 'orders',
              properties: {
                accessedAt: '2026-12-12T10:00:00Z',
                countDetails: { activeMessageCount: 4 },
                maxDeliveryCount: 10,
                messageCount: 4,
                sizeInBytes: 2048,
                updatedAt: '2026-12-12T10:00:00Z',
              },
            },
          ],
        },
        '/topics': { value: [] },
      }).run,
      res,
      {},
    );
    expect(read.extra.queues).toEqual([
      { name: 'orders', properties: { maxDeliveryCount: 10 } },
    ]);
  });

  it('asks for no topics on a Basic namespace', async () => {
    const az = fakeAz({ '/queues': queues });
    const read = await serviceBusReader.read(az.run, res, {
      sku: { name: 'Basic', tier: 'Basic' },
    });
    expect(az.calls).toEqual([`${id}/queues`]);
    expect(serviceBusReader.summary(res, {}, read.extra)).toEqual([
      { label: 'Queues', text: 'orders, payments' },
    ]);
  });

  it('says more than one page when the first page named nothing', () => {
    expect(
      serviceBusReader.summary(res, {}, { queues: [], queuesMore: true }),
    ).toEqual([{ label: 'Queues', text: 'more than one page, not listed' }]);
  });

  it('never throws on partial properties', () => {
    expect(serviceBusReader.summary(res, {}, {})).toEqual([]);
  });
});
