/** What the use cases need from storage. Prisma in production, memory in tests. */

export interface Settings {
  doctorName: string;
  phoneNumberId: string;
  displayPhone: string;
  alertPhone: string | null;
}

export interface Patient {
  id: string;
  ref: string;
  fullName: string;
  phone: string;
}

export interface Prescription {
  id: string;
  patientId: string;
  filename: string;
  bytes: Uint8Array;
  sha256: string;
  authorizedAt: Date | null;
  createdAt: Date;
}

export type InboundStatus = 'RECEIVED' | 'PROCESSED' | 'REJECTED' | 'NEEDS_REVIEW';
export type DeliveryStatus = 'PENDING' | 'SENT' | 'FAILED' | 'UNKNOWN';

export interface Delivery {
  id: string;
  prescriptionId: string;
  patientId: string;
  inboundMessageId: string;
  toPhone: string;
  status: DeliveryStatus;
  whatsappMessageId: string | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface InboundRecord {
  id: string;
  fromPhone: string;
  type: string;
  status: InboundStatus;
  reason: string | null;
  patientId: string | null;
  mediaSha256: string | null;
  receivedAt: Date;
}

export interface AuditEvent {
  id: string;
  at: Date;
  kind: string;
  detail: string;
  patientId: string | null;
}

export interface PatientView extends Patient {
  prescriptions: (Omit<Prescription, 'bytes'> & { delivery: Delivery | null })[];
}

export abstract class DoctorRepository {
  abstract getSettings(): Promise<Settings | null>;
  abstract saveSettings(settings: Settings): Promise<void>;

  /** Stores a received message. Returns false if this Meta id was already stored. */
  abstract recordInbound(input: {
    id: string;
    fromPhone: string;
    type: string;
    receivedAt: Date;
  }): Promise<boolean>;
  abstract finishInbound(
    id: string,
    result: { status: InboundStatus; reason: string; patientId?: string; mediaSha256?: string },
  ): Promise<void>;
  /** True when this patient already sent this exact file and it was handled. */
  abstract resultAlreadyHandled(
    patientId: string,
    sha256: string,
    exceptId: string,
  ): Promise<boolean>;

  abstract findPatientByPhone(phone: string): Promise<Patient | null>;
  abstract getPatient(id: string): Promise<Patient | null>;
  abstract listPatients(): Promise<PatientView[]>;
  abstract createPatient(input: Omit<Patient, 'id'>): Promise<Patient>;
  abstract updatePatient(id: string, input: Omit<Patient, 'id'>): Promise<void>;

  abstract addPrescription(input: {
    patientId: string;
    filename: string;
    bytes: Uint8Array;
    sha256: string;
  }): Promise<Prescription>;
  abstract getPrescription(id: string): Promise<Prescription | null>;
  abstract setAuthorized(id: string, authorizedAt: Date | null): Promise<void>;
  /** Deletes a prescription that never left. Returns false if it has a delivery. */
  abstract deletePrescription(id: string): Promise<boolean>;
  /** Authorized prescriptions of the patient that have no delivery yet, oldest first. */
  abstract pendingAuthorized(patientId: string): Promise<Prescription[]>;
  abstract hasSentPrescription(patientId: string): Promise<boolean>;

  /**
   * Reserves the single delivery of a prescription (unique key). Returns null when a delivery
   * already exists: another process is sending it or it already left.
   */
  abstract claimDelivery(input: {
    prescriptionId: string;
    patientId: string;
    inboundMessageId: string;
    toPhone: string;
  }): Promise<Delivery | null>;
  abstract completeDelivery(
    id: string,
    result: { status: DeliveryStatus; whatsappMessageId?: string; error?: string },
  ): Promise<void>;
  abstract getDelivery(id: string): Promise<Delivery | null>;
  abstract deliveryOf(prescriptionId: string): Promise<Delivery | null>;
  /** Frees a FAILED delivery so the doctor can send again. */
  abstract releaseFailedDelivery(id: string): Promise<boolean>;

  abstract log(kind: string, detail: string, patientId?: string): Promise<void>;
  abstract recentEvents(limit: number): Promise<AuditEvent[]>;
  abstract toReview(limit: number): Promise<InboundRecord[]>;
}
