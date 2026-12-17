/**
 * The wire format between main and the terminal host: a 4-byte big-endian length, then that many bytes of UTF-8 JSON.
 */
const MAX_FRAME = 64 * 1024 * 1024;

export function encodeFrame(m: unknown): Buffer {
  const json = JSON.stringify(m);
  const len = Buffer.byteLength(json, 'utf8');
  if (len > MAX_FRAME) throw new Error('frame too large');
  const out = Buffer.allocUnsafe(4 + len);
  out.writeUInt32BE(len, 0);
  out.write(json, 4, 'utf8');
  return out;
}

/**
 * Collects chunks of a stream and returns the messages that are complete. Chunks are only joined once a whole header
 * or frame is there, so a big frame arriving in many chunks is copied once, not once per chunk.
 */
export class FrameDecoder {
  private chunks: Buffer[] = [];
  private size = 0;
  /** The length of the frame being collected, once its header was read. */
  private need: number | null = null;

  push(chunk: Buffer): unknown[] {
    this.chunks.push(chunk);
    this.size += chunk.length;
    const out: unknown[] = [];
    for (;;) {
      if (this.need === null) {
        if (this.size < 4) break;
        const len = this.take(4).readUInt32BE(0);
        if (len > MAX_FRAME) throw new Error('frame too large');
        this.need = len;
      }
      if (this.size < this.need) break;
      out.push(JSON.parse(this.take(this.need).toString('utf8')));
      this.need = null;
    }
    return out;
  }

  /** Removes the first `n` bytes (`n` <= `size`) and returns them. */
  private take(n: number): Buffer {
    if (n === 0) return Buffer.alloc(0);
    const first = this.chunks[0]!;
    let bytes: Buffer;
    if (first.length >= n) {
      bytes = first.subarray(0, n);
      if (first.length === n) this.chunks.shift();
      else this.chunks[0] = first.subarray(n);
    } else {
      const all = Buffer.concat(this.chunks, this.size);
      bytes = all.subarray(0, n);
      this.chunks = all.length > n ? [all.subarray(n)] : [];
    }
    this.size -= n;
    return bytes;
  }
}
