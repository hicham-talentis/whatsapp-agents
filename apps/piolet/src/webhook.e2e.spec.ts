import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { FakeWhatsAppClient, sign, textWebhook } from '@agents/whatsapp';
import { AppModule } from './app.module';
import { SpeechToText } from './application/ports';
import { loadConfig } from './config';
import { INITIAL_CATALOG } from './domain/catalog';
import { VOICE_NOTES } from './domain/voice-notes';
import { MemoryPioletRepository } from './infrastructure/memory.repository';

const SECRET = 'test-secret';
const config = loadConfig({
  PIOLET_STORAGE: 'memory',
  WHATSAPP_MODE: 'fake',
  WHATSAPP_APP_SECRET: SECRET,
  WHATSAPP_VERIFY_TOKEN: 'verify-me',
  PIOLET_PHONE_NUMBER_ID: '111',
  PIOLET_ADMIN_PASSWORD: 'admin-password',
});

describe('PIOLET over HTTP', () => {
  let app: INestApplication;
  const whatsapp = new FakeWhatsAppClient();
  const repo = new MemoryPioletRepository();

  beforeAll(async () => {
    await repo.ensureCatalog(INITIAL_CATALOG);
    app = await NestFactory.create(
      AppModule.forRoot(config, { repository: repo, whatsapp, model: null, speech: null }),
      {
        rawBody: true,
        logger: false,
      },
    );
    await app.init();
  });
  afterAll(() => app.close());

  const post = (text: string, secret = SECRET) => {
    const body = JSON.stringify(textWebhook({ from: '212600000001', phoneNumberId: '111', text }));
    return request(app.getHttpServer())
      .post('/webhook')
      .set('content-type', 'application/json')
      .set('x-hub-signature-256', sign(Buffer.from(body), secret))
      .send(body);
  };

  it('answers Meta’s handshake only with the right token', async () => {
    const ok = await request(app.getHttpServer())
      .get('/webhook')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me', 'hub.challenge': '42' });
    expect([ok.status, ok.text]).toEqual([200, '42']);
    const ko = await request(app.getHttpServer())
      .get('/webhook')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '42' });
    expect(ko.status).toBe(403);
  });

  it('rejects a body not signed with the app secret', async () => {
    expect((await post('5 plaques standard', 'other-secret')).status).toBe(401);
    expect(whatsapp.sent).toHaveLength(0);
  });

  it('plays the journey through the webhook', async () => {
    expect((await post('Il me faut sept mètres carrés de plaques standard')).body).toEqual({
      received: 1,
      outcomes: ['quote'],
    });
    expect(
      (await post('Non, finalement cinq plaques hydrofuges grand format')).body.outcomes,
    ).toEqual(['quote']);
    expect((await post('Je valide le devis 2')).body.outcomes).toEqual(['confirmed']);
    expect(whatsapp.texts().at(-1)).toMatch(/^Votre commande est confirmée !/);
  });

  it('keeps the back office behind a password', async () => {
    expect((await request(app.getHttpServer()).get('/admin')).status).toBe(401);
    const page = await request(app.getHttpServer()).get('/admin').auth('piolet', 'admin-password');
    expect(page.status).toBe(200);
    expect(page.text).toContain('CMD-0001');
  });
});

/** Transcribes each sample file to its own sentence, so the test covers the files and the flow. */
class SampleSpeech extends SpeechToText {
  readonly received: { audio: Uint8Array; mimeType: string }[] = [];
  async transcribe(input: { audio: Uint8Array; mimeType: string }) {
    this.received.push(input);
    return VOICE_NOTES[this.received.length - 1]!.text;
  }
}

describe('Sample voice notes in the simulator', () => {
  let app: INestApplication;
  const whatsapp = new FakeWhatsAppClient();
  const repo = new MemoryPioletRepository();
  const speech = new SampleSpeech();

  beforeAll(async () => {
    await repo.ensureCatalog(INITIAL_CATALOG);
    app = await NestFactory.create(
      AppModule.forRoot(config, { repository: repo, whatsapp, model: null, speech }),
      { rawBody: true, logger: false },
    );
    await app.init();
  });
  afterAll(() => app.close());

  const get = (path: string) =>
    request(app.getHttpServer()).get(path).auth('piolet', 'admin-password');

  it('serves only the listed files, behind the password', async () => {
    const page = await get('/admin');
    for (const note of VOICE_NOTES) {
      expect(page.text).toContain(`/admin/voices/${note.id}`);
      const file = await get(`/admin/voices/${note.id}`);
      expect([file.status, file.headers['content-type']]).toEqual([200, 'audio/ogg']);
      expect(file.body.subarray(0, 4).toString('latin1')).toBe('OggS');
    }
    expect((await get('/admin/voices/unknown')).status).toBe(404);
    expect((await get('/admin/voices/..%2F..%2Fpackage.json')).status).toBe(404);
    const anonymous = await request(app.getHttpServer()).get('/admin/voices/1-standard');
    expect(anonymous.status).toBe(401);
  });

  it('plays the journey by voice, up to the order', async () => {
    for (const note of VOICE_NOTES) {
      const res = await request(app.getHttpServer())
        .post('/admin/simulate')
        .auth('piolet', 'admin-password')
        .type('form')
        .send({ phone: '212600000002', voice: note.id });
      expect(res.status).toBe(303);
    }
    expect(speech.received.map((r) => r.mimeType)).toEqual(VOICE_NOTES.map(() => 'audio/ogg'));
    expect(whatsapp.texts().at(-1)).toMatch(/^Votre commande est confirmée !/);
    expect(await repo.recentOrders(5)).toHaveLength(1);
    // One line per simulated journey step says who answered: here, never the model.
    const page = await get('/admin?phone=212600000002');
    expect(page.text.match(/🎙️ Transcription [\d,]+ s · ⚙️ Code seul, sans IA/g)).toHaveLength(3);
  });
});

describe('Admin page without login', () => {
  const open = {
    PIOLET_STORAGE: 'memory',
    WHATSAPP_APP_SECRET: 's',
    WHATSAPP_VERIFY_TOKEN: 'v',
    PIOLET_PHONE_NUMBER_ID: '111',
    ADMIN_WITHOUT_LOGIN: 'true',
  };

  it('opens for this computer in fake mode', async () => {
    const local = await NestFactory.create(
      AppModule.forRoot(loadConfig({ ...open, WHATSAPP_MODE: 'fake' })),
      { logger: false },
    );
    await local.init();
    expect((await request(local.getHttpServer()).get('/admin')).status).toBe(200);
    await local.close();
  });

  it('refuses to start with the real WhatsApp', () => {
    expect(() =>
      loadConfig({ ...open, WHATSAPP_MODE: 'meta', WHATSAPP_ACCESS_TOKEN: 't' }),
    ).toThrow('ADMIN_WITHOUT_LOGIN');
  });
});
