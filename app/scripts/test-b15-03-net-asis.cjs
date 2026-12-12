/**
 * B15-03 / INV-147 (Captain GO 2026-12-04) -- the seller's price, what they need to net and a reported mortgage balance stay three
 * separate facts through a real call, Finish and reopening. The REAL app against the LOCAL resume walk server (fictional Alex
 * Morgan, two deals). It starts and stops its own server:
 *   node scripts/test-b15-03-net-asis.cjs <port>          (5173-5179 is refused; NET_SHOTS=<folder> saves pictures)
 *
 * CONTROL=net-answers-price|lost-notes|wrong-deal breaks the app's own code AS SERVED to the browser; the run must fail.
 *
 * CAP-078 (INV-161): INV-151 moved "What the seller said" into the closed "Previous conversation" detail, so the test opens
 * it on BOTH deals before reading. D0 proves deal B's detail is open and its history list shows B's own saved reason
 * ("Tenant is moving out in January…", from the fixture), so D1 reads real history, not an empty or closed card. CONTROL=wrong-deal drops the per-deal filter on saved call notes, so deal B also
 * merges deal A's (newer) call: D1 must fail, and the run stops (exit 3) if A's answers never actually render on B.
 */
'use strict';
const path = require('node:path'); const fs = require('node:fs'); const { spawn } = require('node:child_process'); const { createRequire } = require('node:module');
const APP = path.resolve(__dirname, '..');
const { chromium } = createRequire(path.join(APP, 'package.json'))('playwright');
const PORT = Number(process.argv[2]);
if (!Number.isInteger(PORT) || PORT < 1024 || (PORT >= 5173 && PORT <= 5179)) { console.error('FAIL  give a port of your own (not 5173-5179)'); process.exit(2); }
const CONTROLS = {
  'net-answers-price': ['/src/lib/seller-conversation.ts', '!f.optional && ', ''],
  'lost-notes': ['/src/lib/seller-call-research-callback.ts', 'for (const g of general) {', 'for (const g of []) {'],
  /* CAP-078: another deal's saved call notes are read as this deal's. */
  'wrong-deal': ['/src/lib/seller-conversation-note.ts', 'if (!p || p.opportunityId !== opportunityId) continue;', 'if (!p) continue;'],
};
const CONTROL = process.env.CONTROL || '';
if (CONTROL && !CONTROLS[CONTROL]) { console.error(`FAIL  unknown control ${CONTROL}`); process.exit(2); }
const SHOTS = process.env.NET_SHOTS || ''; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const C = 'alexMorganContact', A = 'alexMorgan-juniper', B = 'alexMorgan-cedar', BASE = `http://127.0.0.1:${PORT}`;
const FLOOR = 13;
let checks = 0, failures = 0, applied = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d).slice(0, 700)}`}`); } };

(async () => {
  const server = spawn(process.execPath, [path.join(APP, 'scripts/harness/seller-call-resume-walk/serve.cjs'), String(PORT)], { cwd: APP, stdio: ['ignore', 'pipe', 'inherit'] });
  process.on('exit', () => server.kill());
  await new Promise((ok, no) => { server.stdout.on('data', (d) => { if (/ready:/.test(String(d))) ok(); }); server.on('exit', () => no(new Error('test server stopped'))); });
  const browser = await chromium.launch(); const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('dialog', (d) => d.accept().catch(() => {}));
  if (CONTROL) await page.route((u) => u.pathname === CONTROLS[CONTROL][0], async (route) => {
    const res = await route.fetch(), body = await res.text(), [, find, to] = CONTROLS[CONTROL];
    if (body.split(find).length !== 2) { console.error(`FAIL  control ${CONTROL} found ${body.split(find).length - 1} places to change, not 1`); process.exit(3); }
    applied++; await route.fulfill({ response: res, body: body.replace(find, () => to) });
  });
  const t = (id) => page.getByTestId(id), wait = (ms) => page.waitForTimeout(ms);
  const st = () => page.evaluate(() => fetch('/__walk/state').then((r) => r.json()));
  const open = async (deal) => { await page.goto(`${BASE}/contacts/${C}/seller-call?deal=${deal}`, { timeout: 120000 }); await t('sc-card').waitFor({ timeout: 120000 }); await wait(1800); };
  const nav = async (id) => { await t(`sc-nav-${id}`).click(); await wait(300); };
  const status = async (id) => (await t(`sc-status-${id}`).innerText()).trim();
  const header = async () => (await t('seller-call-sticky-bar').innerText()).replace(/\s+/g, ' ').match(/Seller price (\$[\d,]+)/i)?.[1] ?? null;

  await page.goto(`${BASE}/__walk/state`); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); return fetch('/__walk/reset', { method: 'POST' }); });
  await open(A);
  await nav('price'); await t('sc-field-price-net').fill('Needs to clear about $250k after the mortgage'); await wait(300);
  check('N1 a net figure alone leaves the Seller price blank and the question open', (await t('sc-field-price-amount').inputValue()) === '' && (await status('price')) === 'Unanswered', await status('price'));
  await nav('asis'); await nav('price');
  check('N2 nothing was saved by typing it, and it is still there', (await st()).writeLog.length === 0 && /\$250k/.test(await t('sc-field-price-net').inputValue()));
  await t('sc-field-price-amount').fill('450000'); await t('sc-next').click(); await wait(2500);
  check('N3 confirming the $450,000 price saves that price only', (await header()) === '$450,000' && (await st()).writeLog.length === 1, { h: await header(), w: (await st()).writeLog });
  await nav('price');
  check('N4 the net figure is untouched by saving the price', (await t('sc-field-price-net').inputValue()) === 'Needs to clear about $250k after the mortgage');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'price.png') });
  await nav('asis');
  const options = await t('sc-field-asis-priorities').locator('option').evaluateAll((o) => o.filter((x) => x.value !== '').map((x) => x.value));
  check('A1 the as-is question offers the six approved choices', options.length === 6 && options[0] === 'Prefers selling as-is' && options[5] === 'Other', options);
  await t('sc-field-asis-priorities').selectOption('Considering making some repairs'); await t('sc-field-asis-notes').fill('Wants to leave the piano');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'asis.png') });
  await t('sc-call-notes').fill('Says the mortgage balance is about $185,000.\nSeller needs to net: ask the brother too.\nPrefers mornings.');
  await nav('reason'); await t('sc-field-reason-reason').fill('Inherited from her aunt.');
  await nav('summary'); await t('sc-research-permission-no').check(); await t('sc-research-finish').click(); await page.waitForURL((u) => u.pathname === '/dashboard', { timeout: 30000 }).catch(() => {}); await wait(800);
  check('F1 Finish saves the call and returns to the Dashboard, with no Current Offer', new URL(page.url()).pathname === '/dashboard' && (await st()).writeLog.every((w) => w.op !== 'opportunity.currentOffer'), page.url());
  const w = (await st()).writeLog.length;

  await open(A);
  await t('sc-resume-full').evaluate((e) => { e.open = true; });   // CAP-078: the previous conversation starts closed
  const brief = (await t('sc-resume').innerText()).replace(/\s+/g, ' ');
  check('R1 reopened: the net figure is shown in the seller\'s words', /Seller needs to net: Needs to clear about \$250k after the mortgage/.test(brief), brief);
  check('R2 reopened: General notes are shown word for word, including a line that looks like the net answer and the line after it', /General notes: Says the mortgage balance is about \$185,000\. Seller needs to net: ask the brother too\. Prefers mornings\./.test(brief), brief);
  check('R3 reopened: the as-is choice and its notes are shown', /As-is: Considering making some repairs/.test(brief) && /As-is additional notes: Wants to leave the piano/.test(brief), brief);
  check('R4 the price on record is still $450,000, and reopening wrote nothing', (await header()) === '$450,000' && (await st()).writeLog.length === w, await header());
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'reopened.png') });

  await open(B);
  await t('sc-resume-full').evaluate((e) => { e.open = true; });   // CAP-078: read B's history too, not only its short brief
  const other = (await t('sc-resume').innerText()).replace(/\s+/g, ' ');
  /* CAP-078 r2 (Brad): D0 reads deal B's OWN distinctive saved answer (seller-call-resume-fixture.cjs seedNotes: reason) from
     inside the expanded history list, not from the short brief, which also shows the reason. */
  const saidB = (await t('sc-resume-said').count()) === 1 ? (await t('sc-resume-said').innerText()).replace(/\s+/g, ' ') : '';
  check('D0 the other deal\'s previous conversation is open and its history lists B\'s own answer (Tenant is moving out in January)',
    (await t('sc-resume-full').evaluate((e) => e.open)) && (await t('sc-resume-said-empty').count()) === 0
      && /Tenant is moving out in January; tired of being a landlord\./.test(saidB), { saidB });
  if (CONTROL === 'wrong-deal' && !/250k|piano/.test(other)) { console.error('FAIL  control wrong-deal: deal A\'s saved answers never rendered on deal B'); process.exit(3); }
  check('D1 the other deal shows none of it', !/250k|185,000|piano|450,?000/.test(other), other);
  if (CONTROL && applied === 0) { console.error(`FAIL  control ${CONTROL} was never applied`); process.exit(3); }
  check('W no page errors', errors.length === 0, errors);
  await browser.close();
  console.log(`\nB15-03 net and as-is: ${checks - failures}/${checks} checks passed`);
  if (checks < FLOOR) { console.log(`FAIL  only ${checks} checks ran`); failures++; }
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
