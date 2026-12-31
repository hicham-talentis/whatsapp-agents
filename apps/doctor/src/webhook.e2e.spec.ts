import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import request from 'supertest';
import { documentWebhook, FakeWhatsAppClient, sign } from '@agents/whatsapp';
import { AppModule } from './app.module';
import { loadConfig } from './config';
import { MemoryDoctorRepository } from './infrastructure/memory.repository';

const SECRET = 'test-secret';
const PN = '111111111';
const pdf = (name: string) => new Uint8Array(readFileSync(join(__dirname, '../fixtures', name)));
const config = loadConfig({
  DOCTOR_STORAGE: 'memory',
  WHATSAPP_MODE: 'fake',
  WHATSAPP_APP_SECRET: SECRET,
  WHATSAPP_VERIFY_TOKEN: 'verify-me',
  DOCTOR_ADMIN_PASSWORD: 'admin-password',
});

describe('Doctor service over HTTP', () => {
  let app: INestApplication;
  const whatsapp = new FakeWhatsAppClient();
  const repo = new MemoryDoctorRepository();

  beforeAll(async () => {
    await repo.saveSettings({
      doctorName: 'Dr Martin',
      phoneNumberId: PN,
      displayPhone: '212522000000',
      alertPhone: null,
    });
    const p = await repo.createPatient({
      ref: 'P01',
      fullName: 'Patient 1',
      phone: '212600000001',
    });
    const rx = await repo.addPrescription({
      patientId: p.id,
      filename: 'ordonnance-P01.pdf',
      bytes: pdf('ordonnance-P01.pdf'),
      sha256: 'a',
    });
    await repo.setAuthorized(rx.id, new Date());
    whatsapp.addMedia('m1', {
      bytes: pdf('bilan-P01.pdf'),
      mimeType: 'application/pdf',
      sha256: undefined,
    });
    app = await NestFactory.create(AppModule.forRoot(config, { repository: repo, whatsapp }), {
      rawBody: true,
      logger: false,
    });
    await app.init();
  });
  afterAll(() => app.close());

  const post = (secret = SECRET) => {
    const body = JSON.stringify(
      documentWebhook({
        from: '212600000001',
        phoneNumberId: PN,
        mediaId: 'm1',
        filename: 'bilan.pdf',
        id: 'wamid.1',
      }),
    );
    return request(app.getHttpServer())
      .post('/webhook')
      .set('content-type', 'application/json')
      .set('x-hub-signature-256', sign(Buffer.from(body), secret))
      .send(body);
  };

  it('answers Meta’s handshake only with the right token', async () => {
    const ok = await request(app.getHttpServer())
      .get('/webhook')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me', 'hub.challenge': '7' });
    expect([ok.status, ok.text]).toEqual([200, '7']);
    const ko = await request(app.getHttpServer())
      .get('/webhook')
      .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'x', 'hub.challenge': '7' });
    expect(ko.status).toBe(403);
  });

  it('rejects an unsigned body, then sends the prescription once for a signed one', async () => {
    expect((await post('wrong')).status).toBe(401);
    expect(whatsapp.documents()).toHaveLength(0);
    expect((await post()).body).toEqual({ received: 1, outcomes: ['sent'] });
    expect((await post()).body).toEqual({ received: 1, outcomes: ['duplicate'] });
    expect(whatsapp.documents()).toHaveLength(1);
  });

  it('keeps the doctor’s page behind a password', async () => {
    expect((await request(app.getHttpServer()).get('/admin')).status).toBe(401);
    expect(
      (await request(app.getHttpServer()).get('/admin').auth('medecin', 'admin-password')).status,
    ).toBe(200);
  });

  it('says under a simulated answer that the code decided, and why', async () => {
    const res = await request(app.getHttpServer())
      .post('/admin/simulate')
      .auth('medecin', 'admin-password')
      .type('form')
      .send({ from: '212699999999', fixture: '' });
    expect(res.status).toBe(303);
    const page = await request(app.getHttpServer()).get('/admin').auth('medecin', 'admin-password');
    expect(page.text).toMatch(
      /⚙️ Code seul, sans IA · \d+ ms · message d’un numéro non enregistré/,
    );
  });
});

describe('Admin page without login', () => {
  const open = {
    DOCTOR_STORAGE: 'memory',
    WHATSAPP_APP_SECRET: 's',
    WHATSAPP_VERIFY_TOKEN: 'v',
    DOCTOR_PHONE_NUMBER_ID: '111',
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
