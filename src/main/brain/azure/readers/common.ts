import { AzError, azGet, type AzResource, type AzRun } from '../az';
import { redact, stripVolatile } from '../clean';
import type { DeepRead } from './types';

/** Small helpers the deep readers share: safe walking of partial Azure objects, the extra calls, Easy Auth. */

export const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The value at a path, or undefined when any step is missing or not an object. */
export function at(v: unknown, ...path: string[]): unknown {
  let cur = v;
  for (const key of path) {
    if (!isObj(cur)) return undefined;
    cur = cur[key];
  }
  return cur;
}

/** A non-empty string, or undefined. */
export const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v !== '' ? v : undefined;

/** The objects in an array; anything else is no objects. */
export const objects = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter(isObj) : [];

/** The last segment of a resource id: its name. */
export const lastSegment = (id: string): string =>
  id.split('/').filter(Boolean).pop() ?? id;

/**
 * What a summary works from, cleaned so every value it can put in a line went through `redact`: the whole
 * `az resource show` answer, its `properties`, and the reader's extra (cleaned again, in case it came from elsewhere).
 */
export function cleaned(
  props: unknown,
  extra: Record<string, unknown>,
): {
  top: Record<string, unknown>;
  p: Record<string, unknown>;
  x: Record<string, unknown>;
} {
  const top = redact(props);
  const p = at(top, 'properties');
  const x = redact(extra);
  return {
    top: isObj(top) ? top : {},
    p: isObj(p) ? p : {},
    x: isObj(x) ? x : {},
  };
}

/** A list for a line: the parts joined, `none` when there are none, and a note when Azure had more pages. */
export function listText(parts: string[], more: boolean): string {
  if (more)
    return parts.length === 0
      ? 'more than one page, not listed'
      : [...parts, 'and more not listed'].join(', ');
  return parts.length === 0 ? 'none' : parts.join(', ');
}

/**
 * The extra `az rest --method get` calls of one read, under the resource id. A `forbidden` answer adds the call's
 * label to `notReadable` and gives undefined; any other error throws and fails the resource. `done()` cleans what was
 * read, so no caller can forget.
 */
export class ExtraCalls {
  private readonly notReadable: string[] = [];

  constructor(
    private readonly run: AzRun,
    private readonly res: AzResource,
    private readonly apiVersion: string,
    private readonly signal?: AbortSignal,
  ) {}

  /** Marks a label as not readable (once). */
  forbid(label: string): void {
    if (!this.notReadable.includes(label)) this.notReadable.push(label);
  }

  async get(label: string, subPath: string): Promise<unknown> {
    try {
      return await azGet(
        this.run,
        `${this.res.id}${subPath}`,
        this.apiVersion,
        this.signal,
      );
    } catch (e) {
      if (e instanceof AzError && e.problem === 'forbidden') {
        this.forbid(label);
        return undefined;
      }
      throw e;
    }
  }

  /**
   * A list call: its `value` items and whether Azure said there are more pages (`nextLink`). Only the first page is
   * read: `azGet` adds its own api-version, so a nextLink cannot be followed with it.
   */
  async list(
    label: string,
    subPath: string,
  ): Promise<{ items: unknown[]; more: boolean } | undefined> {
    const answer = await this.get(label, subPath);
    if (answer === undefined) return undefined;
    return {
      items: Array.isArray(at(answer, 'value'))
        ? (at(answer, 'value') as unknown[])
        : [],
      more: str(at(answer, 'nextLink')) !== undefined,
    };
  }

  done(extra: Record<string, unknown>): DeepRead {
    return {
      extra: redact(stripVolatile(extra)),
      notReadable: [...this.notReadable],
    };
  }
}

/** Puts a list read in `extra` as `<key>` and, when Azure had more pages, `<key>More: true`. */
export function putList(
  extra: Record<string, unknown>,
  key: string,
  list: { items: unknown[]; more: boolean } | undefined,
): void {
  if (list === undefined) return;
  extra[key] = list.items;
  if (list.more) extra[`${key}More`] = true;
}

/**
 * A list read with some keys taken out of each item's `properties`: counters and states Azure changes by itself
 * (message counts, leases, a paused database), so the file only changes when a fact changed.
 */
export function withoutProperties(
  list: { items: unknown[]; more: boolean } | undefined,
  keys: readonly string[],
): { items: unknown[]; more: boolean } | undefined {
  if (list === undefined) return undefined;
  return {
    more: list.more,
    items: list.items.map((item) => {
      if (!isObj(item) || !isObj(item.properties)) return item;
      const kept = { ...item.properties };
      for (const key of keys) delete kept[key];
      return { ...item, properties: kept };
    }),
  };
}

const PROVIDERS: Record<string, string> = {
  azureActiveDirectory: 'Entra ID',
  apple: 'Apple',
  azureStaticWebApps: 'Static Web Apps',
  facebook: 'Facebook',
  gitHub: 'GitHub',
  google: 'Google',
  legacyMicrosoftAccount: 'Microsoft account',
  twitter: 'X (Twitter)',
};

const UNAUTHENTICATED: Record<string, string> = {
  Return401: '401',
  Return403: '403',
  RedirectToLoginPage: 'sign-in page',
  AllowAnonymous: 'allowed',
};

/**
 * The `Sign-in` text of an Easy Auth config (Container Apps `authConfigs` entry, App Service `authsettingsV2`):
 * `off`, or `Easy Auth on, <providers>, unauthenticated requests → <401 | sign-in page | allowed>`. Undefined when
 * the config does not say whether it is on. App Service (`appService`) lets every request through when
 * `requireAuthentication` is false, whatever `unauthenticatedClientAction` says.
 */
export function signInText(
  config: unknown,
  appService = false,
): string | undefined {
  const props = at(config, 'properties');
  const enabled = at(props, 'platform', 'enabled');
  if (enabled === false) return 'off';
  if (enabled !== true) return undefined;
  const providers: string[] = [];
  const given = at(props, 'identityProviders');
  if (isObj(given))
    for (const [key, value] of Object.entries(given)) {
      if (key === 'customOpenIdConnectProviders') {
        if (isObj(value))
          for (const [name, custom] of Object.entries(value))
            if (at(custom, 'enabled') !== false)
              providers.push(`OpenID Connect (${name})`);
      } else if (isObj(value) && value.enabled !== false)
        providers.push(PROVIDERS[key] ?? key);
    }
  const open =
    appService &&
    at(props, 'globalValidation', 'requireAuthentication') === false;
  const action = open
    ? 'AllowAnonymous'
    : str(at(props, 'globalValidation', 'unauthenticatedClientAction'));
  return [
    'Easy Auth on',
    ...(providers.length > 0 ? [providers.join(' and ')] : []),
    ...(action
      ? [`unauthenticated requests → ${UNAUTHENTICATED[action] ?? action}`]
      : []),
  ].join(', ');
}
