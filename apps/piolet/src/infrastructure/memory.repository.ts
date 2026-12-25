import { randomUUID } from 'node:crypto';
import type { Product, QuoteLine } from '../domain/catalog';
import {
  PioletRepository,
  type ConfirmResult,
  type Order,
  type Quote,
  type Turn,
} from '../application/ports';

/** In-memory storage with the same all-or-nothing rules as the SQL one: tests and demos. */
export class MemoryPioletRepository extends PioletRepository {
  readonly inbound = new Set<string>();
  readonly conversations = new Map<string, { id: string; phone: string }>();
  readonly turns = new Map<string, Turn[]>();
  readonly products = new Map<string, Product>();
  readonly quotes: Quote[] = [];
  readonly orders: Order[] = [];

  async recordInbound(id: string) {
    if (this.inbound.has(id)) return false;
    this.inbound.add(id);
    return true;
  }
  async conversationFor(phone: string) {
    let c = this.conversations.get(phone);
    if (!c) {
      c = { id: randomUUID(), phone };
      this.conversations.set(phone, c);
    }
    return c;
  }
  async addTurn(conversationId: string, role: Turn['role'], text: string) {
    const list = this.turns.get(conversationId) ?? [];
    list.push({ role, text, at: new Date() });
    this.turns.set(conversationId, list);
  }
  async recentTurns(conversationId: string, limit: number) {
    return (this.turns.get(conversationId) ?? []).slice(-limit);
  }

  async catalog() {
    return [...this.products.values()].map((p) => ({ ...p }));
  }
  async ensureCatalog(products: Product[]) {
    for (const p of products) if (!this.products.has(p.ref)) this.products.set(p.ref, { ...p });
  }
  async resetStock(products: Product[]) {
    for (const p of products) this.products.set(p.ref, { ...p });
  }

  async activeQuote(conversationId: string) {
    return (
      this.quotes.find((q) => q.conversationId === conversationId && q.status === 'ACTIVE') ?? null
    );
  }
  async quoteByNumber(conversationId: string, number: number) {
    return (
      this.quotes.find((q) => q.conversationId === conversationId && q.number === number) ?? null
    );
  }
  async createQuote(input: {
    conversationId: string;
    lines: QuoteLine[];
    totalCents: number;
    validUntil: Date;
  }) {
    const mine = this.quotes.filter((q) => q.conversationId === input.conversationId);
    const active = mine.find((q) => q.status === 'ACTIVE');
    if (active) active.status = 'SUPERSEDED';
    const quote: Quote = {
      id: randomUUID(),
      conversationId: input.conversationId,
      number: mine.reduce((m, q) => Math.max(m, q.number), 0) + 1,
      status: 'ACTIVE',
      lines: input.lines,
      totalCents: input.totalCents,
      validUntil: input.validUntil,
      createdAt: new Date(),
    };
    this.quotes.push(quote);
    return { quote, superseded: active?.number ?? null };
  }
  async cancelQuote(quoteId: string) {
    const q = this.quotes.find((x) => x.id === quoteId && x.status === 'ACTIVE');
    if (!q) return false;
    q.status = 'CANCELLED';
    return true;
  }
  async confirmQuote(quoteId: string): Promise<ConfirmResult> {
    const q = this.quotes.find((x) => x.id === quoteId);
    if (!q || q.status !== 'ACTIVE') return { ok: false, reason: 'not_active' };
    const shortages = q.lines
      .map((l) => ({ l, p: this.products.get(l.ref)! }))
      .filter(({ l, p }) => p.stock < l.pieces)
      .map(({ l, p }) => ({ ref: l.ref, name: l.name, pieces: l.pieces, stock: p.stock }));
    if (shortages.length) return { ok: false, reason: 'stock', shortages };
    for (const l of q.lines) this.products.get(l.ref)!.stock -= l.pieces;
    q.status = 'CONFIRMED';
    const phone =
      [...this.conversations.values()].find((c) => c.id === q.conversationId)?.phone ?? '';
    const order: Order = {
      id: randomUUID(),
      number: `CMD-${String(this.orders.length + 1).padStart(4, '0')}`,
      quoteId: q.id,
      conversationId: q.conversationId,
      phone,
      totalCents: q.totalCents,
      lines: q.lines,
      createdAt: new Date(),
    };
    this.orders.push(order);
    return { ok: true, order };
  }
  async orderForQuote(quoteId: string) {
    return this.orders.find((o) => o.quoteId === quoteId) ?? null;
  }
  async recentOrders(limit: number) {
    return this.orders.slice(-limit).reverse();
  }
}
