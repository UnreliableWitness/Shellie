/**
 * A job that Shellie could not end: the app was killed, or the computer went down. What its agent had written is half
 * a job's work, and the next commit of a person's edits would take it for theirs. So each run leaves a note in the
 * brain's own git folder (never in a commit, never shared), and a note of a Shellie that is gone says what to put back.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { GitClient } from '../services/GitClient';
import { processAlive } from '../terminalHost/pidFile';
import { gitDirOnDisk } from './share/onDisk';

const NOTE = 'shellie-job.json';

type Note = {
  pid: number;
  /** When it was written, epoch ms. */
  at: number;
  /** The brain's last commit as the job began: once there is a newer one, its work is no longer what is uncommitted. */
  head: string;
};

const noteFile = async (brainDir: string): Promise<string | null> => {
  const gitDir = await gitDirOnDisk(brainDir);
  return gitDir && path.join(gitDir, NOTE);
};

const headOf = async (git: Pick<GitClient, 'run'>, brainDir: string) =>
  (await git.run(brainDir, ['rev-parse', 'HEAD'])).trim();

/** Before a job's agent starts, on a tree whose edits are committed. */
export async function noteJob(
  git: Pick<GitClient, 'run'>,
  brainDir: string,
): Promise<void> {
  const file = await noteFile(brainDir);
  if (!file) return;
  const note: Note = {
    pid: process.pid,
    at: Date.now(),
    head: await headOf(git, brainDir),
  };
  await fs.writeFile(file, JSON.stringify(note));
}

/** After a job: what it wrote is committed, put back, or a person's to look at. */
export async function forgetJob(brainDir: string): Promise<void> {
  const file = await noteFile(brainDir);
  if (file) await fs.rm(file, { force: true });
}

/** A process id comes back after a while, also as this one's. */
const isRunning = ({ pid, at }: Note): boolean =>
  pid === process.pid
    ? at >= Date.now() - process.uptime() * 1000
    : processAlive(pid);

/** Whether what is uncommitted in the brain is what a cut off job wrote. Forgets a note that says nothing any more. */
export async function wasCutOff(
  git: Pick<GitClient, 'run'>,
  brainDir: string,
): Promise<boolean> {
  const file = await noteFile(brainDir);
  const text = file && (await fs.readFile(file, 'utf8').catch(() => null));
  if (!text) return false;
  let note: Note | null = null;
  try {
    note = JSON.parse(text) as Note;
  } catch {
    // Half written: its agent had not started.
  }
  if (note && isRunning(note)) return false;
  if (note?.head === (await headOf(git, brainDir))) return true;
  await forgetJob(brainDir);
  return false;
}
