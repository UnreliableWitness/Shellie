import type { DayLimit } from '../../../../shared/dayLimit';
import { useEffect, useId, useRef, useState } from 'react';
import {
  BUILD_LIMIT_EUR,
  BUILD_LIMIT_MAX,
  BUILD_LIMIT_MIN,
} from '../../../../shared/bots';
import { BUILD_REFUSALS } from '../../../../shared/buildView';
import { api } from '../../../api';
import { parseEuros, parseTokens } from '../../dreams/folders';
import { spacedNumber } from '../../../../shared/text';
import { HelpTip } from '../../ui';
import { Refused } from '../BotBits';
import { useBotActions } from '../useBotActions';

/**
 * In the card that asks for the OK: what the bot's builds may use a day on this computer, a limit of its own beside
 * that of its checks. After the OK it is changed on the page with all limits.
 */
export function BuildLimit({
  project,
  botId,
  limit,
  onProblem,
}: {
  project: string;
  botId: string;
  limit: DayLimit;
  /** Whether what is typed cannot be saved. */
  onProblem?: (is: boolean) => void;
}) {
  const id = useId();
  const { kind, perDay } = limit;
  const text0 = kind === 'eur' ? perDay.toFixed(2) : spacedNumber(perDay);
  const { run, error } = useBotActions(project);
  const [text, setText] = useState(text0);
  const [problem, setProblem] = useState<string | null>(null);
  /** What was saved last, which the page may not show yet. */
  const saved = useRef(perDay);
  useEffect(() => {
    saved.current = perDay;
    setText(text0);
  }, [perDay, text0]);
  const say = (why: string | null) => {
    setProblem(why);
    onProblem?.(why !== null);
  };
  const commit = async () => {
    const n =
      kind === 'eur'
        ? parseEuros(text)
        : parseTokens(text.replaceAll(',', ' '));
    const [min, max] =
      kind === 'eur'
        ? [BUILD_LIMIT_EUR.min, BUILD_LIMIT_EUR.max]
        : [BUILD_LIMIT_MIN, BUILD_LIMIT_MAX];
    if (n === null || n < min || n > max) return say(BUILD_REFUSALS.limit);
    say(null);
    setText(kind === 'eur' ? n.toFixed(2) : spacedNumber(n));
    if (n === saved.current) return;
    const was = saved.current;
    saved.current = n;
    if (
      !(await run(() =>
        api().invoke('bot:buildLimitOf', project, botId, { kind, perDay: n }),
      ))
    )
      saved.current = was;
  };
  const words = `At most this many ${kind === 'eur' ? 'euros' : 'tokens'} a day for builds`;
  const tip = (
    <HelpTip label={words}>
      <p>
        Everything the agents that build and review read and write on this
        computer since midnight, in this project, practice builds too. Checking
        whether an item is clear is not in it: that counts for the bot&rsquo;s
        own limit and the one for all bots.
      </p>
      <p>
        When it is reached the build waits and goes on tomorrow, or when you
        raise it under AI and cost, Limits.
      </p>
    </HelpTip>
  );
  return (
    <div className="bot-build-limit">
      <h3>
        <label htmlFor={id}>{words}</label> {tip}
      </h3>
      <span className="bot-own-limit-row">
        <input
          id={id}
          className="field mono"
          inputMode="numeric"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void commit();
            }
          }}
        />
      </span>
      <Refused why={problem ?? error} />
      <p className="muted small">
        Its own limit: Triage and the other bots keep theirs. The number is a
        guess until real builds have been measured.
      </p>
    </div>
  );
}
