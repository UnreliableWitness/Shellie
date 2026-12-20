import { KNOWN_TOOLS } from '../../shared/projectNeeds';
import { MANUAL_URLS } from './recipes';

/**
 * The install and download pages Shellie names itself: each tool's page in the table of tools a repository can need
 * (`KNOWN_TOOLS`), and the setup check's vendor pages (`MANUAL_URLS`). Exact addresses only: nothing a page or a
 * person writes is one.
 */
const INSTALL_PAGES: ReadonlySet<string> = new Set([
  ...KNOWN_TOOLS.map((t) => t.installUrl),
  ...Object.values(MANUAL_URLS),
]);

/** Whether `url` is exactly one of Shellie's own install pages (`shell:openExternal` opens it). */
export const isInstallPage = (url: string): boolean => INSTALL_PAGES.has(url);
