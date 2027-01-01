/**
 * A job that Shellie could not end: the app was killed, or the computer went down. What its agent had written is half
 * a job's work, and the next commit of a person's edits would take it for theirs. So each run leaves a note in the
 * brain's own git folder (never in a commit, never shared), and a note of a Shellie that is gone says what to put back.
 * While the job runs the note's file time is kept at now: what was written well after it is not the job's.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { processAlive } from '../terminalHost/pidFile';
import { absPath } from './paths';
import { gitDirOnDisk } from './share/onDisk';

const NOTE = 'shellie-job.json';
const BEAT_MS = 10_000;
/** How long after the last beat a file can still be the job's: a busy Shellie beats late, and an agent outlives it. */
const LATE_MS = 60_000;

type Note = {
  pid: number;
  /** When it was written, epoch ms. */
  at: number;
  /** Its job ended, and what it wrote could not be put back. */
  over?: true;
};

/** The beat of each running job, by its note. */
const beats = new Map<string, NodeJS.Timeout>();
const stopBeat = (file: string) => {
  clearInterval(beats.get(file));
  beats.delete(file);
};

const noteFile = async (brainDir: string): Promise<string | null> => {
  const gitDir = await gitDirOnDisk(brainDir);
  return gitDir && path.join(gitDir, NOTE);
};

/** Before a job's agent starts, on a tree whose edits are committed. */
export async function noteJob(brainDir: string): Promise<void> {
  const file = await noteFile(brainDir);
  if (!file) return;
  const note: Note = { pid: process.pid, at: Date.now() };
  await fs.writeFile(file, JSON.stringify(note));
  stopBeat(file);
  const beat = setInterval(() => {
    const now = new Date();
    void fs.utimes(file, now, now).catch(() => undefined);
  }, BEAT_MS);
  beat.unref();
  beats.set(file, beat);
}

/** After a job: what it wrote is committed, put back, or a person's to look at. */
export async function forgetJob(brainDir: string): Promise<void> {
  const file = await noteFile(brainDir);
  if (!file) return;
  stopBeat(file);
  await fs.rm(file, { force: true });
}

/** After a job whose work could not be put back: the next commit of a person's edits, or the next start, tries again. */
export async function leaveJob(brainDir: string): Promise<void> {
  const file = await noteFile(brainDir);
  if (!file) return;
  stopBeat(file);
  const note: Note = { pid: process.pid, at: Date.now(), over: true };
  await fs.writeFile(file, JSON.stringify(note));
}

/** A process id comes back after a while, also as this one's, and after a restart of the computer as any program's. */
const isRunning = ({ pid, at, over }: Note): boolean => {
  if (over) return false;
  const upSince = pid === process.pid ? process.uptime() : os.uptime();
  return at >= Date.now() - upSince * 1000 && processAlive(pid);
};

/**
 * Which uncommitted files of the brain a cut off job wrote; null when there was no such job. One that is gone from the
 * disk has no time and counts as the job's: it comes back, and nothing of a person's is lost by that.
 */
export async function cutOffWork(
  brainDir: string,
): Promise<((file: string) => Promise<boolean>) | null> {
  const file = await noteFile(brainDir);
  const text = file && (await fs.readFile(file, 'utf8').catch(() => null));
  if (!file || text === null) return null;
  try {
    if (isRunning(JSON.parse(text) as Note)) return null;
  } catch {
    // Half written: its agent had not started. Its time still tells what came after it.
  }
  const last = (await fs.stat(file)).mtimeMs + LATE_MS;
  return async (p) => {
    const st = await fs.stat(absPath(brainDir, p)).catch(() => null);
    return !st || st.mtimeMs <= last;
  };
}
