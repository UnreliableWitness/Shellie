import { useEffect, useState } from 'react';
import { api } from '../../../api';
import { Refused } from '../BotBits';
import { useStore } from '../../../store';
import { useBotActions } from '../useBotActions';

/** Whether the bot's agent tidies up its change before the review: a rule in the brain, so for the whole team. */
export function TidyUp({
  project,
  botId,
  isOn,
  brainId,
}: {
  project: string;
  botId: string;
  isOn: boolean;
  brainId: string | null;
}) {
  const go = useStore((s) => s.go);
  const { run, error } = useBotActions(project);
  const [isTicked, setTicked] = useState(isOn);
  useEffect(() => setTicked(isOn), [isOn]);
  const change = async (on: boolean) => {
    setTicked(on);
    if (!(await run(() => api().invoke('bot:tidyOf', project, botId, on))))
      setTicked(!on);
  };
  return (
    <div className="bot-own-limit">
      <label className="checkbox">
        <input
          type="checkbox"
          checked={isTicked}
          onChange={(e) => void change(e.target.checked)}
        />
        <span>Tidy up the change before the review</span>
      </label>
      <Refused why={error} />
      <span className="muted small">
        A way of working in the brain, for the whole team: the agent goes over
        its change once. When the tests fail then, Shellie goes back to the
        version before. It takes more time and tokens.
      </span>
      {isTicked && brainId && (
        <button
          type="button"
          className="link small"
          onClick={() => go({ kind: 'brain', brainId, focus: 'ways' })}
        >
          See or change what it does
        </button>
      )}
    </div>
  );
}
