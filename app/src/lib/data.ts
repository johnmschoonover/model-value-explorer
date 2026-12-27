import manifestJson from '../../../data/manifest.json';
import modelsJson from '../../../data/models.json';
import type { Manifest, ModelRecord } from './types';

/**
 * Baked-at-build-time data (MVE-01 owns the pipeline and the JSON shape).
 * No runtime network calls anywhere in this app.
 */
export const models: ModelRecord[] = modelsJson as unknown as ModelRecord[];
export const manifest: Manifest = manifestJson as unknown as Manifest;

/** Models with a numeric AA index — the table's universe. */
export const scoredModels: ModelRecord[] = models.filter((m) => m.aa_index !== null);