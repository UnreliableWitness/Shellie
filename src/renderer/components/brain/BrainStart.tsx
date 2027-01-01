import { useId, useState } from 'react';
import {
  BRAIN_AGENT_LABELS,
  type AddSourceResult,
  type Brain,
  type BrainAgent,
} from '../../../shared/brain';
import { errorMessage } from '../../../shared/errors';
import type { SetupState } from '../../../shared/setup';
import type { Connection } from '../../../shared/types';
import { api } from '../../api';
import { CreateBrainForm } from '../../screens/settings/BrainsSection';
import { useSetup } from '../setup/useSetup';
import { guessType } from './useBrainDrop';

const QUESTION = 'What should every agent know that is not in the code?';
const TITLE = 'What every agent should know';

/**
 * The runs of the agent that adding so many texts and documents to a new brain takes: each is written up and the brain
 * is checked after it, then its first pages are put in order once.
 */
const runsFor = (sources: number): number => sources * 2 + 1;

/** What pays for a run, in the person's words. */
const ACCOUNT: Record<BrainAgent, string> = {
  claude: `${BRAIN_AGENT_LABELS.claude} subscription`,
  opencode: `${BRAIN_AGENT_LABELS.opencode} account`,
  codex: `${BRAIN_AGENT_LABELS.codex} account`,
};

/** Why the agent cannot write anything up now; null when it can, or when that is not known. */
const cannotRun = (
  state: SetupState | undefined,
  agent: BrainAgent,
): string | null =>
  state === 'signed-out'
    ? `${BRAIN_AGENT_LABELS[agent]} is not signed in`
    : state === 'missing'
      ? `${BRAIN_AGENT_LABELS[agent]} was not found`
      : null;

type Doc = { name: string; path: string };

/** It is in the brain now, by this add or by an earlier one. */
const isIn = (r: AddSourceResult | undefined) =>
  r?.ok === true || r?.reason === 'duplicate';

/**
 * The first start's way to make a brain: one question, documents, one button; the rest of the form is folded. What is
 * given is added once the brain is there. What the brain refuses stays here with its reason, and the person can go on
 * without it.
 */
export function BrainStart({
  connection,
  onDone,
  onMaking,
  onTouched,
  wait,
}: {
  connection: Connection;
  /** The brain is made, and what was given is in it or was left out. */
  onDone: (brain: Brain) => void;
  /** True from the press of Create on, false when no brain was made: until then the project can still change. */
  onMaking?: (making: boolean) => void;
  /** Something was typed or chosen: the page keeps this form in view. */
  onTouched?: () => void;
  /** Why no brain can be made yet. */
  wait?: string | null;
}) {
  const id = useId();
  const { report } = useSetup({ run: true });
  const [text, setText] = useState('');
  const [docs, setDocs] = useState<Doc[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [made, setMade] = useState<{ brain: Brain; agent: BrainAgent } | null>(
    null,
  );
  /** The brain is being made or added to: what was given is on its way and cannot change. */
  const [busy, setBusy] = useState(false);
  const stopped = (agent: BrainAgent) =>
    cannotRun(report?.checks.find((c) => c.id === agent)?.state, agent);

  const attach = (files: File[]) => {
    onTouched?.();
    const lost: string[] = [];
    const next = [...docs];
    for (const f of files) {
      const path = api().pathForFile(f);
      // A mail brings attachments to choose from, which the brain's own page asks about.
      if (guessType(f.name) === 'mail')
        lost.push(`${f.name}: add a mail on the brain’s own page.`);
      else if (!path) lost.push(`${f.name}: not a file on disk`);
      else if (!next.some((d) => d.path === path))
        next.push({ name: f.name, path });
    }
    setDocs(next);
    setProblems(lost);
  };

  /** Puts what was given into the brain; goes on when nothing was refused. */
  const give = async (brain: Brain, agent: BrainAgent) => {
    setBusy(true);
    const opts = { capture: stopped(agent) === null };
    const failed: string[] = [];
    try {
      if (text.trim()) {
        const r = await api().invoke(
          'brain:addText',
          brain.id,
          text,
          TITLE,
          'note',
          undefined,
          undefined,
          opts,
        );
        if (isIn(r)) setText('');
        else if (!r.ok) failed.push(`Your text: ${r.message}`);
      }
      if (docs.length) {
        const results = await api().invoke(
          'brain:addFiles',
          brain.id,
          docs.map((d) => ({ path: d.path, type: guessType(d.name) })),
          undefined,
          opts,
        );
        setDocs(docs.filter((_, i) => !isIn(results[i])));
        results.forEach((r, i) => {
          if (!isIn(r) && !r.ok) failed.push(`${docs[i].name}: ${r.message}`);
        });
      }
    } catch (e) {
      failed.push(errorMessage(e));
    }
    setBusy(false);
    setProblems(failed);
    if (failed.length === 0) onDone(brain);
    else setMade({ brain, agent });
  };

  const sources = (text.trim() ? 1 : 0) + docs.length;
  const question = (agent: BrainAgent, wiki: boolean) => {
    const why = stopped(agent);
    return (
      <div className="brain-start">
        <label htmlFor={`${id}-know`}>{QUESTION}</label>
        <textarea
          id={`${id}-know`}
          className="field"
          rows={4}
          placeholder="For example: we never change the price table by hand."
          value={text}
          readOnly={busy}
          onChange={(e) => {
            onTouched?.();
            setText(e.target.value);
          }}
        />
        {docs.length > 0 && (
          <ul className="brain-start-docs">
            {docs.map((d) => (
              <li key={d.path}>
                {d.name}{' '}
                <button
                  type="button"
                  className="link small"
                  aria-label={`Leave ${d.name} out`}
                  disabled={busy}
                  onClick={() => setDocs(docs.filter((x) => x !== d))}
                >
                  Leave out
                </button>
              </li>
            ))}
          </ul>
        )}
        <label className="btn btn-sm brain-attach">
          Add documents…
          <input
            type="file"
            multiple
            hidden
            disabled={busy}
            aria-label="Add documents…"
            onChange={(e) => {
              attach(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
        </label>
        {problems.length > 0 && (
          <div role="alert" className="conn-status-bad">
            {problems.map((p) => (
              <div key={p}>{p}</div>
            ))}
          </div>
        )}
        {sources > 0 && (
          <p className="small muted">
            {why
              ? `${why}, so Shellie keeps this for now. You can have it written up later on the brain’s own page.`
              : `Your agent writes this up, checks the brain and puts its pages in order: ${runsFor(sources)} runs on your own ${ACCOUNT[agent]}.${docs.length > 0 ? ' A document with pictures can take one more.' : ''}`}
          </p>
        )}
        {wiki && !why && (
          <p className="small muted">
            A wiki with pictures takes one run to describe them.
          </p>
        )}
      </div>
    );
  };

  // The brain is there and something was refused: only that is left to deal with.
  if (made)
    return (
      <div className="brain-start-again">
        {question(made.agent, false)}
        <div className="row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || sources === 0}
            onClick={() => void give(made.brain, made.agent)}
          >
            Add it
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => onDone(made.brain)}
          >
            Go on without it
          </button>
        </div>
      </div>
    );
  return (
    <CreateBrainForm
      key={connection.id}
      connection={connection}
      question={question}
      wait={wait}
      onCreating={(on) => {
        setBusy(on);
        onMaking?.(on);
      }}
      onCreated={give}
    />
  );
}
