import {
  ExtraCalls,
  at,
  cleaned,
  listText,
  objects,
  putList,
  str,
  withoutProperties,
} from './common';
import type { DeepReader, SummaryLine } from './types';

/** Newest non-preview Microsoft.ServiceBus version (`az provider show -n Microsoft.ServiceBus`, 2026-12-12). */
export const SERVICE_BUS_API = '2026-01-01';

/** Counters Service Bus moves with every message: left out of what the reader keeps. */
const COUNTERS = [
  'messageCount',
  'sizeInBytes',
  'countDetails',
  'accessedAt',
  'updatedAt',
];

/** Service Bus namespaces: queues, topics and each topic's subscriptions. */
export const serviceBusReader: DeepReader = {
  type: 'microsoft.servicebus/namespaces',

  async read(run, res, props, signal) {
    const calls = new ExtraCalls(run, res, SERVICE_BUS_API, signal);
    const extra: Record<string, unknown> = {};
    putList(
      extra,
      'queues',
      withoutProperties(await calls.list('queues', '/queues'), COUNTERS),
    );
    // A Basic namespace has no topics: asking would fail the resource.
    const basic = [at(props, 'sku', 'tier'), at(props, 'sku', 'name')].includes(
      'Basic',
    );
    const topics = withoutProperties(
      basic ? undefined : await calls.list('topics', '/topics'),
      COUNTERS,
    );
    if (topics !== undefined) {
      const withSubscriptions: Record<string, unknown>[] = [];
      let complete = true;
      for (const topic of objects(topics.items)) {
        const name = str(topic.name);
        if (name === undefined) continue;
        // A name the URL would change (a '/' in it) would be refused as an argument: named, its subscriptions unread.
        if (encodeURIComponent(name) !== name) {
          withSubscriptions.push({ ...topic, subscriptionsNotRead: true });
          continue;
        }
        const subscriptions = withoutProperties(
          await calls.list('topics', `/topics/${name}/subscriptions`),
          COUNTERS,
        );
        // A topic whose subscriptions may not be read leaves the whole Topics line unread, not half of it.
        if (subscriptions === undefined) {
          complete = false;
          break;
        }
        const entry: Record<string, unknown> = { ...topic };
        putList(entry, 'subscriptions', subscriptions);
        withSubscriptions.push(entry);
      }
      if (complete)
        putList(extra, 'topics', { ...topics, items: withSubscriptions });
    }
    return calls.done(extra);
  },

  summary(_res, props, extra) {
    const { x } = cleaned(props, extra);
    const lines: SummaryLine[] = [];
    const names = (items: unknown) =>
      objects(items)
        .map((i) => str(i.name))
        .filter((n): n is string => n !== undefined);

    if (Array.isArray(x.queues))
      lines.push({
        label: 'Queues',
        text: listText(names(x.queues), x.queuesMore === true),
      });

    if (Array.isArray(x.topics)) {
      const parts = objects(x.topics)
        .map((t) => {
          const name = str(t.name);
          if (name === undefined) return undefined;
          if (t.subscriptionsNotRead === true)
            return `${name} (subscriptions not read)`;
          if (!Array.isArray(t.subscriptions)) return name;
          const subs = names(t.subscriptions);
          const more = t.subscriptionsMore === true;
          return subs.length === 0 && !more
            ? `${name} (no subscriptions)`
            : `${name} (subscriptions: ${listText(subs, more)})`;
        })
        .filter((t): t is string => t !== undefined);
      lines.push({
        label: 'Topics',
        text: listText(parts, x.topicsMore === true),
      });
    }

    return lines;
  },
};
