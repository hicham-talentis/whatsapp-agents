import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { maskPhone, type InboundMessage, type WhatsAppClient } from '@agents/whatsapp';
import { isVagueYes, readCommitment } from '../domain/intents';
import { confirmedText, lineErrorsText, quoteText, texts } from '../domain/messages';
import { OrderAssistant } from './order-assistant';
import { PioletRepository, SpeechToText, type Trace } from './ports';

export const WHATSAPP = Symbol('WHATSAPP');
export const SETTINGS = Symbol('PIOLET_SETTINGS');

export interface PioletSettings {
  /** Meta id of PIOLET's business number (configurable). */
  phoneNumberId: string;
  quoteValidityHours: number;
}

export type Outcome =
  | 'duplicate'
  | 'wrong_number'
  | 'unsupported'
  | 'voice_failed'
  | 'quote'
  | 'question'
  | 'message'
  | 'confirmed'
  | 'confirm_refused'
  | 'stock_changed'
  | 'cancelled'
  | 'no_quote';

/**
 * One WhatsApp message in, one or two replies out, in the same thread.
 * Order of decisions: idempotency → number → voice to text → commitments (validate / cancel,
 * deterministic) → assistant (quote, question, answer).
 */
@Injectable()
export class HandleCustomerMessage {
  private readonly logger = new Logger(HandleCustomerMessage.name);
  /** Messages of one customer are handled one after the other (a voice note and a text sent together). */
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(
    private readonly repo: PioletRepository,
    private readonly assistant: OrderAssistant,
    @Inject(WHATSAPP) private readonly whatsapp: WhatsAppClient,
    @Inject(SETTINGS) private readonly settings: PioletSettings,
    @Optional() private readonly speech?: SpeechToText,
  ) {}

  /** `trace`, when given, is filled with what worked on the answer. */
  execute(msg: InboundMessage, trace: Trace = {}): Promise<Outcome> {
    const previous = this.queues.get(msg.from) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(() => this.handle(msg, trace));
    this.queues.set(msg.from, next);
    void next
      .finally(() => {
        if (this.queues.get(msg.from) === next) this.queues.delete(msg.from);
      })
      .catch(() => undefined);
    return next;
  }

  private async handle(msg: InboundMessage, trace: Trace): Promise<Outcome> {
    if (!(await this.repo.recordInbound(msg.id, msg.from, msg.type))) return 'duplicate';
    if (msg.phoneNumberId !== this.settings.phoneNumberId) return 'wrong_number';
    await this.whatsapp
      .markRead({ from: this.settings.phoneNumberId, messageId: msg.id })
      .catch(() => undefined);

    const conversation = await this.repo.conversationFor(msg.from);
    const say = async (text: string) => {
      await this.repo.addTurn(conversation.id, 'assistant', text);
      await this.whatsapp.sendText({
        from: this.settings.phoneNumberId,
        to: msg.from,
        body: text,
        replyTo: msg.id,
      });
    };

    let text = msg.type === 'text' || msg.type === 'interactive' ? msg.text?.trim() : undefined;
    if (msg.type === 'audio' && msg.media) {
      const started = performance.now();
      text = await this.transcribe(msg.media.id);
      if (text) trace.speechMs = Math.round(performance.now() - started);
      if (!text) {
        await say(texts.voiceFailed);
        return 'voice_failed';
      }
    }
    if (!text) {
      await say(texts.unsupported);
      return 'unsupported';
    }

    const turns = await this.repo.recentTurns(conversation.id, 12);
    await this.repo.addTurn(conversation.id, 'customer', text);
    // Show what was understood: the customer can correct a misheard quantity before validating.
    if (msg.type === 'audio') await say(texts.heard(text));

    const commitment = readCommitment(text);
    if (commitment?.kind === 'cancel') return this.cancel(conversation.id, say);
    if (commitment?.kind === 'validate')
      return this.confirm(conversation.id, commitment.number, say, msg.from);

    if (commitment?.kind === 'unclear') {
      const quote = await this.repo.activeQuote(conversation.id);
      await say(quote ? texts.unclear(quote.number) : texts.noQuote);
      return quote ? 'confirm_refused' : 'no_quote';
    }
    // « oui » right after a quote: ask for the exact phrase. After a question, it answers the question.
    const lastAnswer = turns.filter((x) => x.role === 'assistant').at(-1)?.text ?? '';
    if (isVagueYes(text) && lastAnswer.includes('« Je valide le devis'))
      return this.confirm(conversation.id, null, say, msg.from);

    const [catalog, active] = await Promise.all([
      this.repo.catalog(),
      this.repo.activeQuote(conversation.id),
    ]);
    const decision = await this.assistant.decide({ text, turns, catalog, active }, trace);
    if (decision.kind === 'quote') {
      const validUntil = new Date(Date.now() + this.settings.quoteValidityHours * 3600_000);
      const { quote, superseded } = await this.repo.createQuote({
        conversationId: conversation.id,
        lines: decision.lines,
        totalCents: decision.totalCents,
        validUntil,
      });
      await say(
        quoteText({
          number: quote.number,
          supersedes: superseded,
          lines: quote.lines,
          totalCents: quote.totalCents,
        }),
      );
      return 'quote';
    }
    await say(decision.text);
    return decision.kind === 'ask' ? 'question' : 'message';
  }

  private async confirm(
    conversationId: string,
    number: number | null,
    say: (t: string) => Promise<void>,
    phone: string,
  ): Promise<Outcome> {
    const active = await this.repo.activeQuote(conversationId);
    if (number !== null) {
      const asked = await this.repo.quoteByNumber(conversationId, number);
      if (asked?.status === 'CONFIRMED') {
        const order = await this.repo.orderForQuote(asked.id);
        await say(texts.alreadyConfirmed(number, order?.number ?? ''));
        return 'confirm_refused';
      }
    }
    if (!active) {
      await say(texts.noQuote);
      return 'no_quote';
    }
    if (number === null) {
      await say(texts.sayExact(active.number));
      return 'confirm_refused';
    }
    if (number !== active.number) {
      const asked = await this.repo.quoteByNumber(conversationId, number);
      await say(
        asked ? texts.superseded(number, active.number) : texts.unknownQuote(number, active.number),
      );
      return 'confirm_refused';
    }
    if (active.validUntil.getTime() < Date.now()) {
      await this.repo.cancelQuote(active.id);
      await say(texts.expired(active.number));
      return 'confirm_refused';
    }

    const result = await this.repo.confirmQuote(active.id);
    if (result.ok) {
      this.logger.log(`Order ${result.order.number} confirmed for ${maskPhone(phone)}`);
      await say(
        confirmedText({
          orderNumber: result.order.number,
          quoteNumber: active.number,
          totalCents: result.order.totalCents,
        }),
      );
      return 'confirmed';
    }
    if (result.reason === 'stock') {
      await say(
        texts.stockChanged(
          lineErrorsText(
            result.shortages.map((s) => ({ kind: 'insufficient_stock' as const, ...s })),
          ),
        ),
      );
      return 'stock_changed';
    }
    await say(texts.noQuote);
    return 'no_quote';
  }

  private async cancel(
    conversationId: string,
    say: (t: string) => Promise<void>,
  ): Promise<Outcome> {
    const active = await this.repo.activeQuote(conversationId);
    if (!active || !(await this.repo.cancelQuote(active.id))) {
      await say(texts.noQuote);
      return 'no_quote';
    }
    await say(texts.cancelled(active.number));
    return 'cancelled';
  }

  private async transcribe(mediaId: string): Promise<string | undefined> {
    if (!this.speech) return undefined;
    try {
      const media = await this.whatsapp.downloadMedia(mediaId);
      const text = (
        await this.speech.transcribe({ audio: media.bytes, mimeType: media.mimeType })
      ).trim();
      return text || undefined;
    } catch (err) {
      this.logger.warn(
        `Voice note not transcribed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return undefined;
    }
  }
}
