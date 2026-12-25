import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'prisma/config';

// Locally the variables live in the repository's .env; on Cloud Run they come from the service.
for (const file of [join(__dirname, '.env'), join(__dirname, '../../.env')]) {
  if (existsSync(file)) process.loadEnvFile(file);
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.PIOLET_DATABASE_URL ?? '' },
});
