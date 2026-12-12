/**
 * B15-30 / INV-140 (with INV-105, INV-103, INV-101; reuses B8-10 / INV-53) -- finish-and-resume, first local increment
 * (Captain GO 2026-12-01). The REAL app against the LOCAL resume walk server (fictional seller Alex Morgan, two deals,
 * in-memory writes; nothing leaves the machine):
 *
 *   node scripts/harness/seller-call-resume-walk/serve.cjs <port>
 *   node scripts/test-b15-30-finish-resume-walk.cjs <port>          (the port is REQUIRED; 5173-5179 is refused)
 *
 * M  main path, deal A (412 Juniper St):
 *    M1 the out-of-order $450,000 is confirmed from Price expectations (existing Confirm & Next) before anything else
 *    M2 condition marked "Seller doesn't know"; Summary shows Research & Callback with ONE primary action
 *    M3 the suggested research names the unknown condition and the missing comparable sales
 *    M4 Finish: call notes saved (Summary carries the research block and the agreed time), then Follow-Up at
 *       Fri Dec 4 10:00 AM CT through the existing writer; the callback field holds that instant
 *    M5 only note / callback / last-touch writes; no Current Offer, no agreement, nothing for deal B
 * R  resume from the follow-up path (clock at Fri Dec 4 9:55 AM CT):
 *    R1 the Dashboard's Callbacks list shows Alex Morgan due today with a Resume call link
 *    R2 Resume call opens deal A directly (the deal the callback belongs to), not the chooser
 *    R3 the resume card shows what the seller said, what is confirmed, what is still open, the callback and the next
 *       question (Condition & repairs)
 *    R4 confirmed answers are On Record (Opening, Reason, Price), so they are not asked again
 * L  two deals, no leakage: deal B shows only its own call notes and callback; A's never shows on B, B's never on A
 * D  decline: notes saved, NO callback write, NO outcome; resume says the seller declined
 * F  refused save: nothing scheduled, honest message, answers kept; Finish again saves once and schedules once
 * U  uncertain save: nothing scheduled; Finish again sends nothing blind (no second note, no callback)
 * W  no page errors
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const APP = path.resolve(__dirname, '..');
const { chromium } = createRequire(path.join(APP, 'package.json'))('playwright');
const PORT = Number(process.argv[2]);
if (!Number.isInteger(PORT) || (PORT >= 5173 && PORT <= 5179)) { console.error(`FAIL  give your own walk server's port (not 5173-5179); got ${process.argv[2]}`); process.exit(2); }
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.RESUME_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d).slice(0, 900)}`}`); } };
const CONTACT = 'alexMorganContact';
const A = 'alexMorgan-juniper';
const B = 'alexMorgan-cedar';
const DEC4_10 = '2026-12-04T16:00:00.000Z';
const FRI_955 = Date.parse('2026-12-04T15:55:00.000Z');

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
  const dialogs = [];
  let phase = 'M';
  page.on('dialog', (dlg) => { dialogs.push(`${phase}:${dlg.type()}:${page.url().replace(BASE, '')}`); dlg.accept().catch(() => {}); });
  const st = () => page.evaluate(() => fetch('/__walk/state').then((r) => r.json()));
  const wait = (ms) => page.waitForTimeout(ms);
  /** The whole brief, with the previous conversation opened (INV-151: it starts closed). */
  const readBrief = async () => {
    await page.getByTestId('sc-resume-full').evaluate((e) => { e.open = true; }).catch(() => {});
    return (await page.getByTestId('sc-resume').innerText().catch(() => '')).replace(/\s+/g, ' ');
  };
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false }); };
  const reset = async () => {
    await page.goto(`${BASE}/__walk/state`);
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); return fetch('/__walk/reset', { method: 'POST' }); });
  };
  const fault = (m) => page.evaluate((mm) => fetch(`/__walk/fault?mode=${mm}`, { method: 'POST' }), m);
  const openDeal = async (deal) => {
    await page.goto(`${BASE}/contacts/${CONTACT}/seller-call?deal=${encodeURIComponent(deal)}`, { timeout: 120000 });
    await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await wait(1500);
  };
  const nav = async (id) => { await page.getByTestId(`sc-nav-${id}`).click(); await wait(250); };
  const text = async (id) => (await page.getByTestId(id).count()) ? (await page.getByTestId(id).first().innerText()).replace(/\s+/g, ' ').trim() : null;
  /** Fills a fresh call on deal A up to Summary: opening, the volunteered price (confirmed), unknown condition, reason. */
  const fillCall = async ({ price = true } = {}) => {
    await nav('opening');
    await page.getByTestId('sc-field-ownership-owners').selectOption({ value: 'Owner' });
    await page.getByTestId('sc-field-opening-response').fill('Alex picked up. Inherited the house from an aunt and is open to selling.');
    if (price) {
      await nav('price');
      await page.getByTestId('sc-field-price-amount').fill('450000');
      await page.getByTestId('sc-next').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="sc-card"]')?.getAttribute('data-question') === 'summary', null, { timeout: 15000 }).catch(() => {});
    }
    await nav('condition');
    await page.getByTestId('sc-field-condition-overall').fill('Roof replaced in 2019. Has never had the foundation checked.');
    await page.getByTestId('sc-dont-know').click(); await wait(300);
    await nav('reason');
    await page.getByTestId('sc-field-reason-reason').fill('Inherited from her aunt; lives in Dallas and does not want to manage it.');
    await nav('summary');
    await page.getByTestId('sc-field-summary-next').fill('Alex wants a fair price and is open to selling as-is.');
  };
  /* Captain 2026-12-02: one shared date (the Summary Follow-up date), an explicit hour and minute (00/15/30/45); a confirmed
     Finish returns to the Dashboard. Returns where Finish left the operator and what it said. */
  const finish = async ({ yes, date = '2026-12-04', hour = '10', minute = '00' }) => {
    await page.getByTestId(yes ? 'sc-research-permission-yes' : 'sc-research-permission-no').check();
    if (yes) {
      await page.getByTestId('sc-research-date').fill(date);
      await page.getByTestId('sc-research-time').selectOption(`${hour.padStart(2, '0')}:${minute}`);

    }
    await page.getByTestId('sc-research-finish').click();
    await page.waitForFunction(() => {
      if (document.querySelector('[data-testid="finished-call"]')) return true;
      const b = document.querySelector('[data-testid="sc-research-finish"]');
      return b && !b.disabled && document.querySelector('[data-testid="sc-research-msg"]');
    }, null, { timeout: 30000 }).catch(() => {});
    await wait(800);
    if (await page.getByTestId('finished-call').count()) {
      return { where: 'dashboard', text: (await page.getByTestId('finished-call').innerText()).replace(/\s+/g, ' '),
        seller: await text('finished-call-seller'), property: await text('finished-call-property'), outcome: await text('finished-call-outcome'),
        href: await page.getByTestId('finished-call-open').getAttribute('href') };
    }
    return { where: 'call', text: await text('sc-research-msg') };
  };
  const forDeal = (s, deal) => ({
    convs: s.conversations.filter((c) => c.opportunityId === deal),
    outs: s.outcomes.filter((o) => o.opportunityId === deal),
  });

  /* ---------------- M: main path ---------------- */
  await reset();
  /* CAP-074 diagnostic (INV-140 40559716): phase M runs on a FIXED earlier clock, Thu Dec 3 2026 2:00 PM CT, so its saved
     records are older than phase R's Fri Dec 4 9:55 AM CT visit on any real date. Same walkClockOffsetMs mechanism phase R
     uses; set after reset() (which clears localStorage) and before the first page load. Phase R overwrites it. */
  await page.evaluate((target) => { localStorage.setItem('walkClockOffsetMs', String(target - Date.now())); }, Date.parse('2026-12-03T20:00:00.000Z'));
  await page.goto(`${BASE}/contacts/${CONTACT}/seller-call`, { timeout: 120000 });
  await page.getByTestId('deal-chooser').waitFor({ timeout: 120000 }); await wait(1200);
  check('M0 two deals: the chooser asks which deal (IAOS never assumes)', (await page.locator('[data-testid^="deal-choice-alexMorgan"]').count()) === 2);
  await page.getByTestId(`deal-choice-${A}`).click();
  await page.getByTestId('sc-card').waitFor({ timeout: 60000 }); await wait(1500);
  check('M0 a fresh deal shows no resume card', (await page.getByTestId('sc-resume').count()) === 0);
  check('M0 a first call keeps the usual opening: Opening/Owner with Cold Outreach selected', (await page.getByTestId('sc-card').getAttribute('data-question')) === 'opening' && (await page.getByTestId('sc-opening-cold').getAttribute('aria-pressed')) === 'true');
  await fillCall();
  let s = await st();
  const priceSaved = s.writeLog.some((w) => w.op === 'note.create');
  check('M1 the volunteered $450,000 was confirmed out of order through the existing Seller price save', priceSaved, s.writeLog);
  check('M2 Summary shows Research & Callback with one primary Finish action', (await page.getByTestId('sc-research').count()) === 1 && (await page.locator('.sc-primary').count()) === 1);
  const sugg = (await page.getByTestId('sc-research-list').innerText()).replace(/\s+/g, ' ');
  check('M3 suggested research names the unknown condition and the missing comps', /Condition: the seller doesn't know/.test(sugg) && /Comparable sales: not enough qualifying sales/.test(sugg), sugg);
  await page.getByTestId('sc-research-permission-yes').check();
  const timeValues = await page.getByTestId('sc-research-time').locator('option').evaluateAll((os) => os.map((o) => o.value).filter((v) => v !== ''));
  check('M4 one readable time field: every hour, minutes exactly 00/15/30/45 (96 choices)', timeValues.length === 96 && [...new Set(timeValues.map((v) => v.slice(3)))].join(',') === '00,15,30,45' && timeValues.includes('08:15') && timeValues.includes('23:45'), timeValues.slice(0, 6));
  check('M4 the time is explicit: none is chosen for the operator', (await page.getByTestId('sc-research-time').inputValue()) === '');
  await page.getByTestId('sc-research-date').fill('2026-12-04');
  check('M4 one shared date: the callback date IS the Summary Follow-up date', (await page.getByTestId('sc-field-summary-followup').inputValue()) === '2026-12-04');
  await page.getByTestId('sc-field-summary-followup').fill('2026-12-05'); await wait(200);
  const dAfter = await page.getByTestId('sc-research-date').inputValue();
  await page.getByTestId('sc-research-date').fill('2026-12-04'); await wait(200);
  check('M4 changing either view changes both', dAfter === '2026-12-05' && (await page.getByTestId('sc-field-summary-followup').inputValue()) === '2026-12-04', { dAfter });
  await page.getByTestId('sc-research-time').selectOption('10:00');
  check('M4 the agreed time reads back in Central', (await text('sc-research-when-text')) === 'Fri, Dec 4, 10:00 AM CT', await text('sc-research-when-text'));
  await shot('m-before-finish');
  const writesBefore = (await st()).writeLog.length;
  const fin = await finish({ yes: true });
  await shot('m-after-finish-dashboard');
  check('M4 a confirmed Finish returns to the Dashboard', fin.where === 'dashboard' && new URL(page.url()).pathname === '/dashboard', { fin, url: page.url() });
  check('M4 the Dashboard shows the seller, the property, the recorded callback and Open deal for that property',
    fin.seller === 'Alex Morgan' && fin.property === '412 Juniper St' && /Callback scheduled: Fri, Dec 4, 10:00 AM CT/.test(fin.outcome || '') && fin.href === `/contacts/${CONTACT}/seller-call?deal=${A}`, fin);
  s = await st();
  const a1 = forDeal(s, A);
  check('M4 one call note saved for deal A, carrying the research block and the agreed time', a1.convs.length === 1 && /Still to research:/.test(a1.convs[0].summary) && /Callback agreed: Fri, Dec 4, 10:00 AM CT/.test(a1.convs[0].summary) && /Alex wants a fair price/.test(a1.convs[0].summary), a1.convs);
  check('M4 Follow-Up recorded for deal A at Dec 4 10:00 AM CT (existing outcome writer)', a1.outs.length === 1 && a1.outs[0].kind === 'follow_up' && a1.outs[0].followUpAt === DEC4_10, a1.outs);
  check('M4 the contact callback holds that instant', s.callback === DEC4_10, s.callback);
  const newOps = s.writeLog.slice(writesBefore).map((w) => w.op);
  check('M5 Finish wrote only notes, the callback and last touch', newOps.length > 0 && newOps.every((o) => ['note.create', 'contact.callback', 'contact.lastCallAttempt'].includes(o)), newOps);
  // M6: a repeated Finish -- back to the same call (browser Back), the same answers, the same time, Finish again.
  const beforeDup = (await st()).writeLog.length;
  await page.goBack(); await wait(2000);
  if (await page.getByTestId('deal-chooser').count()) await page.getByTestId(`deal-choice-${A}`).click();   // Back returns to where the call began
  await page.getByTestId('sc-card').waitFor({ timeout: 60000 }); await wait(1500);
  await nav('summary');
  const dup = await finish({ yes: true });
  s = await st();
  check('M6 a repeated Finish sends NOTHING extra (no note, no callback, no outcome)', s.writeLog.length === beforeDup && forDeal(s, A).outs.length === 1 && forDeal(s, A).convs.length === 1, { ops: s.writeLog.slice(beforeDup), dup });
  check('M6 ...and returns to the Dashboard saying the callback was already scheduled', dup.where === 'dashboard' && /Callback already scheduled: Fri, Dec 4, 10:00 AM CT/.test(dup.outcome || ''), dup);
  check('M5 no Current Offer, no agreement, nothing new for deal B', s.writeLog.every((w) => w.op !== 'opportunity.currentOffer') && s.outcomes.every((o) => o.kind !== 'accept') && forDeal(s, B).convs.length === 1 && forDeal(s, B).outs.length === 1, s);

  /* ---------------- R: resume from the follow-up path ---------------- */
  /* CAP-074 diagnostic: leave the phase-M clock behind before phase R computes its offset. /__walk/state is plain JSON
     with no walk clock, so the unchanged line below sees the real Date.now(), exactly as in the unpinned walk. */
  await page.goto(`${BASE}/__walk/state`);
  phase = 'R';
  await page.evaluate((target) => { localStorage.setItem('walkClockOffsetMs', String(target - Date.now())); }, FRI_955);
  await page.goto(`${BASE}/`, { timeout: 120000 });
  await page.getByTestId(`callback-open-${CONTACT}-${A}`).waitFor({ timeout: 60000 }).catch(() => {});
  await wait(800);
  await shot('r-dashboard');
  const dash = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
  check('R1 the Dashboard lists the Juniper callback due today as its own property row, with Open deal', (await page.getByTestId(`callback-open-${CONTACT}-${A}`).count()) === 1 && /Today — /.test(dash) && /412 Juniper St/.test(dash), dash.slice(0, 400));
  await page.getByTestId(`callback-open-${CONTACT}-${A}`).click();
  phase = 'RESUMED';
  await page.getByTestId('sc-card').waitFor({ timeout: 60000 }).catch(() => {}); await wait(1500);
  check('R2 Resume call opens deal A (the callback\'s deal) directly, no chooser', (await page.getByTestId('deal-chooser').count()) === 0 && (await page.getByTestId('sc-card').count()) === 1 && /412 Juniper/.test((await page.locator('body').innerText())), page.url());
  await shot('r-resume');
  const resume = await readBrief();
  check('R3 callback shown: Fri, Dec 4, 10:00 AM CT', /Callback agreed: Fri, Dec 4, 10:00 AM CT/.test(resume), resume);
  check('R3 what the seller said: the reason and the unknown condition', /Inherited from her aunt/.test(resume) && /Condition & repairs: Seller doesn't know/.test(resume), resume);
  check('R3 confirmed on record: the Seller price $450,000', /Seller price: \$450,000/.test(resume), resume);
  check('R3 still open: the unknown condition (as the seller said it) and comparable sales', /still open now.*Condition: the seller doesn't know/i.test(resume) && !/Condition: not discussed yet/.test(resume) && /Comparable sales/.test(resume), resume);
  check('R3 one next step: Property verification (not confirmed yet; the same requirement as the guided Next)', /Continue conversation: Property verification/.test(resume), resume);
  check('R2 the resumed call opens with the Follow-up opening line, on that next question', /Open with .*following up on our conversation/.test(resume) && (await page.getByTestId('sc-card').getAttribute('data-question')) === 'address', { q: await page.getByTestId('sc-card').getAttribute('data-question') });
  const sticky = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
  check('R2 the guided Next names the same step (confirm the property)', /Next: confirm the property/.test(sticky));
  const resumeWrites = (await st()).writeLog.length;
  const statusOf = async (id) => (await text(`sc-status-${id}`));
  const sOpen = await statusOf('opening'), sReason = await statusOf('reason'), sPrice = await statusOf('price'), sCond = await statusOf('condition');
  check('R4 confirmed answers are On Record (not asked again): Opening, Reason, Price', sOpen === 'On Record' && sReason === 'On Record' && sPrice === 'On Record', { sOpen, sReason, sPrice });
  check('R4 the unknown condition is still open', sCond !== 'On Record', sCond);
  await nav('opening');
  check('R4 the Follow-up opening is the one selected', (await page.getByTestId('sc-opening-follow_up').getAttribute('aria-pressed')) === 'true');
  await nav('summary');
  await page.getByTestId('sc-resume-go').click(); await wait(300);
  check('R4 Go to this question returns to Property verification', (await page.getByTestId('sc-card').getAttribute('data-question')) === 'address');
  check('R5 resuming sent nothing (no write, no call)', (await st()).writeLog.length === resumeWrites);

  /* ---------------- L: two deals, no leakage ---------------- */
  phase = 'L';
  await openDeal(B);
  const resumeB = await readBrief();
  check('L1 deal B shows only its own call notes (tenant moving out, $310,000)', /Tenant is moving out/.test(resumeB) && /310000/.test(resumeB) && !/Inherited from her aunt/.test(resumeB) && !/450000/.test(resumeB), resumeB);
  check('L1 deal B shows its own Follow-Up, not deal A\'s Dec 4 callback', /Wed, Nov 25/.test(resumeB) && !/Dec 4/.test(resumeB), resumeB);
  await openDeal(A);
  const resumeA = await readBrief();
  check('L2 deal A never shows deal B\'s notes', !/Tenant is moving out/.test(resumeA) && !/310000/.test(resumeA), resumeA);
  await page.evaluate(() => localStorage.removeItem('walkClockOffsetMs'));

  /* ---------------- D: decline ---------------- */
  phase = 'D';
  await reset();
  await openDeal(A);
  await fillCall({ price: false });
  const beforeD = (await st()).writeLog.length;
  const finD = await finish({ yes: false });
  s = await st();
  const dOps = s.writeLog.slice(beforeD).map((w) => w.op);
  check('D1 decline: notes saved, back on the Dashboard saying no callback', finD.where === 'dashboard' && /No callback: the seller declined/.test(finD.outcome || '') && finD.property === '412 Juniper St', finD);
  check('D1 decline wrote the call note only (no callback, no outcome, no last touch)', dOps.length === 1 && dOps[0] === 'note.create' && forDeal(s, A).outs.length === 0, dOps);
  check('D1 the contact callback is unchanged (still deal B\'s)', s.callback === '2026-11-25T16:00:00.000Z', s.callback);
  check('D1 the saved Summary records the decline', /Callback: the seller declined\. Nothing scheduled\./.test(forDeal(s, A).convs[0]?.summary || ''), forDeal(s, A).convs);
  await openDeal(A);
  const resumeD = await readBrief();
  check('D2 resume says the seller declined a callback', /The seller declined a callback/.test(resumeD), resumeD);

  /* ---------------- F: refused save ---------------- */
  phase = 'F';
  await reset();
  await openDeal(A);
  await fillCall({ price: false });
  await fault('refuse');
  const beforeF = (await st()).writeLog.length;
  const finF = await finish({ yes: true });
  const msgF = finF.text;
  s = await st();
  check('F1 refused: stays on the call with an honest message, nothing scheduled', finF.where === 'call' && /were not saved/.test(msgF || '') && /Nothing was scheduled/.test(msgF || ''), finF);
  check('F1 refused: no write reached the fixture, no outcome, callback unchanged', s.writeLog.length === beforeF && forDeal(s, A).outs.length === 0 && s.callback === '2026-11-25T16:00:00.000Z', { ops: s.writeLog.slice(beforeF), cb: s.callback });
  await nav('reason');
  check('F1 the answers are kept', /Inherited from her aunt/.test(await page.getByTestId('sc-field-reason-reason').inputValue()));
  await nav('summary');
  check('F2 the agreed date and time are kept on the call', (await page.getByTestId('sc-research-date').inputValue()) === '2026-12-04' && (await page.getByTestId('sc-research-time').inputValue()) === '10:00');
  const finF2 = await finish({ yes: true });
  s = await st();
  check('F2 Finish again returns to the Dashboard', finF2.where === 'dashboard', finF2);
  check('F2 Finish again: saved once and scheduled once', forDeal(s, A).convs.length === 1 && forDeal(s, A).outs.length === 1 && s.callback === DEC4_10, { convs: forDeal(s, A).convs.length, outs: forDeal(s, A).outs, cb: s.callback });

  /* ---------------- U: uncertain save ---------------- */
  phase = 'U';
  await reset();
  await openDeal(A);
  await fillCall({ price: false });
  await fault('uncertain-lost');
  const beforeU = (await st()).writeLog.length;
  const finU = await finish({ yes: true });
  const msgU = finU.text;
  s = await st();
  check('U1 uncertain: stays on the call with Check again, nothing scheduled', finU.where === 'call' && /can't tell yet/.test(msgU || '') && forDeal(s, A).outs.length === 0 && s.callback === '2026-11-25T16:00:00.000Z', finU);
  await page.getByTestId('sc-research-finish').click(); await wait(2500);
  s = await st();
  check('U2 Finish again sends nothing blind: no second note, no callback', s.writeLog.length === beforeU && forDeal(s, A).outs.length === 0, s.writeLog.slice(beforeU));
  check('U2 Check again is offered for the call notes', (await page.getByTestId('sc-save-check-note').count()) === 1);

  /* ---------------- N: leaving after the actual Finish (integration with B15-04 / INV-101 264aba0) ---------------- */
  {
    // N1: a confirmed Finish whose call note carries the typed Reason -> leaving does not warn.
    phase = 'N1';
    await reset();
    await openDeal(A);
    await fillCall({ price: false });
    const d1 = dialogs.length;
    const finN1 = await finish({ yes: true });
    const n1Prompts = dialogs.length - d1;
    check('N1 Finish saved the note (Reason typed) and scheduled the callback', finN1.where === 'dashboard' && /Callback scheduled: Fri, Dec 4, 10:00 AM CT/.test(finN1.outcome || ''), finN1);
    check('N1 the automatic return after that confirmed Finish does NOT warn (the saved Reason is not unsaved work)', n1Prompts === 0, { n1Prompts, dialogs: dialogs.slice(d1) });
    // N2: after the Finish, editing the Reason is real unsaved work -> leaving still warns; nothing is written by the edit.
    phase = 'N2';
    await reset();
    await openDeal(A);
    await fillCall({ price: false });
    const finN2 = await finish({ yes: true });
    check('N2 Open deal on the Dashboard reopens that property', finN2.where === 'dashboard', finN2);
    await page.getByTestId('finished-call-open').click();
    await page.getByTestId('sc-card').waitFor({ timeout: 60000 }); await wait(1500);
    check('N2 ...on deal A (412 Juniper St)', new URL(page.url()).searchParams.get('deal') === A, page.url());
    await nav('reason');
    await page.getByTestId('sc-field-reason-reason').fill('Inherited from her aunt; now also wants to close before March.');
    await wait(400);
    const w2 = (await st()).writeLog.length;
    const d2 = dialogs.length;
    await page.goto(`${BASE}/`, { timeout: 120000 }); await wait(1500);
    const n2Prompts = dialogs.length - d2;
    check('N2 a later Reason edit still warns on leaving', n2Prompts >= 1 && dialogs.slice(d2).every((x) => /beforeunload/.test(x)), { n2Prompts, dialogs: dialogs.slice(d2) });
    check('N2 the edit itself wrote nothing', (await st()).writeLog.length === w2);
    // N3: a decline (notes only, confirmed) -> leaving does not warn either.
    phase = 'N3';
    await reset();
    await openDeal(A);
    await fillCall({ price: false });
    const d3 = dialogs.length;
    const finN3 = await finish({ yes: false });
    check('N3 the automatic return after a confirmed decline does NOT warn', finN3.where === 'dashboard' && dialogs.length - d3 === 0, { finN3, dialogs: dialogs.slice(d3) });
  }

  /* ---------------- E: an explicitly agreed 8:15 AM callback (outside the 9-7 suggestion window) ---------------- */
  phase = 'E';
  await reset();
  await openDeal(A);
  await fillCall({ price: false });
  const beforeE = (await st()).writeLog.length;
  await page.getByTestId('sc-research-permission-yes').check();
  const hours = (await page.getByTestId('sc-research-time').locator('option').evaluateAll((os) => os.map((o) => o.value).filter((v) => v !== ''))).filter((v) => v.endsWith(':00')).map((v) => String(Number(v.slice(0, 2))));
  check('E1 every hour of the day can be chosen, including 8 AM', hours.length === 24 && hours.includes('8'), hours);
  const finE = await finish({ yes: true, date: '2026-12-04', hour: '8', minute: '15' });
  s = await st();
  check('E2 the agreed 8:15 AM is recorded: Dashboard says Fri, Dec 4, 8:15 AM CT', finE.where === 'dashboard' && /Callback scheduled: Fri, Dec 4, 8:15 AM CT/.test(finE.outcome || ''), finE);
  check('E2 the Follow-Up and the contact callback hold 14:15Z (8:15 AM CST)', forDeal(s, A).outs.length === 1 && forDeal(s, A).outs[0].followUpAt === '2026-12-04T14:15:00.000Z' && s.callback === '2026-12-04T14:15:00.000Z', { outs: forDeal(s, A).outs, cb: s.callback });
  check('E2 the saved Summary says the agreed time', /Callback agreed: Fri, Dec 4, 8:15 AM CT/.test(forDeal(s, A).convs[0]?.summary || ''), forDeal(s, A).convs);
  check('E2 one note + callback + callback note + last touch + Follow-Up', s.writeLog.length - beforeE === 5, s.writeLog.slice(beforeE).map((w) => w.op));

  /* ---------------- V / X: uncertain save, then LEAVE and REOPEN (Bones REVISE on f83e5c1) ---------------- */
  for (const [tag, mode] of [['V', 'uncertain-landed'], ['X', 'uncertain-lost']]) {
    phase = tag;
    const landed = mode === 'uncertain-landed';
    await reset();
    await openDeal(A);
    await fillCall({ price: false });
    await fault(mode);
    const w0 = (await st()).writeLog.length;
    const fin1 = await finish({ yes: true });
    let s1 = await st();
    const firstMsg = fin1.where === 'call' ? fin1.text : `LEFT THE CALL: ${fin1.text}`;
    const checkBefore = await page.getByTestId('sc-save-check-note').count();
    const w1 = s1.writeLog.length;
    // Actually leave (full navigation to the Dashboard; any leave prompt is accepted) and reopen the same deal.
    await page.goto(`${BASE}/`, { timeout: 120000 }); await wait(2500);
    await openDeal(A);
    await nav('summary'); await wait(500);
    let s2 = await st();
    const checkAfter = await page.getByTestId('sc-save-check-note').count();
    const reasonKept = /Inherited from her aunt/.test((await page.locator('body').innerText()));
    // Returning Finish with the same callback time, no other edit.
    const fin3 = await finish({ yes: true });
    let s3 = await st();
    const returnMsg = fin3.where === 'call' ? fin3.text : `LEFT THE CALL: ${fin3.text}`;
    // The read-only Check again.
    await page.getByTestId('sc-save-check-note').click();
    await page.waitForFunction(() => !/Checking the record/.test(document.querySelector('[data-testid="sc-save-result-note"]')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
    await wait(800);
    const afterCheck = (await text('sc-save-result-note')) || '';
    let s4 = await st();
    // Finish once more.
    const fin5 = await finish({ yes: true });
    let s5 = await st();
    const finalMsg = fin5.text;
    const convA = (x) => forDeal(x, A).convs.length, outA = (x) => forDeal(x, A).outs.length;
    const counts = {
      mode, initialApplied: w1 - w0, checkAgainBeforeLeave: checkBefore, checkAgainAfterReopen: checkAfter,
      writesOnReopen: s2.writeLog.length - w1, returningFinishWrites: s3.writeLog.length - s2.writeLog.length,
      checkAgainWrites: s4.writeLog.length - s3.writeLog.length, finalFinishWrites: s5.writeLog.length - s4.writeLog.length,
      finalFinishOps: s5.writeLog.slice(s4.writeLog.length).map((w) => w.op),
      conversationNotesA: convA(s5), followUpsA: outA(s5), totalApplied: s5.writeLog.length - w0, callback: s5.callback,
    };
    console.log(`COUNTS ${JSON.stringify(counts)}`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${tag.toLowerCase()}-${mode}-final.png`) });
    check(`${tag}1 ${mode}: first Finish is uncertain, schedules nothing, offers Check again`, /can't tell yet/.test(firstMsg || '') && checkBefore === 1 && outA(s1) === 0, { firstMsg, checkBefore });
    check(`${tag}2 ${mode}: after leaving and reopening, the answers are kept and Check again is STILL offered`, reasonKept && checkAfter === 1, { reasonKept, checkAfter });
    check(`${tag}3 ${mode}: reopening sends nothing`, counts.writesOnReopen === 0, counts);
    check(`${tag}4 ${mode}: the returning Finish sends nothing (no new note, no callback) and says it cannot tell yet`, counts.returningFinishWrites === 0 && /can't tell yet/.test(returnMsg || ''), { counts, returnMsg });
    check(`${tag}5 ${mode}: Check again is a read (no write)`, counts.checkAgainWrites === 0, counts);
    if (landed) {
      check('V6 landed: Check again finds the note on the record', /Found on the record/.test(afterCheck), afterCheck);
      check('V7 landed: the next Finish schedules once, without resending the note (callback, callback note, last touch, Follow-Up)', counts.finalFinishWrites === 4 && counts.finalFinishOps.filter((o) => o === 'note.create').length === 2 && counts.callback === DEC4_10, counts);
      check('V8 landed: exactly ONE conversation note and ONE Follow-Up for the deal', counts.conversationNotesA === 1 && counts.followUpsA === 1, counts);
    } else {
      check('X6 lost: Check again cannot find it, so it stays unresolved', /Not found on the record yet/.test(afterCheck), afterCheck);
      check('X7 lost: Finish still sends nothing and schedules nothing', counts.finalFinishWrites === 0 && counts.followUpsA === 0 && counts.conversationNotesA === 0 && counts.callback === '2026-11-25T16:00:00.000Z', counts);
    }
  }

  check('W no page errors', errors.length === 0, errors);
  check('W leaving the resumed (untyped) call never prompts: no leave-page prompt from the resumed visit or the deal switch', !dialogs.some((x) => /^(RESUMED|L):/.test(x)), dialogs);
  console.log(`NOTE  leave-page prompts observed elsewhere (not asserted): ${JSON.stringify(dialogs.filter((x) => !/^(RESUMED|L):/.test(x)))}`);
  await browser.close();
  console.log(`\nB15-30 finish-and-resume walk: ${checks - failures}/${checks} checks passed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
