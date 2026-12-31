import { Button, Card, ChatThread, Field, Select, TypingIndicator } from '@agents/ui';
import { maskPhone } from '@agents/whatsapp';
import type { PatientView } from '../../application/ports';

export interface SimulatorData {
  fixtures: string[];
  outbox: { id: string; to: string; text: string; note: string | undefined }[];
}

/** Fake mode only: plays the patient, through the same logic as real WhatsApp messages. */
export function SimulatorPanel({ sim, patients }: { sim: SimulatorData; patients: PatientView[] }) {
  return (
    <Card
      id="simulator"
      eyebrow="Mode sans WhatsApp"
      title="Simulateur"
      description="Rejoue le message qu’un patient enverrait. Rien ne part réellement."
    >
      <form method="post" action="/admin/simulate" className="form-grid">
        <Field
          id="simFrom"
          name="from"
          label="Expéditeur"
          required
          list="phones"
          placeholder="+212 6 00 00 00 01"
        />
        <datalist id="phones">
          {patients.map((p) => (
            <option key={p.id} value={`+${p.phone}`}>
              {p.ref}
            </option>
          ))}
        </datalist>
        <Field id="simFile" label="Document">
          <Select
            id="simFile"
            name="fixture"
            options={[
              { value: '', label: 'Message texte' },
              ...sim.fixtures.map((f) => ({ value: f, label: f })),
            ]}
          />
        </Field>
        <div className="form-action">
          <Button>Envoyer comme le patient</Button>
        </div>
      </form>
      <div style={{ marginTop: 16 }}>
        <ChatThread
          empty="Les réponses simulées s’afficheront ici."
          messages={sim.outbox.map((m) => ({
            id: m.id,
            direction: 'out',
            text: m.text,
            meta: `→ ${maskPhone(m.to)}`,
            note: m.note,
          }))}
        />
      </div>
      <TypingIndicator label="Le cabinet vérifie" defaultText="Bonjour" />
    </Card>
  );
}
