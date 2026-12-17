import {
  ExtraCalls,
  at,
  cleaned,
  listText,
  objects,
  putList,
  str,
} from './common';
import type { DeepReader, SummaryLine } from './types';

/** Newest non-preview Microsoft.ApiManagement version (`az provider show -n Microsoft.ApiManagement`, 2026-12-12). */
export const APIM_API = '2024-05-01';

/** API Management: its APIs (current revisions) and backends. */
export const apimReader: DeepReader = {
  type: 'microsoft.apimanagement/service',

  async read(run, res, _props, signal) {
    const calls = new ExtraCalls(run, res, APIM_API, signal);
    const extra: Record<string, unknown> = {};
    putList(extra, 'apis', await calls.list('apis', '/apis'));
    putList(extra, 'backends', await calls.list('backends', '/backends'));
    return calls.done(extra);
  },

  summary(_res, props, extra) {
    const { x } = cleaned(props, extra);
    const lines: SummaryLine[] = [];

    if (Array.isArray(x.apis)) {
      const parts = objects(x.apis)
        .filter((a) => at(a, 'properties', 'isCurrent') !== false)
        .map((a) => {
          const name = str(at(a, 'properties', 'displayName')) ?? str(a.name);
          const path = str(at(a, 'properties', 'path'));
          if (name === undefined) return undefined;
          return path ? `${name} (/${path})` : name;
        })
        .filter((t): t is string => t !== undefined);
      lines.push({ label: 'APIs', text: listText(parts, x.apisMore === true) });
    }

    if (Array.isArray(x.backends)) {
      const parts = objects(x.backends)
        .map((b) => {
          const name = str(b.name);
          const url = str(at(b, 'properties', 'url'));
          if (name === undefined) return undefined;
          return url ? `${name} (${url})` : name;
        })
        .filter((t): t is string => t !== undefined);
      lines.push({
        label: 'Backends',
        text: listText(parts, x.backendsMore === true),
      });
    }

    return lines;
  },
};
