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

/** Keys that hold a reference to a secret (its name or where it lives), not the secret: kept, whatever they are named. */
export const REFERENCE_KEYS: ReadonlySet<string> = new Set([
  'secretRef',
  'secretName',
  'keyVaultUrl',
  'keyVaultSecretId',
  'secretStoreComponent',
]);
const REFERENCE_LOWER = new Set(
  [...REFERENCE_KEYS].map((k) => k.toLowerCase()),
);

/**
 * Deep copy where a secret string is `SECRET_NOTE`, and so is a string under a secret-named key. An object or array
 * under such a key is walked, not replaced, but fails closed: at any depth below it every string is redacted except
 * one under `name`, `identity` or a reference key, so names and references survive and the rest does not.
 */
export function redact<T>(value: T): T {
  return walk(value, false) as T;
}

function walk(value: unknown, underSecret: boolean, key?: string): unknown {
  if (typeof value === 'string') {
    if (value === '') return value;
    const kept =
      key !== undefined &&
      (key === 'name' ||
        key === 'identity' ||
        REFERENCE_LOWER.has(key.toLowerCase()));
    return (underSecret && !kept) || isSecretValue(value) ? SECRET_NOTE : value;
  }
  if (Array.isArray(value)) return value.map((v) => walk(v, underSecret));
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const reference = REFERENCE_LOWER.has(k.toLowerCase());
    out[k] = walk(v, underSecret || (!reference && SECRET_KEY.test(k)), k);
  }
  return out;
}
