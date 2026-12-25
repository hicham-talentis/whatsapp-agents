import { isValidSignature, sign } from './signature';
import { maskPhone, normalizePhone } from './phone';
import { parseWebhook, verifySubscription } from './webhook';
import { audioWebhook, documentWebhook, textWebhook } from './testing';

describe('signature', () => {
  const body = Buffer.from('{"a":1}');
  it('accepts the signature Meta computes', () => {
    expect(isValidSignature(body, sign(body, 'secret'), 'secret')).toBe(true);
  });
  it('rejects another secret, a changed body or a missing header', () => {
    expect(isValidSignature(body, sign(body, 'other'), 'secret')).toBe(false);
    expect(isValidSignature(Buffer.from('{"a":2}'), sign(body, 'secret'), 'secret')).toBe(false);
    expect(isValidSignature(body, undefined, 'secret')).toBe(false);
    expect(isValidSignature(body, 'sha256=zz', 'secret')).toBe(false);
  });
});

describe('normalizePhone', () => {
  it.each([
    ['+212 6 12 34 56 78', '212612345678'],
    ['0612345678', '212612345678'],
    ['00212612345678', '212612345678'],
    ['212612345678', '212612345678'],
    ['+33 6 12-34-56-78', '33612345678'],
  ])('%s → %s', (input, out) => expect(normalizePhone(input)).toBe(out));

  it('refuses what cannot be a number', () => {
    expect(normalizePhone('abc')).toBeNull();
    expect(normalizePhone('12')).toBeNull();
  });

  it('masks a number', () => expect(maskPhone('212612345678')).toBe('+212 6•• ••• 678'));
});

describe('parseWebhook', () => {
  it('normalizes a text, a voice note and a document', () => {
    const t = parseWebhook(
      textWebhook({ from: '212600000001', phoneNumberId: 'PN', text: 'Bonjour', id: 'w1' }),
    );
    expect(t.messages[0]).toMatchObject({
      id: 'w1',
      from: '212600000001',
      phoneNumberId: 'PN',
      type: 'text',
      text: 'Bonjour',
    });

    const a = parseWebhook(
      audioWebhook({ from: '212600000001', phoneNumberId: 'PN', mediaId: 'm1' }),
    );
    expect(a.messages[0]).toMatchObject({ type: 'audio', media: { id: 'm1' } });

    const d = parseWebhook(
      documentWebhook({
        from: '212600000001',
        phoneNumberId: 'PN',
        mediaId: 'm2',
        filename: 'bilan.pdf',
      }),
    );
    expect(d.messages[0]).toMatchObject({
      type: 'document',
      media: { id: 'm2', filename: 'bilan.pdf', mimeType: 'application/pdf' },
    });
  });

  it('reads delivery statuses and ignores other objects', () => {
    const body = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'x',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: 'PN', display_phone_number: '1' },
                statuses: [
                  { id: 'w9', status: 'failed', recipient_id: '2126', errors: [{ code: 131047 }] },
                ],
              },
            },
          ],
        },
      ],
    };
    expect(parseWebhook(body).statuses).toEqual([
      { messageId: 'w9', status: 'failed', recipient: '2126', errorCodes: [131047] },
    ]);
    expect(parseWebhook({ object: 'page', entry: [] })).toEqual({ messages: [], statuses: [] });
  });

  it('throws on a malformed body', () => {
    expect(() => parseWebhook({ foo: 1 })).toThrow();
  });
});

describe('verifySubscription', () => {
  it('echoes the challenge only with the right token', () => {
    const q = { 'hub.mode': 'subscribe', 'hub.verify_token': 'tok', 'hub.challenge': '42' };
    expect(verifySubscription(q, 'tok')).toBe('42');
    expect(verifySubscription(q, 'other')).toBeNull();
  });
});
