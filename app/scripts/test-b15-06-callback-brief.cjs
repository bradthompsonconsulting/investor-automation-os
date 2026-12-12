/**
 * B15-06 / INV-151 (Captain GO 2026-12-04) -- the compact callback brief with one clear next action. The REAL app against a
 * LOCAL walk server (fictional Alex Morgan, two deals; in-memory writes; nothing leaves the machine):
 *
 *   node scripts/harness/seller-call-resume-walk/serve.cjs <port>
 *   node scripts/test-b15-06-callback-brief.cjs <port>        (5173-5179 is refused; BRIEF_SHOTS=<folder> saves screenshots)
 *
 * F  it fits: at laptop sizes the brief takes at most half the screen, and Continue conversation is visible without scrolling
 * O  one next action: Continue conversation is the only filled button in the question area, and it names its destination
 * 1  each fact once: at every laptop size the price, callback time and reason each appear once on the WHOLE opening screen
 *    (not just the brief); the property is named; a missing confirmation is stated; the last outcome stays in the history
 * C  Continue lands on the named question of the SAME deal, folds the brief, and writes nothing; the brief can be reopened
 * D  the other deal shows only its own facts
 *
 * CONTROL=destination|write|prominence|repeat-price|repeat-line breaks the app's own code AS SERVED to the browser (no file changes); the run must fail.
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const APP = path.resolve(__dirname, '..');
const { chromium } = createRequire(path.join(APP, 'package.json'))('playwright');
const PORT = Number(process.argv[2]);
if (!Number.isInteger(PORT) || (PORT >= 5173 && PORT <= 5179)) { console.error('FAIL  give your own walk server\'s port (not 5173-5179)'); process.exit(2); }
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.BRIEF_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const SHOTS_ONLY = process.env.SHOTS_ONLY === '1';   // the "before" pictures, on a build without the new brief
const CONTACT = 'alexMorganContact', A = 'alexMorgan-juniper', B = 'alexMorgan-cedar';
const LAPTOPS = [[1366, 768], [1440, 900], [1536, 864]];
const GO = 'go(QUESTIONS.findIndex((x) => x.id === id));';
const SC = '/src/components/SellerConversation.tsx', PAGE = '/src/pages/SellerCallWorkspace.tsx';
const CONTROLS = {
  destination: [SC, GO, 'go(0);'],
  write: [SC, GO, `${GO} void finish.scheduleCallback("2026-12-04T17:00:00.000Z");`],
  prominence: [SC, '"data-brief-open":', '"data-control":'],
  'repeat-price': [SC, 'short.price && !short.price.onRecord', 'short.price'],
  'repeat-line': [PAGE, 'briefState === "none"', 'true'],
};
const CONTROL = process.env.CONTROL || '';
if (CONTROL && !CONTROLS[CONTROL]) { console.error(`FAIL  unknown control ${CONTROL}`); process.exit(2); }
let applied = 0;
const FLOOR = 23;
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d).slice(0, 700)}`}`); } };

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('dialog', (d) => d.accept().catch(() => {}));
  const wait = (ms) => page.waitForTimeout(ms);
  if (CONTROL) await page.route((u) => u.pathname === CONTROLS[CONTROL][0], async (route) => {
    const res = await route.fetch(), body = await res.text(), [, find, put] = CONTROLS[CONTROL];
    if (body.split(find).length !== 2) { console.error(`FAIL  control ${CONTROL} found ${body.split(find).length - 1} places to change, not 1`); process.exit(3); }
    applied++; await route.fulfill({ response: res, body: body.replace(find, () => put) });
  });
  const st = () => page.evaluate(() => fetch('/__walk/state').then((r) => r.json()));
  /* From this process's real clock: the page's own Date may already be shifted. */
  const clock = (at) => page.evaluate((off) => { localStorage.setItem('walkClockOffsetMs', String(off)); }, at - Date.now());
  const openDeal = async (deal) => { await page.goto(`${BASE}/contacts/${CONTACT}/seller-call?deal=${deal}`, { timeout: 120000 }); await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await wait(1800); };
  const nav = async (id) => { await page.getByTestId(`sc-nav-${id}`).click(); await wait(250); };
  const text = async (id) => ((await page.getByTestId(id).first().innerText()) || '').replace(/\s+/g, ' ').trim();

  const times = (s, re) => (s.match(re) || []).length;
  /** Everything a person can read on the screen right now: text and field values, without scrolling (the test server's own
      control box is left out). */
  const onScreen = () => page.evaluate(() => {
    const out = [], inView = (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const e = n.parentElement;
      if (!n.data.trim() || !e || e.closest('#walk-controls, script, style') || !e.checkVisibility({ visibilityProperty: true })) continue;
      const g = document.createRange(); g.selectNodeContents(n);
      if (inView(g.getBoundingClientRect())) out.push(n.data.trim());
    }
    for (const f of document.querySelectorAll('input, textarea')) if (f.checkVisibility({ visibilityProperty: true }) && inView(f.getBoundingClientRect())) out.push(f.value);
    return out.join(' | ');
  });

  // The call on Wednesday Dec 2, then the callback on Friday Dec 4 at 9:55 AM Central.
  await page.goto(`${BASE}/__walk/state`); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); return fetch('/__walk/reset', { method: 'POST' }); });
  await clock(Date.parse('2026-12-02T18:00:00.000Z'));
  await openDeal(A);
  await page.getByTestId('sc-field-opening-response').fill('Alex picked up. Inherited the house from an aunt and is open to selling.');
  await nav('price'); await page.getByTestId('sc-field-price-amount').fill('450000'); await page.getByTestId('sc-next').click(); await wait(2500);
  await nav('condition'); await page.getByTestId('sc-field-condition-overall').fill('Roof replaced in 2019. Has never had the foundation checked.'); await page.getByTestId('sc-dont-know').click(); await wait(300);
  await nav('reason'); await page.getByTestId('sc-field-reason-reason').fill('Inherited from her aunt; lives in Dallas and does not want to manage it.');
  await nav('summary');
  await page.getByTestId('sc-research-permission-yes').check();
  await page.getByTestId('sc-research-date').fill('2026-12-04'); await page.getByTestId('sc-research-time').selectOption('10:00');
  await page.getByTestId('sc-research-finish').click(); await page.waitForURL((u) => u.pathname === '/dashboard', { timeout: 30000 }); await wait(800);
  await clock(Date.parse('2026-12-04T15:55:00.000Z'));

  for (const [w, h] of LAPTOPS) {
    await page.setViewportSize({ width: w, height: h });
    await openDeal(A);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `brief-${w}x${h}.png`) });
    if (SHOTS_ONLY) continue;
    const m = await page.evaluate(() => {
      const b = document.querySelector('[data-testid="sc-resume"]').getBoundingClientRect(), g = document.querySelector('[data-testid="sc-resume-go"]').getBoundingClientRect();
      return { top: Math.round(b.top), height: Math.round(b.height), goBottom: Math.round(g.bottom), screen: innerHeight };
    });
    check(`F ${w}x${h}: the brief takes at most half the screen`, m.height <= m.screen / 2, m);
    check(`F ${w}x${h}: Continue conversation is on screen without scrolling`, m.goBottom <= m.screen, m);
    const seen = await onScreen();
    const n = { price: times(seen, /450,?000/g), callback: times(seen, /Dec 4|12\/0?4\/2026|2026-12-04/g), reason: times(seen, /Inherited from her aunt/g) };
    check(`1 ${w}x${h}: the whole opening screen shows the price, callback time and reason once each`, n.price === 1 && n.callback === 1 && n.reason === 1, n);
  }
  if (SHOTS_ONLY) { await browser.close(); console.log('screenshots only'); process.exit(0); }

  await page.setViewportSize({ width: 1440, height: 900 });
  await openDeal(A);
  check('F the callback is opened on Friday Dec 4 at 9:55 AM Central', Math.abs((await page.evaluate(() => Date.now())) - Date.parse('2026-12-04T15:55:00.000Z')) < 5 * 60000, await page.evaluate(() => new Date().toISOString()));
  const brief = await text('sc-resume');
  check('O the next action names its destination', (await text('sc-resume-go')) === 'Continue conversation: Property verification', await text('sc-resume-go'));
  const filled = await page.evaluate(() => [...document.querySelectorAll('[data-testid="sc-card"] button, [data-testid="deal-next-step"] button, [data-testid="deal-next-step"] a')]
    .filter((b) => { const c = getComputedStyle(b).backgroundColor; return b.offsetParent !== null && (c === 'rgb(0, 92, 230)' || c === 'rgb(125, 226, 239)' || /^rgba\(30, 200, 255/.test(c)); }).map((b) => b.textContent.trim()));
  check('O it is the only filled next control in the question and the suggested-step row', filled.length === 1 && /^Continue conversation/.test(filled[0]), filled);
  check('1 the seller and property are named', /Alex Morgan/.test(brief) && /412 Juniper St/.test(brief), brief);
  check('1 the one price on screen is the deal bar\'s Seller price', /Seller price\s*\$450,000/i.test(await text('seller-call-sticky-bar')));
  check('1 the missing property confirmation is stated', /The property is not confirmed for this deal yet/.test(brief), brief);
  check('1 the rest of the previous conversation is closed until asked for, then complete', !/Roof replaced in 2019/.test(brief)
    && await (async () => { await page.getByTestId('sc-resume-full').locator('summary').click(); const all = await text('sc-resume'); return /Roof replaced in 2019/.test(all) && /last discussed: .*Seller Position: \$450,000/.test(all); })());

  const before = (await st()).writeLog.length;
  await nav('summary');
  await page.getByTestId('sc-resume-go').click(); await wait(600);
  check('C Continue lands on that question, on the same deal', (await page.getByTestId('sc-card').getAttribute('data-question')) === 'address' && new URL(page.url()).searchParams.get('deal') === A, page.url());
  check('C the question heading has focus and is on screen', await page.evaluate(() => { const h = document.activeElement; const r = h.getBoundingClientRect(); return h.id === 'sc-question-title' && r.top >= 0 && r.bottom <= innerHeight; }));
  check('C the brief folds, and the question\'s own Next is prominent again', (await page.getByTestId('sc-resume').getAttribute('data-open')) === 'false'
    && (await page.getByTestId('sc-next').evaluate((b) => getComputedStyle(b).backgroundColor)) === 'rgb(125, 226, 239)');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'after-continue-1440x900.png') });
  await page.getByTestId('sc-resume-show').click(); await wait(200);
  check('C the brief can be reopened', (await page.getByTestId('sc-resume').getAttribute('data-open')) === 'true');
  check('C opening, continuing and reopening wrote nothing', (await st()).writeLog.length === before);

  await openDeal(B);
  const other = await text('sc-resume');
  check('D Cedar shows its own brief, with nothing from Juniper', /88 Cedar Ct/.test(other) && /\$310,000/.test(other) && !/Juniper|450,000|aunt/.test(other.replace(/Open with.*?”/, '')), other);
  if (CONTROL && applied === 0) { console.error(`FAIL  control ${CONTROL} was never applied`); process.exit(3); }
  check('W no page errors', errors.length === 0, errors);

  await browser.close();
  console.log(`\nB15-06 callback brief: ${checks - failures}/${checks} checks passed`);
  if (checks < FLOOR) { console.log(`FAIL  only ${checks} checks ran`); failures++; }
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
