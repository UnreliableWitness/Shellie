import { api, tryInvoke } from '../../api';
import { useCopied } from '../../hooks/useCopied';
import { useStore } from '../../store';

/** The way by hand: the vendor's download page, and the command to run in a terminal of one's own. */
export function ManualWay({
  url,
  commandLine,
}: {
  url: string | null;
  commandLine: string | null;
}) {
  const notify = useStore((s) => s.notify);
  const { copied, copy } = useCopied();
  return (
    <>
      {url && (
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() =>
            void tryInvoke(
              () => api().invoke('shell:openExternal', url),
              notify,
            )
          }
        >
          Open download page
        </button>
      )}
      {commandLine && (
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => void copy(commandLine)}
        >
          {copied === null ? 'Copy command' : 'Copied'}
        </button>
      )}
    </>
  );
}
