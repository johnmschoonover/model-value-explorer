import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { scoredModels } from './data';
import { blanks, toHermes, toLiteLLM, toOpenCode, toPrompt, type ExportInput } from './exporters';
import { PROVIDERS, PROVIDER_ACCESS, type JobSlot, type ModelRecord } from './types';

const price = { prompt: 1.5, completion: 7.5, input_cache_read: 0.075, input_cache_write: null };
const helium: ModelRecord = {
  id: 'google/gemini-helium',
  name: 'Google: Gemini Helium',
  aa_index: 55.3,
  context_window: 1_048_576,
  modalities: ['text'],
  provider_pricing: { nous: price, openrouter: price, google: price },
};
const models = [helium];
const on = (route: JobSlot['route']): JobSlot => ({ modelId: helium.id, route });

const base: ExportInput = {
  main: null,
  fast: null,
  fallback: null,
  extra: [],
  endpoint: { baseUrl: '', keyEnv: '', modelNames: {} },
  inputs: { budget: 40, turns: 1_000, inputTokens: 30_000, cacheHitPct: 80, outputTokens: 2_000 },
  app: '',
  language: '',
};
const mixed: ExportInput = { ...base, main: on('google'), fast: on('nous'), fallback: on('openrouter') };
const own: ExportInput = {
  ...base,
  main: on('custom'),
  fast: on('custom'),
  fallback: on('custom'),
  endpoint: { baseUrl: 'https://llm.example.com/v1', keyEnv: 'MY_KEY', modelNames: { [helium.id]: 'big' } },
};

describe('toHermes', () => {
  it('exact config for three providers', () => {
    const r = toHermes(mixed, models);
    expect(r.fileName).toBe('~/.hermes/config.yaml');
    expect(parse(r.text)).toEqual({
      model: { provider: 'gemini', default: 'gemini-helium' },
      delegation: { provider: 'nous', model: 'google/gemini-helium' },
      fallback_providers: [{ provider: 'openrouter', model: 'google/gemini-helium' }],
    });
  });

  it('Nous signs in instead of using a key', () => {
    const r = toHermes(mixed, models);
    expect(r.keys).toEqual(['GEMINI_API_KEY', 'OPENROUTER_API_KEY']);
    expect(r.notes.join(' ')).toContain('hermes auth add nous');
    expect(r.text).not.toContain('nous-api');
    expect(toHermes({ ...base, main: on('google') }, models).notes.join(' ')).not.toContain('hermes auth add nous');
  });

  it('your own endpoint is one named provider shared by every job', () => {
    const r = toHermes(own, models);
    expect(parse(r.text)).toEqual({
      providers: { 'my-endpoint': { base_url: 'https://llm.example.com/v1', key_env: 'MY_KEY' } },
      model: { provider: 'my-endpoint', default: 'big' },
      delegation: { provider: 'my-endpoint', model: 'big' },
      fallback_providers: [{ provider: 'my-endpoint', model: 'big' }],
    });
    expect(r.keys).toEqual(['MY_KEY']);
  });

  it('empty jobs are blanks, and extras are left out with a note', () => {
    expect(blanks(toHermes(base, models).text)).toEqual([
      'provider', 'main model', 'provider', 'fast model', 'provider', 'fallback model',
    ]);
    expect(toHermes({ ...mixed, extra: [on('nous')] }, models).notes.join(' ')).toMatch(/extra models/i);
    expect(toHermes(mixed, models).notes.join(' ')).not.toMatch(/extra models/i);
  });
});

describe('toLiteLLM', () => {
  it('exact config for three providers', () => {
    const r = toLiteLLM(mixed, models);
    expect(r.fileName).toBe('config.yaml');
    expect(parse(r.text)).toEqual({
      model_list: [
        { model_name: 'main', litellm_params: { model: 'gemini/gemini-helium', api_key: 'os.environ/GEMINI_API_KEY' } },
        {
          model_name: 'fast',
          litellm_params: {
            model: 'openai/google/gemini-helium',
            api_base: 'https://inference-api.nousresearch.com/v1',
            api_key: 'os.environ/NOUS_API_KEY',
          },
        },
        { model_name: 'fallback', litellm_params: { model: 'openrouter/google/gemini-helium', api_key: 'os.environ/OPENROUTER_API_KEY' } },
      ],
      litellm_settings: { fallbacks: [{ main: ['fallback'] }] },
    });
    expect(r.keys).toEqual(['GEMINI_API_KEY', 'NOUS_API_KEY', 'OPENROUTER_API_KEY']);
  });

  it('your own endpoint, and extras named after the model', () => {
    const list = parse(toLiteLLM({ ...own, extra: [on('google')] }, models).text).model_list;
    expect(list).toHaveLength(4);
    expect(list[0].litellm_params).toEqual({
      model: 'openai/big',
      api_base: 'https://llm.example.com/v1',
      api_key: 'os.environ/MY_KEY',
    });
    expect(list[3].model_name).toBe('gemini-helium');
  });

  it('empty jobs are blanks', () => {
    expect(blanks(toLiteLLM(base, models).text)).toEqual([
      'main model', 'key variable', 'fast model', 'key variable', 'fallback model', 'key variable',
    ]);
  });
});

describe('toPrompt', () => {
  it('names each model, its provider and cost, and the budget', () => {
    const r = toPrompt({ ...mixed, app: 'my recipe site', language: 'Next.js' }, models);
    expect(blanks(r.text)).toEqual([]);
    for (const part of [
      'my recipe site',
      'Next.js',
      'google/gemini-helium through Google AI Studio ($0.0258 a turn)',
      'google/gemini-helium through Nous Portal',
      'https://openrouter.ai/api/v1',
      'OPENROUTER_API_KEY',
      '1,000 turns',
      '$40',
      'Never write a key into the code',
    ]) {
      expect(r.text).toContain(part);
    }
  });

  it('never guesses the price of your own endpoint', () => {
    const line = toPrompt(own, models).text.split('\n').find((l) => l.startsWith('- Main:'))!;
    expect(line).toContain('big through your own endpoint');
    expect(line).not.toContain('$');
  });

  it('has blanks for everything not filled in', () => {
    expect(blanks(toPrompt(base, models).text)).toEqual([
      'your app', 'language or framework', 'main model', 'fast model', 'fallback model', 'provider',
    ]);
  });
});

describe('text typed by the user cannot change the config', () => {
  const nasty = 'x"\n  evil: true # ⟦boo⟧ \'y\': z';
  const input: ExportInput = {
    ...own,
    endpoint: { baseUrl: nasty, keyEnv: nasty, modelNames: { [helium.id]: nasty } },
    app: nasty,
    language: nasty,
  };

  it('Hermes and LiteLLM keep their shape', () => {
    const hermes = parse(toHermes(input, models).text);
    expect(Object.keys(hermes)).toEqual(['providers', 'model', 'delegation', 'fallback_providers']);
    expect(Object.keys(hermes.model)).toEqual(['provider', 'default']);
    expect(Object.keys(hermes.providers['my-endpoint'])).toEqual(['base_url', 'key_env']);
    const lite = parse(toLiteLLM(input, models).text);
    expect(Object.keys(lite)).toEqual(['model_list', 'litellm_settings']);
    expect(Object.keys(lite.model_list[0].litellm_params)).toEqual(['model', 'api_base', 'api_key']);
  });

  it('adds no blanks and no lines in any format', () => {
    for (const make of [toOpenCode, toHermes, toLiteLLM, toPrompt]) {
      const plain = make({ ...own, app: 'a', language: 'b' }, models).text;
      const text = make(input, models).text;
      expect(blanks(text)).toEqual([]);
      expect(text.split('\n')).toHaveLength(plain.split('\n').length);
    }
  });
});

it('every scored model on every provider gives YAML that parses with no blanks', () => {
  let checked = 0;
  for (const m of scoredModels) {
    for (const p of PROVIDERS) {
      if (!m.provider_pricing?.[p]) continue;
      const s: JobSlot = { modelId: m.id, route: p };
      const input = { ...base, main: s, fast: s, fallback: s };
      const hermes = toHermes(input, scoredModels).text;
      const lite = toLiteLLM(input, scoredModels).text;
      expect(blanks(hermes + lite)).toEqual([]);
      const sent = PROVIDER_ACCESS[p].modelId(m.id);
      expect(parse(hermes).model).toEqual({ provider: PROVIDER_ACCESS[p].hermesId, default: sent });
      expect(parse(lite).model_list).toHaveLength(3);
      expect(parse(lite).model_list[0].litellm_params.model).toBe(`${PROVIDER_ACCESS[p].litellmPrefix}${sent}`);
      checked += 1;
    }
  }
  expect(checked).toBeGreaterThan(scoredModels.length);
});

it('LiteLLM extras never share a name with a job or each other', () => {
  const own: JobSlot = { modelId: scoredModels[0].id, route: 'custom' };
  const input = {
    ...base,
    main: own,
    extra: [own, { modelId: scoredModels[0].id, route: 'custom' as const }],
    endpoint: { baseUrl: 'http://x/v1', keyEnv: 'K', modelNames: { [scoredModels[0].id]: 'main' } },
  };
  const names = parse(toLiteLLM(input, scoredModels).text).model_list.map((m: { model_name: string }) => m.model_name);
  expect(names).toEqual(['main', 'fast', 'fallback', 'main-2', 'main-3']);
});
