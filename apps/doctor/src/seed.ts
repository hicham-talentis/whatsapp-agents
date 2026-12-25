import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizePhone } from '@agents/whatsapp';
import { loadConfig } from './config';
import { sha256 } from './domain/lab-result';
import { createPrisma, PrismaDoctorRepository } from './infrastructure/prisma.repository';

/**
 * Demo data: patients P01 and P02 with the two fictitious prescriptions, already authorized.
 * Their WhatsApp numbers come from SEED_P01_PHONE / SEED_P02_PHONE (your test phones).
 */
async function main() {
  const config = loadConfig();
  if (config.DOCTOR_STORAGE !== 'postgres') throw new Error('The seed writes to PostgreSQL.');
  const prisma = createPrisma(config.DOCTOR_DATABASE_URL!);
  const repo = new PrismaDoctorRepository(prisma);
  const fixtures = join(__dirname, '../fixtures');

  for (const [ref, fullName, envName] of [
    ['P01', 'Patient fictif P01', 'SEED_P01_PHONE'],
    ['P02', 'Patient fictif P02', 'SEED_P02_PHONE'],
  ] as const) {
    const phone = normalizePhone(process.env[envName] ?? '');
    if (!phone) {
      console.log(`${ref}: ${envName} not set, skipped`);
      continue;
    }
    const existing = await prisma.patient.findUnique({ where: { ref } });
    const patient = existing ?? (await repo.createPatient({ ref, fullName, phone }));
    if (existing && existing.phone !== phone)
      await repo.updatePatient(existing.id, { ref, fullName, phone });
    if ((await prisma.prescription.count({ where: { patientId: patient.id } })) === 0) {
      const bytes = new Uint8Array(readFileSync(join(fixtures, `ordonnance-${ref}.pdf`)));
      const p = await repo.addPrescription({
        patientId: patient.id,
        filename: `ordonnance-${ref}.pdf`,
        bytes,
        sha256: sha256(bytes),
      });
      await repo.setAuthorized(p.id, new Date());
      await repo.log(
        'authorized',
        `ordonnance-${ref}.pdf autorisée (données de démonstration)`,
        patient.id,
      );
    }
    console.log(`${ref}: ready`);
  }
  await prisma.$disconnect();
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
