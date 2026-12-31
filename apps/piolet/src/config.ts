import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/** Environment, checked at startup: a missing secret stops the service instead of failing later. */
const schema = z
  .object({
    PORT: z.coerce.number().default(3001),
    PIOLET_STORAGE: z.enum(['postgres', 'memory']).default('postgres'),
    PIOLET_DATABASE_URL: z.string().optional(),
    /** meta = real WhatsApp Cloud API; fake = nothing leaves, the admin page shows a chat simulator. */
    WHATSAPP_MODE: z.enum(['meta', 'fake']).default('meta'),
    WHATSAPP_ACCESS_TOKEN: z.string().optional(),
    WHATSAPP_APP_SECRET: z.string().min(1),
    WHATSAPP_VERIFY_TOKEN: z.string().min(1),
    WHATSAPP_GRAPH_VERSION: z.string().default('v23.0'),
    /** Meta id of PIOLET's WhatsApp number: the configurable demo number. */
    PIOLET_PHONE_NUMBER_ID: z.string().min(1),
    QUOTE_VALIDITY_HOURS: z.coerce.number().positive().default(24),
    /** Any OpenAI-compatible endpoint (Groq by default). No key = rule-based fallback, no voice notes. */
    LLM_BASE_URL: z.string().url().default('https://api.groq.com/openai/v1'),
    LLM_API_KEY: z.string().optional(),
    LLM_MODEL: z.string().default('openai/gpt-oss-120b'),
    STT_MODEL: z.string().default('whisper-large-v3-turbo'),
    PIOLET_ADMIN_PASSWORD: z.string().min(8).optional(),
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
    if (env.PIOLET_STORAGE === 'postgres' && !env.PIOLET_DATABASE_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['PIOLET_DATABASE_URL'],
        message: 'required with PIOLET_STORAGE=postgres',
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
