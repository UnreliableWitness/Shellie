import { isBuildKey } from '../../../shared/botFix';
import { isPrKey, prOfKey, type PrFinding } from '../../../shared/botPr';
import type { BotRisk, BotSize } from '../../../shared/botTags';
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

/** One state of the bots: a dot, the words of the board, what the person can do about it. */
export function BotStateLine({
  line,
  onAction,
  busy = false,
}: {
  line: BotLine;
  onAction?: (kind: BotAction, botId?: string) => void;
  busy?: boolean;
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
          className="link"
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
export const ItemId = ({ id }: { id: number }) => (
  <span className="bot-item-id">
    {isBuildKey(id) ? 'Build' : isPrKey(id) ? `PR ${prOfKey(id)}` : `#${id}`}
  </span>
);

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
