import { randomUUID } from 'node:crypto';
import {
  DoctorRepository,
  type AuditEvent,
  type Delivery,
  type InboundRecord,
  type InboundStatus,
  type Patient,
  type PatientView,
  type Prescription,
  type Settings,
} from '../application/ports';

/** In-memory storage with the same guarantees as the database (unique keys), for tests and demos. */
export class MemoryDoctorRepository extends DoctorRepository {
  settings: Settings | null = null;
  readonly patients = new Map<string, Patient>();
  readonly prescriptions = new Map<string, Prescription>();
  readonly inbound = new Map<string, InboundRecord>();
  readonly deliveries = new Map<string, Delivery>();
  readonly events: AuditEvent[] = [];

  async getSettings() {
    return this.settings;
  }
  async saveSettings(settings: Settings) {
    this.settings = { ...settings };
  }

  async recordInbound(input: { id: string; fromPhone: string; type: string; receivedAt: Date }) {
    if (this.inbound.has(input.id)) return false;
    this.inbound.set(input.id, {
      ...input,
      status: 'RECEIVED',
      reason: null,
      patientId: null,
      mediaSha256: null,
    });
    return true;
  }
  async finishInbound(
    id: string,
    r: { status: InboundStatus; reason: string; patientId?: string; mediaSha256?: string },
  ) {
    const row = this.inbound.get(id);
    if (!row) return;
    Object.assign(row, {
      status: r.status,
      reason: r.reason,
      patientId: r.patientId ?? null,
      mediaSha256: r.mediaSha256 ?? null,
    });
  }
  async resultAlreadyHandled(patientId: string, hash: string, exceptId: string) {
    return [...this.inbound.values()].some(
      (m) =>
        m.id !== exceptId &&
        m.patientId === patientId &&
        m.mediaSha256 === hash &&
        m.status !== 'RECEIVED',
    );
  }

  async findPatientByPhone(phone: string) {
    return [...this.patients.values()].find((p) => p.phone === phone) ?? null;
  }
  async getPatient(id: string) {
    return this.patients.get(id) ?? null;
  }
  async listPatients(): Promise<PatientView[]> {
    return [...this.patients.values()].map((p) => ({
      ...p,
      prescriptions: [...this.prescriptions.values()]
        .filter((x) => x.patientId === p.id)
        .map(({ bytes: _bytes, ...x }) => ({ ...x, delivery: this.byPrescription(x.id) })),
    }));
  }
  async createPatient(input: Omit<Patient, 'id'>) {
    this.assertUnique(input);
    const p = { id: randomUUID(), ...input };
    this.patients.set(p.id, p);
    return p;
  }
  async updatePatient(id: string, input: Omit<Patient, 'id'>) {
    this.assertUnique(input, id);
    const p = this.patients.get(id);
    if (p) Object.assign(p, input);
  }

  async addPrescription(input: {
    patientId: string;
    filename: string;
    bytes: Uint8Array;
    sha256: string;
  }) {
    const p: Prescription = {
      id: randomUUID(),
      ...input,
      authorizedAt: null,
      createdAt: new Date(),
    };
    this.prescriptions.set(p.id, p);
    return p;
  }
  async getPrescription(id: string) {
    return this.prescriptions.get(id) ?? null;
  }
  async setAuthorized(id: string, authorizedAt: Date | null) {
    const p = this.prescriptions.get(id);
    if (p) p.authorizedAt = authorizedAt;
  }
  async deletePrescription(id: string) {
    if (this.byPrescription(id)) return false;
    this.prescriptions.delete(id);
    return true;
  }
  async pendingAuthorized(patientId: string) {
    return [...this.prescriptions.values()]
      .filter((p) => p.patientId === patientId && p.authorizedAt && !this.byPrescription(p.id))
      .sort((a, b) => a.authorizedAt!.getTime() - b.authorizedAt!.getTime());
  }
  async hasSentPrescription(patientId: string) {
    return [...this.deliveries.values()].some(
      (d) => d.patientId === patientId && d.status === 'SENT',
    );
  }

  async claimDelivery(input: {
    prescriptionId: string;
    patientId: string;
    inboundMessageId: string;
    toPhone: string;
  }) {
    if (this.byPrescription(input.prescriptionId)) return null;
    const now = new Date();
    const d: Delivery = {
      id: randomUUID(),
      ...input,
      status: 'PENDING',
      whatsappMessageId: null,
      error: null,
      createdAt: now,
      updatedAt: now,
    };
    this.deliveries.set(d.id, d);
    return d;
  }
  async completeDelivery(
    id: string,
    r: { status: Delivery['status']; whatsappMessageId?: string; error?: string },
  ) {
    const d = this.deliveries.get(id);
    if (d)
      Object.assign(d, {
        status: r.status,
        whatsappMessageId: r.whatsappMessageId ?? null,
        error: r.error ?? null,
        updatedAt: new Date(),
      });
  }
  async getDelivery(id: string) {
    return this.deliveries.get(id) ?? null;
  }
  async deliveryOf(prescriptionId: string) {
    return this.byPrescription(prescriptionId);
  }
  async releaseFailedDelivery(id: string) {
    const d = this.deliveries.get(id);
    if (!d || (d.status !== 'FAILED' && d.status !== 'UNKNOWN')) return false;
    this.deliveries.delete(id);
    return true;
  }

  async log(kind: string, detail: string, patientId?: string) {
    this.events.unshift({
      id: randomUUID(),
      at: new Date(),
      kind,
      detail,
      patientId: patientId ?? null,
    });
  }
  async recentEvents(limit: number) {
    return this.events.slice(0, limit);
  }
  async toReview(limit: number) {
    return [...this.inbound.values()]
      .filter((m) => m.status === 'NEEDS_REVIEW')
      .slice(-limit)
      .reverse();
  }

  private byPrescription(prescriptionId: string) {
    return [...this.deliveries.values()].find((d) => d.prescriptionId === prescriptionId) ?? null;
  }

  private assertUnique(input: Omit<Patient, 'id'>, exceptId?: string) {
    for (const p of this.patients.values()) {
      if (p.id !== exceptId && (p.ref === input.ref || p.phone === input.phone)) {
        throw Object.assign(new Error('Unique constraint'), { code: 'P2002' });
      }
    }
  }
}
