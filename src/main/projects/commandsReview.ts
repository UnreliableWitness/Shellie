/**
 * The person's yes to a repository's commands from the project: what the Review shows (the old and the new), and the
 * accept, which stores only what was shown. Only the window calls these, on a person's click; no agent can.
 */
import {
  CHANGED_AGAIN,
  setupByHandSentence,
  type AcceptResult,
  type CommandsReview,
  type ShownCommands,
} from '../../shared/commandsReview';
import { PAGE_COMMAND_KEYS, type PageCommands } from '../../shared/repoConfig';
import { sameExact } from '../../shared/settingsEdit';
import type { Repo } from '../../shared/types';
import { setupWaits, type GatedConfig } from '../services/commandsFor';
import { safeEvent } from '../telemetry/helpers';

export type CommandsReviewDeps = {
  repo: (id: string) => Repo | undefined;
  /** `commandsFor`: the page's commands as they are now, and the gate's answer. */
  gated: (repo: Repo) => Promise<GatedConfig>;
  /**
   * Only the gate, for what is only shown, where every repository asks at once (`shownGateOf`); absent: `gated`. An
   * accept never uses it.
   */
  shown?: (repo: Repo) => Promise<Pick<GatedConfig, 'gate' | 'packages'>>;
  /** `RepoRegistry.acceptCommands`. */
  accept: (
    repoId: string,
    commands: Partial<PageCommands> & { packages?: boolean },
  ) => Promise<unknown>;
  /**
   * The open tasks set up while the repository's setup waited (`Task.setup.waitedRepos`): their names, and whether
   * each has a Setup tab of the repository to restart.
   */
  waited?: (repoId: string) => { name: string; setupTab: boolean }[];
  /** Accepted: every screen that shows or runs the commands reads them again (`repos:changed`). */
  changed: () => void;
  /** Telemetry (`commands.accepted`); a failing call never fails the accept. */
  event?: (name: string, props: Record<string, string>) => void;
};

/** The fields a person sees: without those this computer overrides, whose value is its own choice. */
function shownOf(c: Partial<PageCommands>, repo: Repo): ShownCommands {
  const out: Record<string, unknown> = {};
  for (const k of PAGE_COMMAND_KEYS)
    if (repo.overrides[k] === undefined && c[k] !== undefined) out[k] = c[k];
  return out as ShownCommands;
}

/** What waits for a yes on this computer; null when nothing does. */
export async function commandsReviewOf(
  d: CommandsReviewDeps,
  repoId: unknown,
): Promise<CommandsReview | null> {
  const repo = typeof repoId === 'string' ? d.repo(repoId) : undefined;
  if (!repo) return null;
  // One that asks first compares with its file and Shellie's proposal too, which only the whole read has.
  const read = repo.asksFirst ? d.gated : (d.shown ?? d.gated);
  const { gate, packages } = await read(repo);
  if (gate.state !== 'waiting' && gate.state !== 'never') return null;
  return {
    name: repo.name,
    state: gate.state,
    old:
      gate.state === 'waiting'
        ? shownOf(repo.acceptedCommands ?? {}, repo)
        : null,
    next: shownOf(gate.next, repo),
    ...(packages && { packages }),
  };
}

/**
 * Accepts the commands `seen` showed, when they are still exactly the page's. A field this computer overrides was not
 * shown: it keeps what was accepted before, so the page's asks again once the override is gone.
 */
export async function acceptReviewed(
  d: CommandsReviewDeps,
  repoId: unknown,
  seen: unknown,
  /** The person was shown that its agent packages (`apm.yml`) come with the yes. */
  seenPackages?: unknown,
): Promise<AcceptResult> {
  const repo = typeof repoId === 'string' ? d.repo(repoId) : undefined;
  if (!repo)
    return { ok: false, reason: 'This repository is no longer in Shellie.' };
  const { config, gate, packages } = await d.gated(repo);
  const page = config.pageCommands;
  const waited = setupWaits(repo, gate) && !!page?.setup?.length;
  if (
    !page ||
    !seen ||
    typeof seen !== 'object' ||
    !sameExact(shownOf(page, repo), seen) ||
    (packages && seenPackages !== true)
  )
    return { ok: false, reason: CHANGED_AGAIN };
  // The page's own values are stored, never the ones the window sent; a field nobody accepted stays absent.
  const { at: _, ...before } = repo.acceptedCommands ?? { at: '' };
  await d.accept(repo.id, {
    ...before,
    ...shownOf(page, repo),
    ...(packages && { packages }),
  });
  safeEvent(() => d.event?.('commands.accepted', { source: 'review' }));
  d.changed();
  const note = waited ? setupByHandSentence(d.waited?.(repo.id) ?? []) : null;
  return { ok: true, ...(note && { note }) };
}
