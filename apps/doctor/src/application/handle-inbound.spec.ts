import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  documentWebhook,
  FakeWhatsAppClient,
  parseWebhook,
  textWebhook,
  WhatsAppApiError,
  type InboundMessage,
} from '@agents/whatsapp';
import { MemoryDoctorRepository } from '../infrastructure/memory.repository';
import { AdminUseCases } from './admin.use-cases';
import { HandleInboundMessage } from './handle-inbound.use-case';

const FIX = join(__dirname, '../../fixtures');
const pdf = (name: string) => new Uint8Array(readFileSync(join(FIX, name)));

const PN = '111111111';
const P01_PHONE = '212600000001';
const P02_PHONE = '212600000002';
const DOCTOR = '212600000099';

async function setup({ authorize = true } = {}) {
  const repo = new MemoryDoctorRepository();
  const wa = new FakeWhatsAppClient();
  const handle = new HandleInboundMessage(repo, wa);
  const admin = new AdminUseCases(repo, wa);
  await repo.saveSettings({
    doctorName: 'Dr Martin',
    phoneNumberId: PN,
    displayPhone: '212522000000',
    alertPhone: DOCTOR,
  });
  const p01 = await repo.createPatient({ ref: 'P01', fullName: 'Patient 1', phone: P01_PHONE });
  const p02 = await repo.createPatient({ ref: 'P02', fullName: 'Patient 2', phone: P02_PHONE });
  const rx01 = await repo.addPrescription({
    patientId: p01.id,
    filename: 'ordonnance-P01.pdf',
    bytes: pdf('ordonnance-P01.pdf'),
    sha256: 'a',
  });
  const rx02 = await repo.addPrescription({
    patientId: p02.id,
    filename: 'ordonnance-P02.pdf',
    bytes: pdf('ordonnance-P02.pdf'),
    sha256: 'b',
  });
  if (authorize) {
    await repo.setAuthorized(rx01.id, new Date());
    await repo.setAuthorized(rx02.id, new Date());
  }
  wa.addMedia('bilan-P01', {
    bytes: pdf('bilan-P01.pdf'),
    mimeType: 'application/pdf',
    sha256: undefined,
  });
  wa.addMedia('bilan-P02', {
    bytes: pdf('bilan-P02.pdf'),
    mimeType: 'application/pdf',
    sha256: undefined,
  });

  const sendPdf = (from: string, mediaId: string, id?: string): Promise<string> => {
    const [msg] = parseWebhook(
      documentWebhook({
        from,
        phoneNumberId: PN,
        mediaId,
        filename: `${mediaId}.pdf`,
        ...(id ? { id } : {}),
      }),
    ).messages;
    return handle.execute(msg as InboundMessage);
  };
  return { repo, wa, handle, admin, rx01, rx02, sendPdf };
}

describe('HandleInboundMessage', () => {
  it('sends the authorized prescription back to the patient, in the same chat', async () => {
    const { wa, sendPdf } = await setup();
    expect(await sendPdf(P01_PHONE, 'bilan-P01')).toBe('sent');
    const docs = wa.documents();
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ to: P01_PHONE, from: PN, filename: 'ordonnance-P01.pdf' });
    expect(wa.documents(P02_PHONE)).toHaveLength(0);
  });

  it('handles a message Meta delivers twice only once', async () => {
    const { wa, sendPdf } = await setup();
    await sendPdf(P01_PHONE, 'bilan-P01', 'wamid.same');
    expect(await sendPdf(P01_PHONE, 'bilan-P01', 'wamid.same')).toBe('duplicate');
    expect(wa.documents()).toHaveLength(1);
  });

  it('never sends the same prescription twice, even when the patient sends again', async () => {
    const { wa, sendPdf } = await setup();
    await sendPdf(P01_PHONE, 'bilan-P01');
    expect(await sendPdf(P01_PHONE, 'bilan-P01')).toBe('duplicate_result');
    expect(wa.documents()).toHaveLength(1);
    expect(wa.texts(P01_PHONE).at(-1)).toMatch(/déjà été envoyée/);
  });

  it('sends once when two messages arrive at the same time', async () => {
    const { wa, sendPdf } = await setup();
    const outcomes = await Promise.all([
      sendPdf(P01_PHONE, 'bilan-P01'),
      sendPdf(P01_PHONE, 'bilan-P01'),
    ]);
    expect(outcomes.filter((o) => o === 'sent')).toHaveLength(1);
    expect(wa.documents()).toHaveLength(1);
  });

  it('stops when the result names another patient, and warns the doctor', async () => {
    const { wa, sendPdf, repo } = await setup();
    expect(await sendPdf(P02_PHONE, 'bilan-P01')).toBe('patient_mismatch');
    expect(wa.documents()).toHaveLength(0);
    expect(wa.texts(DOCTOR)[0]).toMatch(/P02.*autre patient/);
    expect((await repo.toReview(10))[0]).toMatchObject({ reason: 'patient_mismatch' });
  });

  it('answers an unknown number without sending anything', async () => {
    const { wa, sendPdf } = await setup();
    expect(await sendPdf('212699999999', 'bilan-P01')).toBe('unknown_sender');
    expect(wa.documents()).toHaveLength(0);
    expect(wa.texts('212699999999')[0]).toMatch(/pas enregistré/);
  });

  it('waits for the doctor when no prescription is authorized, then sends on the next message', async () => {
    const { wa, sendPdf, admin, rx01 } = await setup({ authorize: false });
    expect(await sendPdf(P01_PHONE, 'bilan-P01')).toBe('no_authorized_prescription');
    expect(wa.documents()).toHaveLength(0);
    expect(wa.texts(P01_PHONE)[0]).toMatch(/pas encore prête/);

    await admin.authorize(rx01.id, true);
    expect(await sendPdf(P01_PHONE, 'bilan-P01')).toBe('sent');
    expect(wa.documents(P01_PHONE)).toHaveLength(1);
  });

  it('asks for a PDF when the patient writes text', async () => {
    const { wa, handle } = await setup();
    const [msg] = parseWebhook(
      textWebhook({ from: P01_PHONE, phoneNumberId: PN, text: 'Bonjour' }),
    ).messages;
    expect(await handle.execute(msg!)).toBe('not_a_document');
    expect(wa.texts(P01_PHONE)[0]).toMatch(/en PDF/);
  });

  it('refuses a file that is not a real PDF', async () => {
    const { wa, sendPdf } = await setup();
    wa.addMedia('fake', {
      bytes: new TextEncoder().encode('not a pdf at all'),
      mimeType: 'application/pdf',
      sha256: undefined,
    });
    expect(await sendPdf(P01_PHONE, 'fake')).toBe('not_pdf');
    expect(wa.documents()).toHaveLength(0);
  });

  it('ignores messages sent to another business number', async () => {
    const { wa, handle } = await setup();
    const [msg] = parseWebhook(
      documentWebhook({
        from: P01_PHONE,
        phoneNumberId: 'OTHER',
        mediaId: 'bilan-P01',
        filename: 'b.pdf',
      }),
    ).messages;
    expect(await handle.execute(msg!)).toBe('wrong_number');
    expect(wa.sent).toHaveLength(0);
  });

  it('never retries an uncertain send on its own; the doctor resends', async () => {
    const { wa, sendPdf, repo, admin } = await setup();
    wa.failNextSends = 1; // 500 from Meta: the document may or may not have left
    expect(await sendPdf(P01_PHONE, 'bilan-P01')).toBe('send_unknown');
    expect(await sendPdf(P01_PHONE, 'bilan-P01')).toBe('no_authorized_prescription');
    expect(wa.documents()).toHaveLength(0);

    const [delivery] = [...repo.deliveries.values()];
    expect(delivery?.status).toBe('UNKNOWN');
    await admin.resend(delivery!.id);
    expect(wa.documents(P01_PHONE)).toHaveLength(1);
    await expect(admin.resend(delivery!.id)).rejects.toThrow();
    expect(wa.documents(P01_PHONE)).toHaveLength(1);
  });

  it('marks a delivery Meta refused as failed', async () => {
    const { wa, sendPdf, repo } = await setup();
    jest
      .spyOn(wa, 'sendDocument')
      .mockRejectedValueOnce(new WhatsAppApiError('Re-engagement message', 400, 131047));
    expect(await sendPdf(P01_PHONE, 'bilan-P01')).toBe('send_failed');
    expect([...repo.deliveries.values()][0]?.status).toBe('FAILED');
  });
});
