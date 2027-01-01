import { BOT_KINDS, type BotCreature } from '../../../shared/bots';
import { STARTABLE, type StartableBot } from '../../../shared/botStart';
import { ThingTile } from '../ui';

// The bots' faces: a symbol of the job per kind of bot, on its own tile (`assets/ART.md`).
const ART = import.meta.glob<string>('../../../../assets/bots/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
});
const urlOf = (creature: BotCreature): string | undefined =>
  Object.entries(ART).find(([p]) => p.endsWith(`/${creature}.svg`))?.[1];

/** A bot's face, as small as an icon. `label` says what the bot does where nothing beside it does. */
export function BotFace({
  creature,
  label = '',
}: {
  creature: BotCreature;
  label?: string;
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
 * The face of a bot a person starts on an item, beside its name. A row only knows the bot's id: its kind is in the
 * project's bots, and else in the id, which starts with it.
 */
export function StartedBotFace({
  botId,
  bots = [],
}: {
  botId: string;
  bots?: readonly StartableBot[];
}) {
  const kind =
    bots.find((b) => b.botId === botId)?.kind ??
    STARTABLE.find((k) => botId.startsWith(k));
  return kind ? (
    <BotFace creature={BOT_KINDS[kind].creature} />
  ) : (
    <ThingTile thing="bots" size={16} />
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
