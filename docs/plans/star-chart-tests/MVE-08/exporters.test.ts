import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import schema from './__fixtures__/opencode-schema.json';
import { scoredModels } from './data';
import { blanks, forClipboard, toOpenCode, type ExportInput } from './exporters';
import { PROVIDERS, type JobSlot, type ModelRecord } from './types';

const validate = new Ajv2020({ strict: false }).compile(schema);

const price = (prompt: number, completion: number, input_cache_read: number | null = null) => ({
  prompt,
  completion,
  input_cache_read,
  input_cache_write: null,
});
const helium: ModelRecord = {
  id: 'google/gemini-helium',
  name: 'Google: Gemini Helium',
  aa_index: 55.3,
  context_window: 1_048_576,
  modalities: ['text'],
  provider_pricing: { nous: price(1.5, 7.5, 0.075), openrouter: price(1.5, 7.5, 0.075), google: price(1.5, 7.5, 0.075) },
};
const kimi: ModelRecord = {
  id: 'moonshotai/kimi-k3.2-flash',
  name: 'MoonshotAI: Kimi K3.2 Flash',
  aa_index: 43.7,
  context_window: null,
  modalities: ['text'],
  provider_pricing: { nous: price(0.3, 1.2), openrouter: price(0.3, 1.2) },
};
const models = [helium, kimi];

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
const slot = (modelId: string, route: JobSlot['route']): JobSlot => ({ modelId, route });

describe('blanks and forClipboard', () => {
  it('lists blanks in order, repeats included', () => {
    expect(blanks('a ⟦one⟧ b ⟦two⟧ ⟦one⟧')).toEqual(['one', 'two', 'one']);
    expect(blanks('nothing here')).toEqual([]);
  });

  it('copies blanks as <angle brackets>', () => {
    expect(forClipboard('use ⟦main model⟧ now')).toBe('use <main model> now');
  });
});

describe('toOpenCode', () => {
  it('exact output: Google main, Nous fast', () => {
    const r = toOpenCode(
      { ...base, main: slot(helium.id, 'google'), fast: slot(kimi.id, 'nous') },
      models,
    );
    expect(r.fileName).toBe('opencode.json');
    expect(JSON.parse(r.text)).toEqual({
      $schema: 'https://opencode.ai/config.json',
      model: 'google/gemini-helium',
      agents: {
        explore: { model: 'nous/moonshotai/kimi-k3.2-flash' },
        title: { model: 'nous/moonshotai/kimi-k3.2-flash' },
      },
      providers: {
        google: {
          models: {
            'gemini-helium': {
              name: 'Gemini Helium',
              limit: { context: 1_048_576 },
              cost: { input: 1.5, output: 7.5, cache: { read: 0.075 } },
            },
          },
        },
        nous: {
          name: 'Nous Portal',
          package: '@opencode/ai/providers/openai-compatible',
          settings: { baseURL: 'https://inference-api.nousresearch.com/v1', apiKey: '{env:NOUS_API_KEY}' },
          models: {
            'moonshotai/kimi-k3.2-flash': { name: 'Kimi K3.2 Flash', cost: { input: 0.3, output: 1.2 } },
          },
        },
      },
    });
    expect(r.keys).toEqual(['GEMINI_API_KEY', 'NOUS_API_KEY']);
    expect(blanks(r.text)).toEqual([]);
  });

  it('empty jobs become blanks and add no providers', () => {
    const r = toOpenCode(base, models);
    expect(blanks(r.text)).toEqual(['main model', 'fast model', 'fast model']);
    expect(JSON.parse(r.text)).not.toHaveProperty('providers');
    expect(r.keys).toEqual([]);
  });

  it('a fallback and extras join the model list, with a note about the fallback', () => {
    const r = toOpenCode(
      { ...base, main: slot(helium.id, 'openrouter'), fallback: slot(kimi.id, 'openrouter'), extra: [slot(helium.id, 'google')] },
      models,
    );
    const { providers } = JSON.parse(r.text);
    expect(Object.keys(providers.openrouter.models)).toEqual([helium.id, kimi.id]);
    expect(Object.keys(providers.google.models)).toEqual(['gemini-helium']);
    expect(r.notes.join(' ')).toMatch(/no fallback setting/i);
    expect(toOpenCode({ ...base, main: slot(helium.id, 'nous') }, models).notes.join(' ')).not.toMatch(/no fallback setting/i);
  });

  it('your own endpoint: named provider, your model name, no invented price', () => {
    const r = toOpenCode(
      {
        ...base,
        main: slot(helium.id, 'custom'),
        endpoint: { baseUrl: 'https://llm.example.com/v1', keyEnv: 'MY_KEY', modelNames: { [helium.id]: 'big' } },
      },
      models,
    );
    const config = JSON.parse(r.text);
    expect(config.model).toBe('my-endpoint/big');
    expect(config.providers['my-endpoint']).toEqual({
      name: 'My endpoint',
      package: '@opencode/ai/providers/openai-compatible',
      settings: { baseURL: 'https://llm.example.com/v1', apiKey: '{env:MY_KEY}' },
      models: { big: { name: 'Gemini Helium', limit: { context: 1_048_576 } } },
    });
    expect(r.keys).toEqual(['MY_KEY']);
  });

  it('your own endpoint: missing details are blanks, and the model name defaults to the model id', () => {
    const r = toOpenCode({ ...base, main: slot(helium.id, 'custom') }, models);
    expect(JSON.parse(r.text).model).toBe('my-endpoint/google/gemini-helium');
    expect(blanks(r.text)).toEqual(expect.arrayContaining(['base URL', 'key variable']));
    expect(r.keys).toEqual([]);
  });

  it('treats an unknown model, or a provider that does not sell it, as not chosen', () => {
    for (const main of [slot('gone/model', 'nous'), slot(kimi.id, 'google')]) {
      expect(blanks(toOpenCode({ ...base, main }, models).text)).toContain('main model');
    }
  });

  it('the schema check itself rejects a bad config', () => {
    expect(validate({ providers: { x: { bogus: 1 } } })).toBe(false);
  });

  it('every scored model on every provider that sells it fits the OpenCode schema', () => {
    let checked = 0;
    for (const m of scoredModels) {
      for (const p of PROVIDERS) {
        if (!m.provider_pricing?.[p]) continue;
        const s = slot(m.id, p);
        const r = toOpenCode({ ...base, main: s, fast: s, fallback: s }, scoredModels);
        expect(validate(JSON.parse(r.text)), `${m.id} on ${p}: ${JSON.stringify(validate.errors)}`).toBe(true);
        expect(blanks(r.text)).toEqual([]);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(40);
  });
});
