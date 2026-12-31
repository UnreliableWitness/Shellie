import { useCallback, useEffect, useState } from 'react';
import { CODEX_BOT } from '../../../shared/agentModel';
import { codexOff, type AgentsDetected } from '../../../shared/agents';
import { api } from '../../api';

/** The models an agent lists itself, as bot model strings: undefined while reading, null when there is no list. */
export type Listed = Record<'opencode' | 'codex', string[] | null | undefined>;

export type Here = {
  /** The agents on this computer; null while they are looked for. */
  detected: AgentsDetected | null;
  /** Said when something shown runs on Codex, or a person is about to choose: see `useAgain`. */
  wantCodex: () => void;
};

/** A look starts a few programs for each agent, so all that ask within this time share one. */
const LOOK_EVERY_MS = 30_000;
let last: { at: number; run: Promise<AgentsDetected> } | null = null;

/** Looks past the answer that main keeps. */
function lookAgain(): Promise<AgentsDetected> {
  if (last === null || Date.now() - last.at >= LOOK_EVERY_MS)
    last = { at: Date.now(), run: api().invoke('agents:detect', true) };
  return last.run;
}
/** For tests: the next look is a new one. */
export const forgetLook = () => {
  last = null;
};

/** Reads while something is missing: now, and each time the person comes back, as they may have put it right. */
function useAgain<T>(
  isMissing: boolean,
  read: () => Promise<T>,
  keep: (value: T) => void,
) {
  useEffect(() => {
    if (!isMissing) return;
    let live = true;
    const again = () =>
      void read().then(
        (value) => live && keep(value),
        () => undefined,
      );
    again();
    window.addEventListener('focus', again);
    return () => {
      live = false;
      window.removeEventListener('focus', again);
    };
  }, [isMissing, read, keep]);
}

export function useDetected(): Here {
  const [detected, setDetected] = useState<AgentsDetected | null>(null);
  const [isWanted, setWanted] = useState(false);
  useEffect(() => {
    let live = true;
    api()
      .invoke('agents:detect', false)
      .then(
        (a) => live && setDetected(a),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, []);
  const isOff = codexOff(detected?.agents.codex ?? null) !== null;
  useAgain(isWanted && isOff, lookAgain, setDetected);
  const wantCodex = useCallback(() => setWanted(true), []);
  return { detected, wantCodex };
}

const readCodex = () =>
  api()
    .invoke('agents:codexModels')
    .then(
      (models) => models && models.map((m) => `${CODEX_BOT}${m}`),
      () => null,
    );

/** What the agents list themselves, and which are on this computer. */
export function useAgents(): Here & { listed: Listed } {
  const here = useDetected();
  const [opencode, setOpencode] = useState<Listed['opencode']>(undefined);
  const [codex, setCodex] = useState<Listed['codex']>(undefined);
  useEffect(() => {
    let live = true;
    api()
      .invoke('agents:opencodeModels')
      .then(
        (m) => live && setOpencode(m),
        () => live && setOpencode(null),
      );
    return () => {
      live = false;
    };
  }, []);
  useAgain(!codex, readCodex, setCodex);
  return { ...here, listed: { opencode, codex } };
}
