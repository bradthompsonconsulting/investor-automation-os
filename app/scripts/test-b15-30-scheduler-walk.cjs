/**
 * B15-30 / INV-140 -- the shared callback scheduler (Captain build GO 2026-12-02; Jess ruling: one callback per property
 * from the deal's latest Follow-Up, the contact field kept for compatibility). The REAL app against the LOCAL resume walk
 * server (fictional Alex Morgan: Juniper + Cedar; in-memory writes):
 *
 *   node scripts/harness/seller-call-resume-walk/serve.cjs <port>
 *   node scripts/test-b15-30-scheduler-walk.cjs <port>            (the port is REQUIRED; 5173-5179 is refused)
 *
 * S  mid-call Save Callback & Return to Call (8:15 AM CT, one-line reason): same question, draft, focus and scroll;
 *    exactly the reserved Follow-Up writes; the reason on the Follow-Up note; notes labelled draft; paced timing.
 * F  header Finish Call: Save & Finish shows the saved callback; Finish writes the call notes once and NO second
 *    scheduling write; a repeated Finish writes nothing.
 * A  not agreed yet / declined / cancel: nothing written.
 * H  hang-up right after Save Callback: callback + reason recoverable on the deal; notes are not on the record.
 * P  Juniper and Cedar stay separate: Dashboard rows per property; Reschedule Juniper from the Dashboard into the
 *    shared scheduler; fresh Dashboard loads and reloads keep Cedar overdue; each row opens its own property.
 * K  cancel ONE property's callback (Captain GO 2026-12-02): Keep writes nothing; Confirm writes a durable cancellation
 *    note; Juniper moves and shows in a FRESH browser while Cedar stays cancelled; scheduling Cedar again returns it once;
 *    the contact field follows only when it held the cancelled time; an unsaved scheduler's Cancel writes nothing.
 * KX/KL/KP  an UNCERTAIN cancellation (Bones REVISE on 68ec21e): lost / landed / field-update partial -- unresolved, read-only
 *    Check again, no second write, settled only by the record, warnings stay after the row disappears.
 * R  refused / uncertain on Save Callback: the scheduler stays open with what happened; nothing is blindly resent.
 * W  no page errors.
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
const SHOTS = process.env.SCHED_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d).slice(0, 900)}`}`); } };
const note = (s) => console.log(`NOTE  ${s}`);
const CONTACT = 'alexMorganContact', A = 'alexMorgan-juniper', B = 'alexMorgan-cedar';
const CEDAR_AT = '2026-11-25T16:00:00.000Z';
const at = (iso) => Date.parse(iso);

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  let ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  let page = await ctx.newPage();
  const wire = (p) => { p.on('pageerror', (e) => errors.push(String(e).slice(0, 300))); p.on('dialog', (d) => d.accept().catch(() => {})); };
  wire(page);
  const wait = (ms) => page.waitForTimeout(ms);
  const st = () => page.evaluate(() => fetch('/__walk/state').then((r) => r.json()));
  const shot = async (n) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${n}.png`) }); };
  const text = async (id) => (await page.getByTestId(id).count()) ? (await page.getByTestId(id).first().innerText()).replace(/\s+/g, ' ').trim() : null;
  const reset = async () => { await page.goto(`${BASE}/__walk/state`); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); return fetch('/__walk/reset', { method: 'POST' }); }); };
  const clock = async (iso) => page.evaluate((t) => { if (t) localStorage.setItem('walkClockOffsetMs', String(Date.parse(t) - (performance.timeOrigin + performance.now()))); else localStorage.removeItem('walkClockOffsetMs'); }, iso);
  const fault = (m) => page.evaluate((mm) => fetch(`/__walk/fault?mode=${mm}`, { method: 'POST' }), m);
  const openDeal = async (deal) => { await page.goto(`${BASE}/contacts/${CONTACT}/seller-call?deal=${encodeURIComponent(deal)}`, { timeout: 120000 }); await page.getByTestId('sc-card').waitFor({ timeout: 120000 }); await wait(1500); };
  const nav = async (id) => { await page.getByTestId(`sc-nav-${id}`).click(); await wait(250); };
  const dashboard = async () => { await page.goto(`${BASE}/dashboard`, { timeout: 120000 }); await page.waitForFunction(() => !/Loading/.test(document.body.innerText.slice(0, 2000)), null, { timeout: 30000 }).catch(() => {}); await wait(3000); };
  const rowsOnDashboard = () => page.evaluate(() => [...document.querySelectorAll('[data-testid^="callback-row-"]')].map((e) => ({ id: e.getAttribute('data-testid'), when: e.getAttribute('data-when'), text: e.textContent.replace(/\s+/g, ' ') })));
  const forDeal = (s, deal) => ({ convs: s.conversations.filter((c) => c.opportunityId === deal), outs: s.outcomes.filter((o) => o.opportunityId === deal) });
  const saveCallback = async ({ date, time, reason, notes = null, paced = 0 }) => {
    const think = () => (paced ? wait(paced) : Promise.resolve());
    await page.getByTestId('seller-call-set-callback').click(); await page.getByTestId('sc-scheduler').waitFor({ timeout: 10000 }); await think();
    await page.getByTestId('sc-sched-agreed').check(); await think();
    await page.getByTestId('sc-sched-date').fill(date); await think();
    await page.getByTestId('sc-sched-time').selectOption(time); await think();
    if (reason !== null) { await page.getByTestId('sc-sched-reason').fill(''); if (paced) await page.getByTestId('sc-sched-reason').pressSequentially(reason, { delay: 45 }); else await page.getByTestId('sc-sched-reason').fill(reason); await think(); }
    if (notes !== null) await page.getByTestId('sc-sched-notes').fill(notes);
    await page.getByTestId('sc-sched-save').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="sc-scheduler"]') || document.querySelector('[data-testid="sc-sched-msg"]'), null, { timeout: 30000 }).catch(() => {});
    await wait(600);
  };

  /* ---------------- S: mid-call Save Callback & Return to Call ---------------- */
  await reset();
  await openDeal(A);
  await nav('condition');
  const typed = 'Roof replaced in 2019. Has never had the foundation checked.';
  await page.getByTestId('sc-field-condition-overall').fill(typed);
  await page.getByTestId('sc-field-condition-overall').focus();
  await page.evaluate(() => { const el = document.querySelector('[data-testid="sc-field-condition-overall"]'); let n = el.parentElement; while (n && !((getComputedStyle(n).overflowY === 'auto' || getComputedStyle(n).overflowY === 'scroll') && n.scrollHeight > n.clientHeight)) n = n.parentElement; const sc = n || document.scrollingElement; sc.scrollTop = Math.min(sc.scrollTop + 140, sc.scrollHeight); });
  await wait(200);
  const scrollBefore = await page.evaluate(() => Math.round(document.querySelector('[data-testid="sc-field-condition-overall"]').getBoundingClientRect().top));
  const w0 = (await st()).writeLog.length;
  await page.getByTestId('seller-call-set-callback').click();
  await page.getByTestId('sc-scheduler').waitFor({ timeout: 10000 });
  const s1 = { title: await text('sc-scheduler'), writes: (await st()).writeLog.length - w0, existing: await text('sc-sched-existing') };
  check('S1 Set Callback opens the scheduler for this seller and property; opening it writes nothing', /Alex Morgan · 412 Juniper St/i.test(s1.title || '') && s1.writes === 0 && /No callback saved for this property/.test(s1.existing || ''), s1);
  const times = await page.getByTestId('sc-sched-time').locator('option').evaluateAll((os) => os.map((o) => o.value).filter((v) => v !== ''));
  check('S1 one readable Central time field: every hour, 00/15/30/45 only', times.length === 96 && times.includes('08:15') && times.every((v) => /:(00|15|30|45)$/.test(v)));
  check('S1 agreement is explicit (nothing chosen) and notes are labelled draft until Finish', !(await page.getByTestId('sc-sched-agreed').isChecked()) && /Draft until Finish/.test(await text('sc-sched-notes-draft') || ''));
  await page.getByTestId('sc-sched-cancel').click(); await wait(400);
  const t0 = Date.now();
  await saveCallback({ date: '2026-12-04', time: '08:15', reason: 'Verify the foundation, then talk numbers', notes: 'Prefers mornings', paced: 350 });
  const elapsed = (Date.now() - t0) / 1000;
  await shot('s-after-save');
  let s = await st();
  const ops = s.writeLog.slice(w0).map((w) => w.op);
  const scrollAfter = await page.evaluate(() => Math.round(document.querySelector('[data-testid="sc-field-condition-overall"]').getBoundingClientRect().top));
  check('S2 Save Callback returns to the SAME question with the draft answer', (await page.getByTestId('sc-scheduler').count()) === 0 && (await page.getByTestId('sc-card').getAttribute('data-question')) === 'condition' && (await page.getByTestId('sc-field-condition-overall').inputValue()) === typed);
  check('S2 ...with focus back in that field and the question where it was on screen', (await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-testid'))) === 'sc-field-condition-overall' && Math.abs(scrollAfter - scrollBefore) <= 2, { scrollBefore, scrollAfter });
  check('S3 saved immediately through the reserved Follow-Up path: callback, callback note, last touch, Follow-Up note', JSON.stringify(ops) === JSON.stringify(['contact.callback', 'note.create', 'contact.lastCallAttempt', 'note.create']), ops);
  check('S3 Juniper Follow-Up at 8:15 AM CT (14:15Z) with its one-line reason; contact callback 14:15Z', forDeal(s, A).outs.length === 1 && forDeal(s, A).outs[0].followUpAt === '2026-12-04T14:15:00.000Z' && s.callback === '2026-12-04T14:15:00.000Z', { outs: forDeal(s, A).outs, cb: s.callback });
  const reasonOnNote = await page.evaluate(() => fetch('/.netlify/functions/ghl-proxy?path=' + encodeURIComponent('/contacts/alexMorganContact/notes')).then((r) => r.json()).then((j) => (j.notes.filter((n) => /Outcome: follow_up/.test(n.body) && /alexMorgan-juniper/.test(n.body)).pop() || {}).body || ''));
  check('S3 the reason is on the Follow-Up note itself', /Reason: Verify the foundation, then talk numbers/.test(reasonOnNote), reasonOnNote.split('\n').filter((l) => /Reason|Follow-up/.test(l)));
  check('S3 the call notes are NOT saved yet (no conversation note)', forDeal(s, A).convs.length === 0);
  check('S4 a "Callback saved" confirmation shows the time and reason', /Callback saved: Fri, Dec 4, 8:15 AM CT · Verify the foundation/.test(await text('sc-callback-saved') || ''), await text('sc-callback-saved'));
  check(`S5 normal path, human-paced (6 actions, 350 ms think time, reason typed): ${elapsed.toFixed(1)} s, within the 10-15 s target`, elapsed <= 15, { elapsed });

  /* ---------------- F: header Finish Call ---------------- */
  await page.getByTestId('seller-call-finish-call').click(); await wait(800);
  check('F1 header Finish Call goes to Save & Finish (Summary)', (await page.getByTestId('sc-card').getAttribute('data-question')) === 'summary');
  check('F1 Save & Finish shows the saved callback and reason, with Edit', /Callback saved: Fri, Dec 4, 8:15 AM CT · Verify the foundation/.test(await text('sc-research-existing') || '') && (await page.getByTestId('sc-research-edit-callback').count()) === 1, await text('sc-research-existing'));
  check('F1 ...preloaded as agreed at that time and date', (await page.getByTestId('sc-research-permission-yes').isChecked()) && (await page.getByTestId('sc-research-time').inputValue()) === '08:15' && (await page.getByTestId('sc-research-date').inputValue()) === '2026-12-04');
  const w1 = (await st()).writeLog.length;
  await page.getByTestId('sc-research-finish').click();
  await page.getByTestId('finished-call').waitFor({ timeout: 30000 }).catch(() => {}); await wait(800);
  s = await st();
  const fOps = s.writeLog.slice(w1).map((w) => w.op);
  check('F2 Finish saves the call notes once and makes NO second scheduling write', JSON.stringify(fOps) === JSON.stringify(['note.create']) && forDeal(s, A).convs.length === 1 && forDeal(s, A).outs.length === 1, fOps);
  check('F2 ...and lands on the Dashboard with seller, property and the callback', /Alex Morgan/.test(await text('finished-call') || '') && /412 Juniper St/.test(await text('finished-call') || '') && /Fri, Dec 4, 8:15 AM CT/.test(await text('finished-call-outcome') || ''), await text('finished-call'));
  const w2 = s.writeLog.length;
  await page.goBack(); await page.getByTestId('sc-card').waitFor({ timeout: 60000 }); await wait(1200);
  await page.getByTestId('seller-call-finish-call').click(); await wait(800);
  await page.getByTestId('sc-research-finish').click();
  await page.getByTestId('finished-call').waitFor({ timeout: 30000 }).catch(() => {}); await wait(800);
  check('F3 a repeated Finish adds ZERO writes', (await st()).writeLog.length === w2, (await st()).writeLog.slice(w2));

  /* ---------------- A: not agreed / declined / cancel ---------------- */
  await openDeal(A);
  const wa = (await st()).writeLog.length;
  for (const pick of ['sc-sched-not-yet', 'sc-sched-declined']) {
    await page.getByTestId('seller-call-set-callback').click(); await page.getByTestId('sc-scheduler').waitFor();
    await page.getByTestId(pick).check(); await page.getByTestId('sc-sched-save').click(); await wait(400);
    check(`A1 ${pick.replace('sc-sched-', '')}: nothing saved, the scheduler says why`, /Only a callback the seller agreed to is saved/.test(await text('sc-sched-msg') || '') && (await st()).writeLog.length === wa);
    await page.getByTestId('sc-sched-cancel').click(); await wait(300);
  }
  check('A2 Cancel keeps the call and the existing appointment (no write)', (await page.getByTestId('sc-scheduler').count()) === 0 && (await st()).writeLog.length === wa);

  /* ---------------- H: hang-up right after Save Callback ---------------- */
  await reset();
  await openDeal(A);
  await nav('reason'); await page.getByTestId('sc-field-reason-reason').fill('Inherited; TYPED BEFORE HANG-UP');
  await saveCallback({ date: '2026-12-04', time: '08:15', reason: 'Wants her brother on the next call', notes: 'NOTE TYPED BEFORE HANG-UP' });
  s = await st();
  await ctx.close();   // the seller hung up and the browser is gone
  ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } }); page = await ctx.newPage(); wire(page);
  await openDeal(A);
  const resumeH = (await page.getByTestId('sc-resume').innerText().catch(() => '')).replace(/\s+/g, ' ');
  check('H1 reopened elsewhere: the callback AND its reason are recoverable on the deal', /Callback agreed: Fri, Dec 4, 8:15 AM CT/.test(resumeH) && /Wants her brother on the next call/.test(resumeH), resumeH.slice(0, 300));
  const body = await page.locator('body').innerText();
  check('H2 the optional notes and typed answers were drafts: not on the record', !/NOTE TYPED BEFORE HANG-UP/.test(body) && !/TYPED BEFORE HANG-UP/.test(resumeH) && forDeal(s, A).convs.length === 0);

  /* ---------------- P: two properties, Dashboard per property ---------------- */
  await reset();
  await openDeal(A);
  await saveCallback({ date: '2026-12-04', time: '08:15', reason: 'Juniper: verify the foundation' });
  await clock(null);
  await dashboard();
  let rows = await rowsOnDashboard();
  check('P1 fresh Dashboard (Dec 2): Cedar is overdue as its own property; Juniper (Dec 4) is not due', rows.length === 1 && rows[0].id === `callback-row-${CONTACT}-${B}` && rows[0].when === 'overdue' && /88 Cedar Ct \(rental\)/.test(rows[0].text), rows);
  await clock('2026-12-04T15:55:00.000Z'); await dashboard(); await shot('p-dashboard-dec4');
  rows = await rowsOnDashboard();
  check('P2 at Dec 4: Cedar overdue AND Juniper due today, each named, Juniper with its reason', rows.length === 2 && rows.some((r) => r.id.endsWith(B) && r.when === 'overdue') && rows.some((r) => r.id.endsWith(A) && r.when === 'today' && /412 Juniper St/.test(r.text) && /verify the foundation/.test(r.text)), rows);
  await page.getByTestId(`callback-reschedule-${CONTACT}-${A}`).click();
  await page.getByTestId('sc-scheduler').waitFor({ timeout: 60000 }); await wait(800);
  check('P3 Dashboard Reschedule opens the SAME scheduler on Juniper, preloaded with its callback', new URL(page.url()).searchParams.get('deal') === A && /Fri, Dec 4, 8:15 AM CT/.test(await text('sc-sched-existing') || '') && (await page.getByTestId('sc-sched-time').inputValue()) === '08:15' && (await page.getByTestId('sc-sched-agreed').isChecked()));
  const wr = (await st()).writeLog.length;
  await page.getByTestId('sc-sched-date').fill('2026-12-07'); await page.getByTestId('sc-sched-time').selectOption('10:30');
  await page.getByTestId('sc-sched-save').click(); await page.waitForFunction(() => !document.querySelector('[data-testid="sc-scheduler"]'), null, { timeout: 30000 }).catch(() => {}); await wait(600);
  s = await st();
  check('P3 the reschedule writes the reserved Follow-Up once (4 writes) for Juniper only', s.writeLog.length - wr === 4 && forDeal(s, A).outs.map((o) => o.followUpAt).join(',') === '2026-12-04T14:15:00.000Z,2026-12-07T16:30:00.000Z' && forDeal(s, B).outs.map((o) => o.followUpAt).join(',') === CEDAR_AT, { a: forDeal(s, A).outs, b: forDeal(s, B).outs });
  for (const pass of ['fresh', 'reload']) {
    if (pass === 'fresh') await dashboard(); else { await page.reload(); await wait(3500); }
    rows = await rowsOnDashboard();
    check(`P4 after rescheduling Juniper (${pass} Dashboard at Dec 4): Cedar is STILL overdue; Juniper (Dec 7) not due`, rows.length === 1 && rows[0].id.endsWith(B) && rows[0].when === 'overdue', rows);
  }
  await clock('2026-12-07T15:55:00.000Z'); await dashboard();
  rows = await rowsOnDashboard();
  check('P5 at Dec 7: both rows due -- Cedar overdue, Juniper today at 10:30 AM', rows.length === 2 && rows.some((r) => r.id.endsWith(B) && r.when === 'overdue') && rows.some((r) => r.id.endsWith(A) && r.when === 'today' && /10:30/.test(r.text)), rows);
  for (const [deal, want] of [[A, /Fri|Mon, Dec 7, 10:30 AM CT/], [B, /Wed, Nov 25, 10:00 AM CT/]]) {
    await dashboard();
    await page.getByTestId(`callback-open-${CONTACT}-${deal}`).click(); await page.getByTestId('sc-card').waitFor({ timeout: 60000 }); await wait(1200);
    const cbText = (await text('sc-resume-callback')) || '';
    check(`P6 the ${deal === A ? 'Juniper' : 'Cedar'} row opens that property with its own callback`, new URL(page.url()).searchParams.get('deal') === deal && want.test(cbText), { url: page.url(), cbText });
  }

  /* ---------------- K: cancel ONE property's callback (Captain GO 2026-12-02) ---------------- */
  const freshDashboard = async (clockIso) => {
    const c2 = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const p2 = await c2.newPage(); wire(p2);
    await p2.goto(`${BASE}/__walk/state`);
    await p2.evaluate((t) => { if (t) localStorage.setItem('walkClockOffsetMs', String(Date.parse(t) - (performance.timeOrigin + performance.now()))); }, clockIso);
    await p2.goto(`${BASE}/dashboard`, { timeout: 120000 }); await p2.waitForTimeout(4000);
    const r = await p2.evaluate(() => [...document.querySelectorAll('[data-testid^="callback-row-"]')].map((e) => ({ id: e.getAttribute('data-testid'), when: e.getAttribute('data-when'), text: e.textContent.replace(/\s+/g, ' ') })));
    if (SHOTS) await p2.screenshot({ path: path.join(SHOTS, `k-fresh-${(clockIso || 'now').slice(0, 10)}.png`) });
    await c2.close();
    return r;
  };
  await reset(); await clock(null);
  await openDeal(A);
  await saveCallback({ date: '2026-12-04', time: '08:15', reason: 'Juniper: verify the foundation' });
  await dashboard();
  rows = await rowsOnDashboard();
  check('K0 setup: Cedar overdue (Nov 25) on its own row; Juniper scheduled Dec 4', rows.length === 1 && rows[0].id.endsWith(B) && rows[0].when === 'overdue', rows);
  let wk = (await st()).writeLog.length;
  await page.getByTestId(`callback-cancel-${CONTACT}-${B}`).click(); await wait(300);
  check('K1 asking to cancel Cedar writes nothing and names the property and time', /Cancel the 88 Cedar Ct \(rental\) callback/.test(await text(`callback-cancel-ask-${CONTACT}-${B}`) || '') && (await st()).writeLog.length === wk);
  await page.getByTestId(`callback-cancel-keep-${CONTACT}-${B}`).click(); await wait(300);
  check('K1 Keep writes nothing and Cedar stays', (await st()).writeLog.length === wk && (await rowsOnDashboard()).some((r) => r.id.endsWith(B)));
  await page.getByTestId(`callback-cancel-${CONTACT}-${B}`).click(); await wait(200);
  await page.getByTestId(`callback-cancel-confirm-${CONTACT}-${B}`).click(); await wait(1500);
  s = await st();
  check('K2 Confirm writes ONE durable cancellation note for Cedar\'s callback (the contact field held Juniper\'s time: not touched)',
    s.writeLog.slice(wk).map((w) => w.op).join(',') === 'note.create' && s.cancellations.length === 1 && s.cancellations[0].opportunityId === B && s.cancellations[0].cancelledCallback === CEDAR_AT && s.callback === '2026-12-04T14:15:00.000Z', { ops: s.writeLog.slice(wk), canc: s.cancellations, cb: s.callback });
  check('K2 Cedar\'s row is gone at once; Juniper\'s Follow-Up and the contact field are untouched', !(await rowsOnDashboard()).some((r) => r.id.endsWith(B)) && forDeal(s, A).outs.length === 1);
  // Move Juniper (Dec 4 -> Dec 7 10:30) through the shared scheduler from its Dashboard row.
  await clock('2026-12-04T15:55:00.000Z'); await dashboard();
  await page.getByTestId(`callback-reschedule-${CONTACT}-${A}`).click(); await page.getByTestId('sc-scheduler').waitFor({ timeout: 60000 }); await wait(600);
  await page.getByTestId('sc-sched-date').fill('2026-12-07'); await page.getByTestId('sc-sched-time').selectOption('10:30');
  await page.getByTestId('sc-sched-save').click(); await page.waitForFunction(() => !document.querySelector('[data-testid="sc-scheduler"]'), null, { timeout: 30000 }).catch(() => {}); await wait(600);
  rows = await freshDashboard('2026-12-07T15:55:00.000Z');
  check('K3 FRESH browser at Dec 7: Juniper shows its new time (10:30 AM today); Cedar stays cancelled', rows.length === 1 && rows[0].id.endsWith(A) && rows[0].when === 'today' && /10:30/.test(rows[0].text), rows);
  rows = await freshDashboard('2026-12-07T15:55:00.000Z');
  check('K3 ...and again in another fresh browser (no browser state involved)', rows.length === 1 && rows[0].id.endsWith(A), rows);
  await openDeal(B);
  check('K4 Cedar itself says its callback was cancelled; the scheduler shows none saved', /was cancelled/.test(await text('sc-resume-callback') || '') && (await (async () => { await page.getByTestId('seller-call-set-callback').click(); await page.getByTestId('sc-scheduler').waitFor(); const t = await text('sc-sched-existing'); await page.getByTestId('sc-sched-cancel').click(); return /No callback saved/.test(t || ''); })()), await text('sc-resume-callback'));
  // Explicitly schedule Cedar again.
  wk = (await st()).writeLog.length;
  await saveCallback({ date: '2026-12-08', time: '09:00', reason: 'Cedar: after the tenant gives notice' });
  s = await st();
  check('K5 scheduling Cedar again is one reserved Follow-Up (4 writes)', s.writeLog.length - wk === 4 && forDeal(s, B).outs.length === 2, s.writeLog.slice(wk));
  rows = await freshDashboard('2026-12-08T15:00:00.000Z');
  check('K5 FRESH browser at Dec 8: Cedar returns ONCE (today 9:00 AM) and Juniper stays (overdue Dec 7)', rows.filter((r) => r.id.endsWith(B)).length === 1 && rows.find((r) => r.id.endsWith(B)).when === 'today' && /9:00/.test(rows.find((r) => r.id.endsWith(B)).text) && rows.filter((r) => r.id.endsWith(A)).length === 1 && rows.length === 2, rows);
  // Cancelling the callback the contact field holds moves the field to the other active property.
  await clock('2026-12-08T15:00:00.000Z'); await dashboard();
  wk = (await st()).writeLog.length;
  await page.getByTestId(`callback-cancel-${CONTACT}-${B}`).click(); await wait(200);
  await page.getByTestId(`callback-cancel-confirm-${CONTACT}-${B}`).click(); await wait(1500);
  s = await st();
  check('K6 cancelling the callback the contact field held: cancellation note, then the field moves to Juniper\'s active time',
    s.writeLog.slice(wk).map((w) => w.op).join(',') === 'note.create,contact.explicitCallback' && s.callback === '2026-12-07T16:30:00.000Z', { ops: s.writeLog.slice(wk), cb: s.callback });
  rows = await freshDashboard('2026-12-08T15:00:00.000Z');
  check('K6 FRESH browser: only Juniper remains', rows.length === 1 && rows[0].id.endsWith(A), rows);
  // Cancelling out of an unsaved dialog writes nothing.
  await openDeal(A);
  wk = (await st()).writeLog.length;
  await page.getByTestId('seller-call-set-callback').click(); await page.getByTestId('sc-scheduler').waitFor();
  await page.getByTestId('sc-sched-agreed').check(); await page.getByTestId('sc-sched-date').fill('2026-12-10'); await page.getByTestId('sc-sched-time').selectOption('11:45'); await page.getByTestId('sc-sched-reason').fill('changed my mind');
  await page.getByTestId('sc-sched-cancel').click(); await wait(500);
  check('K7 Cancel out of an edited, unsaved scheduler writes ZERO', (await st()).writeLog.length === wk && (await page.getByTestId('sc-scheduler').count()) === 0);

  /* ---------------- KU: an UNCERTAIN cancellation (Bones REVISE on 68ec21e) ---------------- */
  const faultOp = (m, op) => page.evaluate(([mm, oo]) => fetch(`/__walk/fault?mode=${mm}${oo ? `&op=${oo}` : ''}`, { method: 'POST' }), [m, op]);
  const cancelBtn = () => page.getByTestId(`callback-cancel-${CONTACT}-${B}`).count();
  const checkBtn = () => page.getByTestId(`callback-cancel-check-${CONTACT}-${B}`).count();
  for (const mode of ['uncertain-lost', 'uncertain-landed']) {
    const landed = mode === 'uncertain-landed';
    const T = landed ? 'KL' : 'KX';
    await reset(); await clock(null);
    await openDeal(A);
    await saveCallback({ date: '2026-12-04', time: '08:15', reason: 'Juniper: verify the foundation' });
    await dashboard();
    const w0 = (await st()).writeLog.length;
    await faultOp(mode);
    await page.getByTestId(`callback-cancel-${CONTACT}-${B}`).click(); await wait(200);
    await page.getByTestId(`callback-cancel-confirm-${CONTACT}-${B}`).click(); await wait(2500);
    let sx = await st();
    const pendingText = await text(`callback-cancel-pending-${CONTACT}-${B}`);
    check(`${T}1 ${mode}: the Dashboard says the cancellation is UNRESOLVED (may have been saved), never "nothing was changed"`, /Unresolved: the cancellation of the 88 Cedar Ct \(rental\) callback/.test(pendingText || '') && !/Nothing was changed/.test(await page.locator('body').innerText()), pendingText);
    check(`${T}1 ${mode}: applied writes = ${landed ? 1 : 0} (the one request only)`, sx.writeLog.length - w0 === (landed ? 1 : 0) && sx.cancellations.length === (landed ? 1 : 0), sx.writeLog.slice(w0));
    if (!landed) {
      check('KX2 no second cancellation can be sent: the row offers only a read-only Check again', (await cancelBtn()) === 0 && (await checkBtn()) === 1);
      await page.getByTestId(`callback-cancel-check-${CONTACT}-${B}`).click(); await wait(1500);
      sx = await st();
      check('KX2 Check again reads only: still unresolved, still 0 writes, an empty read is not treated as proof', /Still unresolved/.test(await text(`callback-cancel-pending-${CONTACT}-${B}`) || '') && sx.writeLog.length === w0, await text(`callback-cancel-pending-${CONTACT}-${B}`));
      await dashboard();
      check('KX3 leave and reopen: still unresolved, Cedar still listed, still no Cancel button, still 0 writes', (await page.getByTestId(`callback-cancel-pending-${CONTACT}-${B}`).count()) === 1 && (await rowsOnDashboard()).some((r) => r.id.endsWith(B)) && (await cancelBtn()) === 0 && (await st()).writeLog.length === w0);
    } else {
      await dashboard();   // leave and reopen: the notes are read and settle it
      sx = await st();
      const rowsL = await rowsOnDashboard();
      check('KL2 leave and reopen: the record shows the cancellation landed -> settled as cancelled; Cedar is gone; Juniper stays', !rowsL.some((r) => r.id.endsWith(B)) && (await page.getByTestId(`callback-cancel-pending-${CONTACT}-${B}`).count()) === 0 && /Confirmed: the earlier cancellation of the 88 Cedar Ct \(rental\) callback/.test(await text('callback-cancel-notice-pending') || ''), { rowsL, notice: await text('callback-cancel-notice-pending') });
      check('KL2 total writes stay 1: nothing was resent', sx.writeLog.length - w0 === 1 && sx.cancellations.length === 1, sx.writeLog.slice(w0));
    }
  }
  // KR: a PROVEN refusal (server: not_sent) is not "unresolved": it says nothing was sent, and a retry cancels once.
  await reset(); await clock(null); await openDeal(A);
  await saveCallback({ date: '2026-12-04', time: '08:15', reason: 'Juniper: verify the foundation' });
  await dashboard();
  const wkr = (await st()).writeLog.length;
  await faultOp('refuse');
  await page.getByTestId(`callback-cancel-${CONTACT}-${B}`).click(); await wait(200);
  await page.getByTestId(`callback-cancel-confirm-${CONTACT}-${B}`).click(); await wait(1500);
  check('KR1 refused: "Nothing was sent", 0 writes, not left unresolved, Cancel callback is offered again', /Nothing was sent/.test(await page.locator('body').innerText()) && (await st()).writeLog.length === wkr && (await page.getByTestId(`callback-cancel-pending-${CONTACT}-${B}`).count()) === 0 && (await cancelBtn()) === 1);
  await page.getByTestId(`callback-cancel-${CONTACT}-${B}`).click(); await wait(200);
  await page.getByTestId(`callback-cancel-confirm-${CONTACT}-${B}`).click(); await wait(2000);
  const sr = await st();
  check('KR2 the retry after a proven refusal cancels exactly once', sr.cancellations.length === 1 && sr.writeLog.slice(wkr).filter((w) => w.op === 'note.create').length === 1 && !(await rowsOnDashboard()).some((r) => r.id.endsWith(B)), sr.writeLog.slice(wkr));
  // KF: landed but unconfirmed, and the contact field held that very time -> the confirmation says the field was not changed.
  await reset(); await clock(null); await openDeal(B);
  await saveCallback({ date: '2026-12-04', time: '09:00', reason: 'Cedar: tenant notice' });
  await clock('2026-12-04T15:55:00.000Z'); await dashboard();
  const wf = (await st()).writeLog.length;
  await faultOp('uncertain-landed');
  await page.getByTestId(`callback-cancel-${CONTACT}-${B}`).click(); await wait(200);
  await page.getByTestId(`callback-cancel-confirm-${CONTACT}-${B}`).click(); await wait(2500);
  await dashboard();
  check('KF1 settled on reopen with 1 write; says the contact field still holds that time', (await st()).writeLog.length - wf === 1 && /still holds that time; it was not changed/.test(await text('callback-cancel-notice-pending') || ''), await text('callback-cancel-notice-pending'));
  // KP: the note is confirmed, the contact field update is uncertain -> the warning stays after Cedar's row disappears.
  await reset(); await clock(null);
  await openDeal(A); await saveCallback({ date: '2026-12-05', time: '10:00', reason: 'Juniper: numbers' });
  await openDeal(B); await saveCallback({ date: '2026-12-04', time: '09:00', reason: 'Cedar: tenant notice' });
  await clock('2026-12-04T15:55:00.000Z'); await dashboard();
  const wp = (await st()).writeLog.length;
  await faultOp('uncertain-lost', 'contact.explicitCallback');
  await page.getByTestId(`callback-cancel-${CONTACT}-${B}`).click(); await wait(200);
  await page.getByTestId(`callback-cancel-confirm-${CONTACT}-${B}`).click(); await wait(2500);
  const sp = await st();
  check('KP1 the cancellation note is confirmed (1 write); the field update did not apply', sp.writeLog.slice(wp).map((w) => w.op).join(',') === 'note.create' && sp.cancellations.length === 1 && sp.callback === '2026-12-04T15:00:00.000Z', { ops: sp.writeLog.slice(wp), cb: sp.callback });
  check('KP2 Cedar\'s row is gone, and the warning about the contact field stays visible above the list', !(await rowsOnDashboard()).some((r) => r.id.endsWith(B)) && /Cancelled for 88 Cedar Ct \(rental\), but the contact's callback field could not be confirmed as updated/.test(await text('callback-cancel-notice-field') || ''), await text('callback-cancel-notice-field'));

  /* ---------------- R: refused / uncertain on Save Callback ---------------- */
  for (const mode of ['refuse', 'uncertain-lost']) {
    await reset(); await clock(null);
    await openDeal(A);
    const wb = (await st()).writeLog.length;
    await fault(mode);
    await page.getByTestId('seller-call-set-callback').click(); await page.getByTestId('sc-scheduler').waitFor();
    await page.getByTestId('sc-sched-agreed').check(); await page.getByTestId('sc-sched-date').fill('2026-12-04'); await page.getByTestId('sc-sched-time').selectOption('08:15'); await page.getByTestId('sc-sched-reason').fill('Verify');
    await page.getByTestId('sc-sched-save').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="sc-sched-msg"]'), null, { timeout: 30000 }).catch(() => {}); await wait(800);
    s = await st();
    const rOps = s.writeLog.slice(wb).map((w) => w.op);
    const msg = await text('sc-sched-msg');
    check(`R1 ${mode}: the scheduler stays open and says what happened; no Follow-Up recorded`, (await page.getByTestId('sc-scheduler').count()) === 1 && /Callback not fully saved/.test(msg || '') && forDeal(s, A).outs.length === 0, { msg, rOps });
    note(`R ${mode}: writes that reached the fixture = ${JSON.stringify(rOps)}; message = ${msg}`);
    await page.getByTestId('sc-sched-save').click(); await wait(2500);
    const s2 = await st();
    const again = s2.writeLog.slice(s.writeLog.length).map((w) => w.op);
    if (mode === 'refuse') check('R2 refuse (the server proved nothing was sent): Save again completes the Follow-Up once', forDeal(s2, A).outs.length === 1, again);
    else check(`R2 ${mode}: Save again sends nothing blind while the earlier step is unresolved`, again.length === 0 && forDeal(s2, A).outs.length === 0, { again, msg: await text('sc-sched-msg') });
    await page.getByTestId('sc-sched-cancel').click().catch(() => {});
  }

  check('W no page errors', errors.length === 0, errors);
  await browser.close();
  console.log(`\nB15-30 shared scheduler walk: ${checks - failures}/${checks} checks passed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
