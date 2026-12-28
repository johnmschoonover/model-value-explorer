import { turnCost } from './calc';
import { formatMoney, formatTurns } from './format';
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

function yamlLine(indent: number, key: string, value: string): string {
  return `${' '.repeat(indent)}${key}: ${JSON.stringify(value)}`;
}

function hermesProviderId(route: Route): string {
  return route === 'custom' ? OWN_ENDPOINT_ID : PROVIDER_ACCESS[route].hermesId;
}

function hermesJobLines(
  job: FilledJob | null,
  kind: 'main' | 'fast' | 'fallback',
  endpoint: ExportInput['endpoint'],
): { provider: string; model: string } {
  if (!job) return { provider: blank('provider'), model: blank(`${kind} model`) };
  return {
    provider: hermesProviderId(job.slot.route),
    model: jobModelKey(job, endpoint),
  };
}

export function toHermes(input: ExportInput, models: ModelRecord[]): ExportResult {
  const main = resolveJob(input.main, models);
  const fast = resolveJob(input.fast, models);
  const fallback = resolveJob(input.fallback, models);
  const extras = input.extra
    .map((slot) => resolveJob(slot, models))
    .filter((job): job is FilledJob => job !== null);
  const jobs = [main, fast, fallback, ...extras].filter((job): job is FilledJob => job !== null);

  const lines: string[] = [];
  const usesOwnEndpoint = jobs.some((job) => job.slot.route === 'custom');
  if (usesOwnEndpoint) {
    const baseUrl = clean(input.endpoint.baseUrl) || blank('base URL');
    const keyEnv = clean(input.endpoint.keyEnv) || blank('key variable');
    lines.push('providers:');
    lines.push(`  ${OWN_ENDPOINT_ID}:`);
    lines.push(yamlLine(4, 'base_url', baseUrl));
    lines.push(yamlLine(4, 'key_env', keyEnv));
    lines.push('');
  }

  const mainJob = hermesJobLines(main, 'main', input.endpoint);
  lines.push('model:');
  lines.push(yamlLine(2, 'provider', mainJob.provider));
  lines.push(yamlLine(2, 'default', mainJob.model));
  lines.push('');

  const fastJob = hermesJobLines(fast, 'fast', input.endpoint);
  lines.push('delegation:');
  lines.push(yamlLine(2, 'provider', fastJob.provider));
  lines.push(yamlLine(2, 'model', fastJob.model));
  lines.push('');

  const fallbackJob = hermesJobLines(fallback, 'fallback', input.endpoint);
  lines.push('fallback_providers:');
  lines.push(`  - provider: ${JSON.stringify(fallbackJob.provider)}`);
  lines.push(yamlLine(4, 'model', fallbackJob.model));

  const notes: string[] = [
    'Merge these settings into your existing ~/.hermes/config.yaml rather than replacing the file.',
    'Fast runs delegated subagents, so its settings live under delegation.',
  ];
  if (jobs.some((job) => job.slot.route !== 'custom' && PROVIDER_ACCESS[job.slot.route].hermesLogin)) {
    notes.push('Nous Portal signs in instead of using an API key: run `hermes auth add nous`.');
  }
  if (extras.length > 0) {
    notes.push('Hermes has no config list for extra models; add any extra models yourself.');
  }

  const keys = collectKeys(jobs, input.endpoint).filter((keyEnv) => {
    const job = jobs.find((candidate) => jobKeyEnv(candidate, input.endpoint) === keyEnv);
    if (!job) return true;
    return job.slot.route === 'custom' || !PROVIDER_ACCESS[job.slot.route].hermesLogin;
  });

  return {
    fileName: '~/.hermes/config.yaml',
    text: `${lines.join('\n')}\n`,
    keys,
    notes,
  };
}

function litellmModel(job: FilledJob, endpoint: ExportInput['endpoint']): string {
  if (job.slot.route === 'custom') {
    return `openai/${endpointModelName(job.model.id, endpoint.modelNames)}`;
  }
  const access = PROVIDER_ACCESS[job.slot.route];
  return `${access.litellmPrefix}${access.modelId(job.model.id)}`;
}

function litellmApiBase(job: FilledJob, endpoint: ExportInput['endpoint']): string | null {
  if (job.slot.route === 'custom') return clean(endpoint.baseUrl) || blank('base URL');
  const access = PROVIDER_ACCESS[job.slot.route];
  return access.litellmApiBase ? access.baseUrl : null;
}

function litellmEntry(
  modelName: string,
  job: FilledJob | null,
  kind: 'main' | 'fast' | 'fallback',
  endpoint: ExportInput['endpoint'],
): string[] {
  const lines = [`  - model_name: ${JSON.stringify(modelName)}`, '    litellm_params:'];
  if (!job) {
    lines.push(yamlLine(6, 'model', blank(`${kind} model`)));
    lines.push(yamlLine(6, 'api_key', `os.environ/${blank('key variable')}`));
    return lines;
  }
  lines.push(yamlLine(6, 'model', litellmModel(job, endpoint)));
  const apiBase = litellmApiBase(job, endpoint);
  if (apiBase !== null) lines.push(yamlLine(6, 'api_base', apiBase));
  const keyEnv = jobKeyEnv(job, endpoint) ?? blank('key variable');
  lines.push(yamlLine(6, 'api_key', `os.environ/${keyEnv}`));
  return lines;
}

function extraEntryName(job: FilledJob, endpoint: ExportInput['endpoint']): string {
  if (job.slot.route === 'custom') return endpointModelName(job.model.id, endpoint.modelNames);
  const id = job.model.id;
  return id.slice(id.lastIndexOf('/') + 1);
}

/** LiteLLM load-balances entries that share a name, so every alias must be different. */
function uniqueName(name: string, taken: Set<string>): string {
  let unique = name;
  for (let n = 2; taken.has(unique); n += 1) unique = `${name}-${n}`;
  taken.add(unique);
  return unique;
}

export function toLiteLLM(input: ExportInput, models: ModelRecord[]): ExportResult {
  const main = resolveJob(input.main, models);
  const fast = resolveJob(input.fast, models);
  const fallback = resolveJob(input.fallback, models);
  const extras = input.extra
    .map((slot) => resolveJob(slot, models))
    .filter((job): job is FilledJob => job !== null);
  const jobs = [main, fast, fallback, ...extras].filter((job): job is FilledJob => job !== null);

  const lines: string[] = ['model_list:'];
  lines.push(...litellmEntry('main', main, 'main', input.endpoint));
  lines.push(...litellmEntry('fast', fast, 'fast', input.endpoint));
  lines.push(...litellmEntry('fallback', fallback, 'fallback', input.endpoint));
  const taken = new Set(['main', 'fast', 'fallback']);
  for (const job of extras) {
    lines.push(...litellmEntry(uniqueName(extraEntryName(job, input.endpoint), taken), job, 'fallback', input.endpoint));
  }
  lines.push('');
  lines.push('litellm_settings:');
  lines.push(`  fallbacks: ${JSON.stringify([{ main: ['fallback'] }])}`);

  return {
    fileName: 'config.yaml',
    text: `${lines.join('\n')}\n`,
    keys: collectKeys(jobs, input.endpoint),
    notes: [],
  };
}

function promptModelLine(
  label: 'Main' | 'Fast' | 'Fallback',
  job: FilledJob | null,
  kind: 'main' | 'fast' | 'fallback',
  use: string,
  input: ExportInput,
): string {
  if (!job) return `- ${label}: ${blank(`${kind} model`)}. ${use}`;
  const ref = job.slot.route === 'custom'
    ? endpointModelName(job.model.id, input.endpoint.modelNames)
    : job.model.id;
  if (job.slot.route === 'custom') {
    return `- ${label}: ${ref} through your own endpoint. ${use}`;
  }
  const price = turnCost(job.price, input.inputs);
  const cost = price === null ? '' : ` (${formatMoney(price)} a turn)`;
  return `- ${label}: ${ref} through ${PROVIDER_LABELS[job.slot.route]}${cost}. ${use}`;
}

function promptConnectLine(job: FilledJob, endpoint: ExportInput['endpoint']): string {
  const { route } = job.slot;
  if (route === 'custom') {
    const baseUrl = clean(endpoint.baseUrl) || blank('base URL');
    const keyEnv = clean(endpoint.keyEnv) || blank('key variable');
    return `- My endpoint: base URL ${baseUrl}, key in ${keyEnv}`;
  }
  const access = PROVIDER_ACCESS[route];
  const line = `- ${PROVIDER_LABELS[route]}: base URL ${access.baseUrl}, key in ${access.keyEnv}`;
  const id = job.model.id;
  const sent = access.modelId(id);
  if (sent === id) return line;
  return id.endsWith(sent)
    ? `${line}. Drop "${id.slice(0, -sent.length)}" from the model id`
    : `${line}. Send "${sent}" as the model id`;
}

export function toPrompt(input: ExportInput, models: ModelRecord[]): ExportResult {
  const main = resolveJob(input.main, models);
  const fast = resolveJob(input.fast, models);
  const fallback = resolveJob(input.fallback, models);
  const extras = input.extra
    .map((slot) => resolveJob(slot, models))
    .filter((job): job is FilledJob => job !== null);
  const jobs = [main, fast, fallback, ...extras].filter((job): job is FilledJob => job !== null);

  const app = clean(input.app) || blank('your app');
  const language = clean(input.language) || blank('language or framework');

  const lines: string[] = [];
  lines.push(`Add LLM support to ${app}, written in ${language}.`);
  lines.push('');
  lines.push('Use these models:');
  lines.push(
    promptModelLine('Main', main, 'main', 'Use it for the hard work.', input),
  );
  lines.push(
    promptModelLine(
      'Fast',
      fast,
      'fast',
      'Use it for short, simple jobs such as titles and summaries.',
      input,
    ),
  );
  lines.push(
    promptModelLine(
      'Fallback',
      fallback,
      'fallback',
      'Use it when the main model is rate limited or fails.',
      input,
    ),
  );
  if (extras.length > 0) {
    const names = extras.map((job) => {
      const ref = job.slot.route === 'custom'
        ? endpointModelName(job.model.id, input.endpoint.modelNames)
        : job.model.id;
      const label = job.slot.route === 'custom' ? 'your own endpoint' : PROVIDER_LABELS[job.slot.route];
      return `${ref} through ${label}`;
    });
    lines.push(`- Also available: ${names.join('; ')}`);
  }
  lines.push('');
  lines.push('How to connect:');
  const connections = new Map<Route, FilledJob>();
  for (const job of jobs) {
    if (!connections.has(job.slot.route)) connections.set(job.slot.route, job);
  }
  if (connections.size === 0) {
    lines.push(`- ${blank('provider')}`);
  } else {
    for (const job of connections.values()) lines.push(promptConnectLine(job, input.endpoint));
  }
  lines.push('');
  lines.push('Requirements:');
  lines.push('- Read API keys from environment variables. Never write a key into the code or commit one.');
  lines.push('- Keep model ids in one config file so they are easy to change.');
  lines.push(
    `- Assume about ${formatTurns(input.inputs.inputTokens)} input and ${formatTurns(input.inputs.outputTokens)} output tokens a turn, and ${formatTurns(input.inputs.turns)} turns, with a total budget of ${formatMoney(input.inputs.budget)}.`,
  );
  lines.push('- Log tokens and cost for every call, and warn when spending passes 80% of the budget.');
  lines.push('- Follow the patterns already used in this codebase, and add a test that mocks the API.');
  lines.push('');
  lines.push(
    "Check each provider's current documentation before you write the client. Show me your plan before changing files.",
  );

  return {
    fileName: 'Prompt for your coding agent',
    text: `${lines.join('\n')}\n`,
    keys: collectKeys(jobs, input.endpoint),
    notes: [],
  };
}
