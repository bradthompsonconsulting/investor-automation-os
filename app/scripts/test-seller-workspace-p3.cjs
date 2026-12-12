/**
 * Seller Workspace Part 3 (Captain GO 2026-11-29) -- the combined Offer Strategy screen on Seller Call, end to end in the
 * REAL app against the LOCAL walk server (fictional "Ready Fixture", 123 Fixture Ln, Austin TX; Max ~$416,830; in-memory
 * writes; nothing leaves the machine). Proves C-D3 cases 1-5 and the Accept reasons (plan G7).
 *
 *   (start the walk server first)  node scripts/test-seller-workspace-p3.cjs [port]
 */
'use strict';
const path = require('node:path');
const { createRequire } = require('node:module');
const APP = path.resolve(__dirname, '..');
const { chromium } = createRequire(path.join(APP, 'package.json'))('playwright');
const BASE = `http://127.0.0.1:${process.argv[2] || 5178}`;
const FLOOR = 18;
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d)}`}`); } };

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('dialog', (d) => d.accept());
  const ev = (fn, a) => page.evaluate(fn, a);
  const text = (tid) => ev((t) => document.querySelector(`[data-testid="${t}"]`)?.textContent.replace(/\s+/g, ' ').trim() ?? null, tid);
  const val = (tid) => ev((t) => document.querySelector(`[data-testid="${t}"]`)?.value ?? null, tid);
  const attr = (tid, a) => ev(([t, x]) => document.querySelector(`[data-testid="${t}"]`)?.getAttribute(x) ?? null, [tid, a]);
  const wait = (ms) => page.waitForTimeout(ms);
  const offer = async () => { await page.getByTestId('sc-activity-offer').click(); await page.getByTestId('offer-strategy-panel').waitFor(); await wait(400); };
  const headerOffer = () => ev(() => document.querySelector('[data-testid="seller-call-sticky-bar"]').textContent.replace(/\s+/g, ' ').match(/Current Offer\s*(\$[\d,]+|None recorded)/i)?.[1] ?? null);

  await page.goto(`${BASE}/__walk/state`); await ev(() => { localStorage.clear(); return fetch('/__walk/reset', { method: 'POST' }); });
  await page.goto(`${BASE}/contacts/fixtureReadyContact/seller-call`, { timeout: 120000 }); await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await wait(2500);

  check('one Offer Strategy screen: there is no separate Negotiation tab', (await page.getByTestId('sc-activity-negotiation').count()) === 0 && (await page.getByTestId('sc-activity-offer').count()) === 1);
  await offer();
  check('NOT READY at the prompt: the screen says what needs attention (property identity, seller price)', (await attr('os-readiness', 'data-ready')) === 'false' && /Property identity/.test(await text('os-readiness')) && /Seller price position/.test(await text('os-readiness')), await text('os-readiness'));
  // C-D3 5: Considering Offer is unrestricted
  await page.getByTestId('os-considering').fill('400000'); await wait(200);
  check('C-D3 5: the private Considering Offer works while NOT READY (compared with Target and Max)', /below Max/.test(await text('os-considering-position')) && /Target/.test(await text('os-considering-position')), await text('os-considering-position'));
  // C-D3 1
  await page.getByTestId('os-record').click(); await wait(800);
  check('C-D3 1: NOT READY -> the Current Offer save is refused, the reason named, the typed $400,000 kept, nothing recorded',
    /Not recorded/.test(await text('os-record-message')) && /Property identity/.test(await text('os-record-message')) && (await val('os-considering')) === '400000' && (await text('os-current-offer')) === '—' && (await headerOffer()) === 'None recorded',
    { msg: await text('os-record-message'), header: await headerOffer() });

  // make the deal OFFER READY through Part 1: confirm the property, confirm the seller price
  await page.getByTestId('sc-nav-address').click(); await wait(300); await page.getByTestId('sc-next').click(); await wait(1500);
  await page.getByTestId('sc-nav-price').click(); await wait(300); await page.getByTestId('sc-field-price-amount').fill('425000'); await page.getByTestId('sc-next').click(); await wait(2000);
  await offer();
  check('after confirming the property and the seller price, the prompt reads OFFER READY; the seller price shows', (await attr('os-readiness', 'data-ready')) === 'true' && (await text('os-seller-price')) === '$425,000', await text('os-readiness'));
  check('the private Considering Offer was kept across the conversation (never saved)', (await val('os-considering')) === '400000');
  check('the earlier "NOT READY" refusal is gone once the deal is OFFER READY (no red message beside the green one)', (await page.getByTestId('os-record-message').count()) === 0);

  // C-D3 2: readiness changes between the prompt and the save
  await page.getByTestId('withdraw-property-identity').click(); await wait(1500);
  await page.getByTestId('os-record').click(); await wait(800);
  check('C-D3 2: readiness dropped after the prompt -> the save is refused at the click, the draft kept, the reason shown',
    /Not recorded/.test((await text('os-record-message')) || '') && (await val('os-considering')) === '400000' && (await headerOffer()) === 'None recorded', await text('os-record-message'));
  await page.getByTestId('confirm-property-identity').click(); await wait(1500);
  await offer();

  // ready: record deliberately
  await page.getByTestId('os-record').click(); await wait(3000);
  check('OFFER READY: "Record $400,000 as Current Offer" records it through the existing Current Offer save (screen + header)', (await text('os-current-offer')) === '$400,000' && (await headerOffer()) === '$400,000', { os: await text('os-current-offer'), header: await headerOffer() });
  check('within Max: acceptance can be recorded', (await attr('os-accept', 'data-available')) === 'true');

  // Walkthrough 2026-11-30: a save that does not confirm -> which offer IS confirmed, and the ONE next click
  await ev(() => fetch('/__walk/fault?mode=refuse', { method: 'POST' }));
  await page.getByTestId('os-considering').fill('410000'); await page.getByTestId('os-record').click(); await wait(3000);
  check('a refused save: $410,000 is "not confirmed", the confirmed Current Offer stays $400,000, and Next names the click (Record it again)',
    (await text('os-current-offer')) === '$400,000' && /\$410,000 is not confirmed/.test((await text('os-pending-offer')) || '') && /record it again/i.test((await text('os-pending-next')) || '') && (await text('os-pending-action')) === 'Record $410,000 again'
    && (await ev(() => fetch('/__walk/state').then((r) => r.json()))).currentOffer === 400000,
    { confirmed: await text('os-current-offer'), pending: await text('os-pending-offer') });
  await page.getByTestId('os-pending-action').click(); await wait(3000);
  check('that one click records it: $410,000 is now the confirmed Current Offer and the fixture stores 410000',
    (await text('os-current-offer')) === '$410,000' && (await page.getByTestId('os-pending-offer').count()) === 0 && (await ev(() => fetch('/__walk/state').then((r) => r.json()))).currentOffer === 410000,
    { confirmed: await text('os-current-offer'), pending: await text('os-pending-offer') });

  // C-D3 3: above Max + OFFER READY -> only the acknowledgement remains
  await page.getByTestId('os-considering').fill('420000'); await page.getByTestId('os-record').click(); await wait(3000);
  check('above Max + OFFER READY: recorded, the above-Max acknowledgement is asked for, and it is the ONLY Accept blocker',
    (await text('os-current-offer')) === '$420,000' && (await ev(() => fetch('/__walk/state').then((r) => r.json()))).currentOffer === 420000 && (await attr('os-above-max', 'data-acknowledged')) === 'false' && (await attr('os-accept', 'data-available')) === 'false'
    && /Above-Max acknowledgement \(separate from saving the offer\)/i.test(await text('os-above-max')) && (await text('os-above-max-text')) === '$420,000 is $3,170 above Max.'
    && /above Max: acknowledge it/.test(await text('os-accept')) && !/OFFER READY\./.test(await text('os-accept')), await text('os-accept'));
  // the outcome panel says the real blocker (G7)
  await page.getByTestId('call-outcome-accept-toggle').click(); await wait(400);
  check('Confirm Accept is unavailable and says to acknowledge the above-Max offer (not a save fault)', (await page.getByTestId('call-outcome-accept-confirm').isDisabled()) && /above Max\. Acknowledge the above-Max offer/.test((await text('call-outcome-accept-above-max')) || ''), await text('call-outcome-accept-above-max'));
  await offer();
  await page.getByTestId('os-above-max-check').check(); await page.getByTestId('os-above-max-reason').fill('Seller will close in 10 days, vacant'); await page.getByTestId('os-above-max-acknowledge').click(); await wait(2000);
  check('acknowledging clears only that blocker: acceptance becomes available (deal still OFFER READY)', (await attr('os-above-max', 'data-acknowledged')) === 'true' && (await attr('os-accept', 'data-available')) === 'true', await text('os-accept'));

  // C-D3 4: above Max + NOT READY -> the acknowledgement does not unblock
  await page.getByTestId('withdraw-property-identity').click(); await wait(1500); await offer();
  check('above Max (acknowledged) + NOT READY: Accept stays unavailable -- the acknowledgement never makes the deal Offer Ready',
    (await attr('os-accept', 'data-available')) === 'false' && /not OFFER READY/.test(await text('os-accept')), await text('os-accept'));

  // the counter updates the ONE Seller price and keeps history
  await page.getByTestId('os-counter').fill('430000'); await page.getByTestId('os-counter').press('Tab'); await wait(3000);
  check("the seller's counter becomes the Seller price; the earlier $425,000 stays in history", (await text('os-seller-price')) === '$430,000' && /\$425,000/.test((await text('os-seller-price-history')) || ''), { sp: await text('os-seller-price'), h: await text('os-seller-price-history') });
  check('no page errors', errors.length === 0, errors);
  await ev(() => fetch('/__walk/reset', { method: 'POST' }));
  await browser.close();
  if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(2); }
  console.log(`\nchecksRun=${checks} failures=${failures} floor=${FLOOR} ${failures === 0 ? 'OK' : 'FAILED'}`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('ERROR', e && e.stack || e); process.exit(1); });
