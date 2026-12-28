import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { totalCost, turnCost } from './lib/calc';
import { manifest, models, scoredModels } from './lib/data';
import { formatTotal } from './lib/format';
import { buildRows } from './lib/rows';
import { PROVIDERS, PROVIDER_LABELS, type BudgetInputs } from './lib/types';

const astra = 'openai/gpt-6.3-astra';

function open(query: string) {
  window.history.replaceState(null, '', `/${query}`);
}

function field(label: string) {
  return screen.getByLabelText<HTMLInputElement | HTMLSelectElement>(label, { selector: 'input, select' });
}

function value(label: string) {
  return field(label).value;
}

function edit(label: string, next: string) {
  fireEvent.change(field(label), { target: { value: next } });
}

function chart() {
  return screen.getByRole('group', { name: 'AA index by total cost' });
}

function chartPoints() {
  return within(chart()).getAllByRole('button');
}

function point(id: string) {
  const match = chartPoints().find((p) => p.dataset.pointId === id);
  if (!match) throw new Error(`No chart point for ${id}`);
  return match;
}

function rangePanel() {
  return within(screen.getByRole('complementary', { name: 'Models in range' }));
}

function tableRows() {
  return screen.getAllByRole('row').filter((row) => row.dataset.rowId !== undefined);
}

function comparison(id: string) {
  return screen.getAllByRole('article').find((article) => article.dataset.compareId === id);
}

async function copyLink() {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Copy link' })));
    expect(writeText).toHaveBeenCalledTimes(1);
    return new URL(writeText.mock.calls[0][0]);
  } finally {
    if (previous) Object.defineProperty(navigator, 'clipboard', previous);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
}

beforeEach(() => open(''));
afterEach(cleanup);

describe('App', () => {
  it('renders table rows for every scored model with the floor at zero', () => {
    open('?floor=0');
    render(<App />);
    expect(tableRows().map((row) => row.dataset.rowId).sort()).toEqual(scoredModels.map((m) => m.id).sort());
    expect(screen.getByRole('heading', { name: 'Model Value Explorer' })).toBeTruthy();
  });

  it('pinning a model writes it to the URL and survives a reload', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<App />);
    const row = tableRows()[0];
    const id = row.dataset.rowId ?? '';
    await user.click(row);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('pin')).toBe(id));
    expect(row.dataset.pinned).toBe('true');

    unmount();
    render(<App />);
    expect(tableRows().find((r) => r.dataset.rowId === id)?.dataset.pinned).toBe('true');
    const card = comparison(id);
    expect(card?.textContent).toContain('Nous Portal');
    expect(card?.textContent).toContain('OpenRouter');
    expect(card?.textContent).toContain('Google AI Studio');
  });

  it('restores a shared link: budget, provider, floor and pins from the query', () => {
    open(`?prov=openrouter&budget=100&floor=60&pin=${astra}`);
    render(<App />);
    expect(value('Budget, $')).toBe('100');
    expect(value('Price from')).toBe('openrouter');
    expect(value('Minimum AA index')).toBe('60');
    expect(tableRows().find((row) => row.dataset.rowId === astra)?.dataset.pinned).toBe('true');
    expect(comparison(astra)).toBeDefined();
  });

  it('ignores an unknown pin', () => {
    open('?pin=acme/none');
    render(<App />);
    expect(screen.queryByRole('region', { name: 'Pinned models comparison' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Model table' })).toBeTruthy();
  });

  it('Copy link copies the current view even before the delayed URL write', async () => {
    render(<App />);
    edit('Budget, $', '123');
    expect(new URLSearchParams(window.location.search).get('budget')).not.toBe('123');
    expect((await copyLink()).searchParams.get('budget')).toBe('123');
  });

  it('unmounting writes the waiting URL', () => {
    const { unmount } = render(<App />);
    edit('Budget, $', '45');
    unmount();
    expect(new URLSearchParams(window.location.search).get('budget')).toBe('45');
  });

  it('opens with the new defaults', () => {
    render(<App />);
    expect(value('Price from')).toBe('cheapest');
    expect(value('Budget, $')).toBe('40');
    expect(value('Turns')).toBe('1000');
    expect(value('Input tokens')).toBe('30000');
    expect(value('Cache hit, %')).toBe('80');
    expect(value('Output tokens')).toBe('2000');
    expect(value('Minimum AA index')).toBe('45');
    expect(chartPoints().some((p) => p.getAttribute('aria-pressed') === 'true')).toBe(true);
    const oldest = new Date(Math.min(...Object.values(manifest.sources).map((source) => Date.parse(source.fetched_at))));
    const time = within(screen.getByText('Oldest data from', { exact: false })).getByRole('time');
    expect(time.getAttribute('datetime')).toBe(oldest.toISOString());
    expect(time.textContent).toBe(oldest.toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' }));
    expect(screen.getByRole('list', { name: 'Data freshness' }).children).toHaveLength(4);
  });

  it('an old link with prov=all, chart=panels and sort=turnsPerBudget opens without errors', () => {
    open('?prov=all&chart=panels&sort=turnsPerBudget');
    render(<App />);
    expect(value('Price from')).toBe('cheapest');
    expect(chartPoints().length).toBeGreaterThan(0);
    expect(new Set(tableRows().map((row) => row.dataset.rowId)).size).toBe(tableRows().length);
  });

  it('old links with removed settings still open', async () => {
    open('?prov=all&chart=panels&pareto=0&sort=turnsPerBudget&floor=0');
    render(<App />);
    expect(value('Price from')).toBe('cheapest');
    expect(chartPoints().length).toBeGreaterThan(0);
    expect(tableRows()).toHaveLength(scoredModels.length);
    expect(document.querySelector('th[aria-sort="descending"]')?.textContent).toContain('AA index');
    const link = await copyLink();
    expect(link.searchParams.get('prov')).toBe('cheapest');
    expect(link.searchParams.get('sort')).toBe('aaIndex');
    expect(link.searchParams.has('chart')).toBe(false);
    expect(link.searchParams.has('pareto')).toBe(false);
  });

  it('the total cost column follows the number of turns', () => {
    const inputs: BudgetInputs = {
      budget: 40,
      turns: 250,
      inputTokens: 30_000,
      cacheHitPct: 80,
      outputTokens: 2_000,
    };
    open('?floor=0&turns=250');
    const { unmount } = render(<App />);
    expect(screen.getByRole('button', { name: 'Cost of 250 turns' })).toBeTruthy();
    const first = tableRows()[0];
    const id = first.dataset.rowId ?? '';
    const model = models.find((m) => m.id === id)!;
    const at250 = buildRows([model], 'cheapest', inputs)[0];
    expect(first.querySelector('td[data-col="totalCost"]')?.textContent).toBe(formatTotal(at250.totalCost));
    unmount();

    open('?floor=0&turns=500');
    render(<App />);
    expect(screen.getByRole('button', { name: 'Cost of 500 turns' })).toBeTruthy();
    const row = tableRows().find((r) => r.dataset.rowId === id)!;
    const at500 = buildRows([model], 'cheapest', { ...inputs, turns: 500 })[0];
    expect(row.querySelector('td[data-col="totalCost"]')?.textContent).toBe(formatTotal(at500.totalCost));
    expect(formatTotal(at500.totalCost)).not.toBe(formatTotal(at250.totalCost));
  });

  it('the comparison strip shows the total cost for each provider', () => {
    const inputs: BudgetInputs = {
      budget: 40,
      turns: 250,
      inputTokens: 30_000,
      cacheHitPct: 80,
      outputTokens: 2_000,
    };
    open(`?pin=${astra}&turns=250`);
    render(<App />);
    const card = comparison(astra)!;
    expect(card).toBeDefined();
    const model = models.find((m) => m.id === astra)!;
    for (const provider of PROVIDERS) {
      const block = Array.from(card.querySelectorAll('.compare-provider')).find(
        (el) => el.querySelector('h4')?.textContent === PROVIDER_LABELS[provider],
      );
      expect(block, provider).toBeDefined();
      const price = model.provider_pricing?.[provider] ?? null;
      if (price == null) {
        expect(block?.textContent).toContain(`Not offered on ${PROVIDER_LABELS[provider]}.`);
        continue;
      }
      const dt = Array.from(block!.querySelectorAll('dt')).find((el) => el.textContent === 'Cost of 250 turns');
      expect(dt, provider).toBeDefined();
      expect(dt!.parentElement?.querySelector('dd')?.textContent).toBe(
        formatTotal(totalCost(turnCost(price, inputs), inputs.turns)),
      );
    }
  });

  it('changing the budget updates the chart, the list and the summary together', () => {
    render(<App />);
    expect(point(astra).dataset.inRange).toBe('false');
    expect(rangePanel().queryByRole('button', { name: 'OpenAI: GPT-6.3 Astra' })).toBeNull();
    expect(screen.getByText(/Drag either red line/).textContent).toContain('$40 or less');

    edit('Budget, $', '200');
    expect(point(astra).dataset.inRange).toBe('true');
    expect(rangePanel().getByRole('button', { name: 'OpenAI: GPT-6.3 Astra' })).toBeTruthy();
    const count = chartPoints().filter((p) => p.dataset.inRange === 'true').length;
    expect(rangePanel().getByRole('heading', { name: `${count} models fit, highest AA index first` })).toBeTruthy();
    expect(screen.getByText(/Drag either red line/).textContent).toContain(`${count} of ${chartPoints().length} models score 45 or higher and run 1,000 turns for $200 or less`);
  });

  it('searching the table does not change the chart', () => {
    render(<App />);
    const before = chart().innerHTML;
    const panel = rangePanel().getByRole('table').innerHTML;
    edit('Search models', astra);
    expect(tableRows().map((row) => row.dataset.rowId)).toEqual([astra]);
    expect(chart().innerHTML).toBe(before);
    expect(rangePanel().getByRole('table').innerHTML).toBe(panel);
  });

  it('Use as main fills the job, and pressing it again empties it', async () => {
    open('?prov=google');
    render(<App />);
    fireEvent.click(point('google/gemini-helium'));
    fireEvent.click(rangePanel().getByRole('button', { name: 'Use as main' }));
    const taken = rangePanel().getByRole('button', { name: 'Main model', pressed: true });
    expect(point('google/gemini-helium').getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('main')).toBe('google:google/gemini-helium'));
    fireEvent.click(taken);
    expect(rangePanel().getByRole('button', { name: 'Use as main', pressed: false })).toBeTruthy();
    await waitFor(() => expect(new URLSearchParams(window.location.search).has('main')).toBe(false));
  });

  it('Clear limits brings every model into range', () => {
    open('?q=gemini');
    render(<App />);
    expect(point(astra).dataset.inRange).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Clear limits' }));
    expect(value('Minimum AA index')).toBe('0');
    expect(value('Budget, $')).toBe('137.61');
    expect(chartPoints().every((p) => p.dataset.inRange === 'true')).toBe(true);
    expect(value('Search models')).toBe('gemini');
  });

  it('Clear limits preserves the visible default selection in the shared link', async () => {
    render(<App />);
    const selected = within(chart()).getByRole('button', { pressed: true }).dataset.pointId;
    expect(selected).toBeTruthy();
    const heading = rangePanel().getByRole('heading', { level: 3 }).textContent;

    fireEvent.click(screen.getByRole('button', { name: 'Clear limits' }));

    expect(within(chart()).getByRole('button', { pressed: true }).dataset.pointId).toBe(selected);
    expect(rangePanel().getByRole('heading', { level: 3 }).textContent).toBe(heading);
    expect((await copyLink()).searchParams.get('sel')).toBe(selected);
  });

  it('Clear limits keeps a model just over the budget cap out of range', () => {
    open(`?turns=10000000&in=50000&cache=99.99999999&out=2000&floor=45&sel=${astra}`);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear limits' }));

    expect(value('Budget, $')).toBe('1000000');
    expect(value('Minimum AA index')).toBe('0');
    expect(point(astra).dataset.inRange).toBe('false');
    expect(point(astra).dataset.frontier).toBe('false');
    expect(rangePanel().queryByRole('button', { name: 'OpenAI: GPT-6.3 Astra' })).toBeNull();
    expect(rangePanel().getByText(`${astra}, outside your limits`)).toBeTruthy();
    const points = chartPoints();
    expect(rangePanel().getByRole('heading', { name: `${points.length - 1} models fit, highest AA index first` })).toBeTruthy();
    expect(screen.getByText(/Drag either red line/).textContent).toContain(`${points.length - 1} of ${points.length} models`);
    expect(screen.getByText('Budget capped at $1,000,000. Some models are still over budget.').getAttribute('role')).toBe('status');
  });

  it('Clear limits caps the budget, reports the overflow and round-trips the cleared limits', async () => {
    open(`?prov=cheapest&turns=10000000&in=30000&cache=80&out=2000&floor=45&sel=${astra}&pin=${astra}&fast=openrouter:${astra}`);
    const { unmount } = render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear limits' }));
    expect(value('Budget, $')).toBe('1000000');
    expect(value('Minimum AA index')).toBe('0');
    const warning = 'Budget capped at $1,000,000. Some models are still over budget.';
    expect(screen.getByText(warning).getAttribute('role')).toBe('status');
    expect(point(astra).dataset.inRange).toBe('false');

    const link = await copyLink();
    expect(Object.fromEntries(link.searchParams)).toMatchObject({
      budget: '1000000', floor: '0', prov: 'cheapest', turns: '10000000', in: '30000', cache: '80', out: '2000',
      sel: astra, pin: astra, fast: `openrouter:${astra}`,
    });
    unmount();
    open(link.search);
    render(<App />);
    expect(value('Budget, $')).toBe('1000000');
    expect(value('Minimum AA index')).toBe('0');
    expect(screen.getByText(warning)).toBeTruthy();
    expect(point(astra).dataset.inRange).toBe('false');
    edit('Turns', '1000');
    expect(screen.queryByText(warning)).toBeNull();
  });
});
