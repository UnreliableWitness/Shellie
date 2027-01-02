import { useEffect, useRef, useState } from 'react';
import type { InvoiceView } from '../../shared/invoiceText';
import { api, tryInvoke } from '../api';
import { useStore } from '../store';

/** How long a person is quiet before what they typed is kept. */
const TYPING_MS = 500;

/**
 * What a customer reads about the task on an invoice, kept in main. `atFinish`: the Finish page, which has it drafted.
 * What a person types is on screen at once, and nothing that arrives meanwhile goes over it.
 */
export function useInvoiceText(taskId: string, atFinish: boolean) {
  const notify = useStore((s) => s.notify);
  const [view, setView] = useState<InvoiceView | null>(null);
  /** What was typed, until main has the very same; null when it has. */
  const [typing, setTyping] = useState<string | null>(null);
  const pending = useRef<{ text: string; timer: number } | null>(null);

  useEffect(() => {
    let live = true;
    const off = api().on('invoice:changed', (e) => {
      if (live && e.taskId === taskId) setView(e.view);
    });
    void api()
      .invoke(atFinish ? 'invoice:open' : 'invoice:get', taskId)
      .then(
        (v) => {
          // A change told meanwhile is newer.
          if (live) setView((now) => now ?? v);
        },
        (e: unknown) => console.warn('[invoice] not read', e),
      );
    return () => {
      live = false;
      off();
      const left = pending.current;
      pending.current = null;
      if (!left) return;
      window.clearTimeout(left.timer);
      void api()
        .invoke('invoice:type', taskId, left.text)
        .catch(() => undefined);
    };
  }, [taskId, atFinish]);

  const ask = async (run: () => Promise<InvoiceView>) => {
    const v = await tryInvoke(run, notify);
    if (v) setView(v);
    return v;
  };
  const drop = () => {
    if (pending.current) window.clearTimeout(pending.current.timer);
    pending.current = null;
    setTyping(null);
  };

  return {
    view,
    text: typing ?? view?.text ?? '',
    isTyped: typing !== null ? typing !== '' : view?.state === 'typed',
    isWriting: view?.state === 'writing' && typing === null,
    type: (text: string) => {
      setTyping(text);
      if (pending.current) window.clearTimeout(pending.current.timer);
      const mine = {
        text,
        timer: window.setTimeout(() => {
          pending.current = null;
          void ask(() => api().invoke('invoice:type', taskId, text)).then(
            // Main keeps it without the spaces around it: those stay on screen, for the next word.
            (v) =>
              v?.text === text &&
              setTyping((now) => (now === text ? null : now)),
          );
        }, TYPING_MS),
      };
      pending.current = mine;
    },
    write: () => {
      drop();
      return ask(() => api().invoke('invoice:write', taskId, true));
    },
    read: () => ask(() => api().invoke('invoice:read', taskId)),
    none: () => ask(() => api().invoke('invoice:none', taskId)),
    language: (name: string) =>
      ask(() => api().invoke('invoice:language', taskId, name)),
    /** What Finish takes as read; nothing while it is being written, which then goes on. */
    forFinish: (): { invoiceText?: string } => {
      if (!view?.asked || (view.state === 'writing' && typing === null))
        return {};
      return { invoiceText: typing ?? view.text };
    },
  };
}
