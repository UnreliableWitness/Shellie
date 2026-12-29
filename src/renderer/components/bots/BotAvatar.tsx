import type { BotCreature } from '../../../shared/bots';

// The bots' faces: a symbol of the job per kind of bot, on its own tile (`assets/ART.md`).
const ART = import.meta.glob<string>('../../../../assets/bots/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
});
const urlOf = (creature: BotCreature): string | undefined =>
  Object.entries(ART).find(([p]) => p.endsWith(`/${creature}.svg`))?.[1];

/** A bot's face by itself, as small as an icon. `label` says what the bot does, as nothing beside it does. */
export function BotFace({
  creature,
  label,
}: {
  creature: BotCreature;
  label: string;
}) {
  return (
    <img
      className="bot-face-icon"
      src={urlOf(creature)}
      alt={label}
      width={16}
      height={16}
    />
  );
}

/**
 * A bot's face. Decoration: the bot's name is always next to it. `dim` for a bot that does not run on
 * this computer.
 */
export function BotAvatar({
  creature,
  size = 40,
  dim = false,
}: {
  creature: BotCreature;
  size?: 24 | 32 | 40 | 64;
  dim?: boolean;
}) {
  const url = urlOf(creature);
  return (
    <span
      className={`bot-avatar${dim ? ' is-dim' : ''}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {url && <img src={url} alt="" width={size} height={size} />}
    </span>
  );
}
