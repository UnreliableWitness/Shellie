import { expect, it } from 'vitest';
import { BrainOptionsSchema } from '../../shared/brain';
import { secondOf } from './second';

const of = (options: object, templatesVersion = 99) => ({
  templatesVersion,
  options: BrainOptionsSchema.parse(options),
});
const room = () => null;

it('gives the second model while it has room and the skills fit its agent', () => {
  const b = of({ secondModel: 'openai/gpt' });
  expect(secondOf(b, 'checking', room)).toEqual({
    of: 'claude-code:sonnet',
    by: 'openai/gpt',
  });
  expect(secondOf(b, 'connections', room)?.of).toBe('claude-code:haiku');
  expect(secondOf(b, 'checking', () => 'today')).toBeNull();
  // Skills from before OpenCode was supported.
  expect(secondOf({ ...b, templatesVersion: 1 }, 'checking', room)).toBeNull();
  expect(secondOf(of({}), 'checking', room)).toBeNull();
  expect(secondOf(of({ secondModel: 'x y' }), 'checking', room)).toBeNull();
  // Codex is given the skills as text, so any will do.
  const codex = of({ secondModel: 'codex:gpt-6.3-astra' }, 1);
  expect(secondOf(codex, 'checking', room)).toEqual({
    of: 'claude-code:sonnet',
    by: 'codex:gpt-6.3-astra',
  });
  const bad = of({ secondModel: 'codex:x y' });
  expect(secondOf(bad, 'checking', room)).toBeNull();
  // A limit in euros cannot count one without a price.
  const eur = of({ secondModel: 'openai/gpt', dailyEurCap: 2 });
  expect(secondOf(eur, 'checking', room, () => false)).toBeNull();
  expect(secondOf(eur, 'checking', room, () => true)).not.toBeNull();
});
