import { OpenAiCompatibleModel } from './openai-compatible';

describe('OpenAiCompatibleModel', () => {
  const model = new OpenAiCompatibleModel({ baseUrl: 'http://llm.test', apiKey: 'k', model: 'm' });
  const input = { messages: [], tools: [] };
  const choices: string[] = [];
  const answers = (...responses: [number, unknown][]) => {
    choices.length = 0;
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      choices.push((JSON.parse(String(init?.body)) as { tool_choice: string }).tool_choice);
      const [status, body] = responses.shift()!;
      return new Response(JSON.stringify(body), { status });
    });
  };
  afterEach(() => jest.restoreAllMocks());

  it('accepts plain text when the model did not call the required tool', async () => {
    answers(
      [400, { error: { code: 'tool_use_failed' } }],
      [200, { choices: [{ message: { content: 'Bonjour' } }] }],
    );
    expect(await model.chat(input)).toEqual({ content: 'Bonjour', toolCalls: [] });
    expect(choices).toEqual(['required', 'auto']);
  });

  it('asks once only, and reports any other error', async () => {
    const failed: [number, unknown] = [400, { error: { code: 'tool_use_failed' } }];
    answers(failed, failed);
    await expect(model.chat(input)).rejects.toThrow('LLM 400');
    expect(choices).toHaveLength(2);
    answers([400, { error: { code: 'bad_request' } }]);
    await expect(model.chat(input)).rejects.toThrow('bad_request');
    expect(choices).toHaveLength(1);
  });
});
