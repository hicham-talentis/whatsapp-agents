import type { Product, QuoteLine } from '../domain/catalog';

export type QuoteStatus = 'ACTIVE' | 'SUPERSEDED' | 'CONFIRMED' | 'CANCELLED';

export interface Quote {
  id: string;
  conversationId: string;
  number: number;
  status: QuoteStatus;
  lines: QuoteLine[];
  totalCents: number;
  validUntil: Date;
  createdAt: Date;
}

export interface Turn {
  role: 'customer' | 'assistant';
  text: string;
  at: Date;
}

export interface Order {
  id: string;
  number: string;
  quoteId: string;
  conversationId: string;
  phone: string;
  totalCents: number;
  lines: QuoteLine[];
  createdAt: Date;
}

export type ConfirmResult =
  | { ok: true; order: Order }
  | { ok: false; reason: 'not_active' }
  | {
      ok: false;
      reason: 'stock';
      shortages: { ref: string; name: string; pieces: number; stock: number }[];
    };

/** Storage. The unique keys and conditional updates carry the guarantees, in memory as in SQL. */
export abstract class PioletRepository {
  abstract recordInbound(id: string, fromPhone: string, type: string): Promise<boolean>;
  abstract conversationFor(phone: string): Promise<{ id: string; phone: string }>;
  abstract addTurn(conversationId: string, role: Turn['role'], text: string): Promise<void>;
  abstract recentTurns(conversationId: string, limit: number): Promise<Turn[]>;

  abstract catalog(): Promise<Product[]>;
  abstract ensureCatalog(products: Product[]): Promise<void>;
  abstract resetStock(products: Product[]): Promise<void>;

  abstract activeQuote(conversationId: string): Promise<Quote | null>;
  abstract quoteByNumber(conversationId: string, number: number): Promise<Quote | null>;
  /** Supersedes the active quote and stores the new one with the next number, atomically. */
  abstract createQuote(input: {
    conversationId: string;
    lines: QuoteLine[];
    totalCents: number;
    validUntil: Date;
  }): Promise<{ quote: Quote; superseded: number | null }>;
  abstract cancelQuote(quoteId: string): Promise<boolean>;
  /**
   * ACTIVE → CONFIRMED, stock decremented line by line only where enough remains, order created.
   * All or nothing: a shortage on any line leaves the quote active and the stock untouched.
   */
  abstract confirmQuote(quoteId: string): Promise<ConfirmResult>;
  abstract orderForQuote(quoteId: string): Promise<Order | null>;
  abstract recentOrders(limit: number): Promise<Order[]>;
}

/** What worked on one answer. Filled along the way, shown by the simulator; it decides nothing. */
export interface Trace {
  speechMs?: number;
  /** Set only when the model's own answer was used. */
  model?: { ms: number; tools: string[] };
  /** The model was called and failed: the rule-based reader answered. */
  modelFailed?: boolean;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

export type ChatMessage =
  | { role: 'system' | 'user'; content: string }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: {
        id: string;
        type: 'function';
        function: { name: string; arguments: string };
      }[];
    }
  | { role: 'tool'; tool_call_id: string; content: string };

export interface ToolSpec {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

/** Any OpenAI-compatible chat endpoint with tool calling (Groq in the demo). */
export abstract class LanguageModel {
  abstract chat(input: {
    messages: ChatMessage[];
    tools: ToolSpec[];
  }): Promise<{ content: string | null; toolCalls: ToolCall[] }>;
}

export abstract class SpeechToText {
  abstract transcribe(input: { audio: Uint8Array; mimeType: string }): Promise<string>;
}
