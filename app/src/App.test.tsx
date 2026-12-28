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
const hy4 = 'tencent/hy4';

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
    const oldest = new Date(Math.min(...Object.values(manifest.sources).map((source) => Date.parse(source.fetched_at ?? ''))));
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
    open('?prov=openrouter');
    render(<App />);
    fireEvent.click(point(hy4));
    fireEvent.click(rangePanel().getByRole('button', { name: 'Use as main' }));
    const taken = rangePanel().getByRole('button', { name: 'Main model', pressed: true });
    expect(point(hy4).getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('main')).toBe(`nous:${hy4}`));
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

  it('choosing a model in the panel and from the chart give the same result', () => {
    open('?prov=openrouter');
    const fromPanel = (() => {
      const { unmount } = render(<App />);
      fireEvent.click(point(hy4));
      fireEvent.click(screen.getByRole('tab', { name: /^Use them/ }));
      const panel = screen.getByRole('tabpanel', { name: /^Use them/ });
      fireEvent.change(within(panel).getByLabelText('Main model'), { target: { value: hy4 } });
      const provider = (within(panel).getByLabelText('Main provider') as HTMLSelectElement).value;
      const code = panel.querySelector('.export-code')?.textContent;
      unmount();
      return { link: window.location.search, provider, code };
    })();

    open('?prov=openrouter');
    const fromChart = (() => {
      const { unmount } = render(<App />);
      fireEvent.click(point(hy4));
      fireEvent.click(rangePanel().getByRole('button', { name: 'Use as main' }));
      fireEvent.click(screen.getByRole('tab', { name: /^Use them/ }));
      const panel = screen.getByRole('tabpanel', { name: /^Use them/ });
      const provider = (within(panel).getByLabelText('Main provider') as HTMLSelectElement).value;
      const code = panel.querySelector('.export-code')?.textContent;
      unmount();
      return { link: window.location.search, provider, code };
    })();

    expect(fromChart).toEqual(fromPanel);
    expect(fromPanel.provider).toBe('nous');
    expect(fromPanel.code).toContain('"nous/tencent/hy4"');
    expect(new URLSearchParams(fromPanel.link).get('main')).toBe(`nous:${hy4}`);
  });

  it('Price from can hide an assigned model on the chart without changing the job', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: /^Use them/ }));
    edit('Main model', hy4);
    edit('Main provider', 'openrouter');
    const before = document.querySelector('.export-code')?.textContent;
    expect(before).toContain('"openrouter/tencent/hy4"');

    edit('Price from', 'google');
    expect(chartPoints().some((p) => p.dataset.pointId === hy4)).toBe(false);
    const modelMenu = screen.getByLabelText<HTMLSelectElement>('Main model');
    expect(modelMenu.value).toBe(hy4);
    const selected = modelMenu.selectedOptions[0];
    expect(selected.textContent).toBe('Tencent: Hy4');
    expect(selected.closest('optgroup')?.label).toBe('Outside your limits');
    expect(value('Main provider')).toBe('openrouter');
    expect(screen.getByRole('tab', { name: 'Use them (1)' })).toBeTruthy();
    expect(document.querySelector('.export-code')?.textContent).toBe(before);
    const link = await copyLink();
    expect(link.searchParams.get('prov')).toBe('google');
    expect(link.searchParams.get('main')).toBe(`openrouter:${hy4}`);
  });

  it('shows an unavailable saved provider instead of substituting a seller', () => {
    open(`?main=google:${hy4}`);
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: /^Use them/ }));
    const provider = screen.getByLabelText<HTMLSelectElement>('Main provider');
    expect(provider.selectedOptions[0].textContent).toBe('Google AI Studio (unavailable)');
    expect(provider.selectedOptions[0].disabled).toBe(true);
    expect(document.querySelector('.export-code')?.textContent).toContain('⟦main model⟧');
    edit('Main provider', 'nous');
    expect(document.querySelector('.export-code')?.textContent).toContain('"nous/tencent/hy4"');
  });

  it('the Use them tab label counts filled jobs', async () => {
    render(<App />);
    expect(screen.getByRole('tab', { name: 'Use them' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /^Use them/ }));
    const panel = screen.getByRole('tabpanel', { name: /^Use them/ });
    fireEvent.change(within(panel).getByLabelText('Main model'), { target: { value: hy4 } });
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).get('main')).toBe(`nous:${hy4}`),
    );
    expect(screen.getByRole('tab', { name: 'Use them (1)' })).toBeTruthy();
  });

  it('arrow keys move between the side panel tabs', () => {
    render(<App />);
    const modelsTab = screen.getByRole('tab', { name: 'Models in range' });
    fireEvent.keyDown(modelsTab, { key: 'ArrowRight' });
    const useTab = screen.getByRole('tab', { name: /^Use them/ });
    expect(useTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(useTab);
    expect(screen.getByRole('tabpanel', { name: /^Use them/ }).hasAttribute('hidden')).toBe(false);
    fireEvent.keyDown(useTab, { key: 'ArrowLeft' });
    expect(screen.getByRole('tab', { name: 'Models in range' }).getAttribute('aria-selected')).toBe('true');
  });

  it('the provider menu lists only providers that sell the model', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: /^Use them/ }));
    const panel = screen.getByRole('tabpanel', { name: /^Use them/ });
    fireEvent.change(within(panel).getByLabelText('Main model'), { target: { value: hy4 } });
    const providerMenu = within(panel).getByLabelText('Main provider') as HTMLSelectElement;
    const pricing = models.find((m) => m.id === hy4)?.provider_pricing;
    const selling = PROVIDERS.filter((p) => {
      const price = pricing?.[p] ?? null;
      return price !== null && typeof price.prompt === 'number' && typeof price.completion === 'number';
    });
    expect(Array.from(providerMenu.options).map((o) => o.value)).toEqual([...selling, 'custom']);
    expect(providerMenu.options[providerMenu.options.length - 1].textContent).toBe('My endpoint');
  });

  it('changing provider changes the config', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: /^Use them/ }));
    const panel = screen.getByRole('tabpanel', { name: /^Use them/ });
    fireEvent.change(within(panel).getByLabelText('Main model'), { target: { value: hy4 } });
    const providerMenu = within(panel).getByLabelText('Main provider') as HTMLSelectElement;
    expect(providerMenu.value).toBe('nous');
    const before = panel.querySelector('.export-code')?.textContent ?? '';
    expect(before).toContain('"nous/tencent/hy4"');
    fireEvent.change(providerMenu, { target: { value: 'openrouter' } });
    const after = panel.querySelector('.export-code')?.textContent ?? '';
    expect(after).not.toBe(before);
    expect(after).toContain('"openrouter/tencent/hy4"');
  });

  it('endpoint details never reach the URL or storage', async () => {
    const { unmount } = render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: /^Use them/ }));
    const panel = screen.getByRole('tabpanel', { name: /^Use them/ });
    fireEvent.change(within(panel).getByLabelText('Main model'), { target: { value: hy4 } });
    fireEvent.change(within(panel).getByLabelText('Main provider'), { target: { value: 'custom' } });
    const base = within(panel).getByLabelText('Base URL') as HTMLInputElement;
    const key = within(panel).getByLabelText('Key variable name') as HTMLInputElement;
    const model = within(panel).getByLabelText('Model name on your endpoint') as HTMLInputElement;
    expect(base.placeholder).toBe('');
    expect(key.placeholder).toBe('MY_API_KEY');
    expect(model.placeholder).toBe(hy4);
    fireEvent.change(base, { target: { value: 'https://private.example:9443/v1' } });
    fireEvent.change(key, { target: { value: 'MY_PRIVATE_KEY_NAME' } });
    fireEvent.change(model, { target: { value: 'endpoint-model-name' } });
    expect(panel.querySelector('.export-code')?.textContent).toContain('endpoint-model-name');

    await waitFor(() => expect(new URLSearchParams(window.location.search).get('main')).toBe(`custom:${hy4}`));
    const link = await copyLink();
    const decoded = decodeURIComponent(link.toString());
    for (const text of ['private.example', 'MY_PRIVATE_KEY_NAME', 'endpoint-model-name']) {
      expect(decoded).not.toContain(text);
      expect(window.location.search).not.toContain(text);
    }
    expect(link.searchParams.get('main')).toBe(`custom:${hy4}`);
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    unmount();
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: /^Use them/ }));
    const reloaded = screen.getByRole('tabpanel', { name: /^Use them/ });
    expect((within(reloaded).getByLabelText('Main provider') as HTMLSelectElement).value).toBe('custom');
    expect((within(reloaded).getByLabelText('Base URL') as HTMLInputElement).value).toBe('');
    expect((within(reloaded).getByLabelText('Key variable name') as HTMLInputElement).value).toBe('');
    expect((within(reloaded).getByLabelText('Model name on your endpoint') as HTMLInputElement).value).toBe('');
  });

  it('removing an extra model updates the output and the URL', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: /^Use them/ }));
    const panel = () => screen.getByRole('tabpanel', { name: /^Use them/ });
    fireEvent.click(within(panel()).getByRole('button', { name: 'Add another' }));
    fireEvent.change(within(panel()).getByLabelText('Extra 1 model'), { target: { value: hy4 } });
    expect(panel().querySelector('.export-code')?.textContent).toContain(hy4);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('extra')).toBe(`nous:${hy4}`));
    fireEvent.click(within(panel()).getByRole('button', { name: 'Remove Tencent: Hy4' }));
    expect(panel().querySelector('.export-code')?.textContent ?? '').not.toContain(hy4);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('extra')).toBeNull());
  });

  it('app name and language never reach the URL', async () => {
    const { unmount } = render(<App />);
    fireEvent.click(screen.getByRole('tab', { name: /^Use them/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Prompt' }));
    fireEvent.change(screen.getByLabelText('Your app'), { target: { value: 'Recipe Bot' } });
    fireEvent.change(screen.getByLabelText('Language or framework'), { target: { value: 'Next.js' } });
    expect(screen.getByText(/Add LLM support to Recipe Bot, written in Next.js\./)).toBeTruthy();
    expect(window.location.search.toLowerCase()).not.toContain('recipe');
    expect(window.location.search.toLowerCase()).not.toContain('next.js');
    unmount();
    expect(window.location.search.toLowerCase()).not.toContain('recipe');
    expect(window.location.search.toLowerCase()).not.toContain('next.js');
    expect(window.localStorage.length).toBe(0);
  });
});
