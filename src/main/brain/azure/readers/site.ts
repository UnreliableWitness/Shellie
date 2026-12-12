import {
  ExtraCalls,
  at,
  cleaned,
  isObj,
  objects,
  signInText,
  str,
} from './common';
import type { DeepReader, SummaryLine } from './types';

/** Newest non-preview Microsoft.Web version (`az provider show -n Microsoft.Web`, 2026-12-12). */
export const WEB_API = '2026-08-01';

/**
 * App Service and Functions (`microsoft.web/sites`): Easy Auth from `config/authsettingsV2` (the GET leaves secrets
 * out), runtime from `config/web`. Application settings are only listed by a POST (`config/appsettings/list`), which
 * Shellie never makes; the names are shown only when `config/web` carries them, otherwise `settings` is not readable.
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
    if (!Array.isArray(at(web, 'properties', 'appSettings')))
      calls.forbid('settings');
    return calls.done(extra);
  },

  summary(_res, props, extra) {
    const { p, x } = cleaned(props, extra);
    const lines: SummaryLine[] = [];
    const add = (label: string, text: string | undefined) => {
      if (text !== undefined && text !== '') lines.push({ label, text });
    };

    if (x.authSettings !== undefined)
      add('Sign-in', signInText(x.authSettings));

    const web = at(x.webConfig, 'properties');
    if (isObj(web)) {
      const linux = str(web.linuxFxVersion);
      const windows = str(web.windowsFxVersion);
      const framework = str(web.netFrameworkVersion);
      const stack = linux
        ? `${linux} (Linux)`
        : windows
          ? `${windows} (Windows container)`
          : framework
            ? `.NET ${framework} (Windows)`
            : undefined;
      add(
        'Runtime',
        [stack, web.alwaysOn === true ? 'always on' : undefined]
          .filter((t) => t !== undefined)
          .join(', '),
      );
      if (Array.isArray(web.appSettings)) {
        const names = objects(web.appSettings)
          .map((s) => str(s.name))
          .filter((n): n is string => n !== undefined);
        add('Settings', names.length > 0 ? names.join(', ') : 'none');
      }
    }

    const https =
      typeof p.httpsOnly === 'boolean'
        ? p.httpsOnly
          ? 'HTTPS only'
          : 'HTTP allowed'
        : undefined;
    const tls = isObj(web) ? str(web.minTlsVersion) : undefined;
    add(
      'HTTPS',
      [https, tls ? `minimum TLS ${tls}` : undefined]
        .filter((t) => t !== undefined)
        .join(', '),
    );

    return lines;
  },
};
