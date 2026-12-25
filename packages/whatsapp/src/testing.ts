/** Builds webhook bodies the way Meta sends them, for tests and the local simulator. */
let counter = 0;

interface Base {
  from: string;
  phoneNumberId: string;
  id?: string;
  name?: string;
}

function envelope(base: Base, message: Record<string, unknown>) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'WABA_ID',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '15550000000',
                phone_number_id: base.phoneNumberId,
              },
              contacts: [{ wa_id: base.from, profile: { name: base.name ?? 'Client' } }],
              messages: [
                {
                  from: base.from,
                  id: base.id ?? `wamid.test.${Date.now()}.${++counter}`,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  ...message,
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

export function textWebhook(base: Base & { text: string }) {
  return envelope(base, { type: 'text', text: { body: base.text } });
}

export function audioWebhook(base: Base & { mediaId: string }) {
  return envelope(base, {
    type: 'audio',
    audio: { id: base.mediaId, mime_type: 'audio/ogg; codecs=opus', voice: true },
  });
}

export function documentWebhook(
  base: Base & { mediaId: string; filename: string; mimeType?: string },
) {
  return envelope(base, {
    type: 'document',
    document: {
      id: base.mediaId,
      filename: base.filename,
      mime_type: base.mimeType ?? 'application/pdf',
    },
  });
}
