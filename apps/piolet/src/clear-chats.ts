import 'reflect-metadata';
import { loadConfig } from './config';
import { createPrisma } from './infrastructure/prisma.repository';

/**
 * Demo helper (pnpm piolet:clear-chats): empties the simulated conversations.
 * Kept: stock, sample voice notes, confirmed orders and their quotes.
 */
async function main() {
  const config = loadConfig();
  if (config.WHATSAPP_MODE !== 'fake')
    throw new Error('Refusé : cette commande ne marche qu’en simulation (WHATSAPP_MODE=fake).');
  if (!config.PIOLET_DATABASE_URL) throw new Error('PIOLET_DATABASE_URL est vide.');

  const prisma = createPrisma(config.PIOLET_DATABASE_URL);
  try {
    const [messages, quotes] = await prisma.$transaction([
      prisma.turn.deleteMany(),
      prisma.quote.deleteMany({ where: { order: { is: null } } }),
      prisma.conversation.deleteMany({ where: { quotes: { none: {} } } }),
    ]);
    const orders = await prisma.order.count();
    console.log(
      `Discussions vidées : ${messages.count} messages et ${quotes.count} devis effacés.`,
    );
    console.log(`Gardés : le stock, les vocaux et les commandes (${orders}).`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
