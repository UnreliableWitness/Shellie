import { z } from 'zod';
import { BOT_COMMIT_PREFIX } from '../brain/brainCommits';
import type { GitClient } from '../services/GitClient';
import { commitFiles, type BrainWriter } from './pages';

/**
 * The brake any colleague can pull for the whole team: one small file in the brain, beside the runners list, that
 * travels with the brain's sync like a bot's page. While it holds a pause, no computer starts a bot run (a try by a
 * person still works). It is not in `bots/`, where every `.md` is read as a bot: an older Shellie would show a pause
 * file there as a broken bot.
 *
 * Read as committed (`HEAD`), as the bot pages are: nothing an agent left in the folder can pause or resume anyone.
 */
export const TEAM_PAUSE_FILE = 'brain/bots-pause.json';
export const TEAM_PAUSE_MESSAGE = `${BOT_COMMIT_PREFIX}pause for the whole team`;
export const TEAM_RESUME_MESSAGE = `${BOT_COMMIT_PREFIX}resume for the whole team`;
/** A reason is one line, this long at most. */
export const TEAM_PAUSE_REASON_MAX = 200;

const PauseSchema = z.object({
  by: z.string(),
  installId: z.string(),
  at: z.string(),
  reason: z.string().nullable(),
});
export type TeamPause = z.infer<typeof PauseSchema>;
const FileSchema = z.object({
  format: z.literal(1),
  paused: PauseSchema.nullable(),
});
type PauseFile = z.infer<typeof FileSchema>;

/**
 * A pause file this Shellie cannot read (a newer one's, or broken) still stops the bots: a brake that fails open
 * would let them run while a colleague meant them to stop. Resuming writes a readable file again.
 */
export const UNREADABLE_PAUSE: TeamPause = {
  by: '',
  installId: '',
  at: '',
  reason: null,
};

export function parseTeamPause(text: string | null): TeamPause | null {
  if (text === null) return null;
  try {
    const f = FileSchema.safeParse(JSON.parse(text));
    return f.success ? f.data.paused : UNREADABLE_PAUSE;
  } catch {
    return UNREADABLE_PAUSE;
  }
}

/**
 * The team's pause as the brain has it committed; null when the bots are not paused for the team. Only a file that
 * is not in `HEAD` means not paused: any git failure counts as a pause (fail closed), as an unreadable file does.
 */
export async function readTeamPause(
  git: Pick<GitClient, 'run'>,
  brainDir: string,
): Promise<TeamPause | null> {
  try {
    const listed = await git.run(brainDir, [
      '--literal-pathspecs',
      'ls-tree',
      '--name-only',
      'HEAD',
      '--',
      TEAM_PAUSE_FILE,
    ]);
    if (listed.trim() === '') return null;
    return parseTeamPause(
      await git.run(brainDir, ['show', `HEAD:${TEAM_PAUSE_FILE}`]),
    );
  } catch {
    return UNREADABLE_PAUSE;
  }
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Pauses the bots for the whole team (or resumes them with null), as one commit by the person. */
export async function setTeamPause(
  d: BrainWriter,
  brainDir: string,
  pause: { at: string; reason: string | null } | null,
): Promise<void> {
  const reason = pause?.reason
    ? oneLine(pause.reason).slice(0, TEAM_PAUSE_REASON_MAX) || null
    : null;
  const file: PauseFile = {
    format: 1,
    paused: pause
      ? {
          by: d.person.name,
          installId: d.person.installId,
          at: pause.at,
          reason,
        }
      : null,
  };
  await commitFiles(
    d,
    brainDir,
    [{ rel: TEAM_PAUSE_FILE, text: `${JSON.stringify(file, null, 2)}\n` }],
    pause ? TEAM_PAUSE_MESSAGE : TEAM_RESUME_MESSAGE,
  );
}

/**
 * Two computers changed the pause at once: a pause wins over a resume (better a team that waits a few minutes for a
 * second Resume than bots that run while a colleague pulled the brake), and of two pauses the later one is kept.
 */
export function mergeTeamPauseJson(ours: unknown, theirs: unknown): PauseFile {
  // A side this Shellie cannot read counts as a pause, as it does when read (`parseTeamPause`).
  const side = (v: unknown): TeamPause | null => {
    if (v === null || v === undefined) return null;
    const f = FileSchema.safeParse(v);
    return f.success ? f.data.paused : UNREADABLE_PAUSE;
  };
  const a = side(ours);
  const b = side(theirs);
  const paused =
    a && b ? (Date.parse(b.at) > Date.parse(a.at) ? b : a) : (a ?? b);
  return { format: 1, paused };
}
