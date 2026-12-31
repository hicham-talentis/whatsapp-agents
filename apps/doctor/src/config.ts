import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/** Environment, checked at startup: a missing secret stops the service instead of failing later. */
const schema = z
  .object({
    PORT: z.coerce.number().default(3002),
    DOCTOR_STORAGE: z.enum(['postgres', 'memory']).default('postgres'),
    DOCTOR_DATABASE_URL: z.string().optional(),
    /** meta = real WhatsApp Cloud API; fake = nothing leaves, the admin page shows a simulator. */
    WHATSAPP_MODE: z.enum(['meta', 'fake']).default('meta'),
    WHATSAPP_ACCESS_TOKEN: z.string().optional(),
    WHATSAPP_APP_SECRET: z.string().min(1),
    WHATSAPP_VERIFY_TOKEN: z.string().min(1),
    WHATSAPP_GRAPH_VERSION: z.string().default('v23.0'),
    /** First value of the doctor's number; afterwards the doctor changes it in the admin page. */
    DOCTOR_PHONE_NUMBER_ID: z.string().optional(),
    DOCTOR_DISPLAY_PHONE: z.string().optional(),
    DOCTOR_NAME: z.string().default('Dr Martin'),
    DOCTOR_ADMIN_PASSWORD: z.string().min(8).optional(),
    /** Local demo only: no login on the admin page, for this computer, in fake mode. */
    ADMIN_WITHOUT_LOGIN: z.enum(['true', 'false']).default('false'),
  })
  .superRefine((env, ctx) => {
    if (env.ADMIN_WITHOUT_LOGIN === 'true' && env.WHATSAPP_MODE !== 'fake') {
      ctx.addIssue({
        code: 'custom',
        path: ['ADMIN_WITHOUT_LOGIN'],
        message: 'only allowed with WHATSAPP_MODE=fake',
      });
    }
    if (env.DOCTOR_STORAGE === 'postgres' && !env.DOCTOR_DATABASE_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['DOCTOR_DATABASE_URL'],
        message: 'required with DOCTOR_STORAGE=postgres',
      });
    }
    if (env.WHATSAPP_MODE === 'meta' && !env.WHATSAPP_ACCESS_TOKEN) {
      ctx.addIssue({
        code: 'custom',
        path: ['WHATSAPP_ACCESS_TOKEN'],
        message: 'required with WHATSAPP_MODE=meta',
      });
    }
  });

export type Config = z.infer<typeof schema>;
export const CONFIG = Symbol('CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // apps/<app>/.env first (its own Meta app: token, secret), then the shared root .env.
  // loadEnvFile never overrides a variable already set, so the first file wins.
  if (env === process.env) {
    for (const file of [join(__dirname, '../.env'), join(__dirname, '../../../.env')]) {
      if (existsSync(file)) process.loadEnvFile(file);
    }
  }
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `- ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
