import { errorMessage } from '../../shared/errors';
import {
  INVOICE_TEXT_MAX,
  languageName,
  type InvoiceText,
  type InvoiceView,
} from '../../shared/invoiceText';
import { clipWords, oneLine } from '../../shared/text';
import type { Task } from '../../shared/types';
import type { InvoiceMaterial } from './prompt';

/** How long Finish waits for the material, which stands in the folder that it removes. */
const GATHER_MAX_MS = 5_000;
const NO_TEXT: InvoiceText = {
  text: '',
  read: false,
  typed: false,
  basis: '',
  language: '',
};

type Deps = {
  /** The task, or an error when it is gone. */
  task: (taskId: string) => Task;
  save: (taskId: string, change: (t: Task) => void) => Promise<unknown>;
  /** Whether the task has a customer: it is of a project. */
  isAsked: (task: Task) => boolean;
  material: (
    taskId: string,
  ) => Promise<{ material: InvoiceMaterial; basis: string } | null>;
  write: (
    taskId: string,
    material: InvoiceMaterial,
    language: string,
    signal: AbortSignal,
  ) => Promise<{ text: string; agent: string } | { error: string }>;
  languageOf: (task: Task) => Promise<string>;
  setLanguage: (task: Task, language: string) => Promise<void>;
  /** Whether Finish drafts by itself. */
  drafts: () => boolean;
  notRead: (task: Task) => string[];
  changed: (taskId: string, view: InvoiceView) => void;
  event: (
    name: 'invoice.text',
    props: Record<string, string>,
    measures: Record<string, number>,
  ) => void;
  now: () => number;
};

/**
 * What a customer reads about each task on an invoice. The text is kept with the task, so it outlives the Finish page,
 * Finish itself and a restart; a draft being written is not, and is asked for again.
 */
export function createInvoiceTexts(d: Deps) {
  const runs = new Map<
    string,
    {
      stop: AbortController;
      gathered: Promise<unknown>;
      /** False while it only looks for new work since the last text, which stands until there is some. */
      isWriting: boolean;
    }
  >();
  const stop = (taskId: string) => {
    runs.get(taskId)?.stop.abort();
    runs.delete(taskId);
  };

  const get = async (taskId: string): Promise<InvoiceView> => {
    const language = await d.languageOf(d.task(taskId));
    // Read after the wait: it may have changed meanwhile.
    const task = d.task(taskId);
    const t = task.invoice ?? NO_TEXT;
    return {
      asked: d.isAsked(task),
      text: t.text,
      state: runs.get(taskId)?.isWriting
        ? 'writing'
        : t.none
          ? 'none'
          : t.text !== ''
            ? t.typed
              ? 'typed'
              : 'drafted'
            : t.failed
              ? 'failed'
              : 'empty',
      read: t.read,
      why: t.failed ?? null,
      language,
      notRead: d.notRead(task),
    };
  };
  const told = async (taskId: string): Promise<InvoiceView> => {
    const view = await get(taskId);
    d.changed(taskId, view);
    return view;
  };
  /** The text with `change`; what a person decided about it goes unless `change` says it again. */
  const keep = (
    taskId: string,
    change: (now: InvoiceText) => Partial<InvoiceText>,
  ) =>
    d.save(taskId, (t) => {
      const { none: _n, failed: _f, ...now } = t.invoice ?? NO_TEXT;
      t.invoice = { ...now, ...change(now) };
    });
  const clean = (text: string) => clipWords(oneLine(text), INVOICE_TEXT_MAX);

  /** Starts a draft; an earlier one stops. With `onlyNew` it ends unwritten when nothing was done since the last. */
  const start = (taskId: string, onlyNew: boolean) => {
    stop(taskId);
    const run = new AbortController();
    const isLive = () => runs.get(taskId)?.stop === run;
    const began = d.now();
    const gathering = d.material(taskId);
    runs.set(taskId, {
      stop: run,
      gathered: gathering.catch(() => undefined),
      isWriting: !(onlyNew && d.task(taskId).invoice?.text),
    });
    const end = async (change: (now: InvoiceText) => Partial<InvoiceText>) => {
      if (!isLive()) return;
      // A text that cannot be saved is lost, and the page must not wait for it.
      await keep(taskId, change).catch((e: unknown) =>
        console.warn('[invoice] not kept', e),
      );
      if (isLive()) runs.delete(taskId);
      await told(taskId);
    };
    const go = async () => {
      const found = await gathering;
      if (!isLive()) return;
      if (!found)
        return end(() => ({
          failed: 'Shellie found nothing that was said or done in this task',
        }));
      const was = d.task(taskId).invoice;
      if (onlyNew && was?.text && was.basis === found.basis)
        return end(() => ({}));
      const mine = runs.get(taskId)!;
      if (!mine.isWriting) {
        mine.isWriting = true;
        await told(taskId);
      }
      const language = await d.languageOf(d.task(taskId));
      if (!isLive()) return;
      const r = await d.write(taskId, found.material, language, run.signal);
      if (!isLive()) return;
      d.event(
        'invoice.text',
        'error' in r
          ? { action: 'failed' }
          : { action: 'drafted', agent: r.agent },
        { ms: d.now() - began },
      );
      await end(() =>
        'error' in r
          ? { failed: r.error }
          : {
              text: clean(r.text),
              read: false,
              typed: false,
              basis: found.basis,
              language,
            },
      );
    };
    void go().catch((e: unknown) =>
      end(() => ({ failed: errorMessage(e) })).catch((x: unknown) =>
        console.warn('[invoice] not told', x),
      ),
    );
  };

  const decided = (taskId: string, action: string) =>
    d.event('invoice.text', { action }, {});

  return {
    get,

    /** The Finish page opened: writes a draft when there is none of this work and no person decided about the text. */
    open: async (taskId: string): Promise<InvoiceView> => {
      const task = d.task(taskId);
      const t = task.invoice;
      if (
        d.isAsked(task) &&
        d.drafts() &&
        !runs.has(taskId) &&
        !t?.typed &&
        !t?.none &&
        !t?.read
      )
        start(taskId, true);
      return get(taskId);
    },

    /** Writes a new draft; over what a person wrote only when they said so. */
    write: async (taskId: string, replace: boolean): Promise<InvoiceView> => {
      const t = d.task(taskId).invoice;
      if (t?.typed && t.text !== '' && !replace)
        throw new Error('You changed this text. Say that it may be replaced.');
      start(taskId, false);
      return told(taskId);
    },

    type: async (taskId: string, raw: string): Promise<InvoiceView> => {
      stop(taskId);
      const text = clean(raw);
      const isDone = d.task(taskId).status === 'done';
      await keep(taskId, (now) => ({
        text,
        typed: text !== '',
        // Who writes it has read it; an open task's is read at Finish.
        read: isDone || now.read,
        ...(text === '' && { none: true as const }),
      }));
      return told(taskId);
    },

    read: async (taskId: string): Promise<InvoiceView> => {
      await keep(taskId, () => ({ read: true }));
      decided(taskId, 'read');
      return told(taskId);
    },

    none: async (taskId: string): Promise<InvoiceView> => {
      stop(taskId);
      await keep(taskId, () => ({ text: '', typed: false, none: true }));
      decided(taskId, 'none');
      return told(taskId);
    },

    /** The project's language; the text is written again in it unless a person wrote or approved it. */
    language: async (taskId: string, raw: string): Promise<InvoiceView> => {
      const language = languageName(raw);
      if (!language)
        throw new Error('Write the name of a language, such as Italian.');
      const task = d.task(taskId);
      await d.setLanguage(task, language);
      const t = d.task(taskId).invoice;
      const isWriting = runs.has(taskId);
      if (
        isWriting ||
        (d.drafts() &&
          !t?.typed &&
          !t?.none &&
          !t?.read &&
          t?.language !== language)
      )
        start(taskId, false);
      return told(taskId);
    },

    /** Resolves when a draft being written needs the task's folder no more; not later than GATHER_MAX_MS. */
    gathered: async (taskId: string): Promise<void> => {
      const run = runs.get(taskId);
      if (!run) return;
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        run.gathered,
        new Promise((done) => {
          timer = setTimeout(done, GATHER_MAX_MS);
        }),
      ]);
      clearTimeout(timer);
    },

    /** The task finished. `shown`: the text on the page then; undefined while it was being written, which goes on. */
    finished: async (
      taskId: string,
      shown: string | undefined,
    ): Promise<void> => {
      const task = d.task(taskId);
      // Told apart for good from a task that was finished before there were such texts.
      if (!task.invoice && d.isAsked(task))
        await d.save(taskId, (t) => {
          t.invoice ??= { ...NO_TEXT };
        });
      if (shown === undefined) return;
      stop(taskId);
      const text = clean(shown);
      const was = d.task(taskId).invoice;
      // Empty because there was no draft is not a person's choice: it can still be written.
      if (text === '' && !was?.none && (was?.failed || !d.drafts())) {
        await told(taskId);
        return;
      }
      const isTyped = was?.typed === true || text !== (was?.text ?? '');
      await keep(taskId, () => ({
        text,
        read: true,
        typed: text !== '' && isTyped,
        ...(text === '' && { none: true as const }),
      }));
      decided(taskId, text === '' ? 'none' : isTyped ? 'typed' : 'kept');
      await told(taskId);
    },

    /** The task is going away. */
    forget: stop,
  };
}
