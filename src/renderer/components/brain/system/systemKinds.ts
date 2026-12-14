/** What a card on the System map looks like for a resource type or a part kind: its name, drawing and colour family. */

export type Family =
  | 'compute'
  | 'data'
  | 'messaging'
  | 'security'
  | 'api'
  | 'monitoring'
  | 'neutral';

/** The order cards are placed in. */
export const FAMILY_ORDER: Family[] = [
  'compute',
  'api',
  'data',
  'messaging',
  'security',
  'monitoring',
  'neutral',
];

type Kind = { label: string; many: string; icon: string; family: Family };

const K = (
  label: string,
  family: Family,
  icon: string,
  many = `${label}s`,
): Kind => ({ label, many, icon, family });

/** The drawings of the approved mock (`design/mockups/brain-system-map/Flat.dc.html`), on a 24 × 24 grid. */
const ICON = {
  group: 'M3 7l9-4 9 4-9 4z M3 12l9 4 9-4 M3 17l9 4 9-4',
  containerApp: 'M3 7h18v10H3z M8 7v10 M12 7v10 M16 7v10',
  container:
    'M12 3l8 4.5v9L12 21l-8-4.5v-9z M12 12l8-4.5 M12 12v9 M12 12L4 7.5',
  environment: 'M3 18h18 M5 18v-5h5v5 M14 18V8h5v10',
  sqlServer:
    'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6 M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  database:
    'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6',
  storage:
    'M3 5h18v4H3z M3 10h18v4H3z M3 15h18v4H3z M6 7h.01 M6 12h.01 M6 17h.01',
  blobContainer: 'M5 6h14l-2 14H7z M5 6c0-1.1 3.1-2 7-2s7 .9 7 2',
  serviceBus: 'M3 6h18v12H3z M3 7l9 6 9-6',
  queue: 'M3 9h4v6H3z M10 9h4v6h-4z M17 9h4v6h-4z',
  topic:
    'M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M12 9V4 M9.5 13.5L5 17 M14.5 13.5L19 17',
  subscription: 'M4 5h16l-6 7v6l-4 2v-8z',
  keyVault: 'M4 15a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M11 12l9-9 M17 6l3 3',
  apim: 'M4 20V10l8-6 8 6v10 M9 20v-6h6v6',
  api: 'M9 3v5 M15 3v5 M6 8h12v4a6 6 0 0 1-12 0z M12 18v3',
  backend: 'M4 4h16v6H4z M4 14h16v6H4z M8 7h.01 M8 17h.01',
  registry: 'M3 3h8v8H3z M13 3h8v8h-8z M3 13h8v8H3z M13 13h8v8h-8z',
  insights: 'M3 12h4l3-7 4 14 3-7h4',
  logs: 'M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h5',
  setting:
    'M4 8h16 M4 16h16 M7 8a2 2 0 1 0 4 0a2 2 0 1 0-4 0 M13 16a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  scaleRule: 'M5 20v-5 M12 20V9 M19 20V4',
  firewall: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  webApp: 'M3 5h18v14H3z M3 9h18',
  unknown: 'M4 4h16v16H4z',
};

/** Keyed by the ARM type (lowercased) or by the part kind as `src/main/brain/azure/map.ts` writes it. */
const KINDS: Record<string, Kind> = {
  'microsoft.resources/resourcegroups': K(
    'resource group',
    'neutral',
    ICON.group,
  ),
  'microsoft.app/containerapps': K(
    'container app',
    'compute',
    ICON.containerApp,
  ),
  'microsoft.app/managedenvironments': K(
    'container apps environment',
    'compute',
    ICON.environment,
  ),
  'microsoft.web/sites': K('web or function app', 'compute', ICON.webApp),
  'microsoft.web/serverfarms': K(
    'App Service plan',
    'compute',
    ICON.environment,
  ),
  'microsoft.containerregistry/registries': K(
    'container registry',
    'compute',
    ICON.registry,
    'container registries',
  ),
  'microsoft.apimanagement/service': K(
    'API Management',
    'api',
    ICON.apim,
    'API Management services',
  ),
  'microsoft.sql/servers': K('SQL server', 'data', ICON.sqlServer),
  'microsoft.storage/storageaccounts': K(
    'storage account',
    'data',
    ICON.storage,
  ),
  'microsoft.servicebus/namespaces': K(
    'Service Bus',
    'messaging',
    ICON.serviceBus,
    'Service Bus namespaces',
  ),
  'microsoft.keyvault/vaults': K('key vault', 'security', ICON.keyVault),
  'microsoft.insights/components': K(
    'Application Insights',
    'monitoring',
    ICON.insights,
    'Application Insights resources',
  ),
  'microsoft.operationalinsights/workspaces': K(
    'Log Analytics',
    'monitoring',
    ICON.logs,
    'Log Analytics workspaces',
  ),
  // Parts take the family of the resource they are read from in the mock.
  container: K('container', 'compute', ICON.container),
  setting: K('setting', 'compute', ICON.setting),
  'scale rule': K('scale rule', 'compute', ICON.scaleRule),
  database: K('database', 'data', ICON.database),
  'firewall rule': K('firewall rule', 'data', ICON.firewall),
  'blob container': K('blob container', 'data', ICON.blobContainer),
  queue: K('queue', 'messaging', ICON.queue),
  topic: K('topic', 'messaging', ICON.topic),
  subscription: K('subscription', 'messaging', ICON.subscription),
  api: K('API', 'api', ICON.api),
  backend: K('backend', 'api', ICON.backend),
};

function find(typeOrPartKind: string): Kind {
  const known = KINDS[typeOrPartKind.toLowerCase()];
  if (known) return known;
  const label = typeOrPartKind.slice(typeOrPartKind.lastIndexOf('/') + 1);
  return { label, many: `× ${label}`, icon: ICON.unknown, family: 'neutral' };
}

/** The card look of a resource type or part kind; an unknown one is shown as its type's last segment in a plain box. */
export function kindOf(typeOrPartKind: string): {
  label: string;
  icon: string;
  family: Family;
} {
  const { label, icon, family } = find(typeOrPartKind);
  return { label, icon, family };
}

/** "7 storage accounts", "1 key vault". */
export function kindCount(n: number, typeOrPartKind: string): string {
  const k = find(typeOrPartKind);
  return `${n} ${n === 1 ? k.label : k.many}`;
}
