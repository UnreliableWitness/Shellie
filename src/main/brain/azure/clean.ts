import { findSecrets } from '../../secrets/findSecrets';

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

/** A key that holds a secret whatever its value looks like, anywhere in its name. */
const SECRET_KEY =
  /secret|password|passwd|pwd|connectionstring|accesskey|accountkey|sastoken|token|apikey|primarykey|secondarykey|privatekey|masterkey|authkey|sharedkey|credential/i;

/** A name that ends like a key, a password or a signature (`OPENAI_KEY`, `x-functions-key`, `REDIS_PASS`). */
const SECRET_END = /(?:keys?|pass|sig|signature)$/;

/** Names that end like a secret but are not one (separators gone, lowercase). */
export const SECRET_NAME_EXCEPTIONS: ReadonlySet<string> = new Set([
  'partitionkey',
  'publickey',
  'sshpublickey',
  'publickeys',
  'sshpublickeys',
  'rowkey',
  'sortkey',
  'uniquekeys',
  // Key Vault's and Storage's network rules: which Azure services get through, `AzureServices`.
  'bypass',
]);

/**
 * Whether a key or a setting's name (`DB_PASSWORD`, `client-secret`, `Ocp-Apim-Subscription-Key`) is secret-named,
 * once its separators are gone: one of the secret words anywhere in it, an ending like a key, a password or a
 * signature, or `Authorization`.
 */
const secretName = (name: string) => {
  const n = name.replace(/[\s_.-]+/g, '').toLowerCase();
  if (SECRET_NAME_EXCEPTIONS.has(n)) return false;
  return SECRET_KEY.test(n) || SECRET_END.test(n) || n === 'authorization';
};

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
// A run of 40+ base64 characters needs a digit, `+`, `/` or `=` as well: a long word is a name, not a key. A run of
// 32+ hex characters is a key (a bare 32-hex id goes too: fail closed). Only a whole token counts, so a resource id
// path or a GUID (they hold `-` or `.`) stays.
const BASE64_RUN = /^(?=.*[\d+/=])[A-Za-z0-9+/]{40,}={0,2}$/;
const HEX_RUN = /^[0-9a-f]{32,}$/i;

/** Whether a string looks like a credential: a scan hit, a `key=value` or URL password, a long base64 or hex run. */
export function isSecretValue(value: string): boolean {
  if (findSecrets(value).length > 0) return true;
  if (KEY_VALUE_SECRET.test(value) || URL_PASSWORD.test(value)) return true;
  const text = value.replace(IMAGE_DIGEST, '');
  // Hex runs are looked for in path segments too (`/IncomingWebhook/<32 hex>/`); base64 may hold `/` itself.
  return (
    text.split(/[\s;,"'?&=@:]+/).some((token) => BASE64_RUN.test(token)) ||
    text.split(/[\s;,"'?&=@:/.]+/).some((token) => HEX_RUN.test(token))
  );
}

/** Keys that hold a reference to a secret (its name or where it lives), not the secret: kept, whatever they are named. */
const REFERENCE_KEYS: ReadonlySet<string> = new Set([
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

/** Inside a `customerManagedKey` object: kept, like `keyVaultUrl` elsewhere. */
const CMK_REFERENCES = new Set(['keyvaulturi', 'keyname']);

/** The name of a name/value pair (`env[]`, `appSettings[]`, `{key, value}`): its key, when the object is one. */
function pairNameKey(value: Record<string, unknown>): string | undefined {
  const keys = Object.keys(value);
  if (!keys.some((k) => k.toLowerCase() === 'value')) return undefined;
  return (
    keys.find(
      (k) => k.toLowerCase() === 'name' && typeof value[k] === 'string',
    ) ??
    keys.find((k) => k.toLowerCase() === 'key' && typeof value[k] === 'string')
  );
}

/**
 * Deep copy where a secret string is `SECRET_NOTE`, and so is a string or number under a secret-named key. An object
 * or array under such a key is walked, not replaced, but fails closed: at any depth below it every string and number
 * is redacted except one under `name`, `identity` or a reference key, so names and references survive and the rest
 * does not. A name/value pair (`env[]`, `appSettings[]`, `{key, value}`) is a secret scope for its value when the name
 * is secret-named.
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
  const pairKey = pairNameKey(value);
  const pairSecret =
    pairKey !== undefined && secretName(value[pairKey] as string);
  // A customer-managed key is where the key lives, not the key: its vault and key name are references.
  const cmk = key?.toLowerCase() === 'customermanagedkey';
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    // A pair's name is a name, kept like `name` (`{key: 'ApiPassword', value}` hides the value only).
    if (k === pairKey) {
      out[k] = walk(v, false, 'name');
      continue;
    }
    if (cmk && CMK_REFERENCES.has(k.toLowerCase())) {
      out[k] = walk(v, false, k);
      continue;
    }
    const scope =
      underSecret ||
      (!isReference(k) && secretName(k)) ||
      (pairSecret && k.toLowerCase() === 'value');
    out[k] = walk(v, scope, k);
  }
  return out;
}
