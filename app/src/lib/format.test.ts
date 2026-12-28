import { describe, expect, it } from 'vitest';
import { formatTotal, oldestDate } from './format';

describe('formatTotal', () => {
  it.each([
    [0.0042, '$0.0042'],
    [0.92, '$0.92'],
    [4, '$4.00'],
    [25.8, '$25.80'],
    [99.994, '$99.99'],
    [100, '$100'],
    [1149.6, '$1,150'],
    [0, '$0'],
  ])('%d reads as %s', (value, text) => {
    expect(formatTotal(value)).toBe(text);
  });

  it('shows a dash when unknown', () => {
    expect(formatTotal(null)).toBe('—');
    expect(formatTotal(Number.NaN)).toBe('—');
  });
});

it('the oldest date skips sources that were never fetched', () => {
  expect(oldestDate(['2026-12-27T10:00:00Z', null, '2026-12-26T10:00:00Z'])?.toISOString()).toBe('2026-12-26T10:00:00.000Z');
  expect(oldestDate([null, 'not a date'])).toBeNull();
});
