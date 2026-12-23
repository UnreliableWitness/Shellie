import type { BuildView } from '../../../shared/buildView';

/**
 * As one word in bash, zsh and PowerShell, which also takes curly quotes for quotes; null for a name that cannot be
 * told safely to all three.
 */
function quoted(text: string): string | null {
  if (/^[\w./:-]+$/.test(text)) return text;
  if (/\p{Cc}/u.test(text)) return null;
  if (!/['‘’‚‛]/.test(text)) return `'${text}'`;
  return /[$`"“”„\\!]/.test(text) ? null : `"${text}"`;
}

/** What the tidying up had done and Shellie took out of the folder, and how a person gets it back. */
export function BuildAside({ b }: { b: BuildView }) {
  if (b.aside.length === 0) return null;
  return (
    <section aria-label="Kept from the tidying up" className="card build-aside">
      <h3>Kept from the tidying up</h3>
      <p>
        When the tidying up ended, and before it put the folder back, Shellie
        kept what was there in git on this computer, also what you had changed
        or added. Run a command in the task’s folder of the repository to get it
        back.
      </p>
      {b.aside.map((a) => {
        const file = a.files.find((f) => quoted(f) !== null);
        const commands = [
          ...(file
            ? [
                ['See one file', `git show ${quoted(`${a.ref}:${file}`)}`],
                ['Get one file', `git checkout ${a.ref} -- ${quoted(file)}`],
              ]
            : []),
          [
            'All of it, as a branch',
            `git branch kept-${b.item.itemId} ${a.ref}`,
          ],
        ];
        return (
          <div key={a.ref} className="build-part">
            <h4>{a.repo}</h4>
            {a.files.length + a.gone.length === 0 && (
              <p>No file is different. What was staged or committed is kept.</p>
            )}
            <ul className="build-names">
              {a.files.map((f) => (
                <li key={f}>{f}</li>
              ))}
              {a.gone.map((f) => (
                <li key={f}>{f} (was deleted)</li>
              ))}
              {a.more > 0 && <li>and {a.more} more</li>}
            </ul>
            {a.loose > 0 && (
              <p className="muted small">
                {a.loose} of these files {a.loose === 1 ? 'was' : 'were'} not
                committed.
              </p>
            )}
            <dl>
              {commands.map(([what, command]) => (
                <div key={what}>
                  <dt className="muted small">{what}</dt>
                  <dd>
                    <code>{command}</code>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        );
      })}
    </section>
  );
}
