import { expect, test, type Locator, type Page } from '@playwright/test';

type LimitName = 'Budget' | 'Minimum AA index';
type LimitKey = 'budget' | 'score';

interface Dot {
  id: string;
  x: number;
  y: number;
  inRange: boolean;
  frontier: boolean;
  opacity: string;
}

interface Spot {
  x: number;
  y: number;
}

const FORMATS = ['OpenCode', 'Hermes', 'LiteLLM', 'Prompt'];
const CLIPBOARD_BLANKS = /⟦([^⟦⟧]+)⟧/g;

function slider(page: Page, name: LimitName): Locator {
  return page.getByRole('slider', { name, exact: true });
}

function fieldFor(page: Page, label: string): Locator {
  return page.getByRole('spinbutton', { name: label, exact: true });
}

function limitValue(page: Page, name: LimitName): () => Promise<number> {
  return async () => Number(await slider(page, name).getAttribute('aria-valuenow'));
}

function fieldValue(page: Page, label: string): () => Promise<number> {
  return async () => Number(await fieldFor(page, label).inputValue());
}

function scrollY(page: Page): () => Promise<number> {
  return async () => page.evaluate(() => window.scrollY);
}

async function waitForChart(page: Page): Promise<void> {
  await expect(page.locator('.star-chart-frame')).toBeVisible();
  await expect
    .poll(async () => {
      const frame = await page.locator('.star-chart-frame').boundingBox();
      const svg = await page.locator('.star-chart-frame svg').boundingBox();
      return frame !== null && svg !== null && Math.abs(frame.width - svg.width) < 1 ? svg.width : 0;
    })
    .toBeGreaterThan(0);
}

async function openChart(page: Page): Promise<void> {
  await page.goto('/');
  await waitForChart(page);
}

async function dots(page: Page): Promise<Dot[]> {
  return page.evaluate((): Dot[] =>
    Array.from(document.querySelectorAll('[data-point-id]')).flatMap((group) => {
      const dot = group.querySelector('.star-chart-dot');
      if (dot === null) return [];
      const box = dot.getBoundingClientRect();
      return [
        {
          id: group.getAttribute('data-point-id') ?? '',
          x: box.x + box.width / 2,
          y: box.y + box.height / 2,
          inRange: group.getAttribute('data-in-range') === 'true',
          frontier: group.getAttribute('data-frontier') === 'true',
          opacity: dot.getAttribute('opacity') ?? '',
        },
      ];
    }),
  );
}

async function dotById(page: Page, id: string): Promise<Dot> {
  const found = (await dots(page)).find((dot) => dot.id === id);
  if (found === undefined) throw new Error(`no point on the chart with id ${id}`);
  return found;
}

async function frontierShape(page: Page): Promise<string> {
  return page.evaluate(() => {
    const line = document.querySelector('[data-frontier-line]');
    return line === null ? 'absent' : (line.getAttribute('d') ?? '');
  });
}

async function fitList(page: Page): Promise<string[]> {
  return page.locator('#panel-range table tbody tr td:first-child button').allInnerTexts();
}

async function handleCentre(page: Page, limit: LimitKey): Promise<Spot> {
  const box = await page.locator(`[data-limit="${limit}"] .star-chart-limit-handle`).boundingBox();
  if (box === null) throw new Error(`no ${limit} limit handle on the chart`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function dragLimit(page: Page, limit: LimitKey, target: Spot): Promise<void> {
  const start = await handleCentre(page, limit);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step += 1) {
    await page.mouse.move(
      start.x + ((target.x - start.x) * step) / 8,
      start.y + ((target.y - start.y) * step) / 8,
    );
  }
  await page.mouse.up();
}

async function touchDrag(page: Page, from: Spot, to: Spot): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let step = 1; step <= 8; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: from.x + ((to.x - from.x) * step) / 8, y: from.y + ((to.y - from.y) * step) / 8 }],
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function emptyChartSpot(page: Page): Promise<Spot> {
  const spot = await page.evaluate((): Spot | null => {
    const frame = document.querySelector('.star-chart-frame');
    if (frame === null) return null;
    const box = frame.getBoundingClientRect();
    const taken = Array.from(document.querySelectorAll('.star-chart-dot, .star-chart-limit-handle')).map(
      (el) => el.getBoundingClientRect(),
    );
    const top = Math.max(box.top, 24);
    const bottom = Math.min(box.bottom, window.innerHeight - 24);
    for (let y = top + 12; y <= bottom - 12; y += 8) {
      for (let x = Math.max(box.left, 24) + 12; x <= Math.min(box.right, window.innerWidth - 24) - 12; x += 8) {
        const clear = taken.every(
          (other) => x < other.left - 24 || x > other.right + 24 || y < other.top - 24 || y > other.bottom + 24,
        );
        if (clear) return { x, y };
      }
    }
    return null;
  });
  if (spot === null) throw new Error('no empty part of the chart is inside the viewport');
  return spot;
}

async function openUseThem(page: Page): Promise<Locator> {
  await page.goto('/');
  const tab = page.getByRole('tab', { name: /^Use them/ });
  await expect(tab).toHaveAttribute('aria-selected', 'false');
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  return page.locator('pre.export-code');
}

async function chooseMainModel(page: Page): Promise<string> {
  const menu = page.getByRole('combobox', { name: 'Main model', exact: true });
  await expect(menu).toBeEnabled();
  const value = await menu.locator('optgroup[label="In your range"] option').first().getAttribute('value');
  if (value === null || value === '') throw new Error('the Main model menu has no model in range');
  await menu.selectOption(value);
  return value;
}

test('lowering the budget fades models and redraws the Pareto line', async ({ page }) => {
  await openChart(page);
  const budgetBefore = await limitValue(page, 'Budget')();
  const lineBefore = await frontierShape(page);
  const fitsBefore = await fitList(page);
  const inRangeBefore = (await dots(page)).filter((dot) => dot.inRange).map((dot) => dot.id);
  const frontier = (await dots(page))
    .filter((dot) => dot.frontier && dot.inRange)
    .sort((a, b) => a.x - b.x);
  expect(frontier.length).toBeGreaterThanOrEqual(2);
  const leaving = frontier[frontier.length - 1];
  const staying = frontier[frontier.length - 2];
  expect(leaving.opacity).toBe('1');

  await dragLimit(page, 'budget', { x: (leaving.x + staying.x) / 2, y: (await handleCentre(page, 'budget')).y });

  await expect.poll(limitValue(page, 'Budget')).toBeLessThan(budgetBefore);
  await expect.poll(async () => (await dotById(page, leaving.id)).inRange).toBe(false);
  const gone = await dotById(page, leaving.id);
  expect(gone.opacity).toBe('0.24');
  expect(gone.frontier).toBe(false);
  expect((await dotById(page, staying.id)).inRange).toBe(true);
  await expect.poll(() => frontierShape(page)).not.toBe(lineBefore);
  const stillIn = new Set(
    (await dots(page))
      .filter((dot) => dot.inRange)
      .map((dot) => dot.id),
  );
  const dropped = inRangeBefore.filter((id) => !stillIn.has(id));
  expect(dropped).toContain(leaving.id);
  expect(dropped.length).toBeGreaterThanOrEqual(1);
  const fitsAfter = await fitList(page);
  expect(fitsAfter.length).toBeLessThan(fitsBefore.length);
  expect(await page.locator('.star-chart p[role="status"]').innerText()).toContain(
    `$${await limitValue(page, 'Budget')()}`,
  );
});

test('raising the minimum score removes models from the list', async ({ page }) => {
  await openChart(page);
  const floorBefore = await limitValue(page, 'Minimum AA index')();
  const fitsBefore = await fitList(page);
  expect(fitsBefore.length).toBeGreaterThanOrEqual(2);
  const sorted = (await dots(page))
    .filter((dot) => dot.inRange)
    .sort((a, b) => b.y - a.y);
  const lowest = sorted[0];
  const runnerUp = sorted.find((dot) => dot.y < lowest.y - 12);
  if (runnerUp === undefined) throw new Error('no two in-range models sit far enough apart to raise the floor past one');

  await dragLimit(page, 'score', { x: (await handleCentre(page, 'score')).x, y: (lowest.y + runnerUp.y) / 2 });

  await expect.poll(limitValue(page, 'Minimum AA index')).toBeGreaterThan(floorBefore);
  await expect.poll(async () => (await dotById(page, lowest.id)).inRange).toBe(false);
  expect((await dotById(page, runnerUp.id)).inRange).toBe(true);
  const fitsAfter = await fitList(page);
  expect(fitsAfter.length).toBe(fitsBefore.length - 1);
  expect(fitsAfter[0]).toBe(fitsBefore[0]);
  expect(fitsAfter.every((name) => fitsBefore.includes(name))).toBe(true);
  expect(await page.locator('.range-panel h4').innerText()).toContain(`${fitsAfter.length} models fit`);
});

test('arrow keys move each limit', async ({ page }) => {
  await openChart(page);
  const budgetBefore = await limitValue(page, 'Budget')();
  const budgetFieldBefore = await fieldValue(page, 'Budget, $')();
  expect(budgetFieldBefore).toBe(budgetBefore);
  await slider(page, 'Budget').focus();
  await expect(slider(page, 'Budget')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect.poll(limitValue(page, 'Budget')).toBeGreaterThan(budgetBefore);
  await expect.poll(fieldValue(page, 'Budget, $')).toBeGreaterThan(budgetFieldBefore);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(limitValue(page, 'Budget')).toBe(budgetBefore);
  await expect.poll(fieldValue(page, 'Budget, $')).toBe(budgetFieldBefore);

  const floorBefore = await limitValue(page, 'Minimum AA index')();
  const floorFieldBefore = await fieldValue(page, 'Minimum AA index')();
  await slider(page, 'Minimum AA index').focus();
  await expect(slider(page, 'Minimum AA index')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect.poll(limitValue(page, 'Minimum AA index')).toBe(floorBefore + 1);
  await expect.poll(fieldValue(page, 'Minimum AA index')).toBe(floorFieldBefore + 1);
  await page.keyboard.press('ArrowDown');
  await expect.poll(limitValue(page, 'Minimum AA index')).toBe(floorBefore);
  await expect.poll(fieldValue(page, 'Minimum AA index')).toBe(floorFieldBefore);
});

test('limits survive a reload through the link', async ({ page }) => {
  await openChart(page);
  const fitsDefault = await fitList(page);
  await fieldFor(page, 'Budget, $').fill('9');
  await fieldFor(page, 'Minimum AA index').fill('62');
  await expect.poll(() => new URL(page.url()).searchParams.get('budget')).toBe('9');
  await expect.poll(() => new URL(page.url()).searchParams.get('floor')).toBe('62');
  const link = page.url();
  const fitsTyped = await fitList(page);
  expect(fitsTyped.length).toBeLessThan(fitsDefault.length);

  await page.reload();
  await waitForChart(page);
  await expect.poll(limitValue(page, 'Budget')).toBe(9);
  await expect.poll(limitValue(page, 'Minimum AA index')).toBe(62);
  expect(await fitList(page)).toEqual(fitsTyped);
  expect(new URL(page.url()).searchParams.get('floor')).toBe('62');

  const opened = await page.context().newPage();
  await opened.goto(link);
  await expect(slider(opened, 'Budget')).toHaveAttribute('aria-valuenow', '9');
  await expect(fieldFor(opened, 'Minimum AA index')).toHaveValue('62');
  expect(await fitList(opened)).toEqual(fitsTyped);
  await opened.close();
});

test('the page never scrolls sideways', async ({ page }) => {
  await openChart(page);
  const sideways = async () =>
    page.evaluate(() => ({
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      bodyOverflow: document.body.scrollWidth - document.documentElement.clientWidth,
      scrollX: window.scrollX,
    }));
  expect(await sideways()).toEqual({ pageOverflow: 0, bodyOverflow: 0, scrollX: 0 });

  await page.mouse.move(400, 400);
  await page.mouse.wheel(700, 0);
  await page.evaluate(() => window.scrollTo(9999, 0));
  expect(await sideways()).toEqual({ pageOverflow: 0, bodyOverflow: 0, scrollX: 0 });

  const frame = await page.locator('.star-chart-frame').boundingBox();
  if (frame === null) throw new Error('the chart frame has no size');
  const budgetBefore = await limitValue(page, 'Budget')();
  const handleY = (await handleCentre(page, 'budget')).y;
  await dragLimit(page, 'budget', { x: frame.x + frame.width - 2, y: handleY });
  const budgetAtRight = await limitValue(page, 'Budget')();
  expect(budgetAtRight).toBeGreaterThan(budgetBefore);
  expect(await sideways()).toEqual({ pageOverflow: 0, bodyOverflow: 0, scrollX: 0 });
  await dragLimit(page, 'budget', { x: frame.x + 2, y: handleY });
  expect(await limitValue(page, 'Budget')()).toBeLessThan(budgetAtRight);
  expect(await sideways()).toEqual({ pageOverflow: 0, bodyOverflow: 0, scrollX: 0 });
});

test('the page makes no requests to other hosts', async ({ page }) => {
  const hosts = new Set<string>();
  const sockets: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.protocol === 'http:' || url.protocol === 'https:') hosts.add(url.host);
  });
  page.on('websocket', (socket) => sockets.push(socket.url()));

  await openChart(page);
  await page.getByRole('tab', { name: /^Use them/ }).click();
  await chooseMainModel(page);
  await page.getByRole('tab', { name: 'Prompt', exact: true }).click();
  await page.getByRole('button', { name: 'Clear limits' }).click();
  await expect.poll(limitValue(page, 'Minimum AA index')).toBe(0);
  await page.reload();
  await waitForChart(page);
  await dragLimit(page, 'budget', {
    x: (await handleCentre(page, 'budget')).x - 40,
    y: (await handleCentre(page, 'budget')).y,
  });

  expect([...hosts]).toEqual(['127.0.0.1:4181']);
  expect(sockets).toEqual([]);
});

test('touch dragging a limit handle moves the limit and does not scroll the page', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'only the phone project has touch enabled');
  await openChart(page);
  await page.evaluate(() => window.scrollTo(0, 240));
  await expect.poll(scrollY(page)).toBe(240);
  const floorBefore = await limitValue(page, 'Minimum AA index')();
  const fitsBefore = await fitList(page);
  const handle = await handleCentre(page, 'score');

  await touchDrag(page, handle, { x: handle.x, y: handle.y - 90 });

  await expect.poll(limitValue(page, 'Minimum AA index')).toBeGreaterThan(floorBefore);
  expect(await scrollY(page)()).toBe(240);
  await expect.poll(async () => (await fitList(page)).length).toBeLessThan(fitsBefore.length);
});

test('touch dragging the empty chart scrolls the page', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone', 'only the phone project has touch enabled');
  await openChart(page);
  const limitsBefore = [await limitValue(page, 'Budget')(), await limitValue(page, 'Minimum AA index')()];
  const spot = await emptyChartSpot(page);

  await touchDrag(page, spot, { x: spot.x, y: spot.y - 150 });

  await expect.poll(scrollY(page)).toBeGreaterThan(0);
  expect(await Promise.all([limitValue(page, 'Budget')(), limitValue(page, 'Minimum AA index')()])).toEqual(
    limitsBefore,
  );
});

test('choosing a model fills the config and Copy puts it on the clipboard', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the export panel is only exercised on the desktop project');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const code = await openUseThem(page);
  const provider = page.getByRole('combobox', { name: 'Main provider', exact: true });
  await expect(provider).toHaveValue('');
  const empty = await code.innerText();
  const value = await chooseMainModel(page);
  expect(empty).not.toContain(value);

  await expect(code).toContainText(value);
  await expect(provider).not.toHaveValue('');
  const filled = await code.innerText();
  const copy = page.locator('.export-file .copy-button');
  await expect(copy).toHaveText(/^Copy/);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('');

  await copy.click();
  await expect(copy).toHaveText('Copied');
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  expect(clip).toContain(value);
  expect(clip).toBe(filled.replace(CLIPBOARD_BLANKS, '<$1>'));
});

test('each export format shows different text', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the export panel is only exercised on the desktop project');
  const code = await openUseThem(page);
  const value = await chooseMainModel(page);
  const texts = new Map<string, string>();
  const files = new Map<string, string>();

  for (const format of FORMATS) {
    const tab = page.getByRole('tab', { name: format, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expect(code).toContainText(value);
    texts.set(format, await code.innerText());
    files.set(format, await page.locator('.export-file code').innerText());
  }

  expect(new Set(texts.values()).size).toBe(FORMATS.length);
  expect(new Set(files.values()).size).toBe(FORMATS.length);
  await expect(page.getByLabel('Your app', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Language or framework', { exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'OpenCode', exact: true }).click();
  await expect(page.getByLabel('Your app', { exact: true })).toHaveCount(0);
  expect(texts.get('OpenCode') ?? '').toContain('{');
});
