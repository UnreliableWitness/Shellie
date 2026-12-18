import type { TeamsBrain, TeamsLook } from '../../../../shared/brainShare';

export type GuideState = 'done' | 'now' | 'problem' | 'todo';
export type GuideStep = {
  id: string;
  title: string;
  note?: string;
  state: GuideState;
};
export type Check = {
  id: string;
  title: string;
  note?: string;
  ok: boolean;
  problem?: boolean;
  /** It could not be checked: never ticked, and the guide goes on past it. */
  skip?: boolean;
};

/**
 * The first step not done or skipped is `now` (or `problem` when its check failed); the ones after it are `todo`. A step that
 * is ok stays `done`, also after one that is not.
 */
export function ordered(steps: Check[]): GuideStep[] {
  const first = steps.findIndex((s) => !s.ok && !s.skip);
  return steps.map((s, i) => {
    const { ok, problem, skip: _, ...rest } = s;
    const state: GuideState = ok
      ? 'done'
      : i === first
        ? problem
          ? 'problem'
          : 'now'
        : 'todo';
    return { ...rest, state };
  });
}

/** Said of a git that is too old; `version` null: it did not say. */
export const oldGitWords = (version: string | null): string =>
  version
    ? `This is git ${version}. Shellie needs 2.33 or newer.`
    : 'This git is too old. Shellie needs 2.33 or newer.';
export const NO_GIT = "Git isn't installed";

export type TeamsPick = { path: string; name: string } | null;

export function oneDriveStep(look: TeamsLook | null): {
  ok: boolean;
  problem: boolean;
  title: string;
  note: string;
} {
  if (!look)
    return { ok: false, problem: false, title: 'OneDrive', note: 'Looking…' };
  switch (look.oneDrive) {
    case 'missing':
      return {
        ok: false,
        problem: true,
        title: "OneDrive isn't installed",
        note: '',
      };
    case 'stopped':
      return {
        ok: false,
        problem: true,
        title: "OneDrive isn't running",
        note: '',
      };
    case 'personalOnly':
      return {
        ok: false,
        problem: true,
        title:
          'OneDrive is signed in to a personal account only. Sign in to your work account.',
        note: '',
      };
    case 'ok':
      return {
        ok: true,
        problem: false,
        title: 'OneDrive is running',
        note: '',
      };
  }
}

const withNote = (note: string) => (note === '' ? {} : { note });

function firstStep(look: TeamsLook | null): Check {
  const o = oneDriveStep(look);
  return {
    id: 'onedrive',
    title: o.title,
    ...withNote(o.note),
    ok: o.ok,
    problem: o.problem,
  };
}

export function shareTeamsSteps(i: {
  look: TeamsLook | null;
  known: ReadonlySet<string>;
  pick: TeamsPick;
  checked: boolean;
  shared: boolean;
}): GuideStep[] {
  const folders = i.look?.folders ?? [];
  const added =
    i.pick !== null ||
    (i.known.size === 0
      ? folders.length > 0
      : folders.some((f) => !i.known.has(f.path)));
  return ordered([
    firstStep(i.look),
    {
      id: 'folder',
      title: "Add the channel's folder to your OneDrive",
      ok: added,
    },
    { id: 'pick', title: 'Pick the channel folder', ok: i.pick !== null },
    { id: 'check', title: 'Check the brain', ok: i.checked },
    { id: 'share', title: 'Share, and tell your colleagues', ok: i.shared },
  ]);
}

export function joinTeamsSteps(i: {
  look: TeamsLook | null;
  brain: TeamsBrain | null;
  joined: boolean;
}): GuideStep[] {
  const { look, brain } = i;
  const waiting = brain !== null && !brain.ready;
  const git = look?.git;
  return ordered([
    firstStep(look),
    {
      id: 'folder',
      title: "The channel's folder is in your OneDrive",
      ...(waiting
        ? {
            note: "OneDrive is still bringing the folder's files. Shellie goes on when they are here.",
          }
        : {}),
      ok: brain !== null && brain.ready,
    },
    {
      id: 'project',
      title: !brain?.project
        ? 'The project is in Shellie'
        : brain.alreadyHave
          ? `The ${brain.project} project has a brain already`
          : `The ${brain.project} project is in Shellie`,
      ok: brain !== null && brain.connectionId !== null && !brain.alreadyHave,
      problem: brain?.alreadyHave,
      // The folder's file was read and cannot be used: the join says why.
      skip: brain !== null && brain.ready && brain.project === null,
    },
    {
      id: 'git',
      title:
        git === 'old'
          ? oldGitWords(look?.gitVersion ?? null)
          : git === 'missing'
            ? NO_GIT
            : 'Git is installed',
      ok: git === 'ok',
      problem: git === 'old' || git === 'missing',
    },
    { id: 'join', title: 'Join', ok: i.joined },
  ]);
}
