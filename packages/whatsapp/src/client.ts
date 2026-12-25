/**
 * Outgoing side of WhatsApp. The apps depend on this interface only: the Meta client talks to
 * the Cloud API, the fake one records what would have been sent (tests, local simulator).
 */
export interface WhatsAppClient {
  sendText(input: {
    from: string;
    to: string;
    body: string;
    replyTo?: string;
  }): Promise<SentMessage>;
  sendDocument(input: {
    from: string;
    to: string;
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
    caption?: string;
  }): Promise<SentMessage>;
  downloadMedia(mediaId: string): Promise<DownloadedMedia>;
  markRead(input: { from: string; messageId: string }): Promise<void>;
}

/** `from` in the inputs above is the business phone_number_id that sends. */
export interface SentMessage {
  id: string;
}

export interface DownloadedMedia {
  bytes: Uint8Array;
  mimeType: string;
  sha256: string | undefined;
}

export class WhatsAppApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: number | undefined,
  ) {
    super(message);
    this.name = 'WhatsAppApiError';
  }
}

export interface MetaClientOptions {
  accessToken: string;
  graphVersion?: string;
  baseUrl?: string;
  timeoutMs?: number;
  /** Max media size we accept to download (bytes). WhatsApp documents can reach 100 MB. */
  maxMediaBytes?: number;
}

export class MetaWhatsAppClient implements WhatsAppClient {
  private readonly base: string;
  private readonly timeoutMs: number;
  private readonly maxMediaBytes: number;

  constructor(private readonly options: MetaClientOptions) {
    this.base = `${options.baseUrl ?? 'https://graph.facebook.com'}/${options.graphVersion ?? 'v23.0'}`;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.maxMediaBytes = options.maxMediaBytes ?? 10 * 1024 * 1024;
  }

  async sendText(input: { from: string; to: string; body: string; replyTo?: string }) {
    const json = await this.call<{ messages: { id: string }[] }>(`/${input.from}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: input.to,
        type: 'text',
        text: { body: input.body, preview_url: false },
        ...(input.replyTo ? { context: { message_id: input.replyTo } } : {}),
      }),
      headers: { 'content-type': 'application/json' },
    });
    return { id: json.messages[0]?.id ?? '' };
  }

  async sendDocument(input: {
    from: string;
    to: string;
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
    caption?: string;
  }) {
    // 1. Upload the file to Meta, 2. send a message that points to the uploaded media.
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', input.mimeType);
    form.append(
      'file',
      new Blob([new Uint8Array(input.bytes)], { type: input.mimeType }),
      input.filename,
    );
    const uploaded = await this.call<{ id: string }>(`/${input.from}/media`, {
      method: 'POST',
      body: form,
    });

    const json = await this.call<{ messages: { id: string }[] }>(`/${input.from}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: input.to,
        type: 'document',
        document: { id: uploaded.id, filename: input.filename, caption: input.caption },
      }),
      headers: { 'content-type': 'application/json' },
    });
    return { id: json.messages[0]?.id ?? '' };
  }

  async downloadMedia(mediaId: string): Promise<DownloadedMedia> {
    const meta = await this.call<{
      url: string;
      mime_type: string;
      sha256?: string;
      file_size?: number;
    }>(`/${mediaId}`, { method: 'GET' });
    if (meta.file_size && meta.file_size > this.maxMediaBytes) {
      throw new WhatsAppApiError(`Media too large (${meta.file_size} bytes)`, 413, undefined);
    }
    // The media URL also needs the token, and expires after a few minutes.
    const res = await fetch(meta.url, {
      headers: { authorization: `Bearer ${this.options.accessToken}` },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new WhatsAppApiError(`Media download failed`, res.status, undefined);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > this.maxMediaBytes) {
      throw new WhatsAppApiError(`Media too large (${bytes.byteLength} bytes)`, 413, undefined);
    }
    return { bytes, mimeType: meta.mime_type, sha256: meta.sha256 };
  }

  async markRead(input: { from: string; messageId: string }) {
    await this.call(`/${input.from}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: input.messageId,
      }),
      headers: { 'content-type': 'application/json' },
    });
  }

  private async call<T>(path: string, init: RequestInit): Promise<T> {
    const res = await fetch(this.base + path, {
      ...init,
      headers: {
        ...(init.headers as Record<string, string>),
        authorization: `Bearer ${this.options.accessToken}`,
      },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await res.text();
    const json = text ? (JSON.parse(text) as unknown) : {};
    if (!res.ok) {
      const err = (json as { error?: { message?: string; code?: number } }).error;
      throw new WhatsAppApiError(
        err?.message ?? `WhatsApp API ${res.status}`,
        res.status,
        err?.code,
      );
    }
    return json as T;
  }
}

/** Records every send instead of calling Meta. Media to "download" are registered with addMedia. */
export class FakeWhatsAppClient implements WhatsAppClient {
  readonly sent: (
    | { kind: 'text'; from: string; to: string; body: string; id: string }
    | {
        kind: 'document';
        from: string;
        to: string;
        filename: string;
        caption?: string;
        bytes: Uint8Array;
        id: string;
      }
  )[] = [];
  readonly read: string[] = [];
  private readonly media = new Map<string, DownloadedMedia>();
  private seq = 0;
  /** Set to make the next sends fail, to test retries and error paths. */
  failNextSends = 0;

  addMedia(id: string, media: DownloadedMedia) {
    this.media.set(id, media);
  }

  async sendText(input: { from: string; to: string; body: string }) {
    this.maybeFail();
    const id = `wamid.fake.${++this.seq}`;
    this.sent.push({ kind: 'text', from: input.from, to: input.to, body: input.body, id });
    return { id };
  }

  async sendDocument(input: {
    from: string;
    to: string;
    bytes: Uint8Array;
    filename: string;
    mimeType: string;
    caption?: string;
  }) {
    this.maybeFail();
    const id = `wamid.fake.${++this.seq}`;
    this.sent.push({
      kind: 'document',
      from: input.from,
      to: input.to,
      filename: input.filename,
      bytes: input.bytes,
      id,
      ...(input.caption ? { caption: input.caption } : {}),
    });
    return { id };
  }

  async downloadMedia(mediaId: string) {
    const m = this.media.get(mediaId);
    if (!m) throw new WhatsAppApiError('Unknown media', 404, 100);
    return m;
  }

  async markRead(input: { messageId: string }) {
    this.read.push(input.messageId);
  }

  texts(to?: string) {
    return this.sent
      .filter((s) => s.kind === 'text' && (!to || s.to === to))
      .map((s) => (s as { body: string }).body);
  }

  documents(to?: string) {
    return this.sent.filter((s) => s.kind === 'document' && (!to || s.to === to));
  }

  private maybeFail() {
    if (this.failNextSends > 0) {
      this.failNextSends--;
      throw new WhatsAppApiError('Simulated failure', 500, undefined);
    }
  }
}
