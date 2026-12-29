/**
 * What finished work taught and nobody said yes to yet, and the titles of what a person left out: one file in Shellie's
 * data folder. It never leaves this computer, and holds nothing of what was said in a session.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  LESSON_LIMITS,
  LessonSchema,
  lessonKey,
  type FoundLesson,
  type Lesson,
} from '../../../shared/lessons';
import { JsonFileStore } from '../../usage/JsonFileStore';

const FileSchema = z.object({
  format: z.literal(1),
  /** Brain id -> what waits, the oldest first. */
  waiting: z.record(z.string(), z.array(LessonSchema)),
  /** Brain id -> the titles of those left out, the newest last. */
  leftOut: z.record(z.string(), z.array(z.string())).default({}),
});
type File = z.infer<typeof FileSchema>;

export class LessonStore {
  private readonly store: JsonFileStore<File>;
  private loaded: Promise<void> | null = null;

  constructor(file: string) {
    this.store = new JsonFileStore<File>(file, FileSchema, () => ({
      format: 1,
      waiting: {},
      leftOut: {},
    }));
  }

  load(): Promise<void> {
    this.loaded ??= this.store.load().then(
      () => undefined,
      (e: unknown) => {
        this.loaded = null;
        throw e;
      },
    );
    return this.loaded;
  }

  waiting(brainId: string): Lesson[] {
    return this.store.value.waiting[brainId] ?? [];
  }

  leftOut(brainId: string): string[] {
    return this.store.value.leftOut[brainId] ?? [];
  }

  /** Puts what a piece of work taught aside for a person's yes; the ids of those new to what waits. */
  async add(
    brainId: string,
    of: Pick<Lesson, 'work' | 'from' | 'at'>,
    found: readonly FoundLesson[],
  ): Promise<string[]> {
    await this.load();
    const had = new Set(this.waiting(brainId).map((l) => lessonKey(l.title)));
    const fresh = found
      .filter((l) => !had.has(lessonKey(l.title)))
      .map((l) => ({ ...l, ...of, id: randomUUID() }));
    if (fresh.length)
      await this.store.update((f) => {
        (f.waiting[brainId] ??= []).push(...fresh);
      });
    return fresh.map((l) => l.id);
  }

  /** It was answered: gone from what waits, and with `leftOut` not proposed again. */
  async answered(brainId: string, id: string, leftOut: boolean): Promise<void> {
    await this.load();
    await this.store.update((f) => {
      const it = f.waiting[brainId]?.find((l) => l.id === id);
      if (!it) return;
      f.waiting[brainId] = f.waiting[brainId].filter((l) => l !== it);
      if (leftOut)
        f.leftOut[brainId] = [...(f.leftOut[brainId] ?? []), it.title].slice(
          -LESSON_LIMITS.leftOut,
        );
    });
  }
}
