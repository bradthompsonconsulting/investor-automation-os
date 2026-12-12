/**
 * Board 15 / Seller Workspace Part 3 -- Deal Calculator "Considering Offer" (formerly "Test Price").
 *
 * Offline. Vite serves scripts/harness/deal-calculator, which renders the REAL DealCalculator page in headless
 * Chromium. Every /.netlify/functions request is answered here and recorded; any other network request is aborted.
 *
 * Proves:
 *   1. The calculator says "Considering Offer" (panel label, primary bar, private help text) and shows no
 *      "Test Price" wording anywhere on the page.
 *   2. Typing a Considering Offer updates the preview: the bar shows the amount and the Spread changes from
 *      waiting to a calculated figure.
 *   3. Typing it causes zero saves: no write request of any kind (no Current Offer, no offer history, no note),
 *      no request beyond the underwriting-policy read, and no change to the browser draft. Nothing leaves the machine.
 *   4. (Jess GO 2026-11-30, privacy) A reload restores the other kept draft fields with the Considering Offer blank,
 *      and the figure is in no stored draft. An OLDER stored draft that still holds a Considering Offer opens with it
 *      blank, keeps its other fields, and the figure is erased from storage; the removal is reported only once verified.
 *   5. (Bones REVISE on 4595e11) When storage throws on, or silently ignores, that cleanup, a reload shows a warning that a
 *      private figure may remain in this browser (no amount), the Considering Offer stays blank, and ARV/Repairs restore.
 * Optional: SW3_WARNING_SCREENSHOT=<path> saves a screenshot of the warning (storage throwing).
 * Optional: SW3_SCREENSHOT=<path> saves a screenshot of the calculator with the new wording.
 */
const path = require('node:path');

const APP = path.resolve(__dirname, '..');
const FLOOR = 25;
let checks = 0;
let failures = 0;
function check(name, ok, detail) {
  checks += 1;
  if (!ok) failures += 1;
  console[ok ? 'log' : 'error'](`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`);
}

async function main() {
  const { createServer } = await import('vite');
  const react = (await import('@vitejs/plugin-react')).default;
  const { chromium } = require('playwright');
  const server = await createServer({
    root: APP, configFile: false, plugins: [react()], logLevel: 'error', clearScreen: false,
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
    optimizeDeps: { entries: ['scripts/harness/deal-calculator/index.html'],
      include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react-router-dom', 'lucide-react'] },
  });
  await server.listen();
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const browser = await chromium.launch();
  const log = [];
  const foreign = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, timezoneId: 'America/Chicago' });
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.startsWith(base) && !url.includes('/.netlify/functions/')) return route.continue();
      if (!url.includes('/.netlify/functions/')) { foreign.push(url); return route.abort(); }
      const fn = new URL(url).pathname.replace('/.netlify/functions/', '');
      log.push({ fn, method: route.request().method() });
      if (fn === 'ghl-underwriting-policy') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ values: [] }) });
      return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: `fixture does not model ${fn}` }) });
    });
    await page.goto(`${base}/scripts/harness/deal-calculator/index.html`, { timeout: 90000 });
    const T = (id) => page.getByTestId(id);
    await T('deal-calc-test-price-input').waitFor({ timeout: 60000 });
    const bar = async () => (await T('deal-calc-primary-bar').innerText()).replace(/\s+/g, ' ').trim();

    // 1 -- wording.
    const panelLabel = (await T('deal-calc-test-price-input').locator('xpath=preceding-sibling::div[1]').innerText()).trim();
    check('1 the input panel is labelled "Considering Offer"', panelLabel === 'Considering Offer', panelLabel);
    check('1 the primary bar names "Considering Offer"', /considering offer/i.test(await bar()), await bar());
    check('1 the private help text is shown',
      (await T('deal-calc-considering-offer-private').innerText()).trim()
        === 'Private: updates this preview. Never recorded as the Current Offer or added to offer history.');

    // 2 -- typing updates the preview. ARV and repairs first, so only the Considering Offer is missing.
    await T('deal-calc-arv-input').fill('300000');
    await T('deal-calc-repairs-quick-input').fill('41000');
    await page.waitForTimeout(300);
    const before = await bar();
    check('2 before typing: the bar waits for a Considering Offer', /No Considering Offer entered/.test(before), before);
    const writesBefore = log.length;
    const drafts = () => page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith('iaos-calculator-draft:')).map((k) => [k, localStorage.getItem(k)])));
    const draftsBefore = JSON.stringify(await drafts());
    await T('deal-calc-test-price-input').fill('150000');
    await page.waitForTimeout(300);
    const after = await bar();
    check('2 after typing: the bar shows the Considering Offer amount $150,000', /CONSIDERING OFFER \$150,000/i.test(after), after);
    check('2 after typing: the Spread is a calculated figure, no longer waiting',
      !/No Considering Offer entered/.test(after) && /SPREAD -?\$[\d,]+/i.test(after), after);
    const body = await page.locator('body').innerText();
    check('1 no "Test Price" wording anywhere on the page', !/test price/i.test(body), (body.match(/.{0,40}test price.{0,40}/i) || [])[0]);

    if (process.env.SW3_SCREENSHOT) await page.screenshot({ path: process.env.SW3_SCREENSHOT, fullPage: true });

    // 3 -- zero saves.
    const typingRequests = log.slice(writesBefore);
    check('3 typing the Considering Offer made no request at all (no Current Offer, no offer history, no note)', typingRequests.length === 0, typingRequests);
    check('3 the page sent no write of any kind', !log.some((r) => r.method !== 'GET' || /write|offer|note/i.test(r.fn)), log);
    const draftsAfter = await drafts();
    check('3 typing the Considering Offer changed no browser draft, and no draft holds it', JSON.stringify(draftsAfter) === draftsBefore && !/150000/.test(JSON.stringify(draftsAfter)), draftsAfter);

    // 4 -- reload: the other draft fields come back, the Considering Offer is blank.
    await page.reload({ timeout: 90000 });
    await T('deal-calc-test-price-input').waitFor({ timeout: 60000 });
    await page.waitForTimeout(300);
    const reloaded = { arv: await T('deal-calc-arv-input').inputValue(), rep: await T('deal-calc-repairs-quick-input').inputValue(), offer: await T('deal-calc-test-price-input').inputValue() };
    check('4 reload restores ARV and Repairs from the browser draft, with the Considering Offer blank', reloaded.arv === '300000' && reloaded.rep === '41000' && reloaded.offer === '', reloaded);
    check('4 after reload the bar waits for a Considering Offer again', /No Considering Offer entered/.test(await bar()), await bar());

    // 4b -- an older draft that still holds a Considering Offer (written before this change).
    const keys = Object.keys(await drafts());
    check('4b exactly one scratch draft is kept for this page', keys.length === 1 && keys[0].includes('scratch|'), keys);
    await page.evaluate((k) => { const d = JSON.parse(localStorage.getItem(k)); d.fields.testPrice = { value: '175000', base: { kind: 'none' } }; localStorage.setItem(k, JSON.stringify(d)); }, keys[0]);
    check('4b the planted older draft holds a Considering Offer of 175000', /175000/.test(JSON.stringify(await drafts())));
    await page.reload({ timeout: 90000 });
    await T('deal-calc-test-price-input').waitFor({ timeout: 60000 });
    await page.waitForTimeout(300);
    const older = { arv: await T('deal-calc-arv-input').inputValue(), rep: await T('deal-calc-repairs-quick-input').inputValue(), offer: await T('deal-calc-test-price-input').inputValue() };
    const storedOlder = await drafts();
    check('4b opening the older draft keeps ARV and Repairs, leaves the Considering Offer blank, and erases it from storage',
      older.arv === '300000' && older.rep === '41000' && older.offer === '' && !/175000/.test(JSON.stringify(storedOlder)) && Object.keys(storedOlder).length === 1, { older, storedOlder });
    const notices = async () => ({
      retained: (await T('deal-calc-private-retained').count()) ? (await T('deal-calc-private-retained').innerText()).trim() : null,
      erased: (await T('deal-calc-private-erased').count()) ? (await T('deal-calc-private-erased').innerText()).trim() : null,
    });
    const erasedNow = await notices();
    check('4b the verified cleanup is reported (removed from this browser), with no retention warning',
      erasedNow.erased === 'A private Considering Offer kept by an older draft was removed from this browser.' && erasedNow.retained === null, erasedNow);

    // 5 -- Bones REVISE on 4595e11: the cleanup fails. Storage passes the availability probe, then refuses the draft
    //      rewrite: it throws (QuotaExceededError), or silently ignores the write. Controlled per reload by sessionStorage.
    await page.addInitScript(() => {
      const set = Storage.prototype.setItem; const rm = Storage.prototype.removeItem;
      const failing = (s, k) => s === window.localStorage && String(k).startsWith('iaos-calculator-draft:') && !String(k).endsWith('probe') && window.sessionStorage.getItem('sw3-fail');
      Storage.prototype.setItem = function (k, v) { const m = failing(this, k); if (m === 'throw') throw new DOMException('quota', 'QuotaExceededError'); if (m === 'ignore') return; return set.call(this, k, v); };
      Storage.prototype.removeItem = function (k) { const m = failing(this, k); if (m === 'throw') throw new DOMException('blocked', 'SecurityError'); if (m === 'ignore') return; return rm.call(this, k); };
    });
    const reloadPage = async () => { await page.reload({ timeout: 90000 }); await T('deal-calc-test-price-input').waitFor({ timeout: 60000 }); await page.waitForTimeout(300); };
    const RETAINED = "A private Considering Offer from an older draft could not be removed from this browser's storage and may still be kept here. It is not shown on this screen and is never saved to GHL.";
    for (const mode of ['throw', 'ignore']) {
      const label = mode === 'throw' ? 'throws' : 'silently ignores the write';
      await page.evaluate((k) => { window.sessionStorage.removeItem('sw3-fail'); const d = JSON.parse(localStorage.getItem(k)); d.fields.testPrice = { value: '175000', base: { kind: 'none' } }; localStorage.setItem(k, JSON.stringify(d)); }, keys[0]);
      await page.evaluate((m) => window.sessionStorage.setItem('sw3-fail', m), mode);
      await reloadPage();
      const n = await notices();
      const screen = { arv: await T('deal-calc-arv-input').inputValue(), rep: await T('deal-calc-repairs-quick-input').inputValue(), offer: await T('deal-calc-test-price-input').inputValue() };
      const shown = await page.locator('body').innerText();
      const raw = await drafts();
      check(`5 storage ${label}: after reload the page warns that a private figure may remain in this browser, and claims no removal`,
        n.retained === RETAINED && n.erased === null, n);
      check(`5 storage ${label}: Considering Offer blank, ARV and Repairs restored, and the amount appears nowhere on the page`,
        screen.offer === '' && screen.arv === '300000' && screen.rep === '41000' && !/175,?000/.test(shown), { screen, hit: (shown.match(/.{0,30}175,?000.{0,30}/) || [])[0] });
      check(`5 storage ${label}: the warning is honest -- the browser record really still holds the figure`, /175000/.test(JSON.stringify(raw)), raw);
      if (mode === 'throw' && process.env.SW3_WARNING_SCREENSHOT) await page.screenshot({ path: process.env.SW3_WARNING_SCREENSHOT, fullPage: true });
      await page.evaluate(() => window.sessionStorage.removeItem('sw3-fail'));
      await reloadPage();
      const healed = { n: await notices(), raw: await drafts(), offer: await T('deal-calc-test-price-input').inputValue() };
      check(`5 storage ${label}, then working again: the next reload erases it, verifies, and reports the removal`,
        healed.n.erased !== null && healed.n.retained === null && !/175000/.test(JSON.stringify(healed.raw)) && healed.offer === '', healed);
    }
    check('3 no request left the machine, no write was sent and no page errors',
      foreign.length === 0 && pageErrors.length === 0 && !log.some((r) => r.method !== 'GET'), { foreign, pageErrors, log });
  } catch (e) {
    console.error(e);
    failures += 1;
  }
  await browser.close().catch(() => {});
  await server.close().catch(() => {});
  console.log(`checksRun=${checks} failures=${failures} floor=${FLOOR}`);
  if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(1); }
  console.log(`\nSW3 Considering Offer: ${checks - failures}/${checks} checks passed`);
  process.exit(failures ? 1 : 0);
}
main();
