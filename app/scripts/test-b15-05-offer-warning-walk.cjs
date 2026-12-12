/**
 * B15-05 / INV-104: the Agreement Reached banner's Current Offer warning -- the REAL app against a LOCAL walk server
 * (scripts/harness/seller-workspace-walk/serve.cjs; fictional, in-memory writes). Reads of the deal list and notes are
 * altered in the browser only, to stand in for what GHL would answer.
 *
 *   node scripts/harness/seller-workspace-walk/serve.cjs <port>
 *   node scripts/test-b15-05-offer-warning-walk.cjs <port>          (the port is REQUIRED; 5173-5179 is refused)
 *
 *   A   a $400,000 Current Offer recorded and accepted on this visit: no warning (the deal list is older than the save)
 *   R1  the list is read again and the GHL field is genuinely EMPTY: the warning says so
 *   R2  ... read again, now a DIFFERENT value: the warning names it
 *   R3  ... read again, now the agreed value: no warning
 *   L   a reload: no warning
 *   D   two deals on one seller, same list: deal A's confirmed save never silences deal B's genuinely empty field
 *   W   no app page errors
 */
'use strict';
const path = require('node:path');
const { createRequire } = require('node:module');
const APP = path.resolve(process.env.APP_DIR || path.join(__dirname, '..'));
const { chromium } = createRequire(path.join(APP, 'package.json'))('playwright');
const PORT = Number(process.argv[2]);
if (!Number.isInteger(PORT) || (PORT >= 5173 && PORT <= 5179)) { console.error(`FAIL  give your own walk server's port (not 5173-5179); got ${process.argv[2]}`); process.exit(2); }
const BASE = `http://127.0.0.1:${PORT}`;
const FLOOR = 11;
const CONTACT = 'fixtureReadyContact'; const DEAL = `${CONTACT}-opp`; const DEAL_B = `${CONTACT}-opp-b`;
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d).slice(0, 600)}`}`); } };

(async () => {
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('dialog', (d) => d.accept());
  const ev = (fn, a) => page.evaluate(fn, a);
  const wait = (ms) => page.waitForTimeout(ms);
  const text = (tid) => ev((t) => document.querySelector(`[data-testid="${t}"]`)?.textContent.replace(/\s+/g, ' ').trim() ?? null, tid);
  const warning = () => text('current-offer-integrity-warning');
  /* What the NEXT deal-list reads answer for the Current Offer: undefined = as stored, null = empty, number = that value. */
  let listOffer; let listReads = 0; let secondDeal = false; let acceptNote = null; let offerFieldId = null;
  const setOffer = (o) => { const fields = (o.customFields || []).filter((f) => f.id !== offerFieldId);
    return { ...o, customFields: listOffer === null ? fields : [...fields, { id: offerFieldId, fieldValueNumber: listOffer }] }; };
  await page.route(/\/\.netlify\/functions\/ghl-opportunities(\?|$)/, async (route) => {
    const res = await route.fetch(); const body = await res.json(); listReads++;
    for (const o of body.opportunities) for (const f of o.customFields || []) if (Object.values(f).includes(400000)) offerFieldId = f.id;
    if (listOffer !== undefined && offerFieldId) body.opportunities = body.opportunities.map((o) => (o.id === DEAL ? setOffer(o) : o));
    if (secondDeal) { const a = body.opportunities.find((o) => o.id === DEAL);
      body.opportunities.push({ ...a, id: DEAL_B, name: 'Second fixture deal', customFields: (a.customFields || []).filter((f) => f.id !== offerFieldId) }); }
    await route.fulfill({ response: res, json: body });
  });
  await page.route(/\/\.netlify\/functions\/.*notes/i, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch(); let body; try { body = await res.json(); } catch { return route.fulfill({ response: res }); }
    if (Array.isArray(body.notes)) {
      const mine = body.notes.find((n) => n.body.includes(DEAL) && /accept/i.test(n.body) && /IAOS SELLER CALL OUTCOME/i.test(n.body));
      if (mine && !acceptNote) acceptNote = mine;
      if (secondDeal && acceptNote) body.notes.push({ ...acceptNote, id: 'second-deal-accept', body: acceptNote.body.split(DEAL).join(DEAL_B) });
    }
    await route.fulfill({ response: res, json: body });
  });
  const open = async (deal) => {
    await page.goto(`${BASE}/__walk/state`); await ev(() => { localStorage.clear(); sessionStorage.clear(); return fetch('/__walk/reset', { method: 'POST' }); });
    await page.goto(`${BASE}/contacts/${CONTACT}/seller-call${deal ? `?deal=${deal}` : ''}`, { timeout: 120000 }); await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await wait(2500);
  };
  const recordAndAccept = async () => {
    await page.getByTestId('sc-nav-address').click(); await wait(300); await page.getByTestId('sc-next').click(); await wait(1500);
    await page.getByTestId('sc-nav-price').click(); await wait(300); await page.getByTestId('sc-field-price-amount').fill('380000'); await page.getByTestId('sc-next').click(); await wait(2000);
    await page.getByTestId('sc-activity-offer').click(); await page.getByTestId('offer-strategy-panel').waitFor(); await wait(400);
    await page.getByTestId('os-considering').fill('400000'); await page.getByTestId('os-record').click();
    for (let i = 0; i < 60 && (await text('os-current-offer')) !== '$400,000'; i++) await wait(250);
    const readsBefore = listReads;
    await page.getByTestId('call-outcome-accept-toggle').scrollIntoViewIfNeeded(); await page.getByTestId('call-outcome-accept-toggle').click(); await wait(300);
    await page.getByTestId('call-outcome-accept-confirm').click();
    await page.getByTestId('agreement-reached-banner').waitFor({ timeout: 30000 });
    const seen = []; for (let i = 0; i < 12; i++) { const w = await warning(); if (w) seen.push(w); await wait(250); }
    return { seen, reads: listReads - readsBefore };
  };
  /* Logging a call makes the page read the deal list and notes again (the app's own re-read, no reload). */
  const reread = async (offer) => {
    listOffer = offer; const before = listReads;
    await page.getByTestId('call-log-result-voicemail').scrollIntoViewIfNeeded(); await page.getByTestId('call-log-result-voicemail').click(); await wait(200);
    await page.getByTestId('call-log-save').click();
    for (let i = 0; i < 80 && listReads === before; i++) await wait(250);
    await wait(1200);
    return { reads: listReads - before, warning: await warning() };
  };
  const goDeal = async (deal) => { await ev((u) => { history.pushState({}, '', u); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, `/contacts/${CONTACT}/seller-call?deal=${deal}`); await wait(1500); };

  try {
    await open();
    const a = await recordAndAccept();
    const st = await ev(() => fetch('/__walk/state').then((r) => r.json()));
    check('A1 the $400,000 offer is stored and the agreement recorded', st.currentOffer === 400000 && st.outcomes.length === 1 && st.outcomes[0].kind === 'accept', st);
    check('A2 no false "empty" warning at any moment in the 3 s after Confirm Accept (the deal list was not read again)', a.seen.length === 0 && a.reads === 0, a);
    const r0 = await reread(undefined);   // learns the field id from the stored 400000
    check('R0 re-read with the stored value: no warning', r0.reads > 0 && r0.warning === null, r0);
    const r1 = await reread(null);
    check('R1 re-read, GHL field genuinely EMPTY: the warning says so', r1.reads > 0 && /field in GHL is empty/.test(r1.warning || ''), r1);
    const r2 = await reread(390000);
    check('R2 re-read, GHL holds a DIFFERENT value: the warning names $390,000', r2.reads > 0 && /shows \$390,000/.test(r2.warning || ''), r2);
    const r3 = await reread(400000);
    check('R3 re-read, GHL holds the agreed value: no warning', r3.reads > 0 && r3.warning === null, r3);
    listOffer = undefined;
    await page.reload(); await page.getByTestId('agreement-reached-banner').waitFor({ timeout: 60000 }); await wait(2000);
    check('L a reload: no warning', (await warning()) === null, await warning());

    secondDeal = true;
    await open(DEAL);
    const d0 = await recordAndAccept();
    await goDeal(DEAL_B); await page.getByTestId('agreement-reached-banner').waitFor({ timeout: 30000 });
    const b = await warning();
    await goDeal(DEAL); await page.getByTestId('agreement-reached-banner').waitFor({ timeout: 30000 });
    const back = await warning();
    check('D1 deal A, accepted this visit: no warning', d0.seen.length === 0, d0);
    check('D2 deal B on the same list, its field genuinely empty: warned (deal A\'s save does not silence it)', /field in GHL is empty/.test(b || ''), b);
    check('D3 back on deal A: still no warning', back === null, back);
    const appErrors = errors.filter((e) => !/WebSocket closed without opened/.test(e));
    check('W no app page errors', appErrors.length === 0, appErrors.slice(0, 3));
  } catch (e) { console.error(e); failures += 1; }
  await browser.close();
  console.log(`checksRun=${checks} failures=${failures} floor=${FLOOR}`);
  if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(1); }
  console.log(`\nB15-05 Current Offer warning (walk): ${checks - failures}/${checks} checks passed`);
  process.exit(failures === 0 ? 0 : 1);
})();
