import { useId } from 'react';
import type { TrackerProvider } from '../../shared/trackers';

export type ProviderChoice = TrackerProvider | 'none';

const CARDS: {
  value: ProviderChoice;
  title: string;
  text: string;
}[] = [
  {
    value: 'azure-devops',
    title: 'Azure DevOps',
    text: 'Work items, sprints, Azure Repos pull requests',
  },
  {
    value: 'github',
    title: 'GitHub',
    text: 'Issues, a Projects board and pull requests',
  },
  {
    value: 'none',
    title: 'No tracker',
    text: 'Blank tasks on a branch, no write-back',
  },
];

/** Where work items live: Azure DevOps, GitHub or no tracker at all. */
export function ProviderPicker({
  value,
  onChange,
}: {
  value: ProviderChoice;
  onChange: (value: ProviderChoice) => void;
}) {
  const name = useId();
  return (
    <div className="provider-picker" role="radiogroup" aria-label="Tracker">
      {CARDS.map((c) => (
        <label
          key={c.value}
          className={`provider-card${value === c.value ? ' selected' : ''}`}
        >
          <input
            type="radio"
            name={name}
            checked={value === c.value}
            onChange={() => onChange(c.value)}
          />
          <span className="provider-card-text">
            <strong>{c.title}</strong>
            <span className="small muted">{c.text}</span>
          </span>
        </label>
      ))}
    </div>
  );
}
