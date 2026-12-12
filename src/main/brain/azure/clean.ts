import { findSecrets } from '../secrets';

/**
 * Cleaning what was read from Azure before it is written into the brain, a git folder shared with colleagues:
 * volatile fields out (so a file only changes when a fact changed), secrets by name only.
 */

export const SECRET_NOTE = '(secret, name only)';

/** Keys dropped anywhere in the tree: they change without anyone changing anything. */
export const VOLATILE_KEYS: ReadonlySet<string> = new Set([
  'etag',
  'provisioningState',
  'systemData',
  'createdTime',
  'changedTime',
  'lastModifiedTime',
  'lastModifiedTimeUtc',
  'latestRevisionName',
  'latestReadyRevisionName',
  'latestRevisionFqdn',
  'runningStatus',
  'eventStreamEndpoint',
  'outboundIpAddresses',
  'possibleOutboundIpAddresses',
  'lastModifiedAt',
  'createdAt',
]);

// Azure is not consistent about casing (`ETag`, `createdAt`), so keys are compared lowercased.
const VOLATILE_LOWER = new Set([...VOLATILE_KEYS].map((k) => k.toLowerCase()));

/** A key that holds a secret whatever its value looks like. */
const SECRET_KEY =
  /secret|password|connectionstring|accesskey|sastoken|primarykey|secondarykey/i;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Deep copy without the volatile keys, keys sorted so the output order is stable. */
export function stripVolatile<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripVolatile) as T;
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    if (VOLATILE_LOWER.has(key.toLowerCase())) continue;
    out[key] = stripVolatile(value[key]);
  }
  return out as T;
}

const KEY_VALUE_SECRET =
  /(?<![A-Za-z])(?:AccountKey|SharedAccessKey|Password|pwd|sig)\s*=/i;
// A run of 40+ base64 characters needs a digit, `+`, `/` or `=` as well: a long word is a name, not a key. Only a
// whole token counts, so a URL, a resource id path, a GUID or `image@sha256:...` (they hold `:`, `.`, `-`, `@`) stay.
const BASE64_RUN = /^(?=.*[\d+/=])[A-Za-z0-9+/]{40,}={0,2}$/;
const HEX_RUN = /^[0-9a-f]{40,}$/i;

/** Whether a string looks like a credential: a scan hit, a `key=value;` secret, or a long base64 or hex run. */
export function isSecretValue(value: string): boolean {
  if (findSecrets(value).length > 0) return true;
  if (KEY_VALUE_SECRET.test(value)) return true;
  return value
    .split(/[\s;,"']+/)
    .some((token) => BASE64_RUN.test(token) || HEX_RUN.test(token));
}

/** Container Apps `secrets[]`: the name stays, the value goes. */
function redactSecretList(list: unknown[]): unknown[] {
  return list.map((item) => {
    if (!isObject(item)) return redact(item);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(item))
      out[k] = k === 'value' ? SECRET_NOTE : redact(v);
    return out;
  });
}

/** Deep copy where a secret string, and everything under a secret-named key, is `SECRET_NOTE`. */
export function redact<T>(value: T): T {
  if (typeof value === 'string')
    return (isSecretValue(value) ? SECRET_NOTE : value) as T;
  if (Array.isArray(value)) return value.map(redact) as T;
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) {
    if (key === 'secrets' && Array.isArray(v)) out[key] = redactSecretList(v);
    else if (SECRET_KEY.test(key))
      // Nothing is a fact worth keeping here, but `null`, `true` and an empty string hold no secret.
      out[key] =
        v === null || typeof v === 'boolean' || v === '' ? v : SECRET_NOTE;
    else out[key] = redact(v);
  }
  return out as T;
}
