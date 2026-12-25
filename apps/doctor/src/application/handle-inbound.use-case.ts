import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  maskPhone,
  WhatsAppApiError,
  type InboundMessage,
  type WhatsAppClient,
} from '@agents/whatsapp';
import {
  checkPatientRef,
  looksLikePdf,
  MAX_PDF_BYTES,
  patientRefs,
  pdfText,
  sha256,
} from '../domain/lab-result';
import { alert, replies } from '../domain/replies';
import { DoctorRepository, type Patient, type Settings } from './ports';

export const WHATSAPP = Symbol('WHATSAPP');

export type Outcome =
  | 'duplicate'
  | 'wrong_number'
  | 'not_configured'
  | 'unknown_sender'
  | 'not_a_document'
  | 'not_pdf'
  | 'too_large'
  | 'download_failed'
  | 'patient_mismatch'
  | 'patient_id_missing'
  | 'patient_id_ambiguous'
  | 'duplicate_result'
  | 'no_authorized_prescription'
  | 'already_sent'
  | 'sent'
  | 'send_failed'
  | 'send_unknown';

/**
 * The whole rule of exercise 2, in the order a careful secretary would follow it.
 * The decision never depends on a model: each step is a check that can only stop the send.
 *
 * 1. a message is handled once (Meta's id), on the doctor's number only;
 * 2. the sender must be a registered patient (exact number);
 * 3. the file must be a real PDF that names that same patient, and only them;
 * 4. only a prescription the doctor authorized can leave, once (unique delivery);
 * 5. it goes back to the sender, in the same chat; a doubtful send is never retried blindly.
 */
@Injectable()
export class HandleInboundMessage {
  private readonly logger = new Logger(HandleInboundMessage.name);

  constructor(
    private readonly repo: DoctorRepository,
    @Inject(WHATSAPP) private readonly whatsapp: WhatsAppClient,
  ) {}

  async execute(msg: InboundMessage): Promise<Outcome> {
    const isNew = await this.repo.recordInbound({
      id: msg.id,
      fromPhone: msg.from,
      type: msg.type,
      receivedAt: msg.receivedAt,
    });
    if (!isNew) return 'duplicate';

    const settings = await this.repo.getSettings();
    if (!settings) {
      await this.repo.finishInbound(msg.id, { status: 'REJECTED', reason: 'not_configured' });
      return 'not_configured';
    }
    if (msg.phoneNumberId !== settings.phoneNumberId) {
      await this.repo.finishInbound(msg.id, { status: 'REJECTED', reason: 'wrong_number' });
      return 'wrong_number';
    }
    await this.whatsapp
      .markRead({ from: settings.phoneNumberId, messageId: msg.id })
      .catch(() => undefined);

    const patient = await this.repo.findPatientByPhone(msg.from);
    if (!patient) {
      await this.reply(settings, msg, replies.unknownSender);
      return this.stop(msg, settings, null, 'REJECTED', 'unknown_sender');
    }

    if (msg.type !== 'document' || !msg.media) {
      await this.reply(settings, msg, replies.sendPdf);
      await this.repo.finishInbound(msg.id, {
        status: 'PROCESSED',
        reason: 'not_a_document',
        patientId: patient.id,
      });
      return 'not_a_document';
    }

    let bytes: Uint8Array;
    try {
      bytes = (await this.whatsapp.downloadMedia(msg.media.id)).bytes;
    } catch (err) {
      const tooLarge = err instanceof WhatsAppApiError && err.status === 413;
      await this.reply(settings, msg, tooLarge ? replies.notPdf : replies.underReview);
      return this.stop(
        msg,
        settings,
        patient,
        'NEEDS_REVIEW',
        tooLarge ? 'too_large' : 'download_failed',
      );
    }
    if (bytes.byteLength > MAX_PDF_BYTES) {
      await this.reply(settings, msg, replies.notPdf);
      return this.stop(msg, settings, patient, 'REJECTED', 'too_large');
    }
    if (!looksLikePdf(bytes)) {
      await this.reply(settings, msg, replies.notPdf);
      return this.stop(msg, settings, patient, 'REJECTED', 'not_pdf');
    }

    const hash = sha256(bytes);
    let text = '';
    try {
      text = await pdfText(bytes);
    } catch {
      // Unreadable PDF: no identifier can be found, the check below stops it.
    }
    const check = checkPatientRef(patient.ref, patientRefs(text));
    if (!check.ok) {
      await this.reply(settings, msg, replies.underReview);
      return this.stop(msg, settings, patient, 'NEEDS_REVIEW', check.reason, hash);
    }

    // What leaves is decided by the deliveries, not by the file: the same result sent again
    // after the doctor authorized a prescription must still bring it.
    const pending = await this.repo.pendingAuthorized(patient.id);
    if (pending.length === 0) {
      const sent = await this.repo.hasSentPrescription(patient.id);
      await this.reply(settings, msg, sent ? replies.alreadySent : replies.notReady);
      if (sent) {
        const again = await this.repo.resultAlreadyHandled(patient.id, hash, msg.id);
        const reason = again ? 'duplicate_result' : 'already_sent';
        await this.repo.finishInbound(msg.id, {
          status: 'PROCESSED',
          reason,
          patientId: patient.id,
          mediaSha256: hash,
        });
        return reason;
      }
      return this.stop(msg, settings, patient, 'NEEDS_REVIEW', 'no_authorized_prescription', hash);
    }

    return this.deliver(msg, settings, patient, pending, hash);
  }

  private async deliver(
    msg: InboundMessage,
    settings: Settings,
    patient: Patient,
    pending: Awaited<ReturnType<DoctorRepository['pendingAuthorized']>>,
    hash: string,
  ): Promise<Outcome> {
    // Last guard: the reply goes to the number registered for the patient, which is the sender.
    if (patient.phone !== msg.from) {
      return this.stop(msg, settings, patient, 'NEEDS_REVIEW', 'patient_mismatch', hash);
    }

    let outcome: Outcome = 'already_sent';
    for (const prescription of pending) {
      const delivery = await this.repo.claimDelivery({
        prescriptionId: prescription.id,
        patientId: patient.id,
        inboundMessageId: msg.id,
        toPhone: patient.phone,
      });
      if (!delivery) continue; // Someone else holds it: it leaves once.

      try {
        const sent = await this.whatsapp.sendDocument({
          from: settings.phoneNumberId,
          to: patient.phone,
          bytes: prescription.bytes,
          filename: prescription.filename,
          mimeType: 'application/pdf',
          caption: replies.prescriptionCaption(settings.doctorName),
        });
        await this.repo.completeDelivery(delivery.id, {
          status: 'SENT',
          whatsappMessageId: sent.id,
        });
        await this.repo.log(
          'sent',
          `${prescription.filename} → ${maskPhone(patient.phone)}`,
          patient.id,
        );
        outcome = 'sent';
      } catch (err) {
        // A 4xx from Meta means the message was refused: safe to send again later.
        // Anything else (timeout, 5xx) may have reached the patient: a human decides.
        const refused = err instanceof WhatsAppApiError && err.status >= 400 && err.status < 500;
        const error = err instanceof Error ? err.message : String(err);
        await this.repo.completeDelivery(delivery.id, {
          status: refused ? 'FAILED' : 'UNKNOWN',
          error,
        });
        this.logger.warn(`Delivery ${delivery.id} ${refused ? 'failed' : 'uncertain'}: ${error}`);
        await this.reply(settings, msg, replies.sendFailed);
        return this.stop(
          msg,
          settings,
          patient,
          'NEEDS_REVIEW',
          refused ? 'send_failed' : 'send_unknown',
          hash,
        );
      }
    }

    await this.repo.finishInbound(msg.id, {
      status: 'PROCESSED',
      reason: outcome,
      patientId: patient.id,
      mediaSha256: hash,
    });
    if (outcome === 'already_sent') await this.reply(settings, msg, replies.alreadySent);
    return outcome;
  }

  /** Ends a message that will not lead to a send, logs it and warns the doctor when useful. */
  private async stop(
    msg: InboundMessage,
    settings: Settings,
    patient: Patient | null,
    status: 'REJECTED' | 'NEEDS_REVIEW',
    reason: Outcome,
    hash?: string,
  ): Promise<Outcome> {
    await this.repo.finishInbound(msg.id, {
      status,
      reason,
      ...(patient ? { patientId: patient.id } : {}),
      ...(hash ? { mediaSha256: hash } : {}),
    });
    await this.repo.log(reason, `${maskPhone(msg.from)} · message ${msg.id}`, patient?.id);
    if (status === 'NEEDS_REVIEW' && settings.alertPhone) {
      await this.whatsapp
        .sendText({
          from: settings.phoneNumberId,
          to: settings.alertPhone,
          body: alert(reason, patient?.ref ?? null),
        })
        .catch((err: unknown) => this.logger.warn(`Doctor alert not sent: ${String(err)}`));
    }
    return reason;
  }

  private async reply(settings: Settings, msg: InboundMessage, body: string) {
    try {
      await this.whatsapp.sendText({
        from: settings.phoneNumberId,
        to: msg.from,
        body,
        replyTo: msg.id,
      });
    } catch (err) {
      this.logger.warn(`Reply to ${maskPhone(msg.from)} not sent: ${String(err)}`);
    }
  }
}
