import { useState, type ReactNode } from 'react';
import { botModelLabel, botModelOf } from '../../../shared/bots';
import type { BrainView } from '../../../shared/brain';
import {
  BRAIN_WORK,
  chosenWorkModel,
  type BrainWork,
} from '../../../shared/brainWork';
import type { Connection } from '../../../shared/types';
import { useBrains } from '../../hooks/useBrains';
import { useStore } from '../../store';
import { AgentPicker } from '../bots/AgentPicker';
import { useBots } from '../bots/useBots';
import { Band } from '../home/Band';
import { HelpTip } from '../ui/HelpTip';
import { BrainModels, brainRunsOn } from './BrainModels';

function Row({
  name,
  runsOn,
  children,
}: {
  name: string;
  runsOn: string;
  /** Where it is changed, shown once asked for. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li className="model-row">
      <div className="model-line">
        <span>{name}</span>
        <span className="muted">{runsOn}</span>
        <button
          type="button"
          className="link"
          aria-expanded={open}
          aria-label={`${open ? 'Close' : 'Change'} the model of ${name}`}
          onClick={() => setOpen(!open)}
        >
          {open ? 'Close' : 'Change'}
        </button>
      </div>
      {open && <div className="model-edit">{children}</div>}
    </li>
  );
}

function runsOnWords(b: BrainView): string {
  const own = BRAIN_WORK.filter((w: BrainWork) =>
    chosenWorkModel(b.options, w),
  ).length;
  return own === 0
    ? brainRunsOn(b)
    : `${brainRunsOn(b)}, another for ${own} kind${own === 1 ? '' : 's'} of work`;
}

function ProjectBots({ connection }: { connection: Connection }) {
  const view = useBots(connection.id);
  if (!view?.settings.enabled) return null;
  return view.bots.map(({ bot }) => {
    const model = botModelOf(view.settings, bot.id);
    return (
      <Row
        key={bot.id}
        name={bot.name}
        runsOn={`${model ? botModelLabel(model) : 'No agent chosen yet'}, in ${connection.name}`}
      >
        <AgentPicker
          project={connection.id}
          view={view}
          botId={bot.id}
          from="models"
        />
      </Row>
    );
  });
}

/** The agent and model of every brain and bot on this computer, each changed where it stands. */
export function Models() {
  const brains = useBrains().filter((b) => !b.archived);
  const connections = useStore((s) => s.connections);
  return (
    <Band title="Models">
      <p>
        What each brain and bot runs on, on this computer.{' '}
        <HelpTip label="Models">
          <p>
            A model you pick is tried with one short question and kept only when
            it answers.
          </p>
          <p>A dream runs on the model of the brain it dreams for.</p>
        </HelpTip>
      </p>
      {brains.length === 0 ? (
        <p className="muted">
          No brain yet. A project gets one in its settings.
        </p>
      ) : (
        <ul className="model-list">
          {brains.map((b) => (
            <Row key={b.id} name={`Brain ${b.name}`} runsOn={runsOnWords(b)}>
              <BrainModels brain={b} />
            </Row>
          ))}
          {connections.map((c) => (
            <ProjectBots key={c.id} connection={c} />
          ))}
        </ul>
      )}
    </Band>
  );
}
