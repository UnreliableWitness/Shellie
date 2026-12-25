import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Looked } from '../../../shared/botLook';
import { sampleBuild } from '../../test-helpers/buildFixtures';
import { BuildLooked } from './BuildLooked';

const LOOKED: Looked = {
  came: 'found',
  found: 'Sum fails 31 times.',
  why: null,
  asks: [
    {
      log: 'dev/shop',
      question: 'failed-requests',
      hours: 48,
      word: 'Sum',
      at: '2026-12-25T10:00:00.000Z',
    },
  ],
  at: '2026-12-25T10:01:00.000Z',
};
const show = (looked: Looked | null) =>
  render(<BuildLooked b={{ ...sampleBuild('building'), looked }} />);

describe('what a build saw in the log', () => {
  it('says what it asked and found', () => {
    show(LOOKED);
    expect(screen.getByText('Sum fails 31 times.')).toBeVisible();
    expect(
      screen.getByText(/Failed requests of dev\/shop, last 48 h, with “Sum”/),
    ).toBeVisible();
  });
  it('says why it could not', () => {
    show({
      ...LOOKED,
      came: 'failed',
      found: null,
      why: 'Not signed in.',
      asks: [],
    });
    expect(screen.getByText(/It could not look/)).toBeVisible();
    expect(screen.getByText('Not signed in.')).toBeVisible();
  });
  it('is not there when it did not look', () => {
    expect(show(null).container).toBeEmptyDOMElement();
  });
});
