import {
  FIELD_WORDS,
  SETTINGS_KEYS,
  type PageSettings,
} from '../../../../shared/projectPages';
import { visibleParts } from '../../../../shared/visibleText';

export type SettingKey = keyof PageSettings;

/** A setting's name on a card, in the words a save's refusals use. */
export const settingWords = (k: SettingKey): string => {
  const words = FIELD_WORDS[k];
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The settings `s` sets, in the page's order. */
export const settingKeys = (s: Partial<PageSettings>): SettingKey[] =>
  SETTINGS_KEYS.filter((k) => s[k] !== undefined && s[k] !== null);

/**
 * Text as it is written, whole: line breaks kept and marked, characters that cannot be seen shown by their number.
 * Always plain text.
 */
export function PlainText({ text }: { text: string }) {
  return (
    <code className="project-setting-text">
      {text === '' ? (
        <span className="muted">(empty)</span>
      ) : (
        visibleParts(text).map((p, i) =>
          p.mark ? (
            <span key={i} className="project-setting-mark">
              {p.text}
            </span>
          ) : (
            p.text
          ),
        )
      )}
    </code>
  );
}

/** One setting's value to read: nothing is cut off. */
export function SettingValue({
  k,
  value,
}: {
  k: SettingKey;
  value: PageSettings[SettingKey] | null;
}) {
  if (value === undefined || value === null)
    return <span className="muted">Not set: Shellie&rsquo;s default</span>;
  if (typeof value === 'boolean')
    return <span>{k === 'agentPackages' ? 'Off' : value ? 'Yes' : 'No'}</span>;
  if (typeof value === 'string') return <PlainText text={value} />;
  if (Array.isArray(value))
    return value.length === 0 ? (
      <span className="muted">None</span>
    ) : (
      <ol className="project-setting-list">
        {value.map((v, i) => (
          <li key={i}>
            <PlainText text={v} />
          </li>
        ))}
      </ol>
    );
  const runs = Object.entries(value);
  return runs.length === 0 ? (
    <span className="muted">None</span>
  ) : (
    <ul className="project-setting-list is-runs">
      {runs.map(([name, command]) => (
        <li key={name}>
          <span className="project-setting-run">
            <PlainText text={name} />
          </span>
          <PlainText text={command} />
        </li>
      ))}
    </ul>
  );
}

/** Settings as a list to read, each with its name. */
export function SettingsList({ settings }: { settings: PageSettings }) {
  return (
    <dl className="project-settings-list small">
      {settingKeys(settings).map((k) => (
        <div key={k}>
          <dt>{settingWords(k)}</dt>
          <dd>
            <SettingValue k={k} value={settings[k]} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export type Side = {
  title: string;
  settings: Partial<PageSettings>;
  /** What to say for a field this side has nothing about; without it, that the default stands. */
  absent?: string;
};

/** The same settings on two sides (or one), each side whole; `note` says a word beside a setting's name. */
export function SettingsBeside({
  keys,
  sides,
  note,
}: {
  keys: SettingKey[];
  sides: Side[];
  note?: (k: SettingKey) => string | null;
}) {
  return (
    <div className="project-settings-beside small">
      {keys.map((k) => (
        <section key={k} aria-label={settingWords(k)}>
          <h4>
            {settingWords(k)}
            {note?.(k) && <span className="muted"> {note(k)}</span>}
          </h4>
          <div className={sides.length > 1 ? 'is-two' : undefined}>
            {sides.map((s) => (
              <div key={s.title} role="group" aria-label={s.title}>
                <span className="muted">{s.title}</span>
                {s.absent && s.settings[k] === undefined ? (
                  <span className="muted">{s.absent}</span>
                ) : (
                  <SettingValue k={k} value={s.settings[k] ?? null} />
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
