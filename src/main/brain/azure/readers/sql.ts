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

/** Newest non-preview Microsoft.Sql version (`az provider show -n Microsoft.Sql`, 2026-12-12). */
export const SQL_API = '2025-01-01';

/**
 * A database's fields that change without anyone changing anything (a serverless database pauses and resumes by
 * itself, the restore point moves every day): left out of what the reader keeps.
 */
const DATABASE_VOLATILE = [
  'status',
  'pausedDate',
  'resumedDate',
  'earliestRestoreDate',
];

/** SQL servers: databases and firewall rules. */
export const sqlReader: DeepReader = {
  type: 'microsoft.sql/servers',

  async read(run, res, _props, signal) {
    const calls = new ExtraCalls(run, res, SQL_API, signal);
    const extra: Record<string, unknown> = {};
    putList(
      extra,
      'databases',
      withoutProperties(
        await calls.list('databases', '/databases'),
        DATABASE_VOLATILE,
      ),
    );
    putList(
      extra,
      'firewallRules',
      await calls.list('firewall', '/firewallRules'),
    );
    return calls.done(extra);
  },

  summary(_res, props, extra) {
    const { p, x } = cleaned(props, extra);
    const lines: SummaryLine[] = [];

    if (Array.isArray(x.databases)) {
      const parts = objects(x.databases)
        .map((d) => {
          const name = str(d.name);
          const sku = str(at(d, 'sku', 'name'));
          return name && sku ? `${name} (${sku})` : name;
        })
        .filter((t): t is string => t !== undefined);
      lines.push({
        label: 'Databases',
        text: listText(parts, x.databasesMore === true),
      });
    }

    if (Array.isArray(x.firewallRules)) {
      const rules = objects(x.firewallRules)
        .map((r) => {
          const name = str(r.name);
          const start = str(at(r, 'properties', 'startIpAddress'));
          const end = str(at(r, 'properties', 'endIpAddress'));
          if (name === undefined) return undefined;
          if (start === undefined) return name;
          return end === undefined || end === start
            ? `${name} ${start}`
            : `${name} ${start} to ${end}`;
        })
        .filter((t): t is string => t !== undefined);
      const access = str(p.publicNetworkAccess);
      const ruleText =
        rules.length === 0 && x.firewallRulesMore !== true
          ? 'no rules'
          : listText(rules, x.firewallRulesMore === true);
      lines.push({
        label: 'Firewall',
        text: access
          ? `public network access ${access}; ${ruleText}`
          : ruleText,
      });
    }

    return lines;
  },
};
