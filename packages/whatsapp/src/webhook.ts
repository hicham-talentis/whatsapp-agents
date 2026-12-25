import { z } from 'zod';

/**
 * Meta webhook payload (WhatsApp Cloud API), reduced to the fields we use.
 * Anything else is accepted and ignored, so a new Meta field never breaks the endpoint.
 */
const media = z.object({
  id: z.string(),
  mime_type: z.string().optional(),
  sha256: z.string().optional(),
  filename: z.string().optional(),
  caption: z.string().optional(),
  voice: z.boolean().optional(),
});

const message = z.object({
  from: z.string(),
  id: z.string(),
  timestamp: z.string(),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  audio: media.optional(),
  document: media.optional(),
  image: media.optional(),
  interactive: z
    .object({
      button_reply: z.object({ id: z.string(), title: z.string() }).optional(),
      list_reply: z.object({ id: z.string(), title: z.string() }).optional(),
    })
    .optional(),
});

const status = z.object({
  id: z.string(),
  status: z.string(),
  recipient_id: z.string().optional(),
  timestamp: z.string().optional(),
  errors: z.array(z.object({ code: z.number(), title: z.string().optional() })).optional(),
});

const payload = z.object({
  object: z.string(),
  entry: z.array(
    z.object({
      id: z.string(),
      changes: z.array(
        z.object({
          field: z.string(),
          value: z.object({
            metadata: z.object({ phone_number_id: z.string(), display_phone_number: z.string() }),
            contacts: z
              .array(
                z.object({ wa_id: z.string(), profile: z.object({ name: z.string() }).optional() }),
              )
              .optional(),
            messages: z.array(message).optional(),
            statuses: z.array(status).optional(),
          }),
        }),
      ),
    }),
  ),
});

export interface InboundMedia {
  id: string;
  mimeType: string | undefined;
  sha256: string | undefined;
  filename: string | undefined;
  caption: string | undefined;
}

export interface InboundMessage {
  /** Meta's message id (wamid…): unique, used to process each message only once. */
  id: string;
  /** Sender, digits only with country code (wa_id), e.g. 212612345678. */
  from: string;
  /** Business number that received the message. */
  phoneNumberId: string;
  receivedAt: Date;
  contactName: string | undefined;
  type: 'text' | 'audio' | 'document' | 'image' | 'interactive' | 'other';
  /** Text body, interactive reply title, or media caption. */
  text: string | undefined;
  media: InboundMedia | undefined;
}

export interface DeliveryStatus {
  messageId: string;
  status: string;
  recipient: string | undefined;
  errorCodes: number[];
}

export interface ParsedWebhook {
  messages: InboundMessage[];
  statuses: DeliveryStatus[];
}

const KNOWN = new Set(['text', 'audio', 'document', 'image', 'interactive']);

function toMedia(m: z.infer<typeof media> | undefined): InboundMedia | undefined {
  if (!m) return undefined;
  return {
    id: m.id,
    mimeType: m.mime_type,
    sha256: m.sha256,
    filename: m.filename,
    caption: m.caption,
  };
}

/** Turns a raw webhook body into normalized messages and statuses. Throws on a malformed body. */
export function parseWebhook(body: unknown): ParsedWebhook {
  const data = payload.parse(body);
  const out: ParsedWebhook = { messages: [], statuses: [] };
  if (data.object !== 'whatsapp_business_account') return out;

  for (const entry of data.entry) {
    for (const change of entry.changes) {
      if (change.field !== 'messages') continue;
      const { value } = change;
      const names = new Map((value.contacts ?? []).map((c) => [c.wa_id, c.profile?.name]));

      for (const m of value.messages ?? []) {
        const type = (KNOWN.has(m.type) ? m.type : 'other') as InboundMessage['type'];
        const mediaPart = toMedia(m.audio ?? m.document ?? m.image);
        const reply = m.interactive?.button_reply ?? m.interactive?.list_reply;
        out.messages.push({
          id: m.id,
          from: m.from,
          phoneNumberId: value.metadata.phone_number_id,
          receivedAt: new Date(Number(m.timestamp) * 1000),
          contactName: names.get(m.from),
          type,
          text: m.text?.body ?? reply?.title ?? mediaPart?.caption,
          media: mediaPart,
        });
      }

      for (const s of value.statuses ?? []) {
        out.statuses.push({
          messageId: s.id,
          status: s.status,
          recipient: s.recipient_id,
          errorCodes: (s.errors ?? []).map((e) => e.code),
        });
      }
    }
  }
  return out;
}

/** GET handshake Meta sends when the webhook URL is saved. Returns the challenge to echo, or null. */
export function verifySubscription(
  query: Record<string, unknown>,
  verifyToken: string,
): string | null {
  const mode = query['hub.mode'];
  const token = query['hub.verify_token'];
  const challenge = query['hub.challenge'];
  if (mode === 'subscribe' && token === verifyToken && typeof challenge === 'string') {
    return challenge;
  }
  return null;
}
