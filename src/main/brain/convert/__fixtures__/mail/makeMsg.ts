import { burn, type Entry } from '@kenjiuno/msgreader/lib/Burner';
import { TypeEnum } from '@kenjiuno/msgreader/lib/Reader';

/**
 * Builds a small, real `.msg` (a compound file with the properties Outlook writes) with msgreader's own file
 * writer, so the fixture is made by code and not by anyone's mailbox. `sample.msg` is its output.
 */

/** A copy, not a view: Buffer.from hands out slices of a shared pool, and the compound file writer reads whole buffers. */
const bytes = (b: Uint8Array): Uint8Array => Uint8Array.from(b);
const utf16 = (s: string): Uint8Array => bytes(Buffer.from(s, 'utf16le'));
const doc = (name: string, data: Uint8Array): Entry => ({
  name,
  type: TypeEnum.DOCUMENT,
  binaryProvider: () => bytes(data),
  length: data.length,
});

/** One 16-byte entry of a property stream: tag, flags, an 8-byte value. */
function property(tag: number, value: Buffer): Buffer {
  const b = Buffer.alloc(16);
  b.writeUInt32LE(tag, 0);
  b.writeUInt32LE(6, 4);
  value.copy(b, 8);
  return b;
}
const int32 = (n: number): Buffer => {
  const b = Buffer.alloc(8);
  b.writeInt32LE(n, 0);
  return b;
};
const bool = (v: boolean): Buffer => {
  const b = Buffer.alloc(8);
  b.writeUInt8(v ? 1 : 0, 0);
  return b;
};
function fileTime(iso: string): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE((BigInt(Date.parse(iso)) + 11644473600000n) * 10000n, 0);
  return b;
}

type Folder = { name: string; docs: Entry[] };

export function buildMsg(): Uint8Array {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
    'base64',
  );
  const html =
    '<html><body><p>Hi Bob, the notes of the meeting are attached.</p>' +
    '<ul><li>Go-live 2 February</li></ul><p>Anna<br><img src="cid:sig@customer"></p></body></html>';
  const headers = [
    'Message-ID: <msg-1@customer.example>',
    'In-Reply-To: <msg-0@example.com>',
    'Subject: Meeting notes',
  ].join('\r\n');

  const root: Entry[] = [
    // Header of the property stream: eight reserved bytes, the ids of the recipients and attachments, reserved.
    doc(
      '__properties_version1.0',
      Buffer.concat([
        Buffer.alloc(8),
        Buffer.from([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
        Buffer.alloc(8),
        property(0x00390040, fileTime('2026-12-22T09:00:00Z')),
      ]),
    ),
    doc('__substg1.0_0037001F', utf16('Meeting notes')),
    doc('__substg1.0_0C1A001F', utf16('Anna Example')),
    doc('__substg1.0_5D01001F', utf16('anna@customer.example')),
    doc(
      '__substg1.0_1000001F',
      utf16('Hi Bob, the notes of the meeting are attached.'),
    ),
    doc('__substg1.0_10130102', Buffer.from(html, 'utf8')),
    doc('__substg1.0_007D001F', utf16(headers)),
    doc('__substg1.0_1035001F', utf16('<msg-1@customer.example>')),
  ];

  const recipients: Folder[] = [
    {
      name: '__recip_version1.0_#00000000',
      docs: [
        doc(
          '__properties_version1.0',
          Buffer.concat([Buffer.alloc(8), property(0x0c150003, int32(1))]),
        ),
        doc('__substg1.0_3001001F', utf16('Bob Example')),
        doc('__substg1.0_39FE001F', utf16('bob@example.com')),
      ],
    },
    {
      name: '__recip_version1.0_#00000001',
      docs: [
        doc(
          '__properties_version1.0',
          Buffer.concat([Buffer.alloc(8), property(0x0c150003, int32(2))]),
        ),
        doc('__substg1.0_3001001F', utf16('Carl Sample')),
        doc('__substg1.0_39FE001F', utf16('carl@customer.example')),
      ],
    },
  ];

  const attachments: Folder[] = [
    {
      name: '__attach_version1.0_#00000000',
      docs: [
        doc(
          '__properties_version1.0',
          Buffer.concat([
            Buffer.alloc(8),
            property(0x37050003, int32(1)),
            property(0x7ffe000b, bool(false)),
          ]),
        ),
        doc('__substg1.0_3707001F', utf16('notes.txt')),
        doc('__substg1.0_3704001F', utf16('notes.txt')),
        doc('__substg1.0_370E001F', utf16('text/plain')),
        doc('__substg1.0_37010102', Buffer.from('Action items\n')),
      ],
    },
    {
      name: '__attach_version1.0_#00000001',
      docs: [
        doc(
          '__properties_version1.0',
          Buffer.concat([Buffer.alloc(8), property(0x37050003, int32(1))]),
        ),
        doc('__substg1.0_3707001F', utf16('signature.png')),
        doc('__substg1.0_370E001F', utf16('image/png')),
        doc('__substg1.0_3712001F', utf16('sig@customer')),
        doc('__substg1.0_37010102', png),
      ],
    },
  ];

  // The compound file wants a flat list, root first, each folder's children listed by index.
  const entries: Entry[] = [
    { name: 'Root Entry', type: TypeEnum.ROOT, children: [], length: 0 },
  ];
  const add = (e: Entry, parent: number): number => {
    entries.push(e);
    entries[parent].children!.push(entries.length - 1);
    return entries.length - 1;
  };
  for (const e of root) add(e, 0);
  for (const f of [...recipients, ...attachments]) {
    const at = add(
      { name: f.name, type: TypeEnum.DIRECTORY, children: [], length: 0 },
      0,
    );
    for (const e of f.docs) add(e, at);
  }
  return burn(entries);
}
