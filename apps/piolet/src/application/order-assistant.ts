import { Injectable, Logger, Optional } from '@nestjs/common';
import { z } from 'zod';
import { buildLines, m2, type Product, type QuoteLine } from '../domain/catalog';
import { parseRequest } from '../domain/intents';
import { lineErrorsText, texts, withoutPrices } from '../domain/messages';
import {
  LanguageModel,
  type ChatMessage,
  type Quote,
  type ToolSpec,
  type Trace,
  type Turn,
} from './ports';

/** What the assistant decided. The use case carries it out; the assistant itself changes nothing. */
export type Decision =
  | { kind: 'quote'; lines: QuoteLine[]; totalCents: number }
  | { kind: 'ask'; text: string }
  | { kind: 'message'; text: string };

const quoteArgs = z.object({
  items: z
    .array(
      z.object({
        ref: z.string().min(1),
        quantity: z.number().positive(),
        unit: z.enum(['piece', 'm2']),
      }),
    )
    .min(1)
    .max(10),
});
const textArgs = z.object({ text: z.string().min(1).max(600) });

const TOOLS: ToolSpec[] = [
  {
    type: 'function',
    function: {
      name: 'propose_quote',
      description:
        'Build a quote from catalog references and quantities. The system computes boards, prices, stock and sends the quote. Send the full, up-to-date request (a new quote replaces the previous one).',
      parameters: {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                ref: { type: 'string', description: 'Catalog reference, e.g. STD, HYD, MINI' },
                quantity: { type: 'number', description: 'Number of boards, or surface in m²' },
                unit: { type: 'string', enum: ['piece', 'm2'] },
              },
              required: ['ref', 'quantity', 'unit'],
            },
          },
        },
        required: ['items'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ask_customer',
      description:
        'Ask one short clarifying question (ambiguous product or quantity, or an alternative when stock is short).',
      parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'reply',
      description:
        'Short answer for anything that is not an order request (greeting, question). Never state a price.',
      parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    },
  },
];

/** Rule 7: with a straight apostrophe the model writes \' in its arguments, invalid JSON that Groq rejects. */
function systemPrompt(catalog: Product[], active: Quote | null): string {
  const rows = catalog
    .map((p) => `- ${p.ref} : ${p.name}, ${m2(p.areaM2)} par plaque, ${p.stock} en stock`)
    .join('\n');
  const current = active
    ? `Devis en cours : devis ${active.number} (${active.lines.map((l) => `${l.pieces} × ${l.ref}`).join(', ')}).`
    : 'Aucun devis en cours.';
  return `Tu es l’assistant de commande de PIOLET, qui vend du matériel de construction. Tu échanges sur WhatsApp avec des chefs de chantier. Réponds en français, en vouvoyant, en phrases courtes.

Catalogue :
${rows}

${current}

Règles :
1. Pour toute demande de produits, appelle propose_quote avec les références et les quantités telles que le client les donne : unit = "m2" pour une surface, "piece" pour un nombre de plaques. Ne calcule jamais toi-même un nombre de plaques ni un prix.
2. Si le client modifie sa demande, envoie à propose_quote la demande complète mise à jour : le nouveau devis remplace l’ancien.
3. Si le produit ou la quantité est ambigu (par exemple « plaques hydrofuges » sans préciser grand format ou compacte), appelle ask_customer avec une question courte. Ne devine pas.
4. Si propose_quote répond que le stock manque, propose une alternative avec ask_customer (quantité disponible ou autre plaque).
5. Tu ne peux ni confirmer ni annuler : pour commander, le client écrit « Je valide le devis N » ; pour annuler, « Annuler ».
6. Pour le reste, appelle reply avec un message court. N’écris jamais de prix. Tu ne connais que le catalogue ci-dessus : pour toute autre information (horaires, adresse, livraison, délais, paiement, remise, caractéristiques techniques), dis que tu ne l’as pas, sans rien supposer.
7. Dans tes textes, l’apostrophe est toujours ’ (jamais ').`;
}

/** Any mention of euros or cents, in digits or in words: the model never states a price. */
const PRICE = /€|(?<![a-zà-ÿ])(?:eur|euros?|centimes?)(?![a-zà-ÿ])/i;

/**
 * The agent part: reads free text (typed or transcribed), decides between a quote, a question
 * or a short answer, through tools. Guardrails around it:
 * - tool arguments are validated (zod) and the quote is computed by code from the catalog;
 * - no price can come from the model (removed from its prompt and history, free text with a price is dropped);
 * - at most 3 rounds, then a fixed answer; without a model, a rule-based reader takes over.
 */
@Injectable()
export class OrderAssistant {
  private readonly logger = new Logger(OrderAssistant.name);

  constructor(@Optional() private readonly model?: LanguageModel) {}

  get usesModel() {
    return Boolean(this.model);
  }

  async decide(
    input: {
      text: string;
      turns: Turn[];
      catalog: Product[];
      active: Quote | null;
    },
    trace: Trace = {},
  ): Promise<Decision> {
    if (!this.model) return this.withoutModel(input.text, input.catalog);
    const started = performance.now();
    const tools: string[] = [];
    try {
      const decision = await this.withModel(input, tools);
      trace.model = { ms: Math.round(performance.now() - started), tools };
      this.logger.log(`Model answered in ${trace.model.ms} ms (${tools.join(' → ') || 'text'})`);
      return decision;
    } catch (err) {
      trace.modelFailed = true;
      this.logger.warn(
        `Model unavailable, rule-based reader used: ${err instanceof Error ? err.message : String(err)}`,
      );
      return this.withoutModel(input.text, input.catalog);
    }
  }

  private async withModel(
    input: {
      text: string;
      turns: Turn[];
      catalog: Product[];
      active: Quote | null;
    },
    toolsUsed: string[],
  ): Promise<Decision> {
    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt(input.catalog, input.active) },
      ...input.turns.map((t): ChatMessage =>
        t.role === 'customer'
          ? { role: 'user', content: t.text }
          : { role: 'assistant', content: withoutPrices(t.text) },
      ),
      { role: 'user', content: input.text },
    ];

    for (let round = 0; round < 3; round++) {
      const res = await this.model!.chat({ messages, tools: TOOLS });
      const call = res.toolCalls[0];
      if (!call) {
        const text = res.content?.trim();
        return text && !PRICE.test(text)
          ? { kind: 'message', text }
          : { kind: 'message', text: texts.help };
      }
      toolsUsed.push(call.name);
      messages.push({
        role: 'assistant',
        content: res.content,
        tool_calls: [
          {
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: call.arguments },
          },
        ],
      });

      let args: unknown;
      try {
        args = JSON.parse(call.arguments || '{}');
      } catch {
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: '{"error":"arguments must be JSON"}',
        });
        continue;
      }

      if (call.name === 'propose_quote') {
        const parsed = quoteArgs.safeParse(args);
        if (!parsed.success) {
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: JSON.stringify({
              error: 'invalid items',
              details: parsed.error.issues.slice(0, 3),
            }),
          });
          continue;
        }
        const built = buildLines(parsed.data.items, input.catalog);
        if (built.ok) return { kind: 'quote', lines: built.lines, totalCents: built.totalCents };
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify({ ok: false, errors: built.errors }),
        });
        continue;
      }
      if (call.name === 'ask_customer' || call.name === 'reply') {
        const parsed = textArgs.safeParse(args);
        if (parsed.success && !PRICE.test(parsed.data.text)) {
          return { kind: call.name === 'ask_customer' ? 'ask' : 'message', text: parsed.data.text };
        }
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: '{"error":"text missing or contains a price"}',
        });
        continue;
      }
      messages.push({ role: 'tool', tool_call_id: call.id, content: '{"error":"unknown tool"}' });
    }
    return { kind: 'message', text: texts.notUnderstood };
  }

  private withoutModel(text: string, catalog: Product[]): Decision {
    const parsed = parseRequest(text);
    if (parsed.kind === 'ambiguous') return { kind: 'ask', text: parsed.question };
    if (parsed.kind === 'unknown') return { kind: 'message', text: texts.notUnderstood };
    const built = buildLines(parsed.items, catalog);
    if (built.ok) return { kind: 'quote', lines: built.lines, totalCents: built.totalCents };
    return {
      kind: 'ask',
      text: `${lineErrorsText(built.errors)}\nVoulez-vous une autre quantité ou une autre plaque ?`,
    };
  }
}
