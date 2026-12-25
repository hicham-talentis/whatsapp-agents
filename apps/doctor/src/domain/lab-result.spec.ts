import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkPatientRef, looksLikePdf, patientRefs, pdfText } from './lab-result';

const FIX = join(__dirname, '../../fixtures');

describe('lab result', () => {
  it('reads the patient identifier printed on the provided PDFs', async () => {
    for (const ref of ['P01', 'P02']) {
      const text = await pdfText(new Uint8Array(readFileSync(join(FIX, `bilan-${ref}.pdf`))));
      expect(patientRefs(text)).toEqual([ref]);
    }
  });

  it('recognizes a PDF by its bytes, not its name', () => {
    expect(looksLikePdf(new TextEncoder().encode('%PDF-1.7 …'))).toBe(true);
    expect(looksLikePdf(new TextEncoder().encode('<html>'))).toBe(false);
  });

  it('accepts only the expected patient, alone', () => {
    expect(checkPatientRef('P01', ['P01'])).toEqual({ ok: true });
    expect(checkPatientRef('P01', ['P02'])).toMatchObject({
      ok: false,
      reason: 'patient_mismatch',
    });
    expect(checkPatientRef('P01', [])).toMatchObject({ ok: false, reason: 'patient_id_missing' });
    expect(checkPatientRef('P01', ['P01', 'P02'])).toMatchObject({
      ok: false,
      reason: 'patient_id_ambiguous',
    });
  });

  it('finds identifiers in common spellings', () => {
    expect(patientRefs('Identifiant patient fictif / P01')).toEqual(['P01']);
    expect(patientRefs('IDENTIFIANT PATIENT / p12')).toEqual(['P12']);
    expect(patientRefs('Rien ici')).toEqual([]);
  });
});
