import { describe, expect, it } from 'vitest';
import { LOOK_ARG, lookFromArgs, paletteOf } from './look';
import { AppSettingsSchema, defaultSettings } from './usage';

describe('the look', () => {
  it('is Calm for new settings and for a file from before there were looks', () => {
    expect(defaultSettings().look).toBe('calm');
    const { look: _, ...before } = defaultSettings();
    expect(AppSettingsSchema.parse(before).look).toBe('calm');
  });
  it('is Calm for a look this Shellie does not know, with the other settings kept', () => {
    const read = AppSettingsSchema.parse({
      ...defaultSettings(),
      look: 'neon',
      theme: 'dark',
    });
    expect(read.look).toBe('calm');
    expect(read.theme).toBe('dark');
  });
  it('comes out of the window arguments', () => {
    expect(lookFromArgs(['electron', `${LOOK_ARG}loud`])).toBe('loud');
    expect(lookFromArgs(['electron', `${LOOK_ARG}neon`])).toBe('calm');
    expect(lookFromArgs(['electron'])).toBe('calm');
  });
  it('has the same colours for Calm and Loud', () => {
    expect(paletteOf('loud')).toBe(paletteOf('calm'));
    expect(paletteOf('classic')).toBe('classic');
  });
});
