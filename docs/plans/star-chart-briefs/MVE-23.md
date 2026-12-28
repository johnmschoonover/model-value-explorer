# MVE-23: Browser tests for the star chart

<!-- board: model_value_explorer | profile: coder | model: homelab_auto | max runtime: 90m -->

Goal: test the finished page in a real browser: dragging, touch, keyboard and Copy, at three screen sizes.

This card has its **own branch**, `test/star-chart-browser`. Use it instead of a branch named after the card.
Never push to `feat/star-chart`.

## Setup (paste exactly)
```bash
export PATH=$HOME/.local/bin:$PATH
cd ~/projects/model-value-explorer && git fetch origin
BASE=origin/feat/star-chart
git rev-parse -q --verify origin/test/star-chart-browser >/dev/null && BASE=origin/test/star-chart-browser
[ -d ~/git/wt/mve-browser ] || git worktree add -B test/star-chart-browser ~/git/wt/mve-browser "$BASE"
cd ~/git/wt/mve-browser
test "$(git rev-parse --abbrev-ref HEAD)" = "test/star-chart-browser" || { echo WRONG-BRANCH; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo PARTIAL-WORK; git status --short; }
cd app && ([ -d node_modules ] || npm ci) && npm test
export PW_CHROMIUM=$HOME/.cache/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-linux64/chrome-headless-shell
test -x "$PW_CHROMIUM" || echo NO-CHROMIUM
```
On WRONG-BRANCH or NO-CHROMIUM, stop and block the card. PARTIAL-WORK means an earlier attempt at this card was cut off:
read `git diff` and carry on from there.

## Scope
New: `app/playwright.config.ts`, `app/e2e/star-chart.spec.ts`. Changed: `app/package.json`, `app/package-lock.json`.
Nothing in `app/src`, no CI files.

## Do
1. `npm install -D --save-exact @playwright/test@1.66.1`. Do not run `playwright install`: use the browser above.
2. Add the script `"test:browser": "playwright test"`.
3. In the config: `testDir: './e2e'`, `workers: 1`, `retries: 0`, `reporter: 'line'`,
   `outputDir: './node_modules/.cache/playwright'`, `use.baseURL: 'http://127.0.0.1:4181'`,
   `use.launchOptions.executablePath: process.env.PW_CHROMIUM`, and
   `webServer: { command: 'npm run build && npx vite preview --host 127.0.0.1 --port 4181 --strictPort', url: 'http://127.0.0.1:4181', reuseExistingServer: false }`.
4. Three projects: `phone` 375x812 with `hasTouch: true`, `tablet` 768x1024, `desktop` 1440x900.

## How to find things
- Read `StarChart.tsx`, `ControlBar.tsx`, `ExportPanel.tsx`, `App.tsx` and `lib/urlState.ts` first. If names here differ
  from the code, follow the code.
- Limits: `getByRole('slider', { name: 'Budget' })` and `{ name: 'Minimum AA index' }`. Their value is `aria-valuenow`.
  Drag from the centre of `[data-limit="budget"] .star-chart-limit-handle` (or `"score"`).
- Control bar fields are labelled `Budget, $` and `Minimum AA index`; use `{ exact: true }`.
- Points: `[data-point-id]`, with `data-in-range` and `data-frontier` set to `true` or `false`.
- Pareto line: `[data-frontier-line]`. Side panel tabs: `Models in range` and `Use them`.
- Real touch needs the browser's own events, because `page.mouse` is not touch:
  ```ts
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  // several 'touchMove' events, then { type: 'touchEnd', touchPoints: [] }
  ```
- For Copy: `context.grantPermissions(['clipboard-read', 'clipboard-write'])`, then read `navigator.clipboard.readText()`.

## Tests to write, with these names
On every size:
- `lowering the budget fades models and redraws the Pareto line`
- `raising the minimum score removes models from the list`
- `arrow keys move each limit`
- `limits survive a reload through the link`
- `the page never scrolls sideways`
- `the page makes no requests to other hosts`

Phone only:
- `touch dragging a limit handle moves the limit and does not scroll the page`
- `touch dragging the empty chart scrolls the page`

Desktop only:
- `choosing a model fills the config and Copy puts it on the clipboard`
- `each export format shows different text`

Check what a person would notice: a value that changed, a model that left the list, text on the clipboard. Never only that
an element exists. Compare before and after rather than hard-coding prices, because the data is refreshed. The link updates
after a short delay, so wait for the URL with `expect.poll`, never a fixed sleep.

## If the page itself is wrong
Do not change `app/src`. Keep the correct test, mark it `test.fail()` with a one-line reason, and report the defect with
steps to reproduce. Use this only for a defect you have confirmed by hand, never for a test you could not get working.

## Prove the tests work
In turn, break these in `app/src` by hand, check that at least one test fails, then undo with `git checkout -- app/src`:
the `onPointerMove` handler, the `touchstart` listener, and the `onKeyDown` handler, all in `StarChart.tsx`.

## Rules
- TypeScript: no `any`, no `@ts-ignore`. No comments that say what code does.
- If the same check still fails after two real attempts, stop. Block the card with the exact error and what you tried.
- Commands over 7 minutes are killed. Run anything long in the background with a log file.

## Done when
```bash
cd ~/git/wt/mve-browser/app && npm test && npm run build && npm run test:browser
cd .. && git diff --check && git diff --stat origin/feat/star-chart -- app/src
```
Every npm command exits 0, all the named tests exist, and the last command prints nothing.

## Finish
1. Commit in small steps with conventional messages. Add files by name, never `git add -A` or `git add .`
2. `git push -u origin test/star-chart-browser`. Never force.
3. This must print CLEAN before you complete the card. Keep the worktree: the reviewer needs it.
   ```bash
   git fetch -q origin && [ -z "$(git status --porcelain)" ] && [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/test/star-chart-browser)" ] && echo CLEAN
   ```
4. Report as metadata: `branch`, `head_sha`, `commits`, `tests_run`, `tests_passed`, `failing_test_ids` (exact names),
   `page_defects`, `breaks_caught`.
