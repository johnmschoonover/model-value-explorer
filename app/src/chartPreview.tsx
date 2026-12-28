import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { StarChart } from './components/StarChart';
import { models } from './lib/data';
import { priceModels } from './lib/range';

const inputs = { budget: 40, turns: 1_000, inputTokens: 30_000, cacheHitPct: 80, outputTokens: 2_000 };
const floor = 45;
const points = priceModels(models, 'cheapest', inputs, floor);

function ChartPreview() {
  const [selectedId, setSelectedId] = useState<string | null>('google/gemini-helium');
  return (
    <>
      <header><h1>Model Value Explorer</h1></header>
      <main>
        <StarChart
          points={points}
          budget={inputs.budget}
          floor={floor}
          turns={inputs.turns}
          selectedId={selectedId}
          onBudget={() => {}}
          onFloor={() => {}}
          onSelect={setSelectedId}
        />
      </main>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('Model Value Explorer: #root element missing from chart.html');

createRoot(root).render(
  <StrictMode>
    <ChartPreview />
  </StrictMode>,
);
