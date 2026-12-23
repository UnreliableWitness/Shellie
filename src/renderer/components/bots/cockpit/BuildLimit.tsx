import { useEffect, useId, useRef, useState } from 'react';
import { BUILD_LIMIT_MAX, BUILD_LIMIT_MIN } from '../../../../shared/bots';
import { BUILD_REFUSALS } from '../../../../shared/buildView';
import { api } from '../../../api';
import { parseTokens, spacedNumber } from '../../dreams/folders';
import { HelpTip } from '../../ui';
import { Refused } from '../BotBits';
import { useBotActions } from '../useBotActions';

/** The tokens a day the bot's builds may use on this computer. It is a limit of its own, beside that of its checks. */
export function BuildLimit({
  project,
  botId,
  limit,
  card = false,
  onProblem,
}: {
  project: string;
  botId: string;
  limit: { perDay: number; used: number };
  /** In the card that asks for the OK, where the number is explained and nothing was used yet. */
  card?: boolean;
  /** Whether what is typed cannot be saved. */
  onProblem?: (is: boolean) => void;
}) {
  const id = useId();
  const { perDay, used } = limit;
  const { run, error } = useBotActions(project);
  const [text, setText] = useState(spacedNumber(perDay));
  const [problem, setProblem] = useState<string | null>(null);
  /** What was saved last, which the page may not show yet. */
  const saved = useRef(perDay);
  useEffect(() => {
    saved.current = perDay;
    setText(spacedNumber(perDay));
  }, [perDay]);
  const say = (why: string | null) => {
    setProblem(why);
    onProblem?.(why !== null);
  };
  const commit = async () => {
    const n = parseTokens(text.replaceAll(',', ' '));
    if (n === null || n < BUILD_LIMIT_MIN || n > BUILD_LIMIT_MAX)
      return say(BUILD_REFUSALS.limit);
    say(null);
    setText(spacedNumber(n));
    if (n === saved.current) return;
    const was = saved.current;
    saved.current = n;
    if (!(await run(() => api().invoke('bot:buildLimitOf', project, botId, n))))
      saved.current = was;
  };
  const words = card
    ? 'At most this many tokens a day for builds'
    : 'Limit for its builds';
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
        raise it. Between 1 million and 200 million.
      </p>
    </HelpTip>
  );
  return (
    <div className={card ? 'bot-build-limit' : 'bot-own-limit'}>
      {card ? (
        <h3>
          <label htmlFor={id}>{words}</label> {tip}
        </h3>
      ) : (
        <label htmlFor={id}>{words}</label>
      )}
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
        {!card && <span className="muted small">tokens a day</span>}
      </span>
      <Refused why={problem ?? error} />
      {card ? (
        <p className="muted small">
          Its own limit: Triage and the other bots keep theirs. The number is a
          guess until real builds have been measured.
        </p>
      ) : (
        <span className="muted small">
          Its builds used {spacedNumber(used)} tokens today. {tip}
        </span>
      )}
    </div>
  );
}
