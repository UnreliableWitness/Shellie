/**
 * A refused save, in the save's own words. After a refusal about a colleague's change, "Load their version, keep my
 * changes" reads the page anew and keeps what the person changed (main's sentence names this button); any other
 * refusal keeps the edit as it is. The forms and a part's settings show the same button.
 */
export function SaveRefused({
  text,
  onLoadAgain,
}: {
  text: string;
  onLoadAgain?: () => void;
}) {
  return (
    <div className="brain-project-note small">
      <p className="brain-error" role="alert">
        {text}
      </p>
      {onLoadAgain && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onLoadAgain}
        >
          Load their version, keep my changes
        </button>
      )}
    </div>
  );
}
