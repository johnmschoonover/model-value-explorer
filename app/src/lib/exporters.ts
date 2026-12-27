import { shortName } from './names';
import type { BudgetInputs, JobSlot, ModelRecord, ProviderPrice, Route } from './types';
import { PROVIDER_ACCESS, PROVIDER_LABELS } from './types';

export interface ExportInput {
  main: JobSlot | null;
  fast: JobSlot | null;
  fallback: JobSlot | null;
  extra: JobSlot[];
  endpoint: { baseUrl: string; keyEnv: string; modelNames: Record<string, string> };
  inputs: BudgetInputs;
  app: string;
  language: string;
}

export interface ExportResult {
  fileName: string;
  text: string;
  keys: string[];
  notes: string[];
}

const BLANK_RE = /⟦([^⟦⟧]+)⟧/g;
const PROVIDER_PACKAGE = '@opencode/ai/providers/openai-compatible';
const OWN_ENDPOINT_ID = 'my-endpoint';

export function blanks(text: string): string[] {
  return Array.from(text.matchAll(BLANK_RE), (m) => m[1]);
}

export function forClipboard(text: string): string {
  return text.replace(BLANK_RE, '<$1>');
}

function blank(name: string): string {
  return `⟦${name}⟧`;
}

export function clean(s: string): string {
  return s
    .replace(/[⟦⟧]/g, '')
    .replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .trim();
}

interface FilledJob {
  slot: JobSlot;
  model: ModelRecord;
  price: ProviderPrice | null;
}

function resolveJob(slot: JobSlot | null, models: ModelRecord[]): FilledJob | null {
  if (!slot) return null;
  const model = models.find((m) => m.id === slot.modelId);
  if (!model) return null;
  if (slot.route === 'custom') return { slot, model, price: null };
  const price = model.provider_pricing?.[slot.route] ?? null;
  if (!price) return null;
  return { slot, model, price };
}

function endpointModelName(modelId: string, modelNames: Record<string, string>): string {
  const raw = modelNames[modelId];
  const typed = raw === undefined ? '' : clean(raw);
  return typed || modelId;
}

function jobKeyEnv(job: FilledJob, endpoint: ExportInput['endpoint']): string | null {
  if (job.slot.route === 'custom') {
    const keyEnv = clean(endpoint.keyEnv);
    return keyEnv || null;
  }
  return PROVIDER_ACCESS[job.slot.route].keyEnv;
}

function jobModelKey(job: FilledJob, endpoint: ExportInput['endpoint']): string {
  if (job.slot.route === 'custom') {
    return endpointModelName(job.model.id, endpoint.modelNames);
  }
  return PROVIDER_ACCESS[job.slot.route].modelId(job.model.id);
}

function orderedJobs(input: ExportInput, models: ModelRecord[]): FilledJob[] {
  const slots: (JobSlot | null)[] = [input.main, input.fast, input.fallback, ...input.extra];
  const out: FilledJob[] = [];
  for (const slot of slots) {
    const job = resolveJob(slot, models);
    if (job) out.push(job);
  }
  return out;
}

function collectKeys(jobs: FilledJob[], endpoint: ExportInput['endpoint']): string[] {
  const keys: string[] = [];
  for (const job of jobs) {
    const keyEnv = jobKeyEnv(job, endpoint);
    if (keyEnv && !keys.includes(keyEnv)) keys.push(keyEnv);
  }
  return keys;
}

interface OpenCodeModel {
  name: string;
  limit?: { context: number };
  cost?: { input: number; output: number; cache?: { read: number } };
}

interface OpenCodeProvider {
  name?: string;
  package?: string;
  settings?: { baseURL: string; apiKey: string };
  models: Record<string, OpenCodeModel>;
}

function openCodeCost(price: ProviderPrice | null): OpenCodeModel['cost'] {
  if (!price || price.prompt === null || price.completion === null) return undefined;
  const cost: NonNullable<OpenCodeModel['cost']> = { input: price.prompt, output: price.completion };
  if (price.input_cache_read !== null) cost.cache = { read: price.input_cache_read };
  return cost;
}

function openCodeModel(model: ModelRecord, price: ProviderPrice | null): OpenCodeModel {
  const out: OpenCodeModel = { name: shortName(model) };
  if (model.context_window !== null) out.limit = { context: model.context_window };
  const cost = openCodeCost(price);
  if (cost) out.cost = cost;
  return out;
}

function openCodeProviderId(route: Route): string {
  return route === 'custom' ? OWN_ENDPOINT_ID : PROVIDER_ACCESS[route].opencodeId;
}

function openCodeProviderSkeleton(route: Route, endpoint: ExportInput['endpoint']): OpenCodeProvider {
  if (route === 'custom') {
    const keyEnv = clean(endpoint.keyEnv);
    return {
      name: 'My endpoint',
      package: PROVIDER_PACKAGE,
      settings: {
        baseURL: clean(endpoint.baseUrl) || blank('base URL'),
        apiKey: keyEnv ? `{env:${keyEnv}}` : `{env:${blank('key variable')}}`,
      },
      models: {},
    };
  }
  const access = PROVIDER_ACCESS[route];
  if (access.opencodeBuiltIn) return { models: {} };
  return {
    name: PROVIDER_LABELS[route],
    package: PROVIDER_PACKAGE,
    settings: {
      baseURL: access.baseUrl,
      apiKey: `{env:${access.keyEnv}}`,
    },
    models: {},
  };
}

export function toOpenCode(input: ExportInput, models: ModelRecord[]): ExportResult {
  const jobs = orderedJobs(input, models);
  const main = resolveJob(input.main, models);
  const fast = resolveJob(input.fast, models);
  const fallback = resolveJob(input.fallback, models);

  const providers: Record<string, OpenCodeProvider> = {};
  for (const job of jobs) {
    const id = openCodeProviderId(job.slot.route);
    if (!providers[id]) providers[id] = openCodeProviderSkeleton(job.slot.route, input.endpoint);
    const key = jobModelKey(job, input.endpoint);
    providers[id].models[key] = openCodeModel(job.model, job.price);
  }

  const ref = (job: FilledJob): string =>
    `${openCodeProviderId(job.slot.route)}/${jobModelKey(job, input.endpoint)}`;

  const fastRef = fast ? ref(fast) : blank('fast model');
  const config: Record<string, unknown> = {
    $schema: 'https://opencode.ai/config.json',
    model: main ? ref(main) : blank('main model'),
    agents: {
      explore: { model: fastRef },
      title: { model: fastRef },
    },
  };
  if (Object.keys(providers).length > 0) config.providers = providers;

  const notes: string[] = [];
  if (fallback) notes.push('OpenCode has no fallback setting; the fallback model is only added to the model list.');

  return {
    fileName: 'opencode.json',
    text: `${JSON.stringify(config, null, 2)}\n`,
    keys: collectKeys(jobs, input.endpoint),
    notes,
  };
}
