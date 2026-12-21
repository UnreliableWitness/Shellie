import type { BrainView } from '../../../../shared/brain';
import { BrainAzureSection } from '../../../screens/settings/BrainAzureSection';
import { HelpTip } from '../../ui';
import { FolderHelp, LINE } from '../FolderStatus';
import type { SourceAction, SourceRow } from './sourcesModel';
import { WikiChoice } from './WikiChoice';

/** A button the model asks for; `none` or no words is no button (the screen shows the step itself). */
const hasButton = (
  a: { button: string; action: SourceAction } | null,
): a is { button: string; action: SourceAction } =>
  a !== null && a.action !== 'none' && a.button !== '';

/** The selected source: its story, what needs you, its figures in the brain and its main action. */
export function SourceDetail({
  row,
  brain,
  pending,
  onAction,
}: {
  row: SourceRow;
  brain: BrainView;
  /** Whether an action of this row is still under way. */
  pending: (action: SourceAction) => boolean;
  onAction: (action: SourceAction) => void;
}) {
  const azure = row.id === 'azure';
  const button = (
    a: { button: string; action: SourceAction },
    primary: boolean,
  ) => (
    <button
      type="button"
      className={primary ? 'btn btn-primary' : 'btn'}
      disabled={pending(a.action)}
      onClick={() => onAction(a.action)}
    >
      {a.button}
    </button>
  );
  return (
    // "Source: Azure": the Azure section inside is a region of its own, named Azure.
    <section
      className="brain-sources-detail"
      aria-label={`Source: ${row.name}`}
    >
      <div className="brain-sources-detail-head">
        <span
          className={`brain-sources-dot is-${row.tone}`}
          aria-hidden="true"
        />
        <h3>{row.name}</h3>
      </div>
      <p>{row.story}</p>
      {row.elsewhere && (
        <p className="brain-sources-elsewhere muted">{row.elsewhere}</p>
      )}
      {row.needs && (
        <div className="brain-sources-needs">
          <div className="brain-sources-needs-title">Needs you</div>
          {row.teams === undefined ? (
            <div>{row.needs.text}</div>
          ) : (
            <div role="status" tabIndex={-1} className={LINE}>
              {row.needs.text}
            </div>
          )}
          {hasButton(row.needs) && <div>{button(row.needs, true)}</div>}
          {row.teams && (
            <FolderHelp
              key={row.teams}
              brain={brain}
              action={row.teams}
              onScrub={() => onAction('scrub')}
            />
          )}
        </div>
      )}
      {row.id === 'wiki' && !brain.wiki && !brain.archived && (
        <WikiChoice brain={brain} />
      )}
      {azure ? (
        <BrainAzureSection
          brain={brain}
          onUpdateSkills={() => onAction('update-skills')}
        />
      ) : (
        <>
          {row.lines.length > 0 && (
            <div className="brain-sources-lines">
              <div className="brain-sources-caption">In the brain</div>
              {row.lines.map((l) => (
                <div key={l.label} className="brain-sources-line">
                  <span className="brain-sources-line-label">
                    {l.label}
                    <HelpTip label={`what ${l.label} counts`}>{l.help}</HelpTip>
                  </span>
                  <span className="muted">{l.value}</span>
                </div>
              ))}
            </div>
          )}
          {hasButton(row.action) && (
            <div className="brain-sources-actions">
              {button(row.action, !hasButton(row.needs) && !row.teams)}
            </div>
          )}
        </>
      )}
    </section>
  );
}
