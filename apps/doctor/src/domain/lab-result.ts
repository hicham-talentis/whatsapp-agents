import { createHash } from 'node:crypto';

/** Pure rules about the PDF a patient sends. No I/O except the PDF text extraction. */

export const MAX_PDF_BYTES = 10 * 1024 * 1024;

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** A real PDF starts with "%PDF-", whatever the file name or the mime type claims. */
export function looksLikePdf(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength > 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

export async function pdfText(bytes: Uint8Array): Promise<string> {
  // unpdf is ES modules only: a dynamic import works from CommonJS.
  const { extractText, getDocumentProxy } = await import('unpdf');
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(doc, { mergePages: true });
  return text;
}

/**
 * The patient identifier printed on the lab result ("Identifiant patient fictif / P01").
 * Returns every distinct identifier found: more than one means the document is ambiguous.
 */
export function patientRefs(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/identifiant\s+patient[^/\n]{0,40}\/\s*([A-Z]{1,3}\d{1,6})/gi)) {
    if (m[1]) found.add(m[1].toUpperCase());
  }
  return [...found];
}

export type RefCheck =
  | { ok: true }
  | {
      ok: false;
      reason: 'patient_id_missing' | 'patient_id_ambiguous' | 'patient_mismatch';
      found: string[];
    };

/** The sender's patient must be the one printed on the document, and only that one. */
export function checkPatientRef(expected: string, found: string[]): RefCheck {
  if (found.length === 0) return { ok: false, reason: 'patient_id_missing', found };
  if (found.length > 1) return { ok: false, reason: 'patient_id_ambiguous', found };
  if (found[0] !== expected.toUpperCase()) return { ok: false, reason: 'patient_mismatch', found };
  return { ok: true };
}
