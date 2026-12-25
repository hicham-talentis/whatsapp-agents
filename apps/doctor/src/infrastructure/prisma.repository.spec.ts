import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { documentWebhook, FakeWhatsAppClient, parseWebhook } from '@agents/whatsapp';
import { HandleInboundMessage } from '../application/handle-inbound.use-case';
import { createPrisma, PrismaDoctorRepository } from './prisma.repository';

/**
 * The same guarantees on PostgreSQL: one send per prescription, one handling per WhatsApp message.
 * Runs when DOCTOR_TEST_DATABASE_URL points to a migrated database (CI does it).
 */
const url = process.env.DOCTOR_TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;
const pdf = (name: string) => new Uint8Array(readFileSync(join(__dirname, '../../fixtures', name)));
const PN = '111111111';

suite('PrismaDoctorRepository (PostgreSQL)', () => {
  const prisma = createPrisma(url ?? '');
  const repo = new PrismaDoctorRepository(prisma);
  afterAll(() => prisma.$disconnect());

  async function setup() {
    await prisma.$executeRawUnsafe(
      'TRUNCATE "AuditEvent", "Delivery", "InboundMessage", "Prescription", "Patient", "Settings" RESTART IDENTITY CASCADE',
    );
    const wa = new FakeWhatsAppClient();
    const handle = new HandleInboundMessage(repo, wa);
    await repo.saveSettings({
      doctorName: 'Dr Martin',
      phoneNumberId: PN,
      displayPhone: '212522000000',
      alertPhone: '212600000099',
    });
    for (const ref of ['P01', 'P02']) {
      const p = await repo.createPatient({
        ref,
        fullName: `Patient ${ref}`,
        phone: `2126000000${ref.slice(1)}`,
      });
      const rx = await repo.addPrescription({
        patientId: p.id,
        filename: `ordonnance-${ref}.pdf`,
        bytes: pdf(`ordonnance-${ref}.pdf`),
        sha256: ref,
      });
      await repo.setAuthorized(rx.id, new Date());
      wa.addMedia(`bilan-${ref}`, {
        bytes: pdf(`bilan-${ref}.pdf`),
        mimeType: 'application/pdf',
        sha256: undefined,
      });
    }
    const sendPdf = (from: string, mediaId: string, id?: string) =>
      handle.execute(
        parseWebhook(
          documentWebhook({
            from,
            phoneNumberId: PN,
            mediaId,
            filename: `${mediaId}.pdf`,
            ...(id ? { id } : {}),
          }),
        ).messages[0]!,
      );
    return { wa, sendPdf };
  }

  it('sends the authorized prescription once, to the right patient', async () => {
    const { wa, sendPdf } = await setup();
    expect(await sendPdf('212600000001', 'bilan-P01')).toBe('sent');
    expect(await sendPdf('212600000001', 'bilan-P01')).toBe('duplicate_result');
    expect(wa.documents()).toEqual([
      expect.objectContaining({ to: '212600000001', filename: 'ordonnance-P01.pdf' }),
    ]);
    expect(await prisma.delivery.count({ where: { status: 'SENT' } })).toBe(1);
  });

  it('handles a replayed webhook once and two simultaneous messages with one send', async () => {
    const { wa, sendPdf } = await setup();
    const outcomes = await Promise.all([
      sendPdf('212600000001', 'bilan-P01', 'wamid.a'),
      sendPdf('212600000001', 'bilan-P01', 'wamid.a'),
      sendPdf('212600000001', 'bilan-P01', 'wamid.b'),
    ]);
    expect(outcomes.filter((o) => o === 'sent')).toHaveLength(1);
    expect(outcomes).toContain('duplicate');
    expect(wa.documents()).toHaveLength(1);
  });

  it('sends nothing when the result belongs to another patient', async () => {
    const { wa, sendPdf } = await setup();
    expect(await sendPdf('212600000002', 'bilan-P01')).toBe('patient_mismatch');
    expect(wa.documents()).toHaveLength(0);
  });
});
