import {
  LanguageModel,
  SpeechToText,
  type ChatMessage,
  type ToolCall,
  type ToolSpec,
} from '../application/ports';

interface Options {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
}

/** POST {baseUrl}/chat/completions with tools (Groq, OpenAI, Cerebras… all speak this format). */
export class OpenAiCompatibleModel extends LanguageModel {
  constructor(private readonly o: Options) {
    super();
  }

  async chat(input: { messages: ChatMessage[]; tools: ToolSpec[] }) {
    let res = await this.request(input, 'required');
    if (res.status === 400) {
      const error = await res.text();
      if (!error.includes('tool_use_failed')) throw new Error(`LLM 400: ${error.slice(0, 200)}`);
      // The model answered in plain text although a tool was required: accept its text this time.
      res = await this.request(input, 'auto');
    }
    if (!res.ok) throw new Error(`LLM ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const json = (await res.json()) as {
      choices: {
        message: {
          content: string | null;
          tool_calls?: { id: string; function: { name: string; arguments: string } }[];
        };
      }[];
    };
    const message = json.choices[0]?.message;
    const toolCalls: ToolCall[] = (message?.tool_calls ?? []).map((c) => ({
      id: c.id,
      name: c.function.name,
      arguments: c.function.arguments,
    }));
    return { content: message?.content ?? null, toolCalls };
  }

  private request(
    input: { messages: ChatMessage[]; tools: ToolSpec[] },
    toolChoice: 'required' | 'auto',
  ) {
    return fetch(`${this.o.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.o.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: this.o.model,
        messages: input.messages,
        tools: input.tools,
        tool_choice: toolChoice,
        parallel_tool_calls: false,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(this.o.timeoutMs ?? 20_000),
    });
  }
}

/** POST {baseUrl}/audio/transcriptions (Whisper). The audio is sent, never stored. */
export class OpenAiCompatibleSpeech extends SpeechToText {
  constructor(private readonly o: Options) {
    super();
  }

  async transcribe(input: { audio: Uint8Array; mimeType: string }) {
    const ext = input.mimeType.includes('ogg')
      ? 'ogg'
      : input.mimeType.includes('mpeg')
        ? 'mp3'
        : input.mimeType.includes('wav')
          ? 'wav'
          : 'm4a';
    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(input.audio)], { type: input.mimeType.split(';')[0] }),
      `note.${ext}`,
    );
    form.append('model', this.o.model);
    form.append('language', 'fr');
    form.append('response_format', 'json');
    form.append(
      'prompt',
      'Commande de matériaux : plaques standard, hydrofuges grand format, compactes, mètres carrés, devis.',
    );
    const res = await fetch(`${this.o.baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.o.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(this.o.timeoutMs ?? 30_000),
    });
    if (!res.ok) throw new Error(`Speech ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return ((await res.json()) as { text: string }).text;
  }
}
