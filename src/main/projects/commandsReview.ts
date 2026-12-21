/**
 * The person's yes to a repository's commands from the project: what the Review shows (the old and the new), and the
 * accept, which stores only what was shown. Only the window calls these, on a person's click; no agent can.
 */
import {
  CHANGED_AGAIN,
  type CommandsReview,
  type ShownCommands,
} from '../../shared/commandsReview';
import type { PageCommands } from '../../shared/repoConfig';
import type { Repo } from '../../shared/types';
import { sameExact } from '../brain/project/accept';
import type { GatedConfig } from '../services/commandsFor';

export type CommandsReviewDeps = {
  repo: (id: string) => Repo | undefined;
  /** `commandsFor`: the page's commands as they are now, and the gate's answer. */
  gated: (repo: Repo) => Promise<GatedConfig>;
  /** `RepoRegistry.acceptCommands`. */
  accept: (repoId: string, commands: PageCommands) => Promise<unknown>;
  /** Accepted: every screen that shows or runs the commands reads them again (`repos:changed`). */
  changed: () => void;
};

const KEYS = ['setup', 'run', 'apm'] as const;

/** The fields a person sees: without those this computer overrides, whose value is its own choice. */
function shownOf(c: PageCommands, repo: Repo): ShownCommands {
  const out: Record<string, unknown> = {};
  for (const k of KEYS) if (repo.overrides[k] === undefined) out[k] = c[k];
  return out as ShownCommands;
}

/** What waits for a yes on this computer; null when nothing does. */
export async function commandsReviewOf(
  d: CommandsReviewDeps,
  repoId: unknown,
): Promise<CommandsReview | null> {
  const repo = typeof repoId === 'string' ? d.repo(repoId) : undefined;
  if (!repo) return null;
  const { gate } = await d.gated(repo);
  if (gate.state !== 'waiting' && gate.state !== 'never') return null;
  return {
    name: repo.name,
    state: gate.state,
    old: gate.state === 'waiting' ? shownOf(gate.use, repo) : null,
    next: shownOf(gate.next, repo),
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
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const repo = typeof repoId === 'string' ? d.repo(repoId) : undefined;
  if (!repo)
    return { ok: false, reason: 'This repository is no longer in Shellie.' };
  const page = (await d.gated(repo)).config.pageCommands;
  if (
    !page ||
    !seen ||
    typeof seen !== 'object' ||
    !sameExact(shownOf(page, repo), seen)
  )
    return { ok: false, reason: CHANGED_AGAIN };
  const before = repo.acceptedCommands;
  // The page's own values are stored, never the ones the window sent.
  await d.accept(repo.id, {
    setup: 'setup' in seen ? page.setup : (before?.setup ?? null),
    run: 'run' in seen ? page.run : (before?.run ?? null),
    apm: 'apm' in seen ? page.apm : (before?.apm ?? null),
  });
  d.changed();
  return { ok: true };
}
