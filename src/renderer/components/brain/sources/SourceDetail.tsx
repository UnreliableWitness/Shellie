import { useState } from 'react';
import type { BrainView } from '../../../../shared/brain';
import { followsWiki } from '../../../../shared/brainWiki';
import { BrainAzureSection } from '../../../screens/settings/BrainAzureSection';
import { ServiceRepositories } from '../../../screens/settings/ServiceRepositories';
import { HelpTip } from '../../ui';
import { trackBrain } from '../brainActions';
import { FolderHelp, LINE } from '../FolderStatus';
import type { SourceAction, SourceRow } from './sourcesModel';
import { SiteSignIn } from '../confluence/SiteSignIn';
import { WikiChoice } from './WikiChoice';

/** A button the model asks for; `none` or no words is no button (the screen shows the step itself). */
const hasButton = <T extends { button: string; action: SourceAction }>(
  a: T | null,
): a is T => a !== null && a.action !== 'none' && a.button !== '';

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
  onAction: (action: SourceAction, lost?: number) => void;
}) {
  const azure = row.id === 'azure';
  /** The Confluence sign-in form is open: for this brain, until another one is shown. */
  const [signingIn, setSigningIn] = useState<string | null>(null);
  const button = (
    a: { button: string; action: SourceAction; lost?: number },
    primary: boolean,
  ) => (
    <button
      type="button"
      className={primary ? 'btn btn-primary' : 'btn'}
      disabled={pending(a.action)}
      onClick={() =>
        a.action === 'connect-confluence'
          ? setSigningIn(brain.id)
          : onAction(a.action, a.lost)
      }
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
          {hasButton(row.needs) && (
            <div className="row">
              {button(row.needs, true)}
              {row.needs.also && button(row.needs.also, false)}
            </div>
          )}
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
      {row.id === 'wiki' && !followsWiki(brain) && !brain.archived && (
        <WikiChoice brain={brain} />
      )}
      {row.id === 'wiki' &&
        brain.confluence &&
        !row.elsewhere &&
        !brain.archived && (
          <SiteSignIn
            siteUrl={brain.confluence.siteUrl}
            email={brain.confluenceEmail}
            refused={row.needs?.action === 'connect-confluence'}
            open={signingIn === brain.id}
            onOpen={(open) => setSigningIn(open ? brain.id : null)}
            onConnected={() => {
              trackBrain('sources-action', {
                step: 'connect-confluence',
                source: 'wiki',
              });
              onAction('refresh-wiki');
            }}
          />
        )}
      {azure ? (
        <>
          <BrainAzureSection
            brain={brain}
            onUpdateSkills={() => onAction('update-skills')}
          />
          <ServiceRepositories key={brain.id} brain={brain} />
        </>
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
