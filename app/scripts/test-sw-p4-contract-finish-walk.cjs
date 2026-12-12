/**
 * Seller Workspace Part 4 (Captain GO 2026-11-30; plan v4 Part 4 + v3 Finish Call) -- the REAL app against a LOCAL walk
 * server (scripts/harness/seller-workspace-walk/serve.cjs; fictional "Ready Fixture", 123 Fixture Ln, Austin TX;
 * in-memory writes; nothing leaves the machine).
 *
 *   node scripts/harness/seller-workspace-walk/serve.cjs <port>      (Scotty: 5180-5189, never 5178)
 *   node scripts/test-sw-p4-contract-finish-walk.cjs <port>          (the port is REQUIRED; 5173-5179 is refused)
 *
 * Before agreement (plan v4):
 *   B1  the Contract tab says exactly what is missing: no Current Offer, readiness (property identity, seller price),
 *       and the seller's acceptance -- in that order
 *   B2  ONE click on an item opens Offer Strategy with the control that resolves it focused (readiness), never Contract
 *   B3  ... the Current Offer item lands on the Considering Offer field
 *   B4  once the property and seller price are confirmed and $400,000 recorded, only the acceptance is missing, and its
 *       click lands on "Record the seller's response" on Offer Strategy
 *   B5  after Confirm Accept: the Contract tab, the guided Next and the checklist link all name the Contract Workspace
 *       for this deal (?deal=)
 *   B6  the Contract tab's link opens the Contract Workspace for this deal
 * Finish Call (plan v3):
 *   F1  the call log and the conversation outcome are together in one Finish Call section on Seller Call
 *   F2  Voicemail is logged from Seller Call through the existing call-log writer: saved, the call note and the result
 *       recorded -- and NO seller response (no outcome note), NO agreement
 *   F3  No Answer likewise; the Contract tab still lists the seller's acceptance as missing
 *   F4  the outcome panel's "No conversation?" pointer goes to the call log on this page
 *   W   no page errors
 */
'use strict';
const path = require('node:path');
const { createRequire } = require('node:module');
const APP = path.resolve(__dirname, '..');
const { chromium } = createRequire(path.join(APP, 'package.json'))('playwright');
const PORT = Number(process.argv[2]);
if (!Number.isInteger(PORT) || (PORT >= 5173 && PORT <= 5179)) { console.error(`FAIL  give your own walk server's port (not 5173-5179); got ${process.argv[2]}`); process.exit(2); }
const BASE = `http://127.0.0.1:${PORT}`;
const FLOOR = 11;
const SHOTS = process.env.P4_SHOTS || '';
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d).slice(0, 700)}`}`); } };
const CONTACT = 'fixtureReadyContact';
const WANT = `/contacts/${CONTACT}/contract?deal=${encodeURIComponent(`${CONTACT}-opp`)}`;

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('dialog', (d) => d.accept());
  const ev = (fn, a) => page.evaluate(fn, a);
  const text = (tid) => ev((t) => document.querySelector(`[data-testid="${t}"]`)?.textContent.replace(/\s+/g, ' ').trim() ?? null, tid);
  const href = (tid) => ev((t) => document.querySelector(`[data-testid="${t}"]`)?.getAttribute('href') ?? null, tid);
  const wait = (ms) => page.waitForTimeout(ms);
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${n}.png`) }).catch(() => {}); };
  const walk = () => ev(() => fetch('/__walk/state').then((r) => r.json()));
  const focusedIn = () => ev(() => { const a = document.activeElement; if (!a || a === document.body) return null;
    const own = a.getAttribute('data-testid'); const box = a.closest('[data-testid^="os-"]'); return { own, inside: box ? box.getAttribute('data-testid') : null }; });
  const shown = (tid) => ev((t) => { const e = document.querySelector(`[data-testid="${t}"]`); return !!e && e.offsetParent !== null; }, tid);
  const fresh = async () => {
    await page.goto(`${BASE}/__walk/state`); await ev(() => { localStorage.clear(); sessionStorage.clear(); return fetch('/__walk/reset', { method: 'POST' }); });
    await page.goto(`${BASE}/contacts/${CONTACT}/seller-call`, { timeout: 120000 }); await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await wait(2500);
  };
  const contractTab = async () => { await page.getByTestId('sc-activity-contract').click(); await page.getByTestId('contract-tab').waitFor(); await wait(300); };
  const missing = () => ev(() => [...document.querySelectorAll('[data-testid="contract-tab-missing"] > li')].map((li) => li.getAttribute('data-testid').replace('contract-missing-', '')));

  try {
    // ── before agreement ──
    await fresh();
    await contractTab();
    const b1 = { state: await page.getByTestId('contract-tab').getAttribute('data-state'), items: await missing(), readiness: await text('contract-missing-readiness') };
    check('B1 before agreement the Contract tab lists exactly what is missing, in order: no Current Offer, readiness (property identity, seller price), the seller\'s acceptance',
      b1.state === 'missing' && JSON.stringify(b1.items) === JSON.stringify(['current_offer', 'readiness', 'acceptance']) && /Property identity/.test(b1.readiness || '') && /Seller price position/.test(b1.readiness || ''), b1);
    await shot('p4-walk-01-contract-missing');
    await page.getByTestId('contract-missing-readiness-go').click(); await wait(800);
    const b2 = { card: await page.getByTestId('sc-activity-card').getAttribute('data-activity'), offer: await shown('offer-strategy-panel'), contract: await shown('contract-tab'), focus: await focusedIn() };
    check('B2 ONE click on "Review offer readiness" opens Offer Strategy with the readiness box focused -- not back on Contract (no loop)',
      b2.card === 'offer' && b2.offer && !b2.contract && b2.focus && (b2.focus.own === 'os-readiness' || b2.focus.inside === 'os-readiness'), b2);
    await shot('p4-walk-02-lands-on-readiness');
    await contractTab();
    await page.getByTestId('contract-missing-current_offer-go').click(); await wait(800);
    const b3 = { card: await page.getByTestId('sc-activity-card').getAttribute('data-activity'), focus: await focusedIn() };
    check('B3 "Record a Current Offer" lands on the Considering Offer field on Offer Strategy', b3.card === 'offer' && b3.focus && b3.focus.own === 'os-considering', b3);

    // make the deal OFFER READY and record a Current Offer (the existing Part 1 and Part 3 paths)
    await page.getByTestId('sc-nav-address').click(); await wait(300); await page.getByTestId('sc-next').click(); await wait(1500);
    await page.getByTestId('sc-nav-price').click(); await wait(300); await page.getByTestId('sc-field-price-amount').fill('425000'); await page.getByTestId('sc-next').click(); await wait(2000);
    await page.getByTestId('sc-activity-offer').click(); await page.getByTestId('offer-strategy-panel').waitFor(); await wait(400);
    await page.getByTestId('os-considering').fill('400000'); await page.getByTestId('os-record').click();
    for (let i = 0; i < 60 && (await text('os-current-offer')) !== '$400,000'; i++) await wait(250);
    await contractTab();
    const b4pre = { items: await missing(), text: await text('contract-missing-acceptance') };
    await page.getByTestId('contract-missing-acceptance-go').click(); await wait(800);
    const b4 = { ...b4pre, card: await page.getByTestId('sc-activity-card').getAttribute('data-activity'), focus: await focusedIn() };
    check('B4 OFFER READY with $400,000 recorded: only the seller\'s acceptance is missing, and its click lands on "Record the seller\'s response" on Offer Strategy',
      JSON.stringify(b4.items) === JSON.stringify(['acceptance']) && b4.card === 'offer' && b4.focus && b4.focus.own === 'os-open-outcome', b4);

    // Confirm Accept (the existing outcome panel; the walk server checks the accepted price against the confirmed Current Offer)
    await page.getByTestId('os-open-outcome').click(); await wait(600);
    await page.getByTestId('call-outcome-accept-toggle').click(); await wait(300);
    await page.getByTestId('call-outcome-accept-confirm').click();
    for (let i = 0; i < 80 && !(await shown('call-outcome-accept-recorded')); i++) await wait(250);
    await wait(1500);
    await contractTab();
    const b5 = { state: await page.getByTestId('contract-tab').getAttribute('data-state'), tab: await href('contract-tab-open-workspace'), next: await href('deal-next-step-go'), nextText: await text('deal-next-step-go'),
      checklist: await href('open-contract-workspace-link'), outcomes: (await walk()).outcomes };
    check('B5 after Confirm Accept: the Contract tab, the guided Next ("Next: open the Contract Workspace") and the checklist link all open this deal (?deal=)',
      b5.state === 'agreed' && b5.tab === WANT && b5.next === WANT && b5.nextText === 'Next: open the Contract Workspace' && b5.checklist === WANT
        && b5.outcomes.length === 1 && b5.outcomes[0].kind === 'accept', b5);
    await shot('p4-walk-03-contract-agreed');
    await page.getByTestId('contract-tab-open-workspace').click();
    let b6 = null; for (let i = 0; i < 120; i++) { b6 = await ev(() => ({ url: location.pathname + location.search, heading: !!document.querySelector('[data-testid="contract-workspace-heading"]'), chooser: !!document.querySelector('[data-testid="deal-chooser"]') })); if (b6.heading) break; await wait(250); }
    check('B6 the Contract tab\'s link opens the Contract Workspace for this deal, no picker', b6.url === WANT && b6.heading && !b6.chooser, b6);
    await shot('p4-walk-04-contract-workspace');

    // ── Finish Call ──
    await fresh();
    const f1 = await ev(() => { const s = document.querySelector('[data-testid="finish-call"]'); const log = s?.querySelector('[data-testid="call-log"]'); const out = s?.querySelector('[data-testid="call-outcome-panel"]');
      return { section: !!s, heading: s?.querySelector('[data-testid="finish-call-heading"]')?.textContent ?? null, log: !!log, outcome: !!out,
        order: !!log && !!out && (log.compareDocumentPosition(out) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 }; });
    check('F1 one "Finish Call" section on Seller Call holds the call log and then the conversation outcome', f1.section && f1.heading === 'Finish Call' && f1.log && f1.outcome && f1.order, f1);
    const logCall = async (result) => {
      await page.getByTestId(`call-log-result-${result.toLowerCase().replace(/\s+/g, '-')}`).scrollIntoViewIfNeeded();
      await page.getByTestId(`call-log-result-${result.toLowerCase().replace(/\s+/g, '-')}`).click(); await wait(200);
      await page.getByTestId('call-log-save').click();
      for (let i = 0; i < 80 && !(await shown('call-log-done')); i++) await wait(250);
      await wait(800);
      return { done: await text('call-log-done'), state: await walk() };
    };
    const f2 = await logCall('Voicemail');
    await shot('p4-walk-05-voicemail-logged');
    check('F2 Voicemail logged from Seller Call through the call-log writer: "Saved: Voicemail.", the result and the call note recorded -- NO seller response (no outcome note), no agreement',
      f2.done === 'Saved: Voicemail.' && f2.state.callResult === 'Voicemail' && f2.state.callNotes.length === 1 && /Voicemail/.test(f2.state.callNotes[0]) && f2.state.outcomes.length === 0
        && !(await shown('call-outcome-accept-recorded')), f2);
    const f3 = await logCall('No Answer');
    await contractTab();
    const f3items = await missing();
    check('F3 No Answer logged the same way (second call note, result No Answer, still no outcome note); the Contract tab still lists the seller\'s acceptance as missing',
      f3.done === 'Saved: No Answer.' && f3.state.callResult === 'No Answer' && f3.state.callNotes.length === 2 && f3.state.outcomes.length === 0 && f3items[f3items.length - 1] === 'acceptance', { f3, f3items });
    await page.getByTestId('call-outcome-dial-result-pointer').scrollIntoViewIfNeeded();
    await page.getByTestId('call-outcome-dial-result-pointer').click(); await wait(500);
    const f4 = await ev(() => { const a = document.activeElement; return { text: document.querySelector('[data-testid="call-outcome-dial-result-pointer"]')?.textContent.trim(), inLog: !!a && !!a.closest('[data-testid="call-log"]') }; });
    check('F4 the outcome panel\'s "No conversation?" pointer goes to the call log on this page', f4.inLog && /Log the call above/.test(f4.text || ''), f4);
    /* Vite's dev live-reload client cannot open its socket when another dev server already holds that port (hmr is off
       for the walk server); that is the dev tooling, not the app, so it is counted separately and not an app error. */
    const viteSocket = errors.filter((e) => /WebSocket closed without opened/.test(e));
    const appErrors = errors.filter((e) => !/WebSocket closed without opened/.test(e));
    if (viteSocket.length) console.log(`(note: ${viteSocket.length} Vite live-reload socket message(s), dev tooling only)`);
    check('W no app page errors', appErrors.length === 0, appErrors.slice(0, 3));
  } catch (e) { console.error(e); failures += 1; }
  await browser.close();
  console.log(`checksRun=${checks} failures=${failures} floor=${FLOOR}`);
  if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(1); }
  console.log(`\nSeller Workspace Part 4, Contract before agreement + Finish Call (walk): ${checks - failures}/${checks} checks passed`);
  process.exit(failures === 0 ? 0 : 1);
})();
