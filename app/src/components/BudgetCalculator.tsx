import type { BudgetInputs } from '../lib/types';

interface Props {
  inputs: BudgetInputs;
  onChange: (patch: Partial<BudgetInputs>) => void;
}

interface SliderProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  hint: string;
  onChange: (v: number) => void;
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}

function SliderControl({ id, label, value, min, max, step, hint, onChange }: SliderProps) {
  return (
    <div className="slider-control">
      <label htmlFor={`${id}-range`}>
        {label} <span className="slider-hint">{hint}</span>
      </label>
      <div className="slider-row">
        <input
          id={`${id}-range`}
          type="range"
          min={min}
          max={max}
          step={step}
          value={clamp(value, min, max)}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <input
          id={id}
          type="number"
          aria-label={`${label} (exact value)`}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </div>
    </div>
  );
}

export function BudgetCalculator({ inputs, onChange }: Props) {
  return (
    <section className="calculator" aria-label="Budget calculator">
      <h2>Budget calculator</h2>
      <div className="slider-grid">
        <SliderControl
          id="budget"
          label="Budget"
          hint="$"
          value={inputs.budget}
          min={1}
          max={500}
          step={1}
          onChange={(v) => onChange({ budget: clamp(v, 0.01, 1_000_000) })}
        />
        <SliderControl
          id="input-tokens"
          label="Input tokens / turn"
          hint=""
          value={inputs.inputTokens}
          min={1_000}
          max={200_000}
          step={500}
          onChange={(v) => onChange({ inputTokens: clamp(Math.round(v), 0, 100_000_000) })}
        />
        <SliderControl
          id="cache-hit"
          label="Cache hit"
          hint="%"
          value={inputs.cacheHitPct}
          min={0}
          max={100}
          step={1}
          onChange={(v) => onChange({ cacheHitPct: clamp(Math.round(v), 0, 100) })}
        />
        <SliderControl
          id="output-tokens"
          label="Output tokens / turn"
          hint=""
          value={inputs.outputTokens}
          min={0}
          max={50_000}
          step={100}
          onChange={(v) => onChange({ outputTokens: clamp(Math.round(v), 0, 100_000_000) })}
        />
      </div>
      <p className="formula">
        turn cost = cache% × in-tokens × cache-read price + (1 − cache%) × in-tokens × input
        price + out-tokens × output price · cache-read falls back to input price when absent
      </p>
    </section>
  );
}