import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { StarChart } from './components/StarChart';
import { models } from './lib/data';
import { priceModels } from './lib/range';

const inputs = { turns: 1_000, inputTokens: 30_000, cacheHitPct: 80, outputTokens: 2_000 };

function ChartPreview() {
  const [budget, setBudget] = useState(40);
  const [floor, setFloor] = useState(45);
  const [selectedId, setSelectedId] = useState<string | null>('google/gemini-helium');
  const points = priceModels(models, 'cheapest', { ...inputs, budget }, floor);
  return (
    <>
      <header><h1>Model Value Explorer</h1></header>
      <main>
        <StarChart
          points={points}
          budget={budget}
          floor={floor}
          turns={inputs.turns}
          selectedId={selectedId}
          onBudget={setBudget}
          onFloor={setFloor}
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
