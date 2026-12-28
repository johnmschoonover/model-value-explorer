import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExportPanel } from './ExportPanel';
import { models } from '../lib/data';
import { priceModels } from '../lib/range';
import type { BudgetInputs, JobKey, JobSlot } from '../lib/types';

const hy4 = 'tencent/hy4';
const astra = 'openai/gpt-6.3-astra';

const DEFAULTS: BudgetInputs = {
  budget: 40,
  turns: 1000,
  inputTokens: 30_000,
  cacheHitPct: 80,
  outputTokens: 2_000,
};

const EMPTY_JOBS: Record<JobKey, JobSlot | null> = { main: null, fast: null, fallback: null };

function setup(
  jobs: Record<JobKey, JobSlot | null> = EMPTY_JOBS,
  inputs: BudgetInputs = DEFAULTS,
) {
  const points = priceModels(models, 'cheapest', inputs, 0);
  const onJob = vi.fn<(job: JobKey, slot: JobSlot | null) => void>();
  render(<ExportPanel points={points} jobs={jobs} inputs={inputs} onJob={onJob} />);
  return { points, onJob };
}

function field(label: string) {
  return screen.getByLabelText<HTMLSelectElement | HTMLInputElement>(label, { selector: 'input, select' });
}

function codeText() {
  return document.querySelector('.export-code')?.textContent ?? '';
}

async function withClipboard(
  writeText: (text: string) => Promise<void>,
  run: () => Promise<void>,
) {
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    await run();
  } finally {
    if (previous) Object.defineProperty(navigator, 'clipboard', previous);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
}

afterEach(cleanup);

describe('ExportPanel', () => {
  it('shows all three jobs, with an empty job marked and the provider menu disabled', () => {
    setup();
    for (const label of ['Main', 'Fast', 'Fallback']) {
      expect(field(`${label} model`).value).toBe('');
      expect(field(`${label} provider`).disabled).toBe(true);
    }
    expect(document.querySelectorAll('.job-row[data-empty="true"]')).toHaveLength(3);
    expect(screen.getByText('opencode.json')).toBeTruthy();
  });

  it('choosing a model fills the job with its cheapest provider', () => {
    const { onJob } = setup();
    fireEvent.change(field('Main model'), { target: { value: hy4 } });
    expect(onJob).toHaveBeenCalledWith('main', { modelId: hy4, route: 'nous' });
    fireEvent.change(field('Fast model'), { target: { value: '' } });
    expect(onJob).toHaveBeenCalledWith('fast', null);
  });

  it('the model menu groups models by range, highest score first', () => {
    const { points } = setup();
    const groups = Array.from(field('Main model').querySelectorAll('optgroup'));
    expect(groups.map((g) => g.label)).toEqual(['In your range', 'Outside your limits']);
    const inRangeIds = Array.from(groups[0].querySelectorAll('option')).map((o) => o.value);
    const expected = [...new Set(points.filter((p) => p.inRange).map((p) => p.model.id))];
    expect([...inRangeIds].sort()).toEqual(expected.sort());
    const scores = inRangeIds.map(
      (id) => models.find((m) => m.id === id)?.aa_index ?? Number.NEGATIVE_INFINITY,
    );
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(groups[1].querySelectorAll('option').length).toBeGreaterThan(0);
  });

  it('format tabs switch the exported file', () => {
    setup();
    expect(screen.getByText('opencode.json')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Hermes' }));
    expect(screen.getByText('~/.hermes/config.yaml')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'LiteLLM' }));
    expect(screen.getByText('config.yaml')).toBeTruthy();
  });

  it('arrow keys move focus, selection and the visible format panel together', () => {
    setup();
    const openCode = screen.getByRole('tab', { name: 'OpenCode' });
    const hermes = screen.getByRole('tab', { name: 'Hermes' });
    const prompt = screen.getByRole('tab', { name: 'Prompt' });
    openCode.focus();
    for (const [from, key, to] of [
      [openCode, 'ArrowRight', hermes],
      [hermes, 'ArrowLeft', openCode],
      [openCode, 'ArrowLeft', prompt],
      [prompt, 'ArrowRight', openCode],
    ] as const) {
      fireEvent.keyDown(from, { key });
      expect(document.activeElement).toBe(to);
      expect(to.getAttribute('aria-selected')).toBe('true');
      expect(to.tabIndex).toBe(0);
      expect(from.getAttribute('aria-selected')).toBe('false');
      expect(from.tabIndex).toBe(-1);
      const output = screen.getByRole('tabpanel', { name: to.textContent ?? '' });
      expect(to.getAttribute('aria-controls')).toBe(output.id);
      expect(output.getAttribute('aria-labelledby')).toBe(to.id);
    }
  });

  it('the app and language fields appear only for Prompt', () => {
    setup();
    expect(screen.queryByLabelText('Your app')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Prompt' }));
    expect(field('Your app')).toBeTruthy();
    expect(field('Language or framework')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'OpenCode' }));
    expect(screen.queryByLabelText('Your app')).toBeNull();
  });

  it('the first note names the key variables to set', () => {
    setup({ ...EMPTY_JOBS, main: { modelId: hy4, route: 'nous' } });
    const items = document.querySelectorAll('.export-notes li');
    expect(items[0]?.textContent).toBe('Set NOUS_API_KEY yourself. Keys are never asked for here.');
  });

  it('the Copy button counts the blanks', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Copy with 3 blanks' })).toBeTruthy();
    cleanup();

    setup({ ...EMPTY_JOBS, main: { modelId: hy4, route: 'nous' } });
    expect(screen.getByRole('button', { name: 'Copy with 2 blanks' })).toBeTruthy();
    cleanup();

    setup({
      main: { modelId: hy4, route: 'nous' },
      fast: { modelId: astra, route: 'nous' },
      fallback: null,
    });
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
  });

  it('copied text uses angle brackets for blanks', async () => {
    setup();
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    await withClipboard(writeText, async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy with 3 blanks' }));
      await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
      const copied = writeText.mock.calls[0][0];
      expect(copied).toContain('<fast model>');
      expect(copied).not.toContain('⟦');
      expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy();
    });
    const code = codeText();
    expect(code).toContain('⟦fast model⟧');
    expect(code).not.toContain('<fast model>');
    expect(document.querySelectorAll('.export-blank')).toHaveLength(3);
  });

  it('a blocked clipboard selects the text instead', async () => {
    setup();
    const addRange = vi.fn<(range: Range) => void>();
    const previousGet = Object.getOwnPropertyDescriptor(window, 'getSelection');
    Object.defineProperty(window, 'getSelection', {
      configurable: true,
      value: () => ({ removeAllRanges: vi.fn(), addRange }),
    });
    const writeText = vi.fn<(text: string) => Promise<void>>().mockRejectedValue(new Error('blocked'));
    try {
      await withClipboard(writeText, async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Copy with 3 blanks' }));
        await waitFor(() =>
          expect(screen.getByRole('button', { name: 'Selected, press copy' })).toBeTruthy(),
        );
      });
      expect(addRange).toHaveBeenCalledTimes(1);
      expect(addRange.mock.calls[0][0].commonAncestorContainer.textContent).toContain('⟦fast model⟧');
    } finally {
      if (previousGet) Object.defineProperty(window, 'getSelection', previousGet);
      else Reflect.deleteProperty(window, 'getSelection');
    }
  });
});
