import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Optional,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  audioWebhook,
  FakeWhatsAppClient,
  normalizePhone,
  parseWebhook,
  textWebhook,
  type WhatsAppClient,
} from '@agents/whatsapp';
import {
  HandleCustomerMessage,
  SETTINGS,
  WHATSAPP,
  type PioletSettings,
} from '../application/handle-message.use-case';
import {
  LanguageModel,
  PioletRepository,
  SpeechToText,
  type Trace,
  type Turn,
} from '../application/ports';
import { INITIAL_CATALOG } from '../domain/catalog';
import { VOICE_NOTES } from '../domain/voice-notes';
import { CONFIG, type Config } from '../config';
import { AdminAuthGuard } from './admin-auth.guard';
import { adminPage } from './views/admin.page';
import { traceLabel } from './views/trace-label';

const DEFAULT_PHONE = '212600000001';

/** Only the listed ids are read from disk: an id never becomes a free path. */
async function voiceNote(id: string): Promise<Buffer> {
  const note = VOICE_NOTES.find((v) => v.id === id);
  if (!note) throw new NotFoundException();
  return readFile(join(__dirname, '../../fixtures/voice', `${note.id}.ogg`));
}

/** PIOLET's back office. Every change is a plain form POST followed by a redirect. */
@Controller('admin')
@UseGuards(AdminAuthGuard)
export class AdminController {
  /** Simulator only: who answered, by turn. In memory and bounded, it is a demo aid. */
  private readonly notes = new Map<string, string>();

  constructor(
    private readonly repo: PioletRepository,
    private readonly handle: HandleCustomerMessage,
    @Inject(WHATSAPP) private readonly whatsapp: WhatsAppClient,
    @Inject(SETTINGS) private readonly settings: PioletSettings,
    @Inject(CONFIG) private readonly config: Config,
    @Optional() private readonly model?: LanguageModel,
    @Optional() private readonly speech?: SpeechToText,
  ) {}

  private noteKey(phone: string, turn: Turn) {
    return `${phone}|${turn.at.getTime()}|${turn.text}`;
  }

  private async note(phone: string, trace: Trace) {
    const { id } = await this.repo.conversationFor(phone);
    const answer = (await this.repo.recentTurns(id, 1)).at(-1);
    if (answer?.role !== 'assistant') return;
    this.notes.set(this.noteKey(phone, answer), traceLabel(trace, this.config.LLM_MODEL));
    if (this.notes.size > 500) this.notes.delete(this.notes.keys().next().value!);
  }

  private get fake() {
    return this.whatsapp instanceof FakeWhatsAppClient ? this.whatsapp : null;
  }

  @Get()
  async page(
    @Query('ok') ok: string | undefined,
    @Query('error') error: string | undefined,
    @Query('phone') phoneParam: string | undefined,
    @Res() res: Response,
  ) {
    const phone = normalizePhone(phoneParam ?? '') ?? DEFAULT_PHONE;
    const [products, orders] = await Promise.all([this.repo.catalog(), this.repo.recentOrders(20)]);
    let simulator = null;
    if (this.fake) {
      const conversation = await this.repo.conversationFor(phone);
      const turns = await this.repo.recentTurns(conversation.id, 40);
      simulator = {
        phone,
        turns,
        notes: turns.map((t) => this.notes.get(this.noteKey(phone, t))),
        voice: Boolean(this.speech),
      };
    }
    res.type('html').send(
      adminPage({
        products,
        initial: INITIAL_CATALOG,
        orders,
        settings: {
          phoneNumberId: this.settings.phoneNumberId,
          quoteValidityHours: this.settings.quoteValidityHours,
          model: this.model ? this.config.LLM_MODEL : null,
          voice: Boolean(this.speech),
        },
        flash: { ...(ok ? { ok } : {}), ...(error ? { error } : {}) },
        simulator,
      }),
    );
  }

  @Post('stock/reset')
  async resetStock(@Res() res: Response) {
    await this.repo.resetStock(INITIAL_CATALOG);
    res.redirect(303, `/admin?ok=${encodeURIComponent('Stock remis à son niveau initial.')}`);
  }

  /** Fake mode only: a fresh customer number, so the next quote is « Devis 1 » again. */
  @Post('simulate/reset')
  newCustomer(@Res() res: Response) {
    if (!this.fake) throw new NotFoundException();
    res.redirect(303, `/admin?phone=2126${String(randomInt(10_000_000, 99_999_999))}#simulator`);
  }

  /** Fake mode only: lets the back office play a sample voice note. */
  @Get('voices/:id')
  async voice(@Param('id') id: string, @Res() res: Response) {
    if (!this.fake) throw new NotFoundException();
    res.type('audio/ogg').send(await voiceNote(id));
  }

  /** Fake mode only: replays what a customer would send, through the real webhook logic. */
  @Post('simulate')
  @UseInterceptors(FileInterceptor('audio', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  async simulate(
    @Body() body: Record<string, string>,
    @UploadedFile() audio: Express.Multer.File | undefined,
    @Res() res: Response,
  ) {
    const fake = this.fake;
    if (!fake) throw new NotFoundException();
    const phone = normalizePhone(body.phone ?? '') ?? DEFAULT_PHONE;
    const back = (q = '') => res.redirect(303, `/admin?phone=${phone}${q}#simulator`);
    const base = { from: phone, phoneNumberId: this.settings.phoneNumberId };

    const recording = audio?.size
      ? { bytes: audio.buffer, mimeType: audio.mimetype }
      : body.voice
        ? { bytes: await voiceNote(body.voice), mimeType: 'audio/ogg' }
        : null;

    let payload;
    if (recording) {
      const mediaId = `sim-audio-${Date.now()}`;
      fake.addMedia(mediaId, {
        bytes: new Uint8Array(recording.bytes),
        mimeType: recording.mimeType,
        sha256: undefined,
      });
      payload = audioWebhook({ ...base, mediaId });
    } else if (body.text?.trim()) {
      payload = textWebhook({ ...base, text: body.text.trim().slice(0, 1000) });
    } else {
      return back(`&error=${encodeURIComponent('Écrivez un message ou joignez une note vocale.')}`);
    }
    const [msg] = parseWebhook(payload).messages;
    const trace: Trace = {};
    await this.handle.execute(msg!, trace);
    await this.note(phone, trace);
    return back();
  }
}
