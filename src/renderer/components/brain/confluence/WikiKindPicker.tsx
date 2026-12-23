import { useId, useState } from 'react';
import type { WikiChoice } from '../../../../shared/brain';
import { isConfluence } from '../../../../shared/brainWiki';
import { azureOnly } from '../../../../shared/trackers';
import type { Connection } from '../../../../shared/types';
import { WikiRootPicker } from '../WikiRootPicker';
import { ConfluencePicker } from './ConfluencePicker';

type Kind = 'none' | 'azure' | 'confluence';
const LABELS: Record<Kind, string> = {
  none: 'No wiki',
  azure: 'Azure DevOps',
  confluence: 'Confluence',
};

/**
 * Which wiki a brain follows: one of an Azure DevOps project's own, or a part of Confluence, which a GitHub project can
 * follow too. `optional`: a new brain, which may follow none.
 */
export function WikiKindPicker({
  connection,
  project,
  value,
  onChange,
  disabled = false,
  projectPending = false,
  optional = false,
  shared = false,
  keeper = null,
}: {
  connection: Connection;
  project: string;
  value: WikiChoice | null;
  onChange: (choice: WikiChoice | null) => void;
  disabled?: boolean;
  /** The project is still being typed: its wikis are not the ones shown. */
  projectPending?: boolean;
  optional?: boolean;
  shared?: boolean;
  /** The colleague whose computer keeps the brain: Confluence is theirs to choose. */
  keeper?: string | null;
}) {
  const name = useId();
  const azure = azureOnly(connection);
  const kinds: Kind[] = azure
    ? ['azure', 'confluence']
    : optional
      ? ['none', 'confluence']
      : ['confluence'];
  const [kind, setKind] = useState<Kind>(kinds[0]);
  const keeperOnly = keeper && (
    <p className="small muted">
      Only {keeper} can choose Confluence for this brain.
    </p>
  );
  return (
    <>
      {kinds.length > 1 ? (
        <div className="wiki-picker">
          <span id={name} className="conn-label">
            Which wiki
          </span>
          <div className="wiki-kinds" role="radiogroup" aria-labelledby={name}>
            {kinds.map((k) => (
              <label key={k} className="checkbox">
                <input
                  type="radio"
                  name={name}
                  checked={kind === k}
                  disabled={disabled || (k === 'confluence' && !!keeper)}
                  onChange={() => {
                    setKind(k);
                    onChange(null);
                  }}
                />
                {LABELS[k]}
              </label>
            ))}
          </div>
          {keeperOnly}
        </div>
      ) : (
        keeperOnly
      )}
      {kind === 'azure' ? (
        <WikiRootPicker
          connectionId={connection.id}
          project={project}
          value={value && !isConfluence(value) ? value : null}
          onChange={onChange}
          disabled={disabled || projectPending}
        />
      ) : null}
      {kind === 'confluence' && !keeper ? (
        <>
          <ConfluencePicker
            value={value && isConfluence(value) ? value : null}
            onChange={onChange}
            disabled={disabled}
          />
          <div className="wiki-picker">
            <p className="small muted">
              Everyone who shares this brain can read what is copied. Pages only
              some people may view in Confluence are left out.
            </p>
            {shared ? (
              <p className="small muted">
                Colleagues need the latest Shellie to see this wiki in Sources.
              </p>
            ) : null}
          </div>
        </>
      ) : null}
    </>
  );
}
