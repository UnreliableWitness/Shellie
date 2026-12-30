import { isRecord } from '../../../../shared/guards';
import { ExtraCalls, at, cleaned, signInText, str } from './common';
import type { DeepReader, SummaryLine } from './types';

/** Newest non-preview Microsoft.Web version (`az provider show -n Microsoft.Web`, 2026-12-12). */
const WEB_API = '2026-08-01';

/** Site config fields that name a language stack, and how a line names them. */
const LANGUAGE_FIELDS: [string, string][] = [
  ['nodeVersion', 'Node'],
  ['phpVersion', 'PHP'],
  ['pythonVersion', 'Python'],
  ['javaVersion', 'Java'],
  ['powerShellVersion', 'PowerShell'],
];

/** The text written for setting names: Shellie only GETs, and Azure lists settings by a POST, with their values. */
export const SETTINGS_NOT_READ =
  'not read (Azure lists them only together with their values)';

/**
 * App Service and Functions (`microsoft.web/sites`): Easy Auth from `config/authsettingsV2` (the GET leaves secrets
 * out), runtime from `config/web`. Application settings are listed only by a POST (`config/appsettings/list`), which
 * Shellie never makes, so the `Settings` line always says they were not read.
 */
export const siteReader: DeepReader = {
  type: 'microsoft.web/sites',

  async read(run, res, _props, signal) {
    const calls = new ExtraCalls(run, res, WEB_API, signal);
    const extra: Record<string, unknown> = {};
    const auth = await calls.get('sign-in', '/config/authsettingsV2');
    if (auth !== undefined) extra.authSettings = auth;
    const web = await calls.get('runtime', '/config/web');
    if (web !== undefined) extra.webConfig = web;
    return calls.done(extra);
  },

  summary(_res, props, extra) {
    const { top, p, x } = cleaned(props, extra);
    const lines: SummaryLine[] = [];
    const add = (label: string, text: string | undefined) => {
      if (text !== undefined && text !== '') lines.push({ label, text });
    };

    if (x.authSettings !== undefined)
      add('Sign-in', signInText(x.authSettings, true));

    const web = at(x.webConfig, 'properties');
    if (isRecord(web)) {
      const kind = str(top.kind)?.toLowerCase();
      const os =
        typeof p.reserved === 'boolean'
          ? p.reserved
            ? 'Linux'
            : 'Windows'
          : kind === undefined
            ? undefined
            : kind.includes('linux')
              ? 'Linux'
              : 'Windows';
      // Only fields that name a stack: `netFrameworkVersion` is filled on every Windows site, so it says nothing.
      const flexName = str(at(p, 'functionAppConfig', 'runtime', 'name'));
      const flexVersion = str(at(p, 'functionAppConfig', 'runtime', 'version'));
      const stacks = [
        str(web.linuxFxVersion),
        str(web.windowsFxVersion),
        ...LANGUAGE_FIELDS.map(([field, name]) => {
          const version = str(web[field]);
          return version && `${name} ${version}`;
        }),
        flexName && [flexName, flexVersion].filter(Boolean).join(' '),
      ].filter((t): t is string => typeof t === 'string' && t !== '');
      const stack = stacks.length > 0 ? stacks.join(' and ') : undefined;
      add(
        'Runtime',
        [
          stack && os ? `${stack} (${os})` : (stack ?? os),
          web.alwaysOn === true ? 'always on' : undefined,
        ]
          .filter((t) => t !== undefined)
          .join(', '),
      );
    }

    add('Settings', SETTINGS_NOT_READ);

    const https =
      typeof p.httpsOnly === 'boolean'
        ? p.httpsOnly
          ? 'HTTPS only'
          : 'HTTP allowed'
        : undefined;
    const tls = isRecord(web) ? str(web.minTlsVersion) : undefined;
    add(
      'HTTPS',
      [https, tls ? `minimum TLS ${tls}` : undefined]
        .filter((t) => t !== undefined)
        .join(', '),
    );

    return lines;
  },
};
