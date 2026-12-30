import { isRecord } from '../../../../shared/guards';
import { parseResourceFile } from '../render';
import { at, lastSegment, objects, str } from '../readers/common';
import type { SystemKind } from './model';

/** A resource of the environment as its file says it, for finding which one a call went to. */
export type KnownResource = {
  /** Its file in the environment's folder. */
  file: string;
  name: string;
  /** Lower case. */
  type: string;
  /** The names of computers it answers on, lower case. */
  hosts: string[];
  images: string[];
};

/** Fields that hold where a resource answers. Settings are none of them: those hold the addresses of others. */
const HOST_FIELDS: ReadonlySet<string> = new Set([
  'fqdn',
  'fullyqualifieddomainname',
  'defaulthostname',
  'defaultdomain',
  'hostname',
  'hostnames',
  'enabledhostnames',
  'gatewayurl',
  'gatewayregionalurl',
  'vaulturi',
  'documentendpoint',
  'servicebusendpoint',
  'endpoint',
]);

export const hostOf = (v: string): string | null => {
  const host = v
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .split(/[/:?#,|]/)[0];
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) && !/^[\d.]+$/.test(host)
    ? host
    : null;
};

/** Where a resource answers, from its properties. The page for managing a web app (`.scm.`) is none. */
export function hostsOf(props: unknown): string[] {
  const out = new Set<string>();
  const add = (v: unknown) => {
    const host = typeof v === 'string' ? hostOf(v) : null;
    if (host && !host.includes('.scm.')) out.add(host);
  };
  const walk = (v: unknown, depth: number) => {
    if (depth > 6) return;
    if (Array.isArray(v)) v.forEach((x) => walk(x, depth + 1));
    if (!isRecord(v)) return;
    for (const [k, x] of Object.entries(v)) {
      const key = k.toLowerCase();
      if (HOST_FIELDS.has(key)) {
        if (Array.isArray(x)) x.forEach(add);
        else add(x);
      } else if (key === 'primaryendpoints' && isRecord(x))
        Object.values(x).forEach(add);
      else if (key === 'customdomains') objects(x).forEach((c) => add(c.name));
      else walk(x, depth + 1);
    }
  };
  walk(props, 0);
  return [...out];
}

/** The resources of an environment from its files (file name → text), as they are after the read. */
export function resourcesOf(
  files: ReadonlyMap<string, string>,
): KnownResource[] {
  const out: KnownResource[] = [];
  for (const [file, text] of files) {
    const parsed = parseResourceFile(text);
    if (!parsed) continue;
    const p = at(parsed.props, 'properties');
    const linux = str(at(p, 'siteConfig', 'linuxFxVersion'));
    out.push({
      file,
      // A database's name stands behind its server's: `sql-shop/orders`.
      name: parsed.res.name || lastSegment(parsed.res.id),
      type: parsed.res.type.toLowerCase(),
      hosts: hostsOf(p),
      images: [
        ...objects(at(p, 'template', 'containers')).flatMap(
          (c) => str(c.image) ?? [],
        ),
        ...(linux?.toLowerCase().startsWith('docker|')
          ? [linux.slice('docker|'.length)]
          : []),
      ],
    });
  }
  return out;
}

/** Whether code of a team runs in it: a call to it is a call to a service, not the use of a system. */
export const runsCode = (type: string): boolean =>
  /^microsoft\.(?:app\/(?:containerapps|jobs)|web\/sites|containerinstance\/containergroups|appplatform\/spring)/.test(
    type,
  );

const BY_TYPE: [RegExp, SystemKind][] = [
  [/^microsoft\.(?:sql|documentdb|dbfor\w+|azurecosmosdb|kusto)\//, 'database'],
  [/^microsoft\.cache\//, 'cache'],
  [/^microsoft\.(?:servicebus|eventhub|eventgrid|relay|signalr\w*)\//, 'queue'],
  [/^microsoft\.storage\//, 'storage'],
  [/^microsoft\.keyvault\//, 'key vault'],
  [/^microsoft\.search\//, 'search'],
  [/^microsoft\.cognitiveservices\//, 'AI model'],
];
const BY_HOST: [RegExp, SystemKind][] = [
  [/\.database\.windows\.net$|\.documents\.azure\.com$/, 'database'],
  [/\.(?:postgres|mysql|mariadb)\.database\.azure\.com$/, 'database'],
  [/\.redis\.(?:cache\.windows\.net|azure\.net)$/, 'cache'],
  [/\.servicebus\.windows\.net$|\.eventgrid\.azure\.net$/, 'queue'],
  [/\.(?:blob|file|table|queue|dfs)\.core\.windows\.net$/, 'storage'],
  [/\.vault\.azure\.net$/, 'key vault'],
  [/\.search\.windows\.net$/, 'search'],
  [
    /\.(?:openai|cognitiveservices|services\.ai)\.azure\.com$|^api\.(?:openai|anthropic)\.com$/,
    'AI model',
  ],
];

/** What kind of system it is: by its resource, else by its address or how it was called. */
export function systemKind(
  resource: KnownResource | null,
  host: string,
  what: string,
): SystemKind {
  if (resource) {
    if (runsCode(resource.type)) return 'app without a log';
    return (
      BY_TYPE.find(([re]) => re.test(resource.type))?.[1] ?? 'Azure resource'
    );
  }
  const known = BY_HOST.find(([re]) => re.test(host))?.[1];
  if (known) return known;
  return /\bsql\b|mongo|postgres|mysql|cosmos/i.test(what)
    ? 'database'
    : 'outside system';
}

/** The types that get a page beside those that run code: what a team would name when it tells how the system works. */
const SYSTEM_TYPES =
  /^microsoft\.(?:sql\/(?:servers|managedinstances)(?:\/databases)?|documentdb\/(?:databaseaccounts|mongoclusters)|dbfor\w+\/(?:flexible)?servers|cache\/redis(?:enterprise)?|servicebus\/namespaces|eventhub\/namespaces|eventgrid\/(?:topics|domains|namespaces)|storage\/storageaccounts|keyvault\/vaults|search\/searchservices|cognitiveservices\/accounts)$/;
const APP_TYPES =
  /^microsoft\.(?:app\/(?:containerapps|jobs)|web\/sites|containerinstance\/containergroups|appplatform\/spring)$/;

export const isApp = (r: KnownResource): boolean => APP_TYPES.test(r.type);

/** The systems that get a page. A server whose databases are listed is only where those are; `master` is Azure's own. */
export function systemsOf(all: readonly KnownResource[]): KnownResource[] {
  const lower = (r: KnownResource) => r.name.toLowerCase();
  return all.filter(
    (r) =>
      SYSTEM_TYPES.test(r.type) &&
      !(r.type.endsWith('/databases')
        ? lower(r).split('/').at(-1) === 'master'
        : all.some(
            (x) =>
              x.type === `${r.type}/databases` &&
              lower(x).startsWith(`${lower(r)}/`) &&
              !lower(x).endsWith('/master'),
          )),
  );
}
