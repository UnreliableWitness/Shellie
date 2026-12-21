import { useState } from 'react';
import { FIX_UNTESTED, fixStays } from '../../../shared/botFix';
import { removedBotName } from '../../../shared/bots';
import type { BotFixCard, BotsView } from '../../../shared/botView';
import { api } from '../../api';
import { shortDate } from '../../format';
import { BotAvatar } from './BotAvatar';
import { botError } from './useBotActions';

/**
 * A fix's diff for a person: each file's name, then its hunks, added and removed lines in their colours. Git's own
 * header lines (`diff --git`, `index`, `---`, `+++`, modes) are left out.
 */
export function FixDiff({ diff }: { diff: string }) {
  if (diff.trim() === '') return null;
  const lines: { text: string; cls?: string }[] = [];
  // Between a file's `diff --git` line and its first hunk, every line is git's header.
  let header = false;
  for (const line of diff.replace(/\n+$/, '').split('\n')) {
    const file = /^diff --git a\/.* b\/(.*)$/.exec(line);
    if (file) {
      header = true;
      lines.push({ text: file[1], cls: 'fix-file' });
    } else if (line.startsWith('@@')) {
      header = false;
      lines.push({ text: line, cls: 'fix-hunk' });
    } else if (!header)
      lines.push({
        text: line,
        cls: line.startsWith('+')
          ? 'fix-add'
          : line.startsWith('-')
            ? 'fix-del'
            : undefined,
      });
  }
  return (
    <pre className="fix-diff" aria-label="The change">
      {lines.map((l, i) => (
        // The lines of one diff never move.
        <span key={i} className={l.cls}>
          {l.text}
          {'\n'}
        </span>
      ))}
    </pre>
  );
}

/** What a fix is: the step that failed, why, the files, the change. Shared by the card and a run's page. */
export function FixBody({
  fix,
  diff,
}: {
  fix: Pick<BotFixCard, 'step' | 'why' | 'files' | 'left'>;
  diff: string;
}) {
  return (
    <>
      <p className="keeper-why">{fix.why}</p>
      {fix.files.length > 0 && (
        <p className="muted small fix-files">
          Changes{' '}
          {fix.files.map((f) => (
            <span key={f} className="mono">
              {f}
            </span>
          ))}
        </p>
      )}
      {fix.left.length > 0 && (
        <p className="muted small fix-files">
          Left as they were{' '}
          {fix.left.map((f) => (
            <span key={f} className="mono">
              {f}
            </span>
          ))}
        </p>
      )}
      <FixDiff diff={diff} />
    </>
  );
}

/** A fix that waits; `inRow`: opened from its row on the Bots page, which already shows the bot and what it is. */
export function FixCard({
  project,
  fix,
  creature,
  name,
  inRow = false,
  onActed,
}: {
  project: string;
  fix: BotFixCard;
  creature: BotsView['bots'][number]['creature'];
  name: string;
  inRow?: boolean;
  /** After a push, an open or a discard went through (a run's page reads the run again). */
  onActed?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const stale = fix.state === 'stale';
  const onPr = fix.prId !== null;
  const act = async (what: 'push' | 'open' | 'discard') => {
    if (busy) return;
    setBusy(true);
    setSaid(null);
    try {
      const r = await api().invoke('bot:fix', project, fix.runId, what);
      if (!r.ok) setSaid(r.reason);
      else onActed?.();
    } catch (e) {
      setSaid(botError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <article
      className={inRow ? 'keeper-card is-in-row' : 'card keeper-card'}
      aria-label={`Fix for build ${fix.buildNumber}`}
    >
      <header className="keeper-head">
        {!inRow && <BotAvatar creature={creature} size={32} />}
        <div className="keeper-head-words">
          {!inRow && (
            <strong>
              A fix for <span className="keeper-page">{fix.step}</span>
              {stale && <span className="tag tag-warn fix-stale">Stale</span>}
            </strong>
          )}
          <span className="muted small">
            <a href={fix.url} target="_blank" rel="noreferrer">
              {fix.pipeline} {fix.buildNumber}
            </a>
            {' · '}
            <span className="mono">{fix.branch}</span>
            {onPr && ` · pull request ${fix.prId}`}
            {' · '}
            {name}, {shortDate(fix.at)}
          </span>
        </div>
      </header>
      <FixBody fix={fix} diff={fix.diff} />
      {said && (
        <p role="alert" className="text-red small">
          {said}
        </p>
      )}
      <div className="actions">
        <span className="muted small keeper-note">
          {stale
            ? 'The branch moved since this fix was made.'
            : `${FIX_UNTESTED} ${fixStays(onPr)}`}
        </span>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void act('discard')}
        >
          Discard
        </button>
        {!stale && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void act(onPr ? 'push' : 'open')}
          >
            {onPr ? `Push to ${fix.branch}` : 'Open a pull request'}
          </button>
        )}
      </div>
    </article>
  );
}

/** The fixes that wait on this computer, oldest first. Nothing when there is none. */
export function FixesWaiting({
  project,
  view,
}: {
  project: string;
  view: BotsView;
}) {
  if (view.fixes.length === 0) return null;
  return (
    <div className="keeper-waiting">
      {view.fixes.map((f) => {
        const card = view.bots.find((b) => b.bot.id === f.botId);
        return (
          <FixCard
            key={f.runId}
            project={project}
            fix={f}
            creature={card?.creature ?? 'shrimp'}
            name={card?.bot.name ?? removedBotName(f)}
          />
        );
      })}
    </div>
  );
}
