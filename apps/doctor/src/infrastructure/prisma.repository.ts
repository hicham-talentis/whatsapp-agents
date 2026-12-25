import { PrismaPg } from '@prisma/adapter-pg';
import {
  DoctorRepository,
  type Delivery,
  type InboundStatus,
  type Patient,
  type PatientView,
  type Prescription,
  type Settings,
} from '../application/ports';
import { Prisma, PrismaClient } from './generated/client';

export function createPrisma(url: string) {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url, application_name: 'doctor' }),
  });
}

function isUnique(err: unknown) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

const toPrescription = (p: {
  id: string;
  patientId: string;
  filename: string;
  bytes: Uint8Array;
  sha256: string;
  authorizedAt: Date | null;
  createdAt: Date;
}): Prescription => ({ ...p, bytes: new Uint8Array(p.bytes) });

/** PostgreSQL storage. The unique keys (message id, prescription delivery) carry the guarantees. */
export class PrismaDoctorRepository extends DoctorRepository {
  constructor(private readonly db: PrismaClient) {
    super();
  }

  async getSettings(): Promise<Settings | null> {
    const s = await this.db.settings.findUnique({ where: { id: 1 } });
    return s
      ? {
          doctorName: s.doctorName,
          phoneNumberId: s.phoneNumberId,
          displayPhone: s.displayPhone,
          alertPhone: s.alertPhone,
        }
      : null;
  }
  async saveSettings(settings: Settings) {
    await this.db.settings.upsert({
      where: { id: 1 },
      create: { id: 1, ...settings },
      update: settings,
    });
  }

  async recordInbound(input: { id: string; fromPhone: string; type: string; receivedAt: Date }) {
    try {
      await this.db.inboundMessage.create({ data: input });
      return true;
    } catch (err) {
      if (isUnique(err)) return false;
      throw err;
    }
  }
  async finishInbound(
    id: string,
    r: { status: InboundStatus; reason: string; patientId?: string; mediaSha256?: string },
  ) {
    await this.db.inboundMessage.update({
      where: { id },
      data: {
        status: r.status,
        reason: r.reason,
        patientId: r.patientId ?? null,
        mediaSha256: r.mediaSha256 ?? null,
      },
    });
  }
  async resultAlreadyHandled(patientId: string, mediaSha256: string, exceptId: string) {
    const n = await this.db.inboundMessage.count({
      where: { patientId, mediaSha256, id: { not: exceptId }, status: { not: 'RECEIVED' } },
    });
    return n > 0;
  }

  async findPatientByPhone(phone: string) {
    return this.db.patient.findUnique({
      where: { phone },
      select: { id: true, ref: true, fullName: true, phone: true },
    });
  }
  async getPatient(id: string) {
    return this.db.patient.findUnique({
      where: { id },
      select: { id: true, ref: true, fullName: true, phone: true },
    });
  }
  async listPatients(): Promise<PatientView[]> {
    const rows = await this.db.patient.findMany({
      orderBy: { ref: 'asc' },
      include: {
        prescriptions: {
          orderBy: { createdAt: 'asc' },
          omit: { bytes: true },
          include: { delivery: true },
        },
      },
    });
    return rows.map(({ createdAt: _c, ...p }) => p as PatientView);
  }
  async createPatient(input: Omit<Patient, 'id'>) {
    return this.db.patient.create({
      data: input,
      select: { id: true, ref: true, fullName: true, phone: true },
    });
  }
  async updatePatient(id: string, input: Omit<Patient, 'id'>) {
    await this.db.patient.update({ where: { id }, data: input });
  }

  async addPrescription(input: {
    patientId: string;
    filename: string;
    bytes: Uint8Array;
    sha256: string;
  }) {
    return toPrescription(
      await this.db.prescription.create({ data: { ...input, bytes: new Uint8Array(input.bytes) } }),
    );
  }
  async getPrescription(id: string) {
    const p = await this.db.prescription.findUnique({ where: { id } });
    return p ? toPrescription(p) : null;
  }
  async setAuthorized(id: string, authorizedAt: Date | null) {
    await this.db.prescription.update({ where: { id }, data: { authorizedAt } });
  }
  async deletePrescription(id: string) {
    const n = await this.db.prescription.deleteMany({ where: { id, delivery: { is: null } } });
    return n.count > 0;
  }
  async pendingAuthorized(patientId: string) {
    const rows = await this.db.prescription.findMany({
      where: { patientId, authorizedAt: { not: null }, delivery: { is: null } },
      orderBy: { authorizedAt: 'asc' },
    });
    return rows.map(toPrescription);
  }
  async hasSentPrescription(patientId: string) {
    return (await this.db.delivery.count({ where: { patientId, status: 'SENT' } })) > 0;
  }

  async claimDelivery(input: {
    prescriptionId: string;
    patientId: string;
    inboundMessageId: string;
    toPhone: string;
  }) {
    try {
      return (await this.db.delivery.create({ data: input })) as Delivery;
    } catch (err) {
      if (isUnique(err)) return null;
      throw err;
    }
  }
  async completeDelivery(
    id: string,
    r: { status: Delivery['status']; whatsappMessageId?: string; error?: string },
  ) {
    await this.db.delivery.update({
      where: { id },
      data: {
        status: r.status,
        whatsappMessageId: r.whatsappMessageId ?? null,
        error: r.error ?? null,
      },
    });
  }
  async getDelivery(id: string) {
    return (await this.db.delivery.findUnique({ where: { id } })) as Delivery | null;
  }
  async deliveryOf(prescriptionId: string) {
    return (await this.db.delivery.findUnique({ where: { prescriptionId } })) as Delivery | null;
  }
  async releaseFailedDelivery(id: string) {
    const n = await this.db.delivery.deleteMany({
      where: { id, status: { in: ['FAILED', 'UNKNOWN'] } },
    });
    return n.count > 0;
  }

  async log(kind: string, detail: string, patientId?: string) {
    await this.db.auditEvent.create({ data: { kind, detail, patientId: patientId ?? null } });
  }
  async recentEvents(limit: number) {
    return this.db.auditEvent.findMany({ orderBy: { at: 'desc' }, take: limit });
  }
  async toReview(limit: number) {
    return this.db.inboundMessage.findMany({
      where: { status: 'NEEDS_REVIEW' },
      orderBy: { receivedAt: 'desc' },
      take: limit,
    });
  }
}
