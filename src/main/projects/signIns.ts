/**
 * The sign-ins Shellie can check for a project page's "sign-ins" list: GitHub, Azure DevOps and the Azure CLI. A fixed
 * table: a name from a page is only compared with these, never put in a command. The commands run through the
 * platform's tool command and the fixed tool runner; their results are kept like a tool's version (ten minutes,
 * `fresh` reads again). No account or subscription name is read into a line.
 */
import type { ProjectFacts } from '../../shared/projectPages';
import type { ReportLine } from '../../shared/projectReport';
import type { SetupCheck, SetupReport } from '../../shared/setup';
import { attempt, AZ_TIMEOUT_MS, PROBE_TIMEOUT_MS } from '../setup/probes';
import { sameName, type Tracker } from './projectTracker';
import {
  readToolVersion,
  TOOL_KEEP_MS,
  type ToolVersionDeps,
} from './toolVersions';

/** A connection on this computer, as the report knows it. */
export type SignInConnection = { id: string; tracker: Tracker };

export type SignInKind = 'github' | 'azure-devops' | 'azure';

/** The names that are each sign-in, case ignored. */
const NAMES: { kind: SignInKind; names: string[] }[] = [
  { kind: 'github', names: ['GitHub'] },
  { kind: 'azure-devops', names: ['Azure DevOps'] },
  { kind: 'azure', names: ['Azure', 'Azure CLI'] },
];

/** The sign-in a name stands for, or null: Shellie cannot check it. */
export const signInKind = (name: string): SignInKind | null =>
  NAMES.find((n) => n.names.some((x) => sameName(x, name)))?.kind ?? null;

type Cli = 'ok' | 'not-signed-in' | 'missing' | 'unknown';

const kept = new WeakMap<
  ToolVersionDeps['run'],
  Map<string, { at: number; result: Promise<Cli> }>
>();

/** The command's result, kept ten minutes per runner; `fresh` runs it again. */
function keep(
  d: ToolVersionDeps,
  key: string,
  fresh: boolean,
  make: () => Promise<Cli>,
): Promise<Cli> {
  let m = kept.get(d.run);
  if (!m) kept.set(d.run, (m = new Map()));
  const k = m.get(key);
  const now = d.now();
  if (k && !fresh && now - k.at < TOOL_KEEP_MS) return k.result;
  const result = make().catch((): Cli => 'unknown');
  m.set(key, { at: now, result });
  return result;
}

/** `gh auth status`: exits 0 when signed in to a host. Not being run at all is "could not be checked". */
const ghStatus = (d: ToolVersionDeps, fresh: boolean) =>
  keep(d, 'gh', fresh, async () => {
    const r = await attempt(
      d,
      d.platform.toolCommand('gh', ['auth', 'status']),
      PROBE_TIMEOUT_MS,
    );
    if (!r) return 'unknown';
    return r.code === 0 ? 'ok' : 'not-signed-in';
  });

/** `az account show --output none`: exits 0 when signed in. The CLI's own presence is read first (its kept version). */
const azStatus = (d: ToolVersionDeps, fresh: boolean) =>
  keep(d, 'az', fresh, async () => {
    const v = await readToolVersion(d, 'az', { fresh });
    if (v.state === 'missing') return 'missing';
    if (v.state !== 'ok') return 'unknown';
    const r = await attempt(
      d,
      d.platform.toolCommand('az', ['account', 'show', '--output', 'none']),
      AZ_TIMEOUT_MS,
    );
    if (!r) return 'unknown';
    return r.code === 0 ? 'ok' : 'not-signed-in';
  });

const lineOf = (setup: SetupReport | null, id: string): SetupCheck | null =>
  setup?.checks.find((c) => c.id === id) ?? null;

const base = (name: string) => ({
  id: `sign-in:${name.toLowerCase()}`,
  about: 'sign-in' as const,
});

const unknown = (name: string, what: string): ReportLine => ({
  ...base(name),
  state: 'unknown',
  text: `The sign-in to ${what} could not be checked.`,
  fix: null,
});

const checking = (name: string): ReportLine => ({
  ...base(name),
  state: 'checking',
  text: 'Checking…',
  fix: null,
});

/** The line for a name `signInKind` knows. Never throws. */
export async function checkedSignInLine(
  kind: SignInKind,
  name: string,
  o: {
    tools: ToolVersionDeps;
    fresh: boolean;
    setup: SetupReport | null;
    /** The setup check has not run since launch: its connection lines are not known yet. */
    notYet?: boolean;
    connections: readonly SignInConnection[];
    /** The page's tracker: Azure DevOps is checked for its organization. */
    tracker: ProjectFacts['tracker'];
  },
): Promise<ReportLine> {
  const b = base(name);
  try {
    if (kind === 'github') {
      const own = o.connections.filter((c) => c.tracker.kind === 'github');
      if (own.some((c) => lineOf(o.setup, `ado:${c.id}`)?.state === 'ok'))
        return { ...b, state: 'ok', text: 'Signed in to GitHub.', fix: null };
      const gh = await ghStatus(o.tools, o.fresh);
      if (gh === 'ok')
        return { ...b, state: 'ok', text: 'Signed in to GitHub.', fix: null };
      if (o.notYet && own.length) return checking(name);
      if (gh === 'not-signed-in')
        return {
          ...b,
          state: 'signed-out',
          text: 'Not signed in to GitHub. Sign in with gh auth login or add a GitHub connection.',
          fix: null,
        };
      return unknown(name, 'GitHub');
    }
    if (kind === 'azure-devops') {
      const org =
        o.tracker.kind === 'azure-devops' ? o.tracker.organization : null;
      const own = o.connections.filter(
        (c) =>
          c.tracker.kind === 'azure-devops' &&
          (org === null || sameName(c.tracker.organization, org)),
      );
      const states = own.map((c) => lineOf(o.setup, `ado:${c.id}`)?.state);
      if (states.includes('ok'))
        return {
          ...b,
          state: 'ok',
          text: 'Signed in to Azure DevOps.',
          fix: null,
        };
      if (o.notYet && own.length) return checking(name);
      if (!own.length)
        return {
          ...b,
          state: 'missing',
          text: org
            ? `No Azure DevOps connection for ${org} on this computer.`
            : 'No Azure DevOps connection on this computer.',
          fix: null,
        };
      if (states.some((s) => s === 'refused' || s === 'signed-out'))
        return {
          ...b,
          state: 'signed-out',
          text: 'The Azure DevOps token does not work. Sign in again.',
          fix: null,
        };
      return unknown(name, 'Azure DevOps');
    }
    const az = await azStatus(o.tools, o.fresh);
    if (az === 'ok')
      return {
        ...b,
        state: 'ok',
        text: 'Signed in to the Azure CLI.',
        fix: null,
      };
    if (az === 'missing')
      return {
        ...b,
        state: 'missing',
        text: 'The Azure CLI is not installed.',
        fix: null,
      };
    if (az === 'not-signed-in')
      return {
        ...b,
        state: 'signed-out',
        text: 'Not signed in to the Azure CLI. Sign in with az login.',
        fix: null,
      };
    return unknown(name, 'the Azure CLI');
  } catch {
    return unknown(name, name);
  }
}
