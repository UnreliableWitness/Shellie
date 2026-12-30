import { asRecord } from '../../../../shared/guards';
import { readJson, writeStored } from '../../../localStorage';

/** Who a parked conflict was asked: a name, so it stays on this machine (never committed, never in a prompt). */
const KEY = (brainId: string) => `shellie.brain.ask.${brainId}`;

const read = (brainId: string) =>
  (asRecord(readJson(KEY(brainId))) ?? {}) as Record<string, string>;

const write = (brainId: string, all: Record<string, string>) =>
  writeStored(KEY(brainId), JSON.stringify(all));

export const askedWho = (brainId: string, id: string): string =>
  read(brainId)[id] ?? '';

export function setAskedWho(brainId: string, id: string, who: string) {
  write(brainId, { ...read(brainId), [id]: who });
}

export function forgetAsked(brainId: string, id: string) {
  const { [id]: _gone, ...rest } = read(brainId);
  write(brainId, rest);
}
