import {
  Button,
  Card,
  ChatThread,
  Field,
  FileInput,
  PostButton,
  TypingIndicator,
} from '@agents/ui';
import type { Turn } from '../../application/ports';
import { VOICE_NOTES } from '../../domain/voice-notes';
import { fmt } from './format';

export interface SimulatorData {
  phone: string;
  turns: Turn[];
  voice: boolean;
  /** What worked on each answer, for the turns simulated since the server started. */
  notes: (string | undefined)[];
}

/** The spec's journey, one click each. */
export const SUGGESTIONS = [
  'Il me faut sept mètres carrés de plaques standard',
  'Non, finalement cinq plaques hydrofuges grand format',
  'Je valide le devis 2',
  'Annuler',
];

/** Fake mode only: plays the customer, through the same logic as real WhatsApp messages. */
export function SimulatorPanel({ sim }: { sim: SimulatorData }) {
  return (
    <Card
      id="simulator"
      eyebrow="Mode sans WhatsApp"
      title="Conversation simulée"
      description="Chaque message passe par le même traitement qu’un vrai message WhatsApp. Rien ne part réellement."
      action={
        <PostButton action="/admin/simulate/reset" fields={{ phone: sim.phone }}>
          Nouveau client
        </PostButton>
      }
    >
      <ChatThread
        empty="Écrivez comme un client, ou choisissez une phrase ci-dessous."
        messages={sim.turns.map((t, i) => ({
          id: String(i),
          direction: t.role === 'customer' ? 'in' : 'out',
          text: t.text,
          meta: `${t.role === 'customer' ? 'Client' : 'PIOLET'} · ${fmt(t.at)}`,
          note: sim.notes[i],
        }))}
      />
      <div className="chips" aria-label="Phrases du parcours">
        {SUGGESTIONS.map((s) => (
          <PostButton key={s} action="/admin/simulate" fields={{ phone: sim.phone, text: s }}>
            {s}
          </PostButton>
        ))}
      </div>
      {sim.voice ? (
        <div aria-label="Notes vocales du parcours">
          {VOICE_NOTES.map((v) => (
            <div key={v.id} className="chips" style={{ alignItems: 'center' }}>
              <audio
                controls
                preload="none"
                src={`/admin/voices/${v.id}`}
                aria-label={v.text}
                style={{ maxWidth: '100%' }}
              />
              <PostButton action="/admin/simulate" fields={{ phone: sim.phone, voice: v.id }}>
                {`🎙️ Envoyer : « ${v.text} »`}
              </PostButton>
            </div>
          ))}
        </div>
      ) : null}
      <form
        method="post"
        action="/admin/simulate"
        encType="multipart/form-data"
        className="form-grid"
      >
        <input type="hidden" name="phone" value={sim.phone} />
        <Field
          id="simText"
          name="text"
          label="Message du client"
          placeholder="Bonjour, il me faudrait…"
          autoComplete="off"
        />
        <Field
          id="simAudio"
          label="Ou une note vocale"
          hint={
            sim.voice
              ? 'ogg, mp3, m4a ou wav'
              : 'Transcription désactivée : définissez LLM_API_KEY.'
          }
        >
          <FileInput id="simAudio" name="audio" accept="audio/*" disabled={!sim.voice} />
        </Field>
        <div className="form-action">
          <Button>Envoyer</Button>
        </div>
      </form>
      <TypingIndicator label="PIOLET réfléchit" />
    </Card>
  );
}
