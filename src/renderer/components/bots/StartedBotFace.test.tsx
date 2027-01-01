import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { BOT_KINDS } from '../../../shared/bots';
import { BotFace, StartedBotFace } from './BotAvatar';

const src = (el: HTMLElement) => el.querySelector('img')?.getAttribute('src');
const faceOf = (kind: 'triage' | 'implementer') =>
  src(render(<BotFace creature={BOT_KINDS[kind].creature} />).container);

it('is the face of its kind, by the bot’s kind or else its id, and says nothing itself', () => {
  const known = {
    botId: 'my-own',
    name: 'Mine',
    kind: 'triage' as const,
    practising: false,
    why: null,
  };
  const byKind = render(<StartedBotFace botId="my-own" bots={[known]} />);
  expect(faceOf('triage')).not.toBe(faceOf('implementer'));
  expect(src(byKind.container)).toBe(faceOf('triage'));
  expect(byKind.container.querySelector('img')?.alt).toBe('');
  const byId = render(<StartedBotFace botId="implementer" />);
  expect(src(byId.container)).toBe(faceOf('implementer'));
});

it('of a bot nobody knows any more is the tile of the bots', () => {
  const { container } = render(<StartedBotFace botId="gone" />);
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelector('svg')).not.toBeNull();
});
