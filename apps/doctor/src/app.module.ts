import {
  Controller,
  Get,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { FakeWhatsAppClient, MetaWhatsAppClient, type WhatsAppClient } from '@agents/whatsapp';
import { AdminUseCases } from './application/admin.use-cases';
import { HandleInboundMessage, WHATSAPP } from './application/handle-inbound.use-case';
import { DoctorRepository } from './application/ports';
import { CONFIG, type Config } from './config';
import { MemoryDoctorRepository } from './infrastructure/memory.repository';
import { createPrisma, PrismaDoctorRepository } from './infrastructure/prisma.repository';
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
  repository?: DoctorRepository;
  whatsapp?: WhatsAppClient;
}

/** Wiring. Tests pass their own storage and WhatsApp client through `overrides`. */
@Module({})
export class AppModule implements OnApplicationShutdown {
  private static closers: (() => Promise<void>)[] = [];

  static forRoot(config: Config, overrides: AppOverrides = {}): DynamicModule {
    let repository = overrides.repository;
    if (!repository) {
      if (config.DOCTOR_STORAGE === 'memory') repository = new MemoryDoctorRepository();
      else {
        const prisma = createPrisma(config.DOCTOR_DATABASE_URL!);
        AppModule.closers.push(() => prisma.$disconnect());
        repository = new PrismaDoctorRepository(prisma);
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

    return {
      module: AppModule,
      controllers: [HealthController, WebhookController, AdminController],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: DoctorRepository, useValue: repository },
        { provide: WHATSAPP, useValue: whatsapp },
        HandleInboundMessage,
        AdminUseCases,
        AdminAuthGuard,
      ],
    };
  }

  async onApplicationShutdown() {
    await Promise.all(AppModule.closers.splice(0).map((close) => close()));
  }
}
