import { hhmm } from '../../format';

/** What the person can do about a state; the screen that shows the line knows where each leads. */
export type BotAction =
  | 'new-brain'
  | 'add'
  | 'turn-on'
  | 'bots'
  | 'open-bot'
  | 'change-limit'
  | 'open-cost'
  | 'carry-on'
  | 'share-brain'
  | 'resume-team'
  | 'stop';

/** `work`: this computer is working. `on`: bots are on here. `calm`: nothing to do. `warn`: it waits for the person. `bad`: it stopped. */
export type BotLine = {
  tone: 'work' | 'on' | 'calm' | 'warn' | 'bad';
  text: string;
  sub?: string;
  action?: { kind: BotAction; label: string; botId?: string };
};

/** When something happened, as a person says it: "today 14:02", "yesterday 9:10", "4 Dec, 14:02". */
export function whenWords(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = (x: Date) => x.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day(d) === day(now)) return `today ${hhmm(d)}`;
  if (day(d) === day(yesterday)) return `yesterday ${hhmm(d)}`;
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${hhmm(d)}`;
}

/** Words that start a sentence, further on in one. */
export const inSentence = (says: string): string =>
  says.charAt(0).toLowerCase() + says.slice(1);
