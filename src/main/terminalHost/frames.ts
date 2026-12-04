/**
 * The wire format between main and the terminal host: a 4-byte big-endian length, then that many bytes of UTF-8 JSON.
 */
const MAX_FRAME = 64 * 1024 * 1024;

export function encodeFrame(m: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(m), 'utf8');
  if (body.length > MAX_FRAME) throw new Error('frame too large');
  const header = Buffer.alloc(4);
  header.writeUInt32BE(body.length, 0);
  return Buffer.concat([header, body]);
}

/** Collects chunks of a stream and returns the messages that are complete. */
export class FrameDecoder {
  private buf: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): unknown[] {
    this.buf = this.buf.length === 0 ? chunk : Buffer.concat([this.buf, chunk]);
    const out: unknown[] = [];
    while (this.buf.length >= 4) {
      const len = this.buf.readUInt32BE(0);
      if (len > MAX_FRAME) throw new Error('frame too large');
      if (this.buf.length < 4 + len) break;
      out.push(JSON.parse(this.buf.subarray(4, 4 + len).toString('utf8')));
      this.buf = this.buf.subarray(4 + len);
    }
    return out;
  }
}
