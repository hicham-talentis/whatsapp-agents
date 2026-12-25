import { Inject, Injectable } from '@nestjs/common';
import { maskPhone, normalizePhone, type WhatsAppClient } from '@agents/whatsapp';
import { looksLikePdf, MAX_PDF_BYTES, sha256 } from '../domain/lab-result';
import { replies } from '../domain/replies';
import { WHATSAPP } from './handle-inbound.use-case';
import { DoctorRepository, type Settings } from './ports';

export class AdminError extends Error {}

/** What the doctor changes from the admin page: number, patients, prescriptions, resends. */
@Injectable()
export class AdminUseCases {
  constructor(
    private readonly repo: DoctorRepository,
    @Inject(WHATSAPP) private readonly whatsapp: WhatsAppClient,
  ) {}

  dashboard() {
    return Promise.all([
      this.repo.getSettings(),
      this.repo.listPatients(),
      this.repo.toReview(20),
      this.repo.recentEvents(30),
    ]).then(([settings, patients, review, events]) => ({ settings, patients, review, events }));
  }

  async saveSettings(input: {
    doctorName: string;
    phoneNumberId: string;
    displayPhone: string;
    alertPhone: string;
  }) {
    const doctorName = input.doctorName.trim();
    const phoneNumberId = input.phoneNumberId.trim();
    if (!doctorName) throw new AdminError('Le nom du médecin est obligatoire.');
    if (!/^\d{6,20}$/.test(phoneNumberId))
      throw new AdminError(
        'L’identifiant du numéro WhatsApp (Phone number ID) doit être numérique.',
      );
    const displayPhone = normalizePhone(input.displayPhone);
    if (!displayPhone) throw new AdminError('Le numéro WhatsApp du cabinet est invalide.');
    const alertPhone = input.alertPhone.trim() ? normalizePhone(input.alertPhone) : null;
    if (input.alertPhone.trim() && !alertPhone)
      throw new AdminError('Le numéro d’alerte est invalide.');
    const settings: Settings = { doctorName, phoneNumberId, displayPhone, alertPhone };
    await this.repo.saveSettings(settings);
    await this.repo.log('settings', `Numéro du cabinet : ${maskPhone(displayPhone)}`);
  }

  async createPatient(input: { ref: string; fullName: string; phone: string }) {
    const data = this.patientData(input);
    try {
      const p = await this.repo.createPatient(data);
      await this.repo.log('patient', `Patient ${p.ref} ajouté (${maskPhone(p.phone)})`, p.id);
    } catch (err) {
      if (isUnique(err))
        throw new AdminError('Cet identifiant ou ce numéro est déjà utilisé par un autre patient.');
      throw err;
    }
  }

  async updatePatient(id: string, input: { ref: string; fullName: string; phone: string }) {
    const data = this.patientData(input);
    try {
      await this.repo.updatePatient(id, data);
      await this.repo.log('patient', `Patient ${data.ref} modifié (${maskPhone(data.phone)})`, id);
    } catch (err) {
      if (isUnique(err))
        throw new AdminError('Cet identifiant ou ce numéro est déjà utilisé par un autre patient.');
      throw err;
    }
  }

  async addPrescription(
    patientId: string,
    file: { originalname: string; buffer: Buffer } | undefined,
  ) {
    const patient = await this.repo.getPatient(patientId);
    if (!patient) throw new AdminError('Patient introuvable.');
    if (!file || file.buffer.byteLength === 0) throw new AdminError('Choisissez un fichier PDF.');
    if (file.buffer.byteLength > MAX_PDF_BYTES) throw new AdminError('Le fichier dépasse 10 Mo.');
    if (!looksLikePdf(file.buffer)) throw new AdminError('Le fichier n’est pas un PDF.');
    const filename = safeFilename(file.originalname, patient.ref);
    const p = await this.repo.addPrescription({
      patientId,
      filename,
      bytes: new Uint8Array(file.buffer),
      sha256: sha256(file.buffer),
    });
    await this.repo.log(
      'prescription',
      `${p.filename} déposée pour ${patient.ref} (non autorisée)`,
      patientId,
    );
  }

  async authorize(prescriptionId: string, authorized: boolean) {
    const p = await this.repo.getPrescription(prescriptionId);
    if (!p) throw new AdminError('Ordonnance introuvable.');
    const delivery = await this.repo.deliveryOf(prescriptionId);
    if (!authorized && delivery?.status === 'SENT')
      throw new AdminError('Cette ordonnance est déjà envoyée.');
    await this.repo.setAuthorized(prescriptionId, authorized ? new Date() : null);
    await this.repo.log(
      authorized ? 'authorized' : 'revoked',
      `${p.filename} ${authorized ? 'autorisée' : 'retirée'}`,
      p.patientId,
    );
  }

  async deletePrescription(prescriptionId: string) {
    const p = await this.repo.getPrescription(prescriptionId);
    if (!p) return;
    if (!(await this.repo.deletePrescription(prescriptionId))) {
      throw new AdminError(
        'Une ordonnance déjà partie (ou en cours d’envoi) ne peut pas être supprimée.',
      );
    }
    await this.repo.log('prescription', `${p.filename} supprimée`, p.patientId);
  }

  /**
   * The doctor decided to send again after a failed or uncertain delivery. The send is
   * claimed again, so even two clicks at once lead to a single message.
   */
  async resend(deliveryId: string) {
    const delivery = await this.repo.getDelivery(deliveryId);
    if (!delivery) throw new AdminError('Envoi introuvable.');
    if (delivery.status === 'SENT' || delivery.status === 'PENDING')
      throw new AdminError('Cet envoi n’est pas à refaire.');
    const [settings, patient, prescription] = await Promise.all([
      this.repo.getSettings(),
      this.repo.getPatient(delivery.patientId),
      this.repo.getPrescription(delivery.prescriptionId),
    ]);
    if (!settings || !patient || !prescription?.authorizedAt)
      throw new AdminError('Ordonnance non autorisée ou patient introuvable.');
    if (!(await this.repo.releaseFailedDelivery(deliveryId)))
      throw new AdminError('Cet envoi a déjà été repris.');
    const claim = await this.repo.claimDelivery({
      prescriptionId: prescription.id,
      patientId: patient.id,
      inboundMessageId: delivery.inboundMessageId,
      toPhone: patient.phone,
    });
    if (!claim) throw new AdminError('Cet envoi a déjà été repris.');
    try {
      const sent = await this.whatsapp.sendDocument({
        from: settings.phoneNumberId,
        to: patient.phone,
        bytes: prescription.bytes,
        filename: prescription.filename,
        mimeType: 'application/pdf',
        caption: replies.prescriptionCaption(settings.doctorName),
      });
      await this.repo.completeDelivery(claim.id, { status: 'SENT', whatsappMessageId: sent.id });
      await this.repo.log(
        'sent',
        `${prescription.filename} renvoyée → ${maskPhone(patient.phone)}`,
        patient.id,
      );
    } catch (err) {
      await this.repo.completeDelivery(claim.id, {
        status: 'FAILED',
        error: err instanceof Error ? err.message : String(err),
      });
      throw new AdminError(
        'L’envoi a encore échoué. Le patient doit peut-être écrire d’abord (fenêtre de 24 h de WhatsApp).',
      );
    }
  }

  private patientData(input: { ref: string; fullName: string; phone: string }) {
    const ref = input.ref.trim().toUpperCase();
    const fullName = input.fullName.trim();
    if (!/^[A-Z]{1,3}\d{1,6}$/.test(ref))
      throw new AdminError('L’identifiant patient doit ressembler à P01.');
    if (!fullName) throw new AdminError('Le nom du patient est obligatoire.');
    const phone = normalizePhone(input.phone);
    if (!phone) throw new AdminError('Le numéro WhatsApp du patient est invalide.');
    return { ref, fullName, phone };
  }
}

function isUnique(err: unknown) {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';
}

function safeFilename(name: string, ref: string) {
  const base =
    name
      .replace(/\.pdf$/i, '')
      .replace(/[^\w.-]+/g, '-')
      .slice(0, 60) || `ordonnance-${ref}`;
  return `${base}.pdf`;
}
