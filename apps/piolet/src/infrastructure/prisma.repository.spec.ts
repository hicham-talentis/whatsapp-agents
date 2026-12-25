import { FakeWhatsAppClient, parseWebhook, textWebhook } from '@agents/whatsapp';
import { HandleCustomerMessage } from '../application/handle-message.use-case';
import { OrderAssistant } from '../application/order-assistant';
import { buildLines, INITIAL_CATALOG } from '../domain/catalog';
import { createPrisma, PrismaPioletRepository } from './prisma.repository';

/**
 * Same guarantees, on PostgreSQL. Runs when PIOLET_TEST_DATABASE_URL points to a migrated database
 * (CI does it; locally: docker compose up -d, then see the README).
 */
const url = process.env.PIOLET_TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

suite('PrismaPioletRepository (PostgreSQL)', () => {
  const prisma = createPrisma(url ?? '');
  const repo = new PrismaPioletRepository(prisma);

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE "Order", "Quote", "Turn", "Conversation", "InboundMessage", "Product" RESTART IDENTITY CASCADE',
    );
    await repo.ensureCatalog(INITIAL_CATALOG);
  });
  afterAll(() => prisma.$disconnect());

  const quoteFor = async (phone: string, pieces: number) => {
    const c = await repo.conversationFor(phone);
    const built = buildLines(
      [{ ref: 'HYD', quantity: pieces, unit: 'piece' }],
      await repo.catalog(),
    );
    if (!built.ok) throw new Error('unexpected');
    return repo.createQuote({
      conversationId: c.id,
      lines: built.lines,
      totalCents: built.totalCents,
      validUntil: new Date(Date.now() + 3600_000),
    });
  };
  const hyd = async () => (await repo.catalog()).find((p) => p.ref === 'HYD')!.stock;

  it('plays the journey of the brief', async () => {
    const whatsapp = new FakeWhatsAppClient();
    const handler = new HandleCustomerMessage(repo, new OrderAssistant(), whatsapp, {
      phoneNumberId: '111',
      quoteValidityHours: 24,
    });
    const send = (text: string) =>
      handler.execute(
        parseWebhook(textWebhook({ from: '212600000001', phoneNumberId: '111', text }))
          .messages[0]!,
      );
    expect(await send('Il me faut sept mètres carrés de plaques standard')).toBe('quote');
    expect(await send('Non, finalement cinq plaques hydrofuges grand format')).toBe('quote');
    expect(whatsapp.texts().at(-1)).toMatch(/^Devis 2 • Remplace le devis 1\./);
    expect(await send('Je valide le devis 2')).toBe('confirmed');
    expect(whatsapp.texts().at(-1)).toMatch(/^Votre commande est confirmée ! Commande CMD-0001/);
    expect(await hyd()).toBe(7);
    expect((await repo.recentOrders(5))[0]).toMatchObject({
      number: 'CMD-0001',
      totalCents: 7400,
      phone: '212600000001',
    });
  });

  it('numbers quotes per conversation and keeps one active', async () => {
    await quoteFor('212600000001', 1);
    const { quote, superseded } = await quoteFor('212600000001', 2);
    expect([quote.number, superseded]).toEqual([2, 1]);
    expect((await prisma.quote.findMany({ where: { status: 'ACTIVE' } })).length).toBe(1);
  });

  it('confirms a quote once, even when asked twice at the same time', async () => {
    const { quote } = await quoteFor('212600000001', 5);
    const results = await Promise.all([repo.confirmQuote(quote.id), repo.confirmQuote(quote.id)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await hyd()).toBe(7);
    expect(await prisma.order.count()).toBe(1);
  });

  it('never sells more than the stock when two customers confirm together', async () => {
    const a = await quoteFor('212600000001', 10);
    const b = await quoteFor('212600000002', 10);
    const results = await Promise.all([
      repo.confirmQuote(a.quote.id),
      repo.confirmQuote(b.quote.id),
    ]);
    expect(results.map((r) => (r.ok ? 'ok' : r.reason)).sort()).toEqual(['ok', 'stock']);
    expect(await hyd()).toBe(2);
    // The losing quote is still active (rolled back), so the customer can ask for a new one.
    const loser = results.findIndex((r) => !r.ok) === 0 ? a : b;
    expect((await repo.quoteByNumber(loser.quote.conversationId, 1))?.status).toBe('ACTIVE');
  });

  it('records a WhatsApp message id once', async () => {
    expect(await repo.recordInbound('wamid.1', '212600000001', 'text')).toBe(true);
    expect(await repo.recordInbound('wamid.1', '212600000001', 'text')).toBe(false);
  });
});
