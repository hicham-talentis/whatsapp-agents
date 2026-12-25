import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { PioletRepository } from './application/ports';
import { loadConfig } from './config';
import { INITIAL_CATALOG } from './domain/catalog';

async function bootstrap() {
  const config = loadConfig();
  // rawBody: the webhook signature is computed on the exact bytes Meta sent.
  const app = await NestFactory.create(AppModule.forRoot(config), { rawBody: true });
  app.enableShutdownHooks();
  // First start: the three products of the brief. Existing stock is left as it is.
  await app.get(PioletRepository).ensureCatalog(INITIAL_CATALOG);
  await app.listen(config.PORT);
  const brain = config.LLM_API_KEY ? `LLM ${config.LLM_MODEL}` : 'rule-based (no LLM_API_KEY)';
  Logger.log(
    `PIOLET on :${config.PORT} (WhatsApp ${config.WHATSAPP_MODE}, storage ${config.PIOLET_STORAGE}, ${brain})`,
    'Bootstrap',
  );
}

void bootstrap();
