import { describe, expect, it } from 'vitest';
import { scoredModels } from './data';
import { shortName } from './names';

describe('shortName', () => {
  it('drops the vendor prefix', () => {
    expect(shortName({ id: 'google/gemini-helium', name: 'Google: Gemini Helium' })).toBe('Gemini Helium');
  });

  it('keeps a name that has no prefix, and any later colon', () => {
    expect(shortName({ id: 'amazon/ergo-1.0', name: 'Amazon Ergo' })).toBe('Amazon Ergo');
    expect(shortName({ id: 'a/b', name: 'Acme: One: Two' })).toBe('One: Two');
  });

  it('falls back to the id when there is no name', () => {
    expect(shortName({ id: 'a/b', name: null })).toBe('a/b');
    expect(shortName({ id: 'a/b', name: '  ' })).toBe('a/b');
  });

  it('stays unique across every scored model', () => {
    const names = scoredModels.map(shortName);
    expect(new Set(names).size).toBe(names.length);
  });
});
