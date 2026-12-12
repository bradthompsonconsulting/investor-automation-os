/**
 * ONE confirmed Seller price everywhere (Captain walkthrough finding 2026-11-30, on a2bc538e) -- end to end in the REAL
 * app against a LOCAL walk server (fictional "Ready Fixture"; in-memory writes; nothing leaves the machine).
 *
 * Acceptance: record $425,000 once at Price expectations, then a $430,000 seller counter once on Offer Strategy. Every
 * latest-price display shows $430,000 immediately and after reload; history keeps $425,000 once; the Current Offer keeps
 * its own value; a REFUSED counter leaves every display of the confirmed price at the last successful amount; no display
 * says SAVED and NOT SAVED for the same figure; the initial price has one entry point.
 *
 *   (start the walk server first)  node scripts/test-seller-price-one.cjs [port]
 */
'use strict';
const path = require('node:path');
const { createRequire } = require('node:module');
const APP = path.resolve(__dirname, '..');
const { chromium } = createRequire(path.join(APP, 'package.json'))('playwright');
const BASE = `http://127.0.0.1:${process.argv[2] || 5178}`;
const FLOOR = 22;
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d)}`}`); } };

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1040 } })).newPage();
  const errors = []; page.on('pageerror', (e) => { const m = String(e); if (!/WebSocket closed without opened/.test(m)) errors.push(m.slice(0, 200)); }); page.on('dialog', (d) => d.accept());
  const wait = (ms) => page.waitForTimeout(ms);
  const state = () => page.evaluate(() => fetch('/__walk/state').then((r) => r.json()));
  const offerTab = async () => { await page.getByTestId('sc-activity-offer').click(); await page.getByTestId('offer-strategy-panel').waitFor(); await wait(400); };
  const priceTab = async () => { await page.getByTestId('sc-nav-price').click(); await wait(500); };
  /** Every display of the latest Seller price, and every Seller price badge. */
  const displays = () => page.evaluate(() => {
    const t = (id) => document.querySelector(`[data-testid="${id}"]`);
    const tx = (id) => t(id)?.textContent.replace(/\s+/g, ' ').trim() ?? null;
    const bar = document.querySelector('[data-testid="seller-call-sticky-bar"]')?.textContent.replace(/\s+/g, ' ') ?? '';
    const money = (s) => (s && s.match(/\$[\d,]+/)?.[0]) ?? null;
    const num = (v) => (v ? `$${Number(v.replace(/[$,]/g, '')).toLocaleString('en-US')}` : null);
    return {
      header: bar.match(/Seller price\s*(\$[\d,]+)/i)?.[1] ?? null,
      negotiation: money(tx('negotiation-seller-price')),
      dealToolsCard: money(tx('seller-price-position-status')),
      offerStrategy: t('os-seller-price') ? money(tx('os-seller-price')) : undefined,
      questionField: t('sc-field-price-amount') ? num(t('sc-field-price-amount').value) : undefined,
      callNotesField: t('sc-note-field-price-amount') ? num(t('sc-note-field-price-amount').value) : undefined,
      badges: [...document.querySelectorAll('[data-testid="sc-ghl-price-amount"] [data-state],[data-testid="scn-ghl-price-amount"] [data-state]')].map((e) => e.getAttribute('data-state')),
      histories: ['os-seller-price-history', 'negotiation-seller-price-history', 'seller-price-position-history'].map((id) => tx(id)).filter((x) => x !== null),
      priceInputs: ['seller-price-position-input', 'negotiation-seller-position-input'].filter((id) => t(id)).length,
    };
  });
  /** Every element whose OWN text shows `fig`, outside history ("Earlier ...") lines and form values. */
  const staleOutsideHistory = (fig) => page.evaluate((f) => {
    const out = [];
    for (const el of document.querySelectorAll('body *')) {
      const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('');
      if (!own.includes(f)) continue;
      const line = (el.closest('div,li,span,p')?.textContent || own).replace(/\s+/g, ' ');
      if (/Earlier/i.test(line)) continue;
      out.push({ testid: el.closest('[data-testid]')?.getAttribute('data-testid') ?? null, text: line.slice(0, 160) });
    }
    return out;
  }, fig);
  const allShow = (d, fig) => Object.entries(d).filter(([k, v]) => ['header', 'negotiation', 'dealToolsCard', 'offerStrategy', 'questionField', 'callNotesField'].includes(k) && v !== undefined).every(([, v]) => v === fig);
  const historyOnce = (d, fig) => d.histories.length > 0 && d.histories.every((h) => h.split(fig).length - 1 === 1);

  await page.goto(`${BASE}/__walk/state`); await page.evaluate(() => { localStorage.clear(); return fetch('/__walk/reset', { method: 'POST' }); });
  await page.goto(`${BASE}/contacts/fixtureReadyContact/seller-call`, { timeout: 120000 }); await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await wait(2500);

  let d = await displays();
  check('one entry point for the initial price: Deal tools and Negotiation have no Seller price input (Price expectations is the place)', d.priceInputs === 0, d);
  await offerTab();
  check('before any price is confirmed, the Offer Strategy counter waits and says to enter the price at Price expectations',
    await page.getByTestId('os-counter').isDisabled() && /Price expectations/.test((await page.getByTestId('os-counter-blocked').textContent()) || ''));
  await page.getByTestId('seller-price-go-price').click(); await wait(600);
  check('"Price expectations" in Deal tools opens the Price question with its field focused',
    await page.evaluate(() => document.activeElement?.getAttribute('data-testid')) === 'sc-field-price-amount');

  // $425,000 once
  await page.getByTestId('sc-nav-address').click(); await wait(300); await page.getByTestId('sc-next').click(); await wait(1500);
  await priceTab(); await page.getByTestId('sc-field-price-amount').fill('425000');
  d = await displays();
  check('typed but not confirmed: both badges say NOT SAVED (never SAVED for an unsaved figure)', d.badges.length === 2 && d.badges.every((b) => b === 'not-saved'), d);
  await page.getByTestId('sc-next').click(); await wait(2500); await priceTab();
  d = await displays();
  check('$425,000 recorded once: every display shows $425,000 and both badges say SAVED (no SAVED / NOT SAVED split)', allShow(d, '$425,000') && d.badges.length === 2 && d.badges.every((b) => b === 'saved'), d);

  // Current Offer $400,000 (its own record)
  await offerTab(); await page.getByTestId('os-considering').fill('400000'); await page.getByTestId('os-record').click(); await wait(3000);
  // the $430,000 counter once
  await page.getByTestId('os-counter').fill('430000'); await page.getByTestId('os-counter').press('Tab'); await wait(3000);
  d = await displays();
  check('$430,000 counter once: header, Negotiation, Deal tools card, Offer Strategy and Call notes all show $430,000 immediately', allShow(d, '$430,000'), d);
  check('history keeps $425,000 exactly once in every history line', historyOnce(d, '$425,000'), d.histories);
  check('no display anywhere on the page (readiness evidence included) still shows $425,000 as the current price -- only history lines ("Earlier")',
    (await staleOutsideHistory('$425,000')).length === 0, await staleOutsideHistory('$425,000'));
  const st = await state();
  check('the Current Offer keeps its own value ($400,000) -- the counter never touches it', st.currentOffer === 400000 && /Current Offer\s*\$400,000/.test(await page.getByTestId('seller-call-sticky-bar').textContent()), st);
  await priceTab(); d = await displays();
  check('the Price question and Call notes show $430,000 and say SAVED (it is the confirmed price)', d.questionField === '$430,000' && d.callNotesField === '$430,000' && d.badges.every((b) => b === 'saved'), d);

  // reload
  await page.reload(); await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await wait(3000);
  await priceTab(); d = await displays();
  check('after reload: every display shows $430,000; badges SAVED', allShow(d, '$430,000') && d.badges.every((b) => b === 'saved'), d);
  await offerTab(); d = await displays();
  check('after reload: Offer Strategy shows $430,000; history keeps $425,000 once', d.offerStrategy === '$430,000' && historyOnce(d, '$425,000'), d);

  // a refused counter
  await page.evaluate(() => fetch('/__walk/fault?mode=refuse', { method: 'POST' }));
  await page.getByTestId('os-counter').fill('440000'); await page.getByTestId('os-counter').press('Tab'); await wait(3000);
  d = await displays();
  check('a REFUSED $440,000 counter: every display of the confirmed price stays $430,000 (header included)', allShow(d, '$430,000'), d);
  check('the refused counter is shown as not saved, in the counter box only', /Not saved/.test((await page.getByTestId('os-counter-status').textContent()) || '') && (await page.getByTestId('os-counter').inputValue()) === '440000');
  await priceTab(); d = await displays();
  check('after the refusal the Price question and Call notes still show the confirmed $430,000 as SAVED', d.questionField === '$430,000' && d.callNotesField === '$430,000' && d.badges.every((b) => b === 'saved'), d);
  check('the fixture still holds Current Offer $400,000 after the refused counter', (await state()).currentOffer === 400000);

  // The call outcome records the last CONFIRMED Seller price ($430,000), not the refused $440,000 still typed in the box.
  await page.evaluate(() => fetch('/__walk/fault?mode=ok', { method: 'POST' }));
  // (Pass: the walk fixture does not model Follow-Up's contact callback.)
  await page.getByTestId('call-outcome-pass-toggle').scrollIntoViewIfNeeded(); await page.getByTestId('call-outcome-pass-toggle').click(); await wait(400);
  await page.getByTestId('call-outcome-pass-reason').fill('Seller wants more than Max'); await page.getByTestId('call-outcome-pass-confirm').click(); await wait(3000);
  const resume = async () => ((await page.getByTestId('seller-call-resume-context').textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
  let r = await resume();
  check('after a confirmed $430,000 counter and a refused $440,000 edit, the recorded outcome says Seller Position $430,000', /Seller Position: \$430,000/.test(r) && !/\$440,000/.test(r), { r: r.slice(0, 300), panel: ((await page.getByTestId('call-outcome-panel').textContent()) || '').replace(/\s+/g, ' ').slice(0, 900) });
  check('recording the outcome saved nothing else: the header still shows $430,000 and Current Offer $400,000', (await displays()).header === '$430,000' && (await state()).currentOffer === 400000);
  await page.reload(); await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await wait(3000);
  r = await resume();
  check('after reload, the recorded outcome still says Seller Position $430,000', /Seller Position: \$430,000/.test(r), r.slice(0, 400));

  // The seller-declined path is kept: one click in Deal tools records a documented refusal.
  await page.goto(`${BASE}/__walk/state`); await page.evaluate(() => { localStorage.clear(); return fetch('/__walk/reset', { method: 'POST' }); });
  await page.goto(`${BASE}/contacts/fixtureReadyContact/seller-call`, { timeout: 120000 }); await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await wait(2500);
  await page.getByTestId('sc-nav-address').click(); await wait(300); await page.getByTestId('sc-next').click(); await wait(1500);
  await page.getByTestId('record-seller-price-refused').click(); await wait(2500);
  d = await displays();
  await offerTab();
  const ready = (await page.getByTestId('os-readiness').textContent()) || '';
  check('seller declined: Deal tools records a documented refusal, no display shows a price, and readiness no longer asks for the seller price',
    /Documented refusal recorded/.test((await page.getByTestId('seller-price-position-status').textContent()) || '') && d.header === null && d.negotiation === null && !/Seller price position/.test(ready),
    { card: await page.getByTestId('seller-price-position-status').textContent(), d, ready });
  await priceTab(); await page.getByTestId('sc-field-price-amount').fill('425000'); await page.getByTestId('sc-next').click(); await wait(2500); await priceTab();
  d = await displays();
  check('a price stated after a refusal is entered at Price expectations and becomes the one Seller price everywhere', allShow(d, '$425,000') && d.badges.every((b) => b === 'saved'), d);

  check('no page errors', errors.length === 0, errors);
  await page.evaluate(() => fetch('/__walk/reset', { method: 'POST' }));
  await browser.close();
  if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(2); }
  console.log(`\nchecksRun=${checks} failures=${failures} floor=${FLOOR} ${failures === 0 ? 'OK' : 'FAILED'}`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR', e && e.stack || e); process.exit(1); });
