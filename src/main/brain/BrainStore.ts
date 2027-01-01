import {
  BrainsFileSchema,
  type Brain,
  type BrainsFile,
  isProjectBrain,
} from '../../shared/brain';
import { JsonFileStore } from '../usage/JsonFileStore';

/** Persists the brains (one local git folder per Azure DevOps project) to brains.json. */
export class BrainStore {
  private readonly store: JsonFileStore<BrainsFile>;

  constructor(filePath: string) {
    this.store = new JsonFileStore(filePath, BrainsFileSchema, () => ({
      brains: [],
    }));
  }

  async load(): Promise<void> {
    await this.store.load();
  }

  list(): Brain[] {
    return this.store.value.brains;
  }

  get(id: string): Brain | undefined {
    return this.list().find((b) => b.id === id);
  }

  /** The live brains of a project: an archived one is not any task's brain. */
  forProject(connectionId: string, project: string): Brain[] {
    return this.list().filter((b) => isProjectBrain(b, connectionId, project));
  }

  async add(b: Brain): Promise<void> {
    await this.store.update((v) => {
      v.brains.push(b);
    });
  }

  /**
   * Adds a brain, in one write with what it changes: `archives`, the brain whose place it takes, and with `renames`
   * every brain of its connection goes under its project. Returns what puts it all back.
   */
  async join(
    b: Brain,
    o: { archives?: string; renames?: boolean } = {},
  ): Promise<() => Promise<void>> {
    const was = new Map<string, Pick<Brain, 'archived' | 'project'>>();
    await this.store.update((v) => {
      for (const x of v.brains) {
        if (x.connectionId !== b.connectionId) continue;
        was.set(x.id, { archived: x.archived, project: x.project });
        if (x.id === o.archives) x.archived = true;
        if (o.renames) x.project = b.project;
      }
      v.brains.push(b);
    });
    return async () => {
      await this.store.update((v) => {
        v.brains = v.brains.filter((x) => x.id !== b.id);
        for (const x of v.brains) Object.assign(x, was.get(x.id));
      });
    };
  }

  async patch(id: string, patch: Partial<Brain>): Promise<Brain> {
    let updated: Brain | undefined;
    await this.store.update((v) => {
      const i = v.brains.findIndex((b) => b.id === id);
      if (i < 0) throw new Error(`Brain ${id} not found`);
      updated = { ...v.brains[i], ...patch, id };
      v.brains[i] = updated;
    });
    return this.get(id) ?? (updated as Brain);
  }

  /** Archives every live brain of a connection (its project was removed); returns the ids of those it changed. */
  async archiveByConnection(connectionId: string): Promise<string[]> {
    const ids: string[] = [];
    await this.store.update((v) => {
      for (const b of v.brains)
        if (b.connectionId === connectionId && !b.archived) {
          b.archived = true;
          ids.push(b.id);
        }
    });
    return ids;
  }

  async remove(id: string): Promise<void> {
    await this.store.update((v) => {
      v.brains = v.brains.filter((b) => b.id !== id);
    });
  }
}
