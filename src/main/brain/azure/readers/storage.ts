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

/** Newest non-preview Microsoft.Storage version (`az provider show -n Microsoft.Storage`, 2026-12-12). */
export const STORAGE_API = '2026-12-01';

/**
 * Account kinds without a blob service and without a queue service; an unknown kind is asked anyway. A premium
 * general-purpose account (page blobs only) has no queues either.
 */
const NO_BLOBS = ['FileStorage'];
const NO_QUEUES = ['BlobStorage', 'BlockBlobStorage', 'FileStorage'];
/** A container's lease comes and goes by itself (the Functions host takes one): left out of what the reader keeps. */
const LEASE = ['leaseState', 'leaseStatus', 'leaseDuration'];

/** Storage accounts: blob containers, queues and what is open to the public. */
export const storageReader: DeepReader = {
  type: 'microsoft.storage/storageaccounts',

  async read(run, res, props, signal) {
    const calls = new ExtraCalls(run, res, STORAGE_API, signal);
    const extra: Record<string, unknown> = {};
    const kind = str(at(props, 'kind')) ?? '';
    if (!NO_BLOBS.includes(kind))
      putList(
        extra,
        'containers',
        withoutProperties(
          await calls.list('containers', '/blobServices/default/containers'),
          LEASE,
        ),
      );
    const premium = at(props, 'sku', 'tier') === 'Premium';
    if (!NO_QUEUES.includes(kind) && !premium)
      putList(
        extra,
        'queues',
        await calls.list('queues', '/queueServices/default/queues'),
      );
    return calls.done(extra);
  },

  summary(_res, props, extra) {
    const { p, x } = cleaned(props, extra);
    const lines: SummaryLine[] = [];

    if (Array.isArray(x.containers)) {
      const parts = objects(x.containers)
        .map((c) => {
          const name = str(c.name);
          const access = str(at(c, 'properties', 'publicAccess'));
          if (name === undefined) return undefined;
          return access && access !== 'None'
            ? `${name} (public: ${access})`
            : name;
        })
        .filter((t): t is string => t !== undefined);
      lines.push({
        label: 'Containers',
        text: listText(parts, x.containersMore === true),
      });
    }

    if (Array.isArray(x.queues)) {
      const parts = objects(x.queues)
        .map((q) => str(q.name))
        .filter((t): t is string => t !== undefined);
      lines.push({
        label: 'Queues',
        text: listText(parts, x.queuesMore === true),
      });
    }

    const blob =
      typeof p.allowBlobPublicAccess === 'boolean'
        ? `blob public access ${p.allowBlobPublicAccess ? 'allowed' : 'not allowed'}`
        : undefined;
    const network = [
      str(p.publicNetworkAccess)
        ? `public network access ${str(p.publicNetworkAccess)}`
        : undefined,
      str(at(p, 'networkAcls', 'defaultAction'))
        ? `default action ${str(at(p, 'networkAcls', 'defaultAction'))}`
        : undefined,
    ].filter((t) => t !== undefined);
    const text = [blob, network.length > 0 ? network.join(', ') : undefined]
      .filter((t) => t !== undefined)
      .join('; ');
    if (text !== '') lines.push({ label: 'Public access', text });

    return lines;
  },
};
