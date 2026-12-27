import { create } from 'zustand';
import type { BuildView } from '../../../shared/buildView';

type Of = Pick<BuildView, 'id' | 'has'>;

/** What a person writes for the bot as they hand a build back: kept until it was sent, while Shellie is open. */
export const useBuildNotes = create<{ notes: Record<string, string> }>(() => ({
  notes: {},
}));

/** Of this time alone: what was written for an earlier one was about that. */
const keyOf = (project: string, b: Of): string =>
  [project, b.id, b.has?.since].join('\n');

export const useBuildNote = (project: string, b: Of): string =>
  useBuildNotes((s) => s.notes[keyOf(project, b)] ?? '');

export const buildNote = (project: string, b: Of): string =>
  useBuildNotes.getState().notes[keyOf(project, b)] ?? '';

/** Keeps the note; an empty one is forgotten. */
export const keepBuildNote = (project: string, b: Of, note: string): void =>
  useBuildNotes.setState((s) => {
    const { [keyOf(project, b)]: _was, ...others } = s.notes;
    return { notes: note ? { ...others, [keyOf(project, b)]: note } : others };
  });
