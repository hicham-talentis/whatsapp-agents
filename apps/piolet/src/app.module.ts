import {
  Controller,
  Get,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
  type Provider,
} from '@nestjs/common';
import { FakeWhatsAppClient, MetaWhatsAppClient, type WhatsAppClient } from '@agents/whatsapp';
import {
  HandleCustomerMessage,
  SETTINGS,
  WHATSAPP,
  type PioletSettings,
} from './application/handle-message.use-case';
import { OrderAssistant } from './application/order-assistant';
import { LanguageModel, PioletRepository, SpeechToText } from './application/ports';
import { CONFIG, type Config } from './config';
import { MemoryPioletRepository } from './infrastructure/memory.repository';
import { OpenAiCompatibleModel, OpenAiCompatibleSpeech } from './infrastructure/openai-compatible';
import { createPrisma, PrismaPioletRepository } from './infrastructure/prisma.repository';
import { AdminAuthGuard } from './presentation/admin-auth.guard';
import { AdminController } from './presentation/admin.controller';
import { WebhookController } from './presentation/webhook.controller';

@Controller()
class HealthController {
  @Get('health')
  health() {
    return { status: 'ok' };
  }
}

export interface AppOverrides {
  repository?: PioletRepository;
  whatsapp?: WhatsAppClient;
  /** null = no model (rule-based fallback), even if a key is configured. */
  model?: LanguageModel | null;
  speech?: SpeechToText | null;
}

/** Wiring. Tests pass their own storage, WhatsApp client and model through `overrides`. */
@Module({})
export class AppModule implements OnApplicationShutdown {
  private static closers: (() => Promise<void>)[] = [];

  static forRoot(config: Config, overrides: AppOverrides = {}): DynamicModule {
    let repository = overrides.repository;
    if (!repository) {
      if (config.PIOLET_STORAGE === 'memory') repository = new MemoryPioletRepository();
      else {
        const prisma = createPrisma(config.PIOLET_DATABASE_URL!);
        AppModule.closers.push(() => prisma.$disconnect());
        repository = new PrismaPioletRepository(prisma);
      }
    }
    const whatsapp =
      overrides.whatsapp ??
      (config.WHATSAPP_MODE === 'fake'
        ? new FakeWhatsAppClient()
        : new MetaWhatsAppClient({
            accessToken: config.WHATSAPP_ACCESS_TOKEN!,
            graphVersion: config.WHATSAPP_GRAPH_VERSION,
          }));
    const key = config.LLM_API_KEY;
    const model =
      overrides.model !== undefined
        ? overrides.model
        : key
          ? new OpenAiCompatibleModel({
              baseUrl: config.LLM_BASE_URL,
              apiKey: key,
              model: config.LLM_MODEL,
            })
          : null;
    const speech =
      overrides.speech !== undefined
        ? overrides.speech
        : key
          ? new OpenAiCompatibleSpeech({
              baseUrl: config.LLM_BASE_URL,
              apiKey: key,
              model: config.STT_MODEL,
            })
          : null;
    const settings: PioletSettings = {
      phoneNumberId: config.PIOLET_PHONE_NUMBER_ID,
      quoteValidityHours: config.QUOTE_VALIDITY_HOURS,
    };

    const providers: Provider[] = [
      { provide: CONFIG, useValue: config },
      { provide: PioletRepository, useValue: repository },
      { provide: WHATSAPP, useValue: whatsapp },
      { provide: SETTINGS, useValue: settings },
      OrderAssistant,
      HandleCustomerMessage,
      AdminAuthGuard,
    ];
    if (model) providers.push({ provide: LanguageModel, useValue: model });
    if (speech) providers.push({ provide: SpeechToText, useValue: speech });

    return {
      module: AppModule,
      controllers: [HealthController, WebhookController, AdminController],
      providers,
    };
  }

  async onApplicationShutdown() {
    await Promise.all(AppModule.closers.splice(0).map((close) => close()));
  }
}
