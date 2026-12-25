import { PrismaPg } from '@prisma/adapter-pg';
import type { Product, QuoteLine } from '../domain/catalog';
import {
  PioletRepository,
  type ConfirmResult,
  type Order,
  type Quote,
  type Turn,
} from '../application/ports';
import { Prisma, PrismaClient } from './generated/client';

export function createPrisma(url: string) {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url, application_name: 'piolet' }),
  });
}

const isUnique = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

class Shortage extends Error {
  constructor(readonly shortages: { ref: string; name: string; pieces: number; stock: number }[]) {
    super('stock');
  }
}

type QuoteRow = Awaited<ReturnType<PrismaClient['quote']['findFirstOrThrow']>>;
const toQuote = (q: QuoteRow): Quote => ({ ...q, lines: q.lines as unknown as QuoteLine[] });
const orderNumber = (seq: number) => `CMD-${String(seq).padStart(4, '0')}`;

export class PrismaPioletRepository extends PioletRepository {
  constructor(private readonly db: PrismaClient) {
    super();
  }

  async recordInbound(id: string, fromPhone: string, type: string) {
    try {
      await this.db.inboundMessage.create({ data: { id, fromPhone, type } });
      return true;
    } catch (err) {
      if (isUnique(err)) return false;
      throw err;
    }
  }

  async conversationFor(phone: string) {
    return this.db.conversation.upsert({
      where: { phone },
      create: { phone },
      update: {},
      select: { id: true, phone: true },
    });
  }
  async addTurn(conversationId: string, role: Turn['role'], text: string) {
    await this.db.turn.create({ data: { conversationId, role, text } });
  }
  async recentTurns(conversationId: string, limit: number): Promise<Turn[]> {
    const rows = await this.db.turn.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return rows
      .reverse()
      .map((r) => ({ role: r.role as Turn['role'], text: r.text, at: r.createdAt }));
  }

  async catalog(): Promise<Product[]> {
    const rows = await this.db.product.findMany({ orderBy: { ref: 'asc' } });
    return rows.map(({ updatedAt: _u, ...p }) => p);
  }
  async ensureCatalog(products: Product[]) {
    for (const p of products)
      await this.db.product.upsert({ where: { ref: p.ref }, create: p, update: {} });
  }
  async resetStock(products: Product[]) {
    for (const p of products)
      await this.db.product.upsert({ where: { ref: p.ref }, create: p, update: p });
  }

  async activeQuote(conversationId: string) {
    const q = await this.db.quote.findFirst({ where: { conversationId, status: 'ACTIVE' } });
    return q ? toQuote(q) : null;
  }
  async quoteByNumber(conversationId: string, number: number) {
    const q = await this.db.quote.findUnique({
      where: { conversationId_number: { conversationId, number } },
    });
    return q ? toQuote(q) : null;
  }

  async createQuote(input: {
    conversationId: string;
    lines: QuoteLine[];
    totalCents: number;
    validUntil: Date;
  }) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.db.$transaction(async (tx) => {
          const active = await tx.quote.findFirst({
            where: { conversationId: input.conversationId, status: 'ACTIVE' },
          });
          if (active)
            await tx.quote.update({ where: { id: active.id }, data: { status: 'SUPERSEDED' } });
          const last = await tx.quote.aggregate({
            where: { conversationId: input.conversationId },
            _max: { number: true },
          });
          const q = await tx.quote.create({
            data: {
              conversationId: input.conversationId,
              number: (last._max.number ?? 0) + 1,
              lines: input.lines as unknown as Prisma.InputJsonValue,
              totalCents: input.totalCents,
              validUntil: input.validUntil,
            },
          });
          return { quote: toQuote(q), superseded: active?.number ?? null };
        });
      } catch (err) {
        if (isUnique(err) && attempt < 2) continue; // two quotes at once: take the next number
        throw err;
      }
    }
  }

  async cancelQuote(quoteId: string) {
    const n = await this.db.quote.updateMany({
      where: { id: quoteId, status: 'ACTIVE' },
      data: { status: 'CANCELLED' },
    });
    return n.count > 0;
  }

  async confirmQuote(quoteId: string): Promise<ConfirmResult> {
    try {
      return await this.db.$transaction(async (tx) => {
        const claimed = await tx.quote.updateMany({
          where: { id: quoteId, status: 'ACTIVE' },
          data: { status: 'CONFIRMED' },
        });
        if (claimed.count === 0) return { ok: false as const, reason: 'not_active' as const };
        const quote = toQuote(await tx.quote.findUniqueOrThrow({ where: { id: quoteId } }));

        const shortages: { ref: string; name: string; pieces: number; stock: number }[] = [];
        for (const l of quote.lines) {
          const dec = await tx.product.updateMany({
            where: { ref: l.ref, stock: { gte: l.pieces } },
            data: { stock: { decrement: l.pieces } },
          });
          if (dec.count === 0) {
            const p = await tx.product.findUnique({ where: { ref: l.ref } });
            shortages.push({ ref: l.ref, name: l.name, pieces: l.pieces, stock: p?.stock ?? 0 });
          }
        }
        if (shortages.length) throw new Shortage(shortages); // rolls everything back

        const order = await tx.order.create({ data: { quoteId, totalCents: quote.totalCents } });
        const conv = await tx.conversation.findUniqueOrThrow({
          where: { id: quote.conversationId },
        });
        return {
          ok: true as const,
          order: {
            id: order.id,
            number: orderNumber(order.seq),
            quoteId,
            conversationId: quote.conversationId,
            phone: conv.phone,
            totalCents: order.totalCents,
            lines: quote.lines,
            createdAt: order.createdAt,
          },
        };
      });
    } catch (err) {
      if (err instanceof Shortage) return { ok: false, reason: 'stock', shortages: err.shortages };
      throw err;
    }
  }

  async orderForQuote(quoteId: string): Promise<Order | null> {
    const o = await this.db.order.findUnique({
      where: { quoteId },
      include: { quote: { include: { conversation: true } } },
    });
    return o ? this.toOrder(o) : null;
  }

  async recentOrders(limit: number): Promise<Order[]> {
    const rows = await this.db.order.findMany({
      orderBy: { seq: 'desc' },
      take: limit,
      include: { quote: { include: { conversation: true } } },
    });
    return rows.map((o) => this.toOrder(o));
  }

  private toOrder(o: {
    seq: number;
    id: string;
    quoteId: string;
    totalCents: number;
    createdAt: Date;
    quote: QuoteRow & { conversation: { phone: string } };
  }): Order {
    return {
      id: o.id,
      number: orderNumber(o.seq),
      quoteId: o.quoteId,
      conversationId: o.quote.conversationId,
      phone: o.quote.conversation.phone,
      totalCents: o.totalCents,
      lines: o.quote.lines as unknown as QuoteLine[],
      createdAt: o.createdAt,
    };
  }
}
