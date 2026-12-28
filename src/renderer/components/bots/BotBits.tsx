import { isAuditKey } from '../../../shared/botAudit';
import { isBuildKey } from '../../../shared/botFix';
import { isPrKey, prOfKey, type PrFinding } from '../../../shared/botPr';
import type { BotRisk, BotSize } from '../../../shared/botTags';
import { wikiSaid, type WikiChange } from '../../../shared/botWiki';
import { wordDiff } from './wordDiff';
import type { BotAction, BotLine } from './botWords';

/** The size and risk tags as the board shows them; a high risk is the only one in red. */
export function RiskTags({
  size,
  risk,
}: {
  size: BotSize | null;
  risk: BotRisk | null;
}) {
  if (!size && !risk) return null;
  return (
    <span className="bot-tags">
      {size && <span className="tag tag-muted">size-{size}</span>}
      {risk && (
        <span
          className={`tag ${risk === 'high' ? 'tag-red' : risk === 'medium' ? 'tag-warn' : 'tag-muted'}`}
        >
          risk-{risk}
        </span>
      )}
    </span>
  );
}

/** Why what the person did was refused, said where they did it. */
export const Refused = ({ why }: { why: string | null }) =>
  why === null ? null : (
    <p role="alert" className="small text-red">
      {why}
    </p>
  );

/** One state of the bots: a dot, the words of the board, what the person can do about it. */
export function BotStateLine({
  line,
  onAction,
  busy = false,
  button = false,
}: {
  line: BotLine;
  onAction?: (kind: BotAction, botId?: string) => void;
  busy?: boolean;
  /** The action as a button: on a line of its own, where it is the one thing to do. */
  button?: boolean;
}) {
  const a = line.action;
  return (
    <div className={`bot-line is-${line.tone}`}>
      <span className="bot-dot" aria-hidden="true" />
      <div className="bot-line-words">
        <span>{line.text}</span>
        {line.sub && <span className="muted small">{line.sub}</span>}
      </div>
      {a && onAction && (
        <button
          type="button"
          className={button ? 'btn' : 'link'}
          disabled={busy}
          onClick={() => onAction(a.kind, a.botId)}
        >
          {a.label}
        </button>
      )}
    </div>
  );
}

/** A work item's number, or a pull request's, in the code font, muted. */
/**
 * A work item's or a pull request's number before its title. A build's own id is Azure DevOps' internal one: people
 * know a build by its pipeline and number, which its title has, so only the word shows.
 */
/** An item's number; on GitHub with the repository it counts in (`web#3`, `PR web#3`). */
export const ItemId = ({ id, repo }: { id: number; repo?: string | null }) => {
  // A part of an audit has a name and no number a person knows.
  if (isAuditKey(id)) return null;
  const at = repo ? `${repo}#` : '';
  return (
    <span className="bot-item-id">
      {isBuildKey(id)
        ? 'Build'
        : isPrKey(id)
          ? `PR ${at}${prOfKey(id)}`
          : `${at || '#'}${id}`}
    </span>
  );
};

/** The comments a pull request bot left, or would leave, on lines of the change. */
export function PrFindings({ findings }: { findings: PrFinding[] }) {
  if (findings.length === 0) return null;
  return (
    <ul className="bot-findings" aria-label="Comments on lines">
      {findings.map((f) => (
        <li key={`${f.file}:${f.line}`} className="card bot-finding">
          <span className="bot-item-id">
            {f.file}:{f.line}
          </span>
          <span>{f.says}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The one change a bot made, or would make, to a wiki page: the page, why, and the passage as it was and as it is
 * (a new page or an added passage shows whole). Null change: it found nothing to change.
 */
export function WikiChangeCard({
  change,
  wikiName,
  saved,
}: {
  change: WikiChange | null;
  wikiName: string;
  /** Where the saved page is; null when nothing was saved. */
  saved: { open: (() => void) | null } | null;
}) {
  if (!change)
    return (
      <div className="card bot-failed" role="status">
        <strong>{wikiSaid(null)}</strong>
        <span className="muted">
          Most pull requests change nothing the wiki describes. Nothing was
          saved.
        </span>
      </div>
    );
  return (
    <div className="card keeper-card">
      <strong>
        {change.kind === 'new' ? 'A new page in ' : 'A change to '}
        <span className="keeper-page">{change.page}</span>
        <span className="muted"> · {wikiName}</span>
      </strong>
      <p className="keeper-why">{change.why}</p>
      <span className="bot-rail-label">
        {change.kind === 'new'
          ? 'The new page'
          : change.kind === 'append'
            ? 'Added at the end of the page'
            : 'What changes. The rest of the page stays.'}
      </span>
      <div className="keeper-diff" aria-label="What would change">
        {change.kind === 'replace' ? (
          wordDiff(change.find ?? '', change.text).map((part, i) =>
            part.kind === 'same' ? (
              <span key={i}>{part.text}</span>
            ) : part.kind === 'gone' ? (
              <del key={i}>{part.text}</del>
            ) : (
              <ins key={i}>{part.text}</ins>
            ),
          )
        ) : (
          <ins>{change.text}</ins>
        )}
      </div>
      {saved && (
        <span className="muted small">
          Saved in the wiki. The page&rsquo;s history there has it, and it can
          be taken back there.{' '}
          {saved.open && (
            <button type="button" className="link" onClick={saved.open}>
              Open the page
            </button>
          )}
        </span>
      )}
    </div>
  );
}
