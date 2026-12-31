/**
 * Regenerates fixtures/voice/*.ogg with ElevenLabs. Only needed when a sentence changes:
 *   pnpm --filter @agents/piolet build
 *   ELEVENLABS_API_KEY=... pnpm --filter @agents/piolet voices:generate
 * The key is read from the environment and never stored. The app itself does not call ElevenLabs.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import voiceNotes from '../dist/domain/voice-notes.js';

const key = process.env.ELEVENLABS_API_KEY;
if (!key) throw new Error('ELEVENLABS_API_KEY is required');
// « Maxime », a French conversational voice from the ElevenLabs voice library.
const voice = process.env.ELEVENLABS_VOICE_ID ?? '5Qfm4RqcAer0xoyWtoHC';

const dir = new URL('../fixtures/voice/', import.meta.url);
await mkdir(dir, { recursive: true });

await Promise.all(
  voiceNotes.VOICE_NOTES.map(async ({ id, text }) => {
    const res = await fetch(
      // Ogg/Opus, as real WhatsApp voice notes, at 128 kbit/s for a clean playback in the demo.
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=opus_48000_128`,
      {
        method: 'POST',
        headers: { 'xi-api-key': key, 'content-type': 'application/json' },
        body: JSON.stringify({ text, model_id: 'eleven_v4', language_code: 'fr' }),
        signal: AbortSignal.timeout(60_000),
      },
    );
    if (!res.ok) throw new Error(`${id}: ${res.status} ${(await res.text()).slice(0, 300)}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.subarray(0, 4).toString('latin1') !== 'OggS')
      throw new Error(`${id}: not an Ogg file`);
    await writeFile(new URL(`${id}.ogg`, dir), bytes);
    console.log(`${id}.ogg ${bytes.length} bytes`);
  }),
);
