import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Guide } from './Guide';
import type { GuideStep } from './guideSteps';

const steps = (...s: GuideStep['state'][]): GuideStep[] =>
  s.map((state, i) => ({ id: `s${i}`, title: `Step ${i}`, state }));

describe('Guide', () => {
  it('is an ordered list with a label', () => {
    render(
      <Guide label="Share" steps={steps('done', 'now')}>
        {() => null}
      </Guide>,
    );
    const list = screen.getByRole('list', { name: 'Share' });
    expect(list.tagName).toBe('OL');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });
  it('names each state for a screen reader', () => {
    render(
      <Guide label="Share" steps={steps('done', 'now', 'problem', 'todo')}>
        {() => null}
      </Guide>,
    );
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Done');
    expect(items[1]).toHaveTextContent('Now');
    expect(items[2]).toHaveTextContent('Needs you');
    expect(items[3]).toHaveTextContent('Later');
  });
  it('marks the open step and draws a body only for it', () => {
    render(
      <Guide label="Share" steps={steps('done', 'problem', 'todo')}>
        {(s) => <p>body of {s.id}</p>}
      </Guide>,
    );
    const items = screen.getAllByRole('listitem');
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[0]).not.toHaveAttribute('aria-current');
    expect(screen.getByText('body of s1')).toBeInTheDocument();
    expect(screen.queryByText('body of s0')).toBeNull();
    expect(screen.queryByText('body of s2')).toBeNull();
  });
  it('shows the note under the title', () => {
    render(
      <Guide
        label="Share"
        steps={[{ id: 'a', title: 'A', note: 'Looking…', state: 'now' }]}
      >
        {() => null}
      </Guide>,
    );
    expect(screen.getByText('Looking…')).toBeInTheDocument();
  });
  it('says politely when a step ticks itself, not on the first draw', () => {
    const { rerender } = render(
      <Guide label="Share" steps={steps('now', 'todo')}>
        {() => null}
      </Guide>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('');
    rerender(
      <Guide label="Share" steps={steps('done', 'now')}>
        {() => null}
      </Guide>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Step 0: done');
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
  });
});
