import { isRecord } from '../../../../shared/guards';
import {
  ExtraCalls,
  at,
  cleaned,
  lastSegment,
  objects,
  signInText,
  str,
} from './common';
import type { DeepReader, SummaryLine } from './types';

/** Newest non-preview Microsoft.App version (`az provider show -n Microsoft.App`, 2026-12-12). */
const CONTAINER_APPS_API = '2026-07-01';

/** The kinds of scale rule Container Apps knows; a `custom` rule is shown by its own type (`azure-servicebus`). */
const SCALE_KINDS = ['http', 'tcp', 'azureQueue', 'custom'];

/** Container Apps: Easy Auth lives in `authConfigs`; the rest is in the resource's own properties. */
export const containerAppReader: DeepReader = {
  type: 'microsoft.app/containerapps',

  async read(run, res, _props, signal) {
    const calls = new ExtraCalls(run, res, CONTAINER_APPS_API, signal);
    const extra: Record<string, unknown> = {};
    const auth = await calls.list('sign-in', '/authConfigs');
    if (auth !== undefined) extra.authConfigs = auth.items;
    return calls.done(extra);
  },

  summary(_res, props, extra) {
    const { p, x } = cleaned(props, extra);
    const lines: SummaryLine[] = [];
    const add = (label: string, text: string | undefined) => {
      if (text !== undefined) lines.push({ label, text });
    };

    if (Array.isArray(x.authConfigs)) {
      const configs = objects(x.authConfigs);
      add(
        'Sign-in',
        x.authConfigs.length === 0
          ? 'off'
          : signInText(configs.find((c) => c.name === 'current') ?? configs[0]),
      );
    }

    const configuration = at(p, 'configuration');
    if (isRecord(configuration) && 'ingress' in configuration) {
      const ingress = configuration.ingress;
      if (ingress === null) add('Ingress', 'none');
      else if (isRecord(ingress)) {
        const parts: string[] = [];
        if (typeof ingress.external === 'boolean')
          parts.push(ingress.external ? 'external' : 'internal');
        if (typeof ingress.targetPort === 'number')
          parts.push(`port ${ingress.targetPort}`);
        if (typeof ingress.allowInsecure === 'boolean')
          parts.push(ingress.allowInsecure ? 'HTTP allowed' : 'HTTPS only');
        if (parts.length > 0) add('Ingress', parts.join(', '));
      }
    }

    const containers = objects(at(p, 'template', 'containers'));
    const shown = containers
      .map((c) => {
        const name = str(c.name);
        const image = str(c.image);
        return name && image ? `${name} (${image})` : (name ?? image);
      })
      .filter((t): t is string => t !== undefined);
    if (shown.length > 0) add('Containers', shown.join(', '));

    if (containers.length > 0) {
      const names: string[] = [];
      for (const c of containers)
        for (const e of objects(c.env)) {
          const name = str(e.name);
          if (name === undefined) continue;
          const text = str(e.secretRef) ? `${name} (secret)` : name;
          if (!names.includes(text)) names.push(text);
        }
      add('Settings', names.length > 0 ? names.join(', ') : 'none');
    }

    const scale = at(p, 'template', 'scale');
    if (isRecord(scale)) {
      const parts: string[] = [];
      if (typeof scale.maxReplicas === 'number')
        parts.push(
          typeof scale.minReplicas === 'number'
            ? `${scale.minReplicas} to ${scale.maxReplicas} replicas`
            : `up to ${scale.maxReplicas} replicas`,
        );
      const rules = objects(scale.rules)
        .map((r) => {
          const kind = SCALE_KINDS.find((k) => isRecord(r[k]));
          const shownKind =
            kind === 'custom' ? (str(at(r, 'custom', 'type')) ?? kind) : kind;
          const name = str(r.name);
          if (name === undefined) return undefined;
          return shownKind ? `${name} (${shownKind})` : name;
        })
        .filter((t): t is string => t !== undefined);
      if (rules.length > 0) parts.push(`rules: ${rules.join(', ')}`);
      if (parts.length > 0) add('Scale', parts.join('; '));
    }

    const environment = str(p.managedEnvironmentId) ?? str(p.environmentId);
    if (environment !== undefined) add('Environment', lastSegment(environment));

    return lines;
  },
};
