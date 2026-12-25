import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { BuildView } from '../../../shared/buildView';
import { botsView, implementerCard } from '../../test-helpers/botFixtures';
import { sampleBuild } from '../../test-helpers/buildFixtures';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { BuildAsked } from './BuildAsked';
import { botNeedsForList } from './botNeeds';
import { buildHead } from './buildWords';

const askedOf = (
  state: NonNullable<BuildView['asked']>['state'],
  comments = 2,
): BuildView => ({
  ...sampleBuild('opened'),
  asked: { state, round: 1, comments, reason: 'Which of the two?' },
});

describe('comments on an open pull request of a build', () => {
  it('ask for the person, who says that they have it', async () => {
    const b = askedOf('person');
    const { calls } = installFakeApi({
      'build:askedSeen': () => ({ ok: true }),
    });
    const onActed = vi.fn();
    render(<BuildAsked project="p" b={b} onActed={onActed} />);
    expect(screen.getByText('Which of the two?')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /I have it/ }));
    expect(calls.map((c) => [c.channel, ...c.args])).toEqual([
      ['build:askedSeen', 'p', b.id],
    ]);
    expect(onActed).toHaveBeenCalledOnce();
  });

  it.each(['working', 'answered', 'seen'] as const)(
    'show no card when %s',
    (state) => {
      installFakeApi({});
      const { container } = render(
        <BuildAsked project="p" b={askedOf(state)} onActed={vi.fn()} />,
      );
      expect(container).toBeEmptyDOMElement();
    },
  );

  it('are in the list of what waits for the person until that', () => {
    const texts = (b: BuildView) =>
      botNeedsForList(botsView({ bots: [implementerCard()], builds: [b] })).map(
        (n) => n.text,
      );
    expect(texts(askedOf('person'))).toEqual([
      expect.stringContaining('a comment on its pull request needs you'),
    ]);
    expect(texts(askedOf('seen'))).toEqual([]);
  });

  it('are told in the head of the page', () => {
    expect(JSON.stringify(buildHead(askedOf('answered', 1)))).toContain(
      'It changed it after a comment, and answered on the pull request.',
    );
    const going: BuildView = {
      ...askedOf('working', 3),
      state: 'running',
      waits: null,
    };
    expect(JSON.stringify(buildHead(going))).toContain(
      'Changing it after 3 comments',
    );
  });
});
