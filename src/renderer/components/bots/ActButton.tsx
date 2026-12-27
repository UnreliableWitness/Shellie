import type { BuildView } from '../../../shared/buildView';
import { BUSY_WORDS, buttonWords, type BuildButton } from './buildWords';
import { openOfTask, type ActPlace, type BuildActs } from './useBuild';

/** One button of a build, wherever it stands. */
export function ActButton({
  b,
  acts,
  button,
  place,
  isMain = false,
}: {
  b: BuildView;
  acts: BuildActs;
  button: BuildButton;
  place: ActPlace;
  isMain?: boolean;
}) {
  const className = isMain ? 'btn btn-primary' : 'btn';
  if (button === 'task' || button === 'changes')
    return (
      <button
        type="button"
        className={className}
        onClick={() => b.taskId && openOfTask(b.taskId, button)}
      >
        {buttonWords(b, button)}
      </button>
    );
  return (
    <button
      type="button"
      className={className}
      disabled={acts.busy !== null || button === acts.asking}
      onClick={() => acts.press(button, place)}
    >
      {acts.busy === button ? BUSY_WORDS[button] : buttonWords(b, button)}
    </button>
  );
}
