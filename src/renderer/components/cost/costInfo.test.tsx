import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EXPORTS_INFO, KIND_INFO, TIME_INFO } from './costInfo';

describe('what the Cost page says of a build of the Implementer', () => {
  it.each([
    ['Time', TIME_INFO],
    ['the exports', EXPORTS_INFO],
  ])(
    'the hours in one nobody used yet count, though its AI use does not (%s)',
    (_, info) => {
      const { container } = render(info);
      expect(container).toHaveTextContent(
        'A build of the Implementer that nobody used yet is different: its AI use is left out, but the hours of the person and of the agents in their tabs count.',
      );
    },
  );

  it('what is used while a person had it is the person’s, not the bot’s', () => {
    expect(KIND_INFO.person).toContain(
      'in a build of the Implementer while a person had it',
    );
    expect(KIND_INFO.bot).toContain('but for the time a person had one');
  });
});
