import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { botsView, implementerCard } from '../../../test-helpers/botFixtures';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { AnswersComments } from './AnswersComments';

describe('the card of the comments on its pull requests', () => {
  it.each([
    [{}, 'Let it answer comments', true],
    [{ implementer: '2026-12-25T10:00:00.000Z' }, 'Stop this', false],
  ])('is switched by a person', async (answers, name, on) => {
    const { calls } = installFakeApi({ 'bot:answersOf': () => undefined });
    const view = botsView({ bots: [implementerCard()] });
    render(
      <AnswersComments
        project="p"
        view={{ ...view, settings: { ...view.settings, answers } }}
        botId="implementer"
      />,
    );
    await userEvent.click(screen.getByRole('button', { name }));
    expect(calls.map((c) => [c.channel, ...c.args])).toEqual([
      ['bot:answersOf', 'p', 'implementer', on],
    ]);
  });
});
