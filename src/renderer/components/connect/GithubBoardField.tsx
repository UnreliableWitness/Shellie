import type { Channels } from '../../../shared/ipc';
import type { GithubBoard } from '../../../shared/types';
import { BusyBar } from '../brain/BusyBar';
import { LinkedText } from './LinkedText';

type Boards = Channels['github:connect:boards']['result'];

const NO_STATUS =
  'This board has no Status field, so Shellie will not move issues on start.';

/** The board of a GitHub project: No board first, then the owner's open boards; while they are read, a bar. */
export function GithubBoardField({
  owner,
  boards,
  failed,
  value,
  chosen,
  onChange,
}: {
  owner: string;
  /** Null while they are read. */
  boards: Boards | null;
  /** Reading them failed: the error shows under the card, not here. */
  failed: boolean;
  value: number | null;
  chosen: GithubBoard | null;
  onChange: (number: number | null) => void;
}) {
  return (
    <>
      <label htmlFor="github-board" className="muted">
        Board
      </label>
      {boards ? (
        <div>
          <select
            id="github-board"
            className="field"
            value={value ?? ''}
            onChange={(e) =>
              onChange(e.target.value ? Number(e.target.value) : null)
            }
          >
            <option value="">No board</option>
            {boards.boards.map((b) => (
              <option key={b.number} value={b.number}>
                {b.title}
              </option>
            ))}
          </select>
          {chosen && !chosen.statusFieldId && (
            <p className="small muted">{NO_STATUS}</p>
          )}
          {boards.boards.length === 0 && !boards.note && (
            <p className="small muted">
              {owner} has no Projects boards. You can connect without one.
            </p>
          )}
          {boards.note && (
            <p className="connect-warn small" role="note">
              <LinkedText text={boards.note} />
            </p>
          )}
        </div>
      ) : failed ? (
        <span />
      ) : (
        <BusyBar text={`Reading the boards of ${owner}…`} />
      )}
    </>
  );
}
