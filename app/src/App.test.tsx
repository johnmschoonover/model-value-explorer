import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import App from './App';
import { models } from './lib/data';
import { PROVIDERS } from './lib/types';

const scoredCount = models.filter((m) => m.aa_index !== null).length;

function rows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('tbody tr[data-row-id]'));
}

function cellText(row: HTMLElement, col: string): string {
  return row.querySelector(`td[data-col="${col}"]`)?.textContent ?? '';
}

/** First row that actually has a price (some models are not offered on Nous). */
function firstPricedRow(): HTMLElement {
  const row = rows().find((r) => cellText(r, 'turnCost') !== '—');
  if (!row) throw new Error('no priced rows rendered');
  return row;
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
});

describe('App smoke', () => {
  it('renders the table with every scored model (≥ 30)', () => {
    render(<App />);
    expect(rows().length).toBe(scoredCount);
    expect(rows().length).toBeGreaterThanOrEqual(30);
    expect(screen.getByRole('heading', { name: 'Model Value Explorer' })).toBeTruthy();
    // scatter shows visible points for the selected provider (default: Nous)
    const dots = document.querySelectorAll('[data-series="nous"] circle').length;
    expect(dots).toBeGreaterThan(0);
    expect(document.querySelectorAll('[data-series]').length).toBe(1);
  });

  it('moving the budget slider changes the turns column', () => {
    render(<App />);
    const row = firstPricedRow();
    const before = cellText(row, 'turnsPerBudget');
    expect(before).not.toBe('—');

    // Single change event with the full value (controlled input).
    fireEvent.change(screen.getByLabelText('Budget (exact value)'), {
      target: { value: '100' },
    });

    const after = cellText(row, 'turnsPerBudget');
    expect(after).not.toBe(before);
    // 5× the budget ⇒ ~5× the turns
    const beforeNum = Number(before.replace(/[^0-9]/g, ''));
    const afterNum = Number(after.replace(/[^0-9]/g, ''));
    expect(afterNum).toBeGreaterThan(beforeNum);
  });

  it('toggling All changes the chart series count to the full provider list', async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(document.querySelectorAll('[data-series]').length).toBe(1);

    await user.click(screen.getByRole('radio', { name: 'All (overlay)' }));

    const series = Array.from(document.querySelectorAll('[data-series]')).map((g) =>
      g.getAttribute('data-series'),
    );
    expect(series).toEqual(PROVIDERS);
    // All mode adds the provider column and one row per (model, provider)
    expect(screen.getByRole('columnheader', { name: /Provider/i })).toBeTruthy();
    expect(rows().length).toBeGreaterThan(scoredCount);
  });

  it('pinning a model writes it to the URL and survives a reload', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<App />);
    const row = firstPricedRow();
    const rowId = row.dataset.rowId!;

    await user.click(row);

    // URL query carries the pin
    const params = new URLSearchParams(window.location.search);
    expect(params.get('pin')).toBe(rowId);
    expect(document.querySelector(`[data-compare-id="${rowId}"]`)).toBeTruthy();
    expect(row.dataset.pinned).toBe('true');

    // Simulate reload: fresh mount reads the same location.search
    unmount();
    render(<App />);
    expect(document.querySelector(`[data-compare-id="${rowId}"]`)).toBeTruthy();
    const restored = rows().find((r) => r.dataset.rowId === rowId);
    expect(restored?.dataset.pinned).toBe('true');
    // …and the pinned model shows up in the comparison strip with every provider
    const card = document.querySelector(`[data-compare-id="${rowId}"]`)!;
    expect(card.textContent).toContain('Nous Portal');
    expect(card.textContent).toContain('OpenRouter');
    expect(card.textContent).toContain('Google AI Studio');
  });

  it('restores a shared link: budget, provider, floor and pins from the query', () => {
    window.history.replaceState(
      null,
      '',
      `/?prov=all&budget=100&floor=60&pin=${encodeURIComponent('acme/none')}`,
    );
    render(<App />);
    expect((screen.getByLabelText('Budget (exact value)') as HTMLInputElement).value).toBe('100');
    expect((screen.getByRole('radio', { name: 'All (overlay)' }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByRole('slider', { name: /capability floor/i }) as HTMLInputElement).value).toBe(
      '60',
    );
    // Unknown pin id is ignored gracefully; no crash, no compare card for it
    expect(document.querySelectorAll('.compare-card').length).toBe(0);
  });
});