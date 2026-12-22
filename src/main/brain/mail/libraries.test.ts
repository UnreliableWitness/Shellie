import { describe, expect, it } from 'vitest';
import PostalMime from 'postal-mime';
import MsgReader from '@kenjiuno/msgreader';

const EML = [
  'From: Anna Example <anna@customer.example>',
  'To: Bob Example <bob@example.com>',
  'Subject: Quote for the new portal',
  'Date: Tue, 22 Dec 2026 09:00:00 +0000',
  'Message-ID: <1@customer.example>',
  'MIME-Version: 1.0',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Hello Bob, please send the quote.',
  '',
].join('\r\n');

describe('mail libraries load in node', () => {
  it('postal-mime parses an .eml from a Buffer', async () => {
    const mail = await PostalMime.parse(Buffer.from(EML, 'utf8'));
    expect(mail.subject).toBe('Quote for the new portal');
    expect(mail.from?.address).toBe('anna@customer.example');
    expect(mail.text).toContain('please send the quote');
  });
  it('postal-mime also takes a string', async () => {
    const mail = await PostalMime.parse(EML);
    expect(mail.to?.[0]?.name).toBe('Bob Example');
  });
  it('@kenjiuno/msgreader exposes a reader', () => {
    expect(typeof MsgReader).toBe('function');
  });
});
