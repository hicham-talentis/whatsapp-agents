import { FakeWhatsAppClient, audioWebhook, parseWebhook, textWebhook } from '@agents/whatsapp';
import { INITIAL_CATALOG } from '../domain/catalog';
import { MemoryPioletRepository } from '../infrastructure/memory.repository';
import { HandleCustomerMessage } from './handle-message.use-case';
import { OrderAssistant } from './order-assistant';
import {
  LanguageModel,
  SpeechToText,
  type ChatMessage,
  type ToolCall,
  type ToolSpec,
  type Trace,
} from './ports';

const NUMBER_ID = '111';
const CUSTOMER = '212600000001';

/** A model that answers from a script: one entry per chat() call. */
class ScriptedModel extends LanguageModel {
  calls: ChatMessage[][] = [];
  constructor(private readonly script: { toolCalls?: ToolCall[]; content?: string }[]) {
    super();
  }
  async chat(input: { messages: ChatMessage[]; tools: ToolSpec[] }) {
    this.calls.push(structuredClone(input.messages));
    const next = this.script.shift();
    if (!next) throw new Error('script exhausted');
    return { content: next.content ?? null, toolCalls: next.toolCalls ?? [] };
  }
}
const tool = (name: string, args: unknown, id = name): ToolCall => ({
  id,
  name,
  arguments: JSON.stringify(args),
});

class FakeSpeech extends SpeechToText {
  constructor(private readonly text: string | Error) {
    super();
  }
  async transcribe() {
    if (this.text instanceof Error) throw this.text;
    return this.text;
  }
}

async function setup(
  opts: { model?: LanguageModel; speech?: SpeechToText; validityHours?: number } = {},
) {
  const repo = new MemoryPioletRepository();
  await repo.ensureCatalog(INITIAL_CATALOG);
  const whatsapp = new FakeWhatsAppClient();
  const handler = new HandleCustomerMessage(
    repo,
    new OrderAssistant(opts.model),
    whatsapp,
    { phoneNumberId: NUMBER_ID, quoteValidityHours: opts.validityHours ?? 24 },
    opts.speech,
  );
  const send = (text: string, extra: { id?: string; from?: string; phoneNumberId?: string } = {}) =>
    handler.execute(
      parseWebhook(textWebhook({ from: CUSTOMER, phoneNumberId: NUMBER_ID, text, ...extra }))
        .messages[0]!,
    );
  const last = () => whatsapp.texts().at(-1) ?? '';
  const stock = async (ref: string) => (await repo.catalog()).find((p) => p.ref === ref)!.stock;
  return { repo, whatsapp, handler, send, last, stock };
}

describe('PIOLET, the journey of the brief', () => {
  it('without a model (rule-based reader)', async () => {
    const t = await setup();
    expect(await t.send('Il me faut sept mètres carrés de plaques standard')).toBe('quote');
    expect(t.last()).toMatch(
      /^Devis 1\.\nPlaque standard \(STD\), 3 pièces à 9,20 € chacune, soit 9 m² pour 7 m² demandés\.\nTotal à payer 27,60 €\./,
    );

    expect(await t.send('Non, finalement cinq plaques hydrofuges grand format')).toBe('quote');
    expect(t.last()).toMatch(/^Devis 2 • Remplace le devis 1\./);
    expect(t.last()).toContain('Total à payer 74,00 €.');
    expect(t.last()).toContain('« Je valide le devis 2 »');
    expect(t.last()).toContain('« Annuler »');
    expect(await t.stock('HYD')).toBe(12); // nothing reserved before the customer commits

    expect(await t.send('Je valide le devis 2')).toBe('confirmed');
    expect(t.last()).toMatch(
      /^Votre commande est confirmée ! Commande CMD-0001 \(devis 2\), total 74,00 €/,
    );
    expect(await t.stock('HYD')).toBe(7);
    expect(await t.stock('STD')).toBe(40);
  });

  it('with a model: the model picks tools, the code computes', async () => {
    const model = new ScriptedModel([
      { toolCalls: [tool('propose_quote', { items: [{ ref: 'STD', quantity: 7, unit: 'm2' }] })] },
      {
        toolCalls: [tool('propose_quote', { items: [{ ref: 'HYD', quantity: 5, unit: 'piece' }] })],
      },
    ]);
    const t = await setup({ model });
    expect(await t.send('Il me faut sept mètres carrés de plaques standard')).toBe('quote');
    expect(await t.send('Non, finalement cinq plaques hydrofuges grand format')).toBe('quote');
    expect(t.last()).toContain('Devis 2 • Remplace le devis 1.');
    expect(t.last()).toContain('74,00 €');
    // Validation never reaches the model.
    expect(await t.send('Je valide le devis 2')).toBe('confirmed');
    expect(model.calls).toHaveLength(2);
    // Prices are not given to the model; the active quote and the history are.
    const prompt = model.calls[1]![0]!;
    expect(prompt.content).not.toMatch(/€|9,20|14,80/);
    expect(prompt.content).toContain('Devis en cours : devis 1 (3 × STD)');
    expect(JSON.stringify(model.calls)).not.toMatch(/\d €|9,20|27,60/);
  });
});

describe('PIOLET, guardrails', () => {
  it('refuses a superseded quote, an unknown number and a vague « oui »', async () => {
    const t = await setup();
    await t.send('7 m2 de plaques standard');
    await t.send('5 plaques hydrofuges grand format');
    expect(await t.send('Je valide le devis 1')).toBe('confirm_refused');
    expect(t.last()).toContain('remplacé par le devis 2');
    expect(await t.send('Je valide le devis 9')).toBe('confirm_refused');
    expect(t.last()).toContain('Je ne trouve pas de devis 9');
    expect(await t.send('ok je valide')).toBe('confirm_refused');
    expect(t.last()).toContain('« Je valide le devis 2 »');
    expect(await t.stock('HYD')).toBe(12);
  });

  it.each([
    'Je ne valide pas le devis 1',
    'Est-ce que je valide le devis 1 ?',
    'Je valide le devis 1 si vous livrez demain',
    'oui',
    'ok merci',
  ])('orders nothing on %p, then accepts the exact phrase', async (text) => {
    const t = await setup();
    await t.send('5 plaques hydrofuges grand format');
    expect(await t.send(text)).toBe('confirm_refused');
    expect(t.last()).toContain('« Je valide le devis 1 »');
    expect(await t.stock('HYD')).toBe(12);
    expect(await t.send('Je valide le devis 1')).toBe('confirmed');
  });

  it('« oui » after a question goes to the model, not to the order', async () => {
    const model = new ScriptedModel([
      { toolCalls: [tool('ask_customer', { text: 'Voulez-vous 12 plaques HYD ?' })] },
      {
        toolCalls: [
          tool('propose_quote', { items: [{ ref: 'HYD', quantity: 12, unit: 'piece' }] }),
        ],
      },
    ]);
    const t = await setup({ model });
    expect(await t.send('20 plaques hydrofuges grand format')).toBe('question');
    expect(await t.send('oui')).toBe('quote');
  });

  it('confirms once: a second validation or a replayed webhook changes nothing', async () => {
    const t = await setup();
    await t.send('5 plaques hydrofuges grand format');
    expect(await t.send('Je valide le devis 1', { id: 'wamid.same' })).toBe('confirmed');
    expect(await t.send('Je valide le devis 1', { id: 'wamid.same' })).toBe('duplicate');
    expect(await t.send('Je valide le devis 1')).toBe('confirm_refused');
    expect(t.last()).toContain('déjà confirmé : commande CMD-0001');
    expect(await t.stock('HYD')).toBe(7);
  });

  it('two validations at the same time reserve once', async () => {
    const t = await setup();
    await t.send('5 plaques hydrofuges grand format');
    const results = await Promise.all([
      t.send('Je valide le devis 1'),
      t.send('Je valide le devis 1'),
    ]);
    expect(results.sort()).toEqual(['confirm_refused', 'confirmed']);
    expect(await t.stock('HYD')).toBe(7);
  });

  it('refuses an expired quote', async () => {
    const t = await setup({ validityHours: -1 });
    await t.send('5 plaques hydrofuges grand format');
    expect(await t.send('Je valide le devis 1')).toBe('confirm_refused');
    expect(t.last()).toContain('n’est plus valable');
    expect(await t.stock('HYD')).toBe(12);
  });

  it('reserves nothing when stock went down since the quote', async () => {
    const t = await setup();
    await t.send('10 plaques hydrofuges grand format');
    // Another customer takes 5 boards first.
    await t.send('5 plaques hydrofuges grand format', { from: '212600000002' });
    await t.send('Je valide le devis 1', { from: '212600000002' });
    expect(await t.send('Je valide le devis 1')).toBe('stock_changed');
    expect(t.last()).toContain('Il ne reste que 7 pièces');
    expect(await t.stock('HYD')).toBe(7);
  });

  it('quotes nothing beyond the stock, asks about ambiguity, cancels', async () => {
    const t = await setup();
    expect(await t.send('13 plaques hydrofuges grand format')).toBe('question');
    expect(t.last()).toContain('Il ne reste que 12 pièces');
    expect(await t.send('5 plaques hydrofuges')).toBe('question');
    expect(t.last()).toMatch(/grand format .* ou compacte/);
    await t.send('5 plaques standard');
    expect(await t.send('Annuler')).toBe('cancelled');
    expect(await t.send('Je valide le devis 1')).toBe('no_quote');
    expect(await t.stock('STD')).toBe(40);
  });

  it('ignores messages sent to another business number', async () => {
    const t = await setup();
    expect(await t.send('5 plaques standard', { phoneNumberId: '999' })).toBe('wrong_number');
    expect(t.whatsapp.sent).toHaveLength(0);
  });

  it('drops a price written by the model and falls back when the model fails', async () => {
    const model = new ScriptedModel([
      { toolCalls: [tool('reply', { text: 'La plaque standard coûte 5 € seulement !' })] },
      { toolCalls: [tool('reply', { text: 'Elle coûte neuf euros vingt.' }, 'r1')] },
      { toolCalls: [tool('reply', { text: 'Bonjour ! Que vous faut-il ?' }, 'r2')] },
    ]);
    const t = await setup({ model });
    expect(await t.send('Bonjour')).toBe('message');
    expect(t.last()).toBe('Bonjour ! Que vous faut-il ?');
    // Script exhausted = model down: the rule-based reader answers.
    expect(await t.send('5 plaques standard')).toBe('quote');
  });

  it('sends invalid tool arguments back to the model, never to the customer', async () => {
    const model = new ScriptedModel([
      {
        toolCalls: [
          tool('propose_quote', { items: [{ ref: 'STD', quantity: -2, unit: 'piece' }] }),
        ],
      },
      {
        toolCalls: [
          tool('propose_quote', { items: [{ ref: 'HYD', quantity: 20, unit: 'piece' }] }, 'b'),
        ],
      },
      {
        toolCalls: [
          tool('ask_customer', { text: 'Il reste 12 plaques HYD. Voulez-vous les 12 ?' }, 'c'),
        ],
      },
    ]);
    const t = await setup({ model });
    expect(await t.send('20 plaques hydrofuges grand format')).toBe('question');
    expect(t.last()).toBe('Il reste 12 plaques HYD. Voulez-vous les 12 ?');
    const toolResults = model.calls[2]!.filter((m) => m.role === 'tool');
    expect(toolResults.map((m) => m.content).join()).toMatch(/invalid items.*insufficient_stock/);
  });
});

describe('PIOLET, voice notes', () => {
  const voice = (t: Awaited<ReturnType<typeof setup>>) => {
    t.whatsapp.addMedia('m1', {
      bytes: new Uint8Array([1, 2, 3]),
      mimeType: 'audio/ogg',
      sha256: undefined,
    });
    return t.handler.execute(
      parseWebhook(audioWebhook({ from: CUSTOMER, phoneNumberId: NUMBER_ID, mediaId: 'm1' }))
        .messages[0]!,
    );
  };

  it('transcribes, shows what was heard, then quotes', async () => {
    const t = await setup({
      speech: new FakeSpeech('Il me faut sept mètres carrés de plaques standard'),
    });
    expect(await voice(t)).toBe('quote');
    const [heard, quote] = t.whatsapp.texts();
    expect(heard).toBe('🎙️ J’ai compris : « Il me faut sept mètres carrés de plaques standard »');
    expect(quote).toMatch(/^Devis 1\./);
    // In the thread: the customer's words first, then PIOLET's two answers.
    const { id } = await t.repo.conversationFor(CUSTOMER);
    expect((await t.repo.recentTurns(id, 10)).map((x) => x.role)).toEqual([
      'customer',
      'assistant',
      'assistant',
    ]);
  });

  it('a validation said out loud works like a written one', async () => {
    const t = await setup({ speech: new FakeSpeech('Je valide le devis 1.') });
    await t.send('5 plaques standard');
    expect(await voice(t)).toBe('confirmed');
  });

  it('asks to resend when transcription fails', async () => {
    const t = await setup({ speech: new FakeSpeech(new Error('down')) });
    expect(await voice(t)).toBe('voice_failed');
    expect(t.last()).toContain('note vocale');
  });
});

describe('PIOLET, trace of an answer', () => {
  const message = (text: string) =>
    parseWebhook(textWebhook({ from: CUSTOMER, phoneNumberId: NUMBER_ID, text })).messages[0]!;

  it('names the model when it answered, and nothing when the code decided alone', async () => {
    const model = new ScriptedModel([
      {
        toolCalls: [tool('propose_quote', { items: [{ ref: 'STD', quantity: 3, unit: 'piece' }] })],
      },
    ]);
    const t = await setup({ model });
    const quote: Trace = {};
    await t.handler.execute(message('trois plaques standard'), quote);
    expect(quote).toEqual({ model: { ms: expect.any(Number), tools: ['propose_quote'] } });
    const order: Trace = {};
    expect(await t.handler.execute(message('Je valide le devis 1'), order)).toBe('confirmed');
    expect(order).toEqual({});
  });

  it('does not credit the model when it failed', async () => {
    const t = await setup({ model: new ScriptedModel([]) });
    const trace: Trace = {};
    expect(await t.handler.execute(message('5 plaques standard'), trace)).toBe('quote');
    expect(trace).toEqual({ modelFailed: true });
  });
});
