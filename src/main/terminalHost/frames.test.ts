import { describe, expect, it } from 'vitest';
import { FrameDecoder, encodeFrame } from './frames';

describe('frames', () => {
  it('round-trips messages split at every byte boundary', () => {
    const m = { t: 'data', n: 1, data: 'é😀x' };
    const bytes = Buffer.concat([encodeFrame(m), encodeFrame(m)]);
    const decoder = new FrameDecoder();
    const out: unknown[] = [];
    for (let i = 0; i < bytes.length; i++)
      out.push(...decoder.push(bytes.subarray(i, i + 1)));
    expect(out).toEqual([m, m]);
  });

  it('decodes several frames from one chunk', () => {
    const decoder = new FrameDecoder();
    const out = decoder.push(
      Buffer.concat([
        encodeFrame({ t: 'list', q: 1 }),
        encodeFrame({ t: 'shutdown' }),
      ]),
    );
    expect(out).toEqual([{ t: 'list', q: 1 }, { t: 'shutdown' }]);
  });

  it('rejects a length over 64 MiB', () => {
    const header = Buffer.from([0x04, 0x00, 0x00, 0x01]);
    expect(() => new FrameDecoder().push(header)).toThrow('frame too large');
  });
});
