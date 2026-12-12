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
  /secret|password|passwd|pwd|connectionstring|accesskey|accountkey|sastoken|token|apikey|primarykey|secondarykey|instrumentationkey|privatekey|masterkey|authkey|sharedkey|credential/i;

/** A setting's name (`DB_PASSWORD`, `client-secret`) is secret-named once its separators are gone. */
const secretName = (name: string) =>
  SECRET_KEY.test(name.replace(/[\s_.-]+/g, ''));

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Deep copy without the volatile keys, keys sorted so the output order is stable. Inside `tags` nothing is dropped:
 * a person's tag named `createdAt` is a fact.
 */
export function stripVolatile<T>(value: T, inTags = false): T {
  if (Array.isArray(value))
    return value.map((v) => stripVolatile(v, inTags)) as T;
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    if (!inTags && VOLATILE_LOWER.has(key.toLowerCase())) continue;
    out[key] = stripVolatile(
      value[key],
      inTags || (key.toLowerCase() === 'tags' && isObject(value[key])),
    );
  }
  return out as T;
}

// `key=value` markers, in a `;` separated string or a URL query (`?code=...`, `;AccountKey=...`).
const KEY_VALUE_SECRET =
  /(?<![A-Za-z])(?:AccountKey|SharedAccessKey|SharedAccessSignature|Password|passwd|pwd|sig|code|key|token|secret)\s*=/i;
// Any scheme, a user and a non-empty password: `mongodb://acct:KEY@host`, `rediss://:p4ss@host`.
const URL_PASSWORD = /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:[^\s/@]+@/i;
// An image digest is a fact, not a key: taken out before the runs are looked for.
const IMAGE_DIGEST = /sha256:[0-9a-f]{64}/gi;
// A run of 40+ base64 characters needs a digit, `+`, `/` or `=` as well: a long word is a name, not a key. Only a
// whole token counts, so a resource id path or a GUID (they hold `-` or `.`) stays.
const BASE64_RUN = /^(?=.*[\d+/=])[A-Za-z0-9+/]{40,}={0,2}$/;
const HEX_RUN = /^[0-9a-f]{40,}$/i;

/** Whether a string looks like a credential: a scan hit, a `key=value` or URL password, or a long base64 or hex run. */
export function isSecretValue(value: string): boolean {
  if (findSecrets(value).length > 0) return true;
  if (KEY_VALUE_SECRET.test(value) || URL_PASSWORD.test(value)) return true;
  return value
    .replace(IMAGE_DIGEST, '')
    .split(/[\s;,"'?&=@:]+/)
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
/** A reference key: the listed ones, and any key ending in `secretRef` or `secretName` (`passwordSecretRef`). */
const isReference = (key: string) => {
  const k = key.toLowerCase();
  return (
    REFERENCE_LOWER.has(k) ||
    k.endsWith('secretref') ||
    k.endsWith('secretname')
  );
};
const isKeptInSecret = (key: string) =>
  key.toLowerCase() === 'name' ||
  key.toLowerCase() === 'identity' ||
  isReference(key);

/**
 * Deep copy where a secret string is `SECRET_NOTE`, and so is a string or number under a secret-named key. An object
 * or array under such a key is walked, not replaced, but fails closed: at any depth below it every string and number
 * is redacted except one under `name`, `identity` or a reference key, so names and references survive and the rest
 * does not. A name/value pair (`env[]`, `appSettings[]`) is a secret scope for its value when the name is secret-named.
 */
export function redact<T>(value: T): T {
  return walk(value, false) as T;
}

function walk(value: unknown, underSecret: boolean, key?: string): unknown {
  if (typeof value === 'string') {
    if (value === '') return value;
    const kept = key !== undefined && isKeptInSecret(key);
    return (underSecret && !kept) || isSecretValue(value) ? SECRET_NOTE : value;
  }
  if (typeof value === 'number')
    return underSecret && !(key !== undefined && isKeptInSecret(key))
      ? SECRET_NOTE
      : value;
  if (Array.isArray(value)) return value.map((v) => walk(v, underSecret));
  if (!isObject(value)) return value;
  const pairKey = Object.keys(value).find((k) => k.toLowerCase() === 'name');
  const pairSecret =
    pairKey !== undefined &&
    typeof value[pairKey] === 'string' &&
    secretName(value[pairKey]) &&
    Object.keys(value).some((k) => k.toLowerCase() === 'value');
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const scope =
      underSecret ||
      (!isReference(k) && SECRET_KEY.test(k)) ||
      (pairSecret === true && k.toLowerCase() === 'value');
    out[k] = walk(v, scope, k);
  }
  return out;
}
