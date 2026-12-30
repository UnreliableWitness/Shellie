import type { Channels } from '../../shared/ipc';
import { api } from '../api';

/** What both the brain's page and the one list of needs ask about a brain. */
type Asked =
  | 'brain:conflicts'
  | 'brain:ontology:status'
  | 'brain:links:view'
  | 'brain:ways:count'
  | 'brain:lessons:list';
type Answer<C extends Asked> = Promise<Channels[C]['result']>;

/** How old an answer may be to serve another reader. */
const FRESH_MS = 5_000;
const last = new Map<string, { at: number; answer: Promise<unknown> }>();
const keyOf = (channel: Asked, brainId: string) => `${channel} ${brainId}`;

/** Asks main, and keeps the answer a moment for `answerSince`. */
export function askBrain<C extends Asked>(
  channel: C,
  brainId: string,
): Answer<C> {
  const key = keyOf(channel, brainId);
  const invoke = api().invoke as (c: Asked, id: string) => Promise<unknown>;
  const answer = invoke(channel, brainId);
  const entry = { at: performance.now(), answer };
  last.set(key, entry);
  // A failure answers nobody else.
  answer.catch(() => {
    if (last.get(key) === entry) last.delete(key);
  });
  return answer as Answer<C>;
}

/** The answer another reader got a moment ago when it was asked after `changedAt` (the brain's last change, by `performance.now()`), else a new one. */
export function answerSince<C extends Asked>(
  channel: C,
  brainId: string,
  changedAt: number,
): Answer<C> {
  const had = last.get(keyOf(channel, brainId));
  const age = had ? performance.now() - had.at : -1;
  return had && had.at > changedAt && age >= 0 && age < FRESH_MS
    ? (had.answer as Answer<C>)
    : askBrain(channel, brainId);
}
