import { describe, expect, it } from 'vitest';
import { OFFICIAL_USD_TO_EUR } from '../../../shared/usage';
import { haikuEuros } from './linkView';

describe('the price of a link pass', () => {
  it('prices the tokens at Haiku’s input price from Shellie’s price table, in euros', () => {
    // Claude Haiku 5.5: $0.10 per million input tokens.
    expect(haikuEuros(1_000_000)).toBeCloseTo(0.1 * OFFICIAL_USD_TO_EUR, 6);
    // Never the long-input tier for a whole pass's tokens.
    expect(haikuEuros(5_000_000)).toBeCloseTo(0.5 * OFFICIAL_USD_TO_EUR, 6);
  });
});
