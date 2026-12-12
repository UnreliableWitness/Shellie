import { at, cleaned, lastSegment, objects, str } from './common';
import type { DeepReader, SummaryLine } from './types';

/** Key Vault: the access model and the network rules, from the vault's own properties. Nothing inside is read. */
export const keyVaultReader: DeepReader = {
  type: 'microsoft.keyvault/vaults',

  async read() {
    return { extra: {}, notReadable: [] };
  },

  summary(_res, props) {
    const { p } = cleaned(props, {});
    const lines: SummaryLine[] = [];

    if (p.enableRbacAuthorization === true)
      lines.push({ label: 'Access model', text: 'Azure RBAC' });
    else if (
      p.enableRbacAuthorization === false ||
      Array.isArray(p.accessPolicies)
    )
      lines.push({
        label: 'Access model',
        text: `access policies (${objects(p.accessPolicies).length})`,
      });

    const acls = at(p, 'networkAcls');
    const ips = objects(at(acls, 'ipRules'))
      .map((r) => str(r.value))
      .filter((t): t is string => t !== undefined);
    const networks = objects(at(acls, 'virtualNetworkRules'))
      .map((r) => str(r.id))
      .filter((t): t is string => t !== undefined)
      .map(lastSegment);
    const parts = [
      str(p.publicNetworkAccess) &&
        `public network access ${str(p.publicNetworkAccess)}`,
      str(at(acls, 'defaultAction')) &&
        `default action ${str(at(acls, 'defaultAction'))}`,
      str(at(acls, 'bypass')) && `bypass ${str(at(acls, 'bypass'))}`,
      ips.length > 0 ? `IP rules ${ips.join(' and ')}` : undefined,
      networks.length > 0
        ? `virtual network rules ${networks.join(' and ')}`
        : undefined,
    ].filter((t): t is string => typeof t === 'string');
    if (parts.length > 0)
      lines.push({ label: 'Network', text: parts.join(', ') });

    return lines;
  },
};
