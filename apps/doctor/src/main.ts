import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { normalizePhone } from '@agents/whatsapp';
import { AppModule } from './app.module';
import { DoctorRepository } from './application/ports';
import { loadConfig } from './config';

async function bootstrap() {
  const config = loadConfig();
  // rawBody: the webhook signature is computed on the exact bytes Meta sent.
  const app = await NestFactory.create(AppModule.forRoot(config), { rawBody: true });
  app.enableShutdownHooks();

  // First start: the doctor's number comes from the environment, then the admin page owns it.
  const repo = app.get(DoctorRepository);
  const display = config.DOCTOR_DISPLAY_PHONE ? normalizePhone(config.DOCTOR_DISPLAY_PHONE) : null;
  if (!(await repo.getSettings()) && config.DOCTOR_PHONE_NUMBER_ID && display) {
    await repo.saveSettings({
      doctorName: config.DOCTOR_NAME,
      phoneNumberId: config.DOCTOR_PHONE_NUMBER_ID,
      displayPhone: display,
      alertPhone: null,
    });
  }

  await app.listen(config.PORT);
  Logger.log(
    `Doctor service on :${config.PORT} (WhatsApp ${config.WHATSAPP_MODE}, storage ${config.DOCTOR_STORAGE})`,
    'Bootstrap',
  );
}

void bootstrap();
