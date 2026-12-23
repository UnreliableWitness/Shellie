import { useEffect, useState } from 'react';
import { api } from '../../../api';
import { Refused } from '../BotBits';
import { useBotActions } from '../useBotActions';

/** Whether the bot's agent tidies up its change before the review, on this computer. */
export function TidyUp({
  project,
  botId,
  isOn,
}: {
  project: string;
  botId: string;
  isOn: boolean;
}) {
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
        The agent goes over its own change once more and makes it simpler. When
        the tests fail after that, Shellie goes back to the version before. It
        costs more time and tokens.
      </span>
    </div>
  );
}
