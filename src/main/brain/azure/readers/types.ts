import type { AzResource, AzRun } from '../az';

/** One line of a resource file's summary: `Sign-in | Easy Auth on, …`. */
export type SummaryLine = { label: string; text: string };

/**
 * What a deep reader read beyond the resource itself. `extra` is already cleaned (volatile fields out, secrets by
 * name only). `notReadable` holds the lowercased labels of the lines whose read was forbidden (`'sign-in'`,
 * `'settings'`): those lines are left out of the summary, never written as "not readable".
 */
export type DeepRead = {
  extra: Record<string, unknown>;
  notReadable: string[];
};

/**
 * A reader for one resource type. `props` is the whole `az resource show` answer (`properties`, `identity`, `sku`,
 * `kind` …), as read, not yet cleaned.
 */
export type DeepReader = {
  /** ARM type, lowercase: 'microsoft.app/containerapps'. */
  type: string;
  read(
    run: AzRun,
    res: AzResource,
    props: unknown,
    signal?: AbortSignal,
  ): Promise<DeepRead>;
  /** Never throws: Azure returns partial objects, and a fact that is missing leaves its line out. */
  summary(
    res: AzResource,
    props: unknown,
    extra: Record<string, unknown>,
  ): SummaryLine[];
};
