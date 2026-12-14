import type {
  SystemEnvironment,
  SystemFact,
  SystemLine,
  SystemPart,
  SystemResource,
} from '../../../shared/brainSystemMap';
import { SECRET_NOTE } from './clean';
import { at, isObj, objects, str } from './readers/common';
import { parseOverview, parseResourceFile } from './render';

/** The map data of one environment: what the files the Azure read wrote say, and nothing it does not say. */

const part = (
  kind: string,
  name: string,
  facts: SystemFact[] = [],
  parts: SystemPart[] = [],
): SystemPart => ({ kind, name, facts, parts });

/** The named items of a deep-read list, each as a part. */
function listed(
  list: unknown,
  kind: string,
  more: (item: Record<string, unknown>, name: string) => SystemPart = (_, n) =>
    part(kind, n),
): SystemPart[] {
  return objects(list).flatMap((item) => {
    const name = str(item.name);
    return name === undefined ? [] : [more(item, name)];
  });
}

/** A text Azure gave, unless the cleaner hid it. */
const plain = (v: unknown): string | undefined => {
  const s = str(v);
  return s === SECRET_NOTE ? undefined : s;
};

function containerAppParts(p: unknown): SystemPart[] {
  const containers = listed(
    at(p, 'template', 'containers'),
    'container',
    (c, name) => {
      const image = plain(c.image);
      return part(
        'container',
        name,
        image ? [{ label: 'Image', text: image }] : [],
        listed(c.env, 'setting', (e, setting) => {
          const value = plain(e.value);
          return part(
            'setting',
            setting,
            value ? [{ label: 'Value', text: value }] : [],
          );
        }),
      );
    },
  );
  return [
    ...containers,
    ...listed(at(p, 'template', 'scale', 'rules'), 'scale rule'),
  ];
}

function apimParts(deep: Record<string, unknown>): SystemPart[] {
  const apis = objects(deep.apis)
    .filter((a) => at(a, 'properties', 'isCurrent') !== false)
    .flatMap((a) => {
      const name = str(at(a, 'properties', 'displayName')) ?? str(a.name);
      if (name === undefined) return [];
      const path = str(at(a, 'properties', 'path'));
      return [
        part('API', name, path ? [{ label: 'Path', text: `/${path}` }] : []),
      ];
    });
  const backends = listed(deep.backends, 'backend', (b, name) => {
    const url = plain(at(b, 'properties', 'url'));
    return part('backend', name, url ? [{ label: 'Address', text: url }] : []);
  });
  return [...apis, ...backends];
}

function serviceBusParts(deep: Record<string, unknown>): SystemPart[] {
  return [
    ...listed(deep.queues, 'queue'),
    ...listed(deep.topics, 'topic', (t, name) =>
      part('topic', name, [], listed(t.subscriptions, 'subscription')),
    ),
  ];
}

/** The list keys of a type's deep read and the kind of part each holds, so a cut list ('<key>More') can be named. */
const LISTS: Record<string, Record<string, string>> = {
  'microsoft.sql/servers': {
    databases: 'database',
    firewallRules: 'firewall rule',
  },
  'microsoft.storage/storageaccounts': {
    containers: 'blob container',
    queues: 'queue',
  },
  'microsoft.servicebus/namespaces': { queues: 'queue', topics: 'topic' },
  'microsoft.apimanagement/service': { apis: 'API', backends: 'backend' },
};

function partsOf(
  type: string,
  p: unknown,
  deep: Record<string, unknown>,
): SystemPart[] {
  switch (type) {
    case 'microsoft.app/containerapps':
      return containerAppParts(p);
    case 'microsoft.sql/servers':
      return [
        ...listed(deep.databases, 'database'),
        ...listed(deep.firewallRules, 'firewall rule'),
      ];
    case 'microsoft.storage/storageaccounts':
      return [
        ...listed(deep.containers, 'blob container'),
        ...listed(deep.queues, 'queue'),
      ];
    case 'microsoft.servicebus/namespaces':
      return serviceBusParts(deep);
    case 'microsoft.apimanagement/service':
      return apimParts(deep);
    default:
      return [];
  }
}

function moreNotListed(type: string, deep: Record<string, unknown>): string[] {
  const kinds = new Set<string>();
  for (const [key, kind] of Object.entries(LISTS[type] ?? {}))
    if (deep[`${key}More`] === true) kinds.add(kind);
  if (type === 'microsoft.servicebus/namespaces')
    for (const t of objects(deep.topics))
      if (t.subscriptionsMore === true) kinds.add('subscription');
  return [...kinds].sort();
}

/** `May` facts: 'Role on name (resource)' or 'Role on name/sub/path (part of a resource)'; a resource group gives none. */
function mayLine(
  from: SystemResource,
  text: string,
  byName: Map<string, SystemResource[]>,
): SystemLine | null {
  const m = /^(.*) \((resource|part of a resource)\)$/.exec(text);
  if (!m) return null;
  const on = m[1].lastIndexOf(' on ');
  if (on < 0) return null;
  const role = m[1].slice(0, on);
  const target = m[1].slice(on + ' on '.length);
  const slash = target.indexOf('/');
  const name = slash < 0 ? target : target.slice(0, slash);
  const found = byName.get(name.toLowerCase());
  if (found?.length !== 1) return null;
  const sub = slash < 0 ? '' : target.slice(slash + 1);
  return {
    kind: 'may',
    from: from.key,
    to: found[0].key,
    text: sub ? `${role} on ${sub}` : role,
  };
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase() || undefined;
  } catch {
    return undefined;
  }
}

function byText(a: SystemLine, b: SystemLine): number {
  for (const k of ['kind', 'from', 'to', 'text'] as const)
    if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
  return 0;
}

/**
 * One environment from its overview and the resource files in its folder (`name` is the file name): null when the
 * overview is not one, files that are not resource files are left out. Lines are only drawn for what the files say.
 */
export function buildEnvironment(
  slug: string,
  overviewText: string,
  files: { name: string; text: string }[],
): SystemEnvironment | null {
  const overview = parseOverview(overviewText);
  if (!overview) return null;

  const resources: SystemResource[] = [];
  const props = new Map<string, Record<string, unknown>>();
  const deeps = new Map<string, Record<string, unknown>>();
  for (const f of [...files].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const parsed = parseResourceFile(f.text);
    if (!parsed) continue;
    const base = f.name.replace(/\.md$/, '');
    const type = parsed.res.type.toLowerCase();
    const p = at(parsed.props, 'properties');
    const deep = parsed.deep ?? {};
    const resource: SystemResource = {
      key: `${slug}/${base}`,
      file: `sources/azure/${slug}/${f.name}`,
      id: parsed.res.id,
      name: parsed.res.name,
      type,
      group: parsed.group,
      location: parsed.res.location,
      facts: parsed.lines,
      parts: partsOf(type, p, deep),
      moreNotListed: moreNotListed(type, deep),
    };
    resources.push(resource);
    props.set(resource.key, isObj(p) ? p : {});
    deeps.set(resource.key, deep);
  }

  const byName = new Map<string, SystemResource[]>();
  const byId = new Map<string, SystemResource[]>();
  for (const r of resources) {
    byName.set(r.name.toLowerCase(), [
      ...(byName.get(r.name.toLowerCase()) ?? []),
      r,
    ]);
    byId.set(r.id.toLowerCase(), [...(byId.get(r.id.toLowerCase()) ?? []), r]);
  }
  const byHost = new Map<string, SystemResource[]>();
  const hostOwner = (r: SystemResource, host: string | undefined) => {
    if (!host) return;
    const h = host.toLowerCase();
    byHost.set(h, [...(byHost.get(h) ?? []), r]);
  };

  const lines: SystemLine[] = [];
  for (const r of resources) {
    const p = props.get(r.key)!;
    for (const f of r.facts) {
      if (f.label !== 'May') continue;
      const line = mayLine(r, f.text, byName);
      if (line) lines.push(line);
    }
    let home: unknown;
    if (r.type === 'microsoft.app/containerapps') {
      home = str(p.managedEnvironmentId) ?? str(p.environmentId);
      hostOwner(r, str(at(p, 'configuration', 'ingress', 'fqdn')));
    } else if (r.type === 'microsoft.web/sites') {
      home = str(p.serverFarmId);
      hostOwner(r, str(p.defaultHostName));
    }
    // An id held by two files is ambiguous: no line.
    const held =
      typeof home === 'string' ? byId.get(home.toLowerCase()) : undefined;
    const target = held?.length === 1 ? held[0] : undefined;
    if (target)
      lines.push({
        kind: 'runs-in',
        from: r.key,
        to: target.key,
        text: 'runs in',
      });
  }
  for (const r of resources) {
    if (r.type !== 'microsoft.apimanagement/service') continue;
    for (const b of objects(deeps.get(r.key)!.backends)) {
      const name = str(b.name);
      const url = plain(at(b, 'properties', 'url'));
      const host = url === undefined ? undefined : hostOf(url);
      if (name === undefined || host === undefined) continue;
      // A host held by two resources is ambiguous: no line.
      const owners = byHost.get(host) ?? [];
      if (owners.length !== 1) continue;
      lines.push({
        kind: 'points-at',
        from: r.key,
        to: owners[0].key,
        text: `backend ${name} points at`,
      });
    }
  }

  const unique = [
    ...new Map(lines.map((l) => [JSON.stringify(l), l])).values(),
  ].sort(byText);

  return {
    slug,
    name: overview.name,
    readOn: overview.readOn,
    notRefreshed: overview.notRefreshed,
    subscription: overview.subscription,
    groups: [...new Set([...overview.groups, ...resources.map((r) => r.group)])]
      .filter((g) => g !== '')
      .sort(),
    resources,
    lines: unique,
    notReadable: overview.notReadable,
    failed: overview.failed,
  };
}
