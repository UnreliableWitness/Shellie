import { languageName } from '../../shared/invoiceText';
import { PROJECT_PAGE, readProjectPage } from '../../shared/projectPages';
import type { ProjectFacts } from '../../shared/projectPages';
import type { ProjectSave } from '../../shared/projectView';
import type { Connection, ConnectionPatch, Task } from '../../shared/types';

type Deps = {
  /** The task's brain when it can hold the project's page; null without one. */
  brainOf: (task: Task) => { id: string } | null;
  /** The text of a page of the brain; null when it is not there. */
  page: (brainId: string, rel: string) => Promise<string | null>;
  savePages: (brainId: string, save: ProjectSave) => Promise<unknown>;
  connectionOf: (
    task: Task,
  ) => Pick<Connection, 'id' | 'invoiceLanguage'> | null;
  patchConnection: (id: string, patch: ConnectionPatch) => Promise<unknown>;
  /** The computer's language as a tag, such as `nl-BE`. */
  locale: () => string;
};

/** The name in English of the language of a tag: `nl-BE` gives Dutch. English when it says none. */
export function languageOfTag(tag: string): string {
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(
      new Intl.Locale(tag).language,
    );
    return (name && languageName(name)) || 'English';
  } catch {
    return 'English';
  }
}

/**
 * The language in which a project's customers read: on the project's page in the brain, so that a colleague has it too;
 * without a page that can be read, with the connection on this computer; until someone chose, the computer's own.
 */
export function createInvoiceLanguage(d: Deps) {
  const factsOf = async (
    task: Task,
  ): Promise<{ brainId: string; facts: ProjectFacts } | null> => {
    const brain = d.brainOf(task);
    if (!brain) return null;
    const text = await d.page(brain.id, PROJECT_PAGE).catch(() => null);
    const read = text === null ? null : readProjectPage(text);
    return read?.ok ? { brainId: brain.id, facts: read.facts } : null;
  };
  return {
    of: async (task: Task): Promise<string> =>
      (await factsOf(task))?.facts.invoiceLanguage ??
      d.connectionOf(task)?.invoiceLanguage ??
      languageOfTag(d.locale()),

    /** Throws when the page cannot be saved now, such as with a change in it that is not committed. */
    set: async (task: Task, invoiceLanguage: string): Promise<void> => {
      const found = await factsOf(task);
      if (found) {
        if (found.facts.invoiceLanguage === invoiceLanguage) return;
        await d.savePages(found.brainId, {
          project: {
            facts: { ...found.facts, invoiceLanguage },
            base: found.facts,
          },
          repositories: [],
        });
        return;
      }
      const connection = d.connectionOf(task);
      if (connection)
        await d.patchConnection(connection.id, { invoiceLanguage });
    },
  };
}
