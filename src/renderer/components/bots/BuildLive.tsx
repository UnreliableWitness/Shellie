import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  phaseWords,
  type BuildLive,
  type BuildLogLine,
  type BuildOutput,
} from '../../../shared/buildLive';
import { dateTime } from '../../format';
import { useStore } from '../../store';
import { counted, lastOfAgent, quietWords, took, whole } from './liveWords';
import { useNow } from '../../hooks/useClock';

/** A box that scrolls and stays at its end while the reader is there; one who scrolled up is left alone. */
function useAtEnd<T extends HTMLElement>(
  content: unknown,
  onMove?: (isAtEnd: boolean) => void,
) {
  const box = useRef<T>(null);
  const isAtEnd = useRef(true);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && isAtEnd.current) el.scrollTop = el.scrollHeight;
  }, [content]);
  return {
    ref: box,
    onScroll: () => {
      const el = box.current;
      if (!el) return;
      isAtEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      onMove?.(isAtEnd.current);
    },
  };
}

/** The last lines of the command that runs. Not read out: they come too fast for that. */
function Output({
  out,
  part,
  taskId,
}: {
  out: BuildOutput;
  /** The command of the setup that runs in the tab. */
  part: string | null;
  taskId: string | null;
}) {
  // Only the last lines are kept, so for one who scrolled up the text would go by under what they read.
  const [held, setHeld] = useState<string[] | null>(null);
  const lines = held ?? out.lines;
  const end = useAtEnd<HTMLPreElement>(lines, (isAtEnd) =>
    setHeld((was) => (isAtEnd ? null : (was ?? out.lines))),
  );
  const { terminalId } = out;
  return (
    <div className="build-output">
      {(out.command !== null || (terminalId !== null && taskId !== null)) && (
        <div className="build-output-head">
          {out.command === null ? (
            <code>{part}</code>
          ) : (
            <code>$ {out.command}</code>
          )}
          {terminalId !== null && taskId !== null && (
            <button
              type="button"
              className="btn"
              onClick={() => useStore.getState().openTab(taskId, terminalId)}
            >
              Open the Setup tab
            </button>
          )}
        </div>
      )}
      <pre
        {...end}
        className="bot-log-text"
        tabIndex={0}
        role="region"
        aria-label="What it prints"
      >
        {lines.length === 0
          ? 'It has not printed anything yet.'
          : lines.join('\n')}
      </pre>
    </div>
  );
}

/** What the busy step is at: in words, since when, and what the command or the agent does. */
export function LiveNow({
  live,
  taskId,
}: {
  live: BuildLive;
  taskId: string | null;
}) {
  const { now } = live;
  const at = useNow(now !== null, 1000);
  const last = now && lastOfAgent(live.lines, now);
  // Beside the button that opens it.
  const isInTab = live.output?.terminalId != null && taskId !== null;
  const quiet = now && quietWords(now, at);
  return (
    <div className="build-doing">
      <div className="build-now">
        {/* Read out when it changes; the time that counts beside it is not. */}
        <p role="status">
          {now ? phaseWords(now) : 'Shellie gets the next part ready'}
        </p>
        {now && (
          <span className="muted build-now-time">
            {counted(at - Date.parse(now.since))}
            {now.limitMs !== null && `, at most ${whole(now.limitMs)}`}
          </span>
        )}
      </div>
      {now?.detail && !isInTab && (
        <p className="build-now-part">{now.detail}</p>
      )}
      {last?.did && <p className="build-now-part">{last.did}</p>}
      {last?.said && <p className="muted">&ldquo;{last.said}&rdquo;</p>}
      {quiet && <p className="build-quiet">{quiet}</p>}
      {now && live.output && (
        <Output
          // Another command begins at its end.
          key={[
            now.since,
            live.output.terminalId ?? now.detail,
            live.output.command,
          ].join(' ')}
          out={live.output}
          part={now.detail}
          taskId={taskId}
        />
      )}
    </div>
  );
}

const WHO: Record<BuildLogLine['who'], string> = {
  shellie: 'Shellie',
  builder: 'Builder',
  reviewer: 'Reviewer',
};

const timeOf = (at: string): string =>
  new Date(at).toLocaleTimeString('en-GB', { hour12: false });

const Line = memo(({ l }: { l: BuildLogLine }) => (
  <li className={`build-line is-${l.kind}${l.tone ? ` is-${l.tone}` : ''}`}>
    {l.at === null ? (
      <span />
    ) : (
      <time dateTime={l.at} title={dateTime(l.at)}>
        {timeOf(l.at)}
      </time>
    )}
    <span className="build-line-who">{WHO[l.who]}</span>
    <span className="build-line-text">{l.text}</span>
    <span className="build-line-took">{l.open ? 'now' : took(l.ms)}</span>
  </li>
));
Line.displayName = 'Line';

function Lines({ lines }: { lines: BuildLogLine[] }) {
  const end = useAtEnd<HTMLDivElement>(lines);
  return (
    <>
      {lines[0]?.at === null && (
        <p className="muted small">
          The lines without a time are from before Shellie kept this log.
        </p>
      )}
      {/* Scrolls, so the keyboard must reach it. */}
      <div
        {...end}
        className="build-lines"
        tabIndex={0}
        role="region"
        aria-label="The lines of the log"
      >
        <ol>
          {lines.map((l) => (
            <Line key={l.n} l={l} />
          ))}
        </ol>
      </div>
    </>
  );
}

/** All that went on in the build, a line each, the newest last. */
export function LiveLog({
  live,
  error,
  isOpen,
  onOpen,
}: {
  live: BuildLive | null;
  error: string | null;
  isOpen: boolean;
  onOpen: (open: boolean) => void;
}) {
  const body = (): ReactNode => {
    if (live === null)
      return <p className="muted small">{error ?? 'Loading…'}</p>;
    if (live.lines.length === 0)
      return <p className="muted small">Nothing is written down yet.</p>;
    return <Lines lines={live.lines} />;
  };
  return (
    <section aria-label="The log" className="card build-log">
      <div className="build-log-head">
        <h3>The log</h3>
        <span className="muted small">
          What Shellie and the agents did, the newest last
        </span>
        <button
          type="button"
          className="btn"
          aria-expanded={isOpen}
          aria-label={isOpen ? 'Close the log' : 'Open the log'}
          onClick={() => onOpen(!isOpen)}
        >
          {isOpen ? 'Close' : 'Open'}
        </button>
      </div>
      {isOpen && body()}
    </section>
  );
}
