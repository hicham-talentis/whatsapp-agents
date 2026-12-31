import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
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
  documentWebhook,
  FakeWhatsAppClient,
  normalizePhone,
  parseWebhook,
  textWebhook,
  type WhatsAppClient,
} from '@agents/whatsapp';
import { AdminError, AdminUseCases } from '../application/admin.use-cases';
import { HandleInboundMessage, WHATSAPP } from '../application/handle-inbound.use-case';
import { DoctorRepository } from '../application/ports';
import { reasonLabel } from '../domain/replies';
import { AdminAuthGuard } from './admin-auth.guard';
import { adminPage } from './views/admin.page';

export const FIXTURES_DIR = join(__dirname, '../../fixtures');

/** The doctor's page. Every change is a plain form POST followed by a redirect. */
@Controller('admin')
@UseGuards(AdminAuthGuard)
export class AdminController {
  /** Simulator only: how each answer was decided, by message id. In memory, as the fake outbox. */
  private readonly notes = new Map<string, string>();

  constructor(
    private readonly admin: AdminUseCases,
    private readonly repo: DoctorRepository,
    private readonly handle: HandleInboundMessage,
    @Inject(WHATSAPP) private readonly whatsapp: WhatsAppClient,
  ) {}

  @Get()
  async page(
    @Query('ok') ok: string | undefined,
    @Query('error') error: string | undefined,
    @Res() res: Response,
  ) {
    const data = await this.admin.dashboard();
    const fake = this.whatsapp instanceof FakeWhatsAppClient ? this.whatsapp : null;
    res.type('html').send(
      adminPage({
        ...data,
        flash: { ...(ok ? { ok } : {}), ...(error ? { error } : {}) },
        simulator: fake
          ? {
              fixtures: readdirSync(FIXTURES_DIR).filter((f) => f.endsWith('.pdf')),
              outbox: fake.sent.slice(-8).map((m) => ({
                id: m.id,
                to: m.to,
                note: this.notes.get(m.id),
                text:
                  m.kind === 'text'
                    ? m.body
                    : `📄 ${m.filename}${m.caption ? ' · ' + m.caption : ''}`,
              })),
            }
          : null,
      }),
    );
  }

  @Post('settings')
  settings(@Body() body: Record<string, string>, @Res() res: Response) {
    return this.run(res, 'Réglages enregistrés.', () =>
      this.admin.saveSettings({
        doctorName: body.doctorName ?? '',
        phoneNumberId: body.phoneNumberId ?? '',
        displayPhone: body.displayPhone ?? '',
        alertPhone: body.alertPhone ?? '',
      }),
    );
  }

  @Post('patients')
  createPatient(@Body() body: Record<string, string>, @Res() res: Response) {
    return this.run(res, 'Patient ajouté.', () =>
      this.admin.createPatient({
        ref: body.ref ?? '',
        fullName: body.fullName ?? '',
        phone: body.phone ?? '',
      }),
    );
  }

  @Post('patients/:id')
  updatePatient(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, string>,
    @Res() res: Response,
  ) {
    return this.run(res, 'Patient modifié.', () =>
      this.admin.updatePatient(id, {
        ref: body.ref ?? '',
        fullName: body.fullName ?? '',
        phone: body.phone ?? '',
      }),
    );
  }

  @Post('patients/:id/prescriptions')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  upload(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Res() res: Response,
  ) {
    return this.run(res, 'Ordonnance déposée. Autorisez-la pour qu’elle puisse partir.', () =>
      this.admin.addPrescription(id, file),
    );
  }

  @Get('prescriptions/:id/file')
  async file(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const p = await this.repo.getPrescription(id);
    if (!p) throw new NotFoundException();
    res
      .type('application/pdf')
      .setHeader('Content-Disposition', `inline; filename="${p.filename}"`);
    res.send(Buffer.from(p.bytes));
  }

  @Post('prescriptions/:id/authorize')
  authorize(
    @Param('id', ParseUUIDPipe) id: string,
    @Body('authorized') authorized: string,
    @Res() res: Response,
  ) {
    const yes = authorized === '1';
    return this.run(res, yes ? 'Envoi autorisé.' : 'Autorisation retirée.', () =>
      this.admin.authorize(id, yes),
    );
  }

  @Post('prescriptions/:id/delete')
  remove(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    return this.run(res, 'Ordonnance supprimée.', () => this.admin.deletePrescription(id));
  }

  @Post('deliveries/:id/resend')
  resend(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    return this.run(res, 'Ordonnance renvoyée.', () => this.admin.resend(id));
  }

  /** Fake mode only: replays what a patient would send, through the real webhook logic. */
  @Post('simulate')
  async simulate(@Body() body: Record<string, string>, @Res() res: Response) {
    const fake = this.whatsapp instanceof FakeWhatsAppClient ? this.whatsapp : null;
    if (!fake) throw new NotFoundException();
    let outcome = '';
    await this.run(
      res,
      () => `Simulation : ${reasonLabel(outcome)}.`,
      async () => {
        const settings = await this.repo.getSettings();
        if (!settings) throw new AdminError('Enregistrez d’abord le numéro du cabinet.');
        const from = normalizePhone(body.from ?? '');
        if (!from) throw new AdminError('Numéro d’expéditeur invalide.');
        const fixture = (body.fixture ?? '').trim();
        let payload;
        if (fixture) {
          if (!readdirSync(FIXTURES_DIR).includes(fixture))
            throw new AdminError('Document inconnu.');
          const mediaId = `sim-${Date.now()}`;
          fake.addMedia(mediaId, {
            bytes: new Uint8Array(readFileSync(join(FIXTURES_DIR, fixture))),
            mimeType: 'application/pdf',
            sha256: undefined,
          });
          payload = documentWebhook({
            from,
            phoneNumberId: settings.phoneNumberId,
            mediaId,
            filename: fixture,
          });
        } else {
          payload = textWebhook({ from, phoneNumberId: settings.phoneNumberId, text: 'Bonjour' });
        }
        const [msg] = parseWebhook(payload).messages;
        const before = fake.sent.length;
        const started = performance.now();
        outcome = await this.handle.execute(msg!);
        const ms = Math.round(performance.now() - started);
        for (const m of fake.sent.slice(before))
          this.notes.set(m.id, `⚙️ Code seul, sans IA · ${ms} ms · ${reasonLabel(outcome)}`);
      },
    );
  }

  private async run(res: Response, ok: string | (() => string), action: () => Promise<unknown>) {
    try {
      await action();
      res.redirect(303, `/admin?ok=${encodeURIComponent(typeof ok === 'function' ? ok() : ok)}`);
    } catch (err) {
      if (err instanceof AdminError)
        return res.redirect(303, `/admin?error=${encodeURIComponent(err.message)}`);
      throw err;
    }
  }
}
