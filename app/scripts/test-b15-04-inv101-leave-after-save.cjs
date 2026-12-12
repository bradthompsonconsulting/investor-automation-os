/**
 * B15-04 / INV-101 -- the leave-page warning after a confirmed Save at Summary.
 *
 * A typed "Reason for selling" is never written on its own (the plan lists it "Not saved: not enabled. The reason
 * stays in the conversation note only"). Before this fix that item kept the leave warning on for the rest of the
 * visit, even once the conversation note that carries the Reason was confirmed: a stale "Leave page?".
 *
 * The warning must clear when the CONFIRMED note carries the CURRENT Reason and nothing else is unsaved; it must stay
 * when the Reason is edited afterwards, another answer is unsaved, or the note save is uncertain. Save behaviour and
 * the write count are unchanged.
 *
 *   M. The model (lib/seller-conversation-save.ts buildSavePlan + leaveLosesWork), no browser.
 *   L. The REAL Seller Call page (app-routes harness, scripts/harness/seller-call-offer-ready-fixture.cjs; offline,
 *      every non-localhost request aborted, simulated ghl-write answers), with the ACTUAL leave actions: an in-app link
 *      (the router's confirm) and a full-page navigation (the browser's beforeunload).
 *
 *   INV163_CASE=typed-address-reopen selects only the uncertain landed/lost address recovery cases.
 *   node -r C:/IAOS/scotty/tmp/scotty-port-guard.cjs scripts/test-b15-04-inv101-leave-after-save.cjs
 */
const path = require('node:path');
const fs = require('node:fs');
require('./harness/ts-loader.cjs');
const fx = require('./harness/seller-call-offer-ready-fixture.cjs');

const APP = path.resolve(__dirname, '..');
const HARNESS = '/scripts/harness/app-routes/index.html';
const A = fx.CONTACT;
const C = require(path.join(APP, 'src/lib/seller-conversation.ts'));
const S = require(path.join(APP, 'src/lib/seller-conversation-save.ts'));

const REOPEN = process.env.INV163_CASE === 'typed-address-reopen';
const FLOOR = REOPEN ? 14 : 57;
const SHOTS = process.env.INV163_SHOTS;
const CONTROL = process.env.INV163_CONTROL;
const CONTROLS = {
  'missing-leave-warning': ['/src/components/SellerConversation.tsx', 'const leaveGuarded = !!savePlan && (leaveLosesWork(savePlan) || !!save?.coordinator.busy());', 'const leaveGuarded = false;'],
  'stale-note': ['/src/components/SellerConversation.tsx', 'note?.action === "done" && currentNoteResult && noteResult?.status === "confirmed"', 'noteResult?.status === "confirmed"'],
  'false-property-success': ['/src/pages/SellerCallWorkspace.tsx', '`Address on record: ${formatAddress(contact)}`', '"Address on record: 77 Corrected Ave"'],
};
if (CONTROL && !CONTROLS[CONTROL]) throw new Error(`Unknown INV-163 control: ${CONTROL}`);
const json = (status, body) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const watchdog = setTimeout(() => { console.error('FAIL  did not finish within 8 minutes'); process.exit(1); }, 8 * 60_000);

let checks = 0;
let failures = 0;
function check(name, ok, detail) {
  checks += 1;
  if (ok) console.log(`PASS  ${name}`);
  else { failures += 1; console.log(`FAIL  ${name}${detail === undefined ? '' : ` -- ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 600)}`}`); }
}

/* ===== M: the model ===== */
function model() {
  const REC = { transaction: null, sellerPrice: null, sellerPosition: null, occupancy: null };
  const base = { opportunityId: 'opp-inv101', callId: 'call-inv101', record: REC, sections: null, previewAt: '2026-12-01T00:00:00.000Z' };
  const REASON = 'Inherited from her aunt; lives in Dallas.';
  const draftWith = (reason, extra = (d) => d) => {
    let d = C.withField(C.EMPTY_CONVERSATION, 'opening', 'response', 'Open to talking.');
    if (reason) d = C.withField(d, 'reason', 'reason', reason);
    return extra(d);
  };
  const confirmNote = (d) => {
    const first = S.buildSavePlan({ ...base, draft: d, results: {} });
    const note = first.items.find((i) => i.id === 'note');
    return { note: { status: 'confirmed', signature: note.signature, sent: { kind: 'note', contactId: 'c', body: note.preview, at: base.previewAt }, message: '' } };
  };
  const leaves = (plan) => typeof S.leaveLosesWork === 'function' ? S.leaveLosesWork(plan) : plan.unsaved;
  const act = (plan) => plan.items.map((i) => `${i.id}=${i.action}`).join(',');

  const d1 = draftWith(REASON);
  const r1 = confirmNote(d1);
  const p1 = S.buildSavePlan({ ...base, draft: d1, results: r1 });
  check('M1 confirmed note + current Reason, nothing else: leaving loses nothing', leaves(p1) === false, act(p1));
  check('M1 the plan still lists the Reason as "not enabled" and writes nothing (save behaviour unchanged)',
    p1.items.some((i) => i.id === 'reason' && i.action === 'not_saved' && /not enabled/.test(i.text)) && p1.writes.length === 0, act(p1));

  const p2 = S.buildSavePlan({ ...base, draft: C.withField(d1, 'reason', 'reason', `${REASON} Wants to close by spring.`), results: r1 });
  check('M2 the Reason edited after the confirmed save: the warning stays (the note must be saved again)', leaves(p2) === true && p2.items.some((i) => i.id === 'note' && i.action === 'write'), act(p2));

  const d3 = draftWith(REASON, (d) => C.withField(d, 'price', 'amount', 'about four hundred'));
  const p3 = S.buildSavePlan({ ...base, draft: d3, results: confirmNote(d3) });
  check('M3 another answer unsaved (an invalid price) beside the confirmed note: the warning stays', leaves(p3) === true && p3.items.some((i) => i.id === 'price' && i.action === 'not_saved'), act(p3));

  const n4 = S.buildSavePlan({ ...base, draft: d1, results: {} }).items.find((i) => i.id === 'note');
  const p4 = S.buildSavePlan({ ...base, draft: d1, results: { note: { status: 'uncertain', signature: n4.signature, sent: { kind: 'note', contactId: 'c', body: n4.preview, at: base.previewAt }, requestId: 'rq', message: 'network' } } });
  check('M4 the note save uncertain: the warning stays', leaves(p4) === true && p4.items.some((i) => i.id === 'note' && i.action === 'blocked'), act(p4));

  const p5 = S.buildSavePlan({ ...base, draft: d1, results: {} });
  check('M5 Reason typed, nothing saved yet: the warning is on', leaves(p5) === true, act(p5));

  const d6 = draftWith('');
  const p6 = S.buildSavePlan({ ...base, draft: d6, results: confirmNote(d6) });
  check('M6 Reason blank, note confirmed: no warning (unchanged)', leaves(p6) === false, act(p6));

  const d7 = draftWith(REASON, (d) => C.withField(d, 'address', 'street', '1 Main St'));
  const p7 = S.buildSavePlan({ ...base, draft: d7, results: confirmNote(d7) });
  check('M7 a typed address carried by the confirmed note: leaving loses nothing; it is still listed as not saved and never written',
    leaves(p7) === false && p7.items.some((i) => i.id === 'address' && i.action === 'not_saved') && p7.writes.length === 0 && /1 Main St/.test(confirmNote(d7).note.sent.body), act(p7));
  const p7e = S.buildSavePlan({ ...base, draft: C.withField(d7, 'address', 'street', '2 Main St'), results: confirmNote(d7) });
  check('M7 the address edited after the confirmed save: the warning stays', leaves(p7e) === true && p7e.items.some((i) => i.id === 'note' && i.action === 'write'), act(p7e));
  const n7 = confirmNote(d7).note;
  const p7u = S.buildSavePlan({ ...base, draft: d7, results: { note: { ...n7, status: 'uncertain', requestId: 'rq', message: 'network' } } });
  check('M7 a typed address, the note save uncertain: the warning stays', leaves(p7u) === true, act(p7u));
  const p7n = S.buildSavePlan({ ...base, draft: d7, results: {} });
  check('M7 a typed address, nothing saved yet: the warning is on', leaves(p7n) === true, act(p7n));
  check('M7 the address line says the property address itself is not updated', /conversation note only\. If the property address is wrong, it still needs updating\./.test(p7.items.find((i) => i.id === 'address').text));

  const refused = S.buildSavePlan({ ...base, draft: d1, results: { note: { status: 'refused', signature: n4.signature, message: 'no' } } });
  check('M8 the note refused: the warning stays', leaves(refused) === true, act(refused));
}

/* ===== L: the real page, actual leave actions ===== */
async function rendered() {
  const { createServer } = await import('vite');
  const react = (await import('@vitejs/plugin-react')).default;
  const tailwindcss = (await import('@tailwindcss/vite')).default;
  const { chromium } = require('playwright');
  let controlApplied = false;
  const control = {
    name: 'inv163-negative-control',
    enforce: 'pre',
    transform(code, id) {
      if (!CONTROL) return;
      const [file, original, replacement] = CONTROLS[CONTROL];
      if (!id.endsWith(file)) return;
      if (code.split(original).length !== 2) throw new Error(`Expected one control match for ${file}`);
      controlApplied = true;
      return code.replace(original, replacement);
    },
  };
  const server = await createServer({
    root: APP, configFile: false, plugins: [control, react(), tailwindcss()], logLevel: 'error', clearScreen: false,
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
    optimizeDeps: { entries: [HARNESS.slice(1)], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react-router-dom', 'lucide-react'] },
  });
  await server.listen();
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  console.log(`NOTE  harness at ${base}`);
  const browser = await chromium.launch();
  const log = { foreign: [], pageErrors: [] };

  function land(req) {
    if (req.operation === 'note.create') {
      fx.state.createdNotes += 1;
      fx.state.notes.push({ id: `inv101-${fx.state.createdNotes}`, body: req.args.body, dateAdded: '2026-12-01T15:00:00.000Z' });
      return { status: 200, body: { confirmed: true, note: { id: `inv101-${fx.state.createdNotes}` } } };
    }
    return { status: 400, body: { error: `fixture does not model ${req.operation}` } };
  }

  async function open(respond, { addressAvailable } = {}) {
    fx.reset();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Chicago', locale: 'en-US' });
    await context.addInitScript((o) => { window.__iaosHarnessOverride = o; }, { sellerConversationSave: true, writeSession: true });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const writes = [];
    const dialogs = [];
    let policy = 'dismiss';
    page.on('dialog', async (dlg) => { dialogs.push(dlg.type()); if (policy === 'accept') await dlg.accept(); else await dlg.dismiss(); });
    page.on('pageerror', (e) => log.pageErrors.push(String(e)));
    await context.route('**/*', async (rt) => {
      const r = rt.request();
      const url = r.url();
      if (url.startsWith(base) && !url.includes('/.netlify/functions/')) return rt.continue();
      if (!url.includes('/.netlify/functions/')) { log.foreign.push(url); return rt.abort(); }
      const fn = new URL(url).pathname.replace('/.netlify/functions/', '');
      if (r.method() !== 'GET') {
        let post = null; try { post = JSON.parse(r.postData() || 'null'); } catch { /* recorded as is */ }
        const w = { fn, operation: post && post.operation, targetId: post && post.targetId, args: post && post.args };
        writes.push(w);
        if (fn !== 'ghl-write') return rt.fulfill(json(405, { error: 'offline test refuses every other write' }));
        const a = await respond(w, writes.length);
        if (a === 'abort') return rt.abort('failed');
        return rt.fulfill(json(a.status, a.body));
      }
      if (fn === 'app-read-session') return rt.fulfill(json(200, { signedIn: true, expiresAt: new Date(Date.now() + 3600_000).toISOString() }));
      const req = fx.classify(url, 'GET', null);
      const a = fx.answer(req);
      if (req.kind === 'detail' && addressAvailable !== undefined) {
        Object.assign(a.body.contact, addressAvailable
          ? { address1: '71 Example St' }
          : { address1: '', city: '', state: '', postalCode: '' });
      }
      return rt.fulfill(json(a.status, a.body));
    });
    await page.goto(`${base}${HARNESS}?start=${encodeURIComponent(`/contacts/${A}/seller-call`)}`, { timeout: 120000 });
    await page.waitForFunction(() => typeof window.__iaosAppSource === 'string', null, { timeout: 90000 });
    await page.getByTestId('sc-card').waitFor({ timeout: 60000 });
    await page.getByTestId('sc-readiness-status').waitFor({ timeout: 60000 });
    await page.waitForTimeout(300);
    return { context, page, writes, dialogs, setPolicy: (p) => { policy = p; } };
  }
  const tid = (page, id) => page.getByTestId(id);
  const press = async (page, id) => { try { await page.getByTestId(id).click({ timeout: 4000 }); return true; } catch { return false; } };
  const fill = async (page, id, v) => { try { await page.getByTestId(id).fill(v, { timeout: 4000 }); return true; } catch { return false; } };
  const itemAttr = (page, id, attr) => page.getByTestId(`sc-save-item-${id}`).getAttribute(attr, { timeout: 500 }).catch(() => null);
  const planActions = (page) => page.locator('[data-testid="sc-save-plan"] > li').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-testid').replace('sc-save-item-', '')}=${e.getAttribute('data-action')}/${e.getAttribute('data-result') || '-'}`));
  const backLink = (page) => page.locator(`a[href="/contacts/${A}"]`).first();
  const onSellerCall = (page) => new URL(page.url()).pathname === `/contacts/${A}/seller-call`;
  const waitIdle = async (page) => { for (let i = 0; i < 80; i++) { if ((await tid(page, 'sc-save').textContent().catch(() => '')) === 'Save') return; await page.waitForTimeout(100); } };
  const REASON = 'Inherited from her aunt; lives in Dallas.';

  /** Opening answer, optional Reason and optional invalid price; then Summary and Save; waits for the answers. */
  async function typeAndSave(page, writes, { reason = REASON, price = null, street = null } = {}) {
    await press(page, 'sc-nav-opening'); await fill(page, 'sc-field-opening-response', 'Open to talking');
    if (price !== null) { await press(page, 'sc-nav-price'); await fill(page, 'sc-field-price-amount', price); }
    if (street !== null) { await press(page, 'sc-nav-address'); await fill(page, 'sc-field-address-street', street); }
    if (reason) { await press(page, 'sc-nav-reason'); await fill(page, 'sc-field-reason-reason', reason); }
    await press(page, 'sc-nav-summary');
    await press(page, 'sc-save');
    for (let i = 0; i < 60 && writes.length < 1; i++) await page.waitForTimeout(100);
    await waitIdle(page);
    await page.waitForTimeout(300);
  }
  /** The two actual leave actions, Cancel first (stay) where a prompt appears; returns what happened. */
  async function leaveByLink(page, dialogs, setPolicy, accept) {
    const before = dialogs.length;
    setPolicy(accept ? 'accept' : 'dismiss');
    await backLink(page).click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(800);
    return { prompts: dialogs.slice(before), left: !onSellerCall(page) };
  }
  async function leaveByFullNavigation(page, dialogs, setPolicy) {
    const before = dialogs.length;
    setPolicy('dismiss');
    await page.goto(`${base}/scripts/harness/app-routes/index.html?start=${encodeURIComponent(`/contacts/${A}`)}`, { timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(800);
    return { prompts: dialogs.slice(before), stayed: onSellerCall(page) };
  }
  async function typedAddressReopen() {
    const street = '77 Corrected Ave';
    for (const landed of [true, false]) {
      const scenario = landed ? 'landed' : 'lost';
      const { context, page, writes, dialogs, setPolicy } = await open((write) => {
        if (landed && write.operation === 'note.create') land(write);
        return 'abort';
      }, { addressAvailable: true });
      try {
        const noteResult = () => itemAttr(page, 'note', 'data-result');
        const addressState = () => tid(page, 'sc-save-state-address').textContent().catch(() => null);
        const property = () => tid(page, 'seller-call-address-on-record').textContent();
        const checkAgain = tid(page, 'sc-save-check-note');
        await typeAndSave(page, writes, { street });
        check(scenario + ': one exact note submitted and uncertain before leaving',
          writes.length === 1 && writes[0].operation === 'note.create' && writes[0].targetId === A
          && writes[0].args.body.includes(street) && await noteResult() === 'uncertain'
          && await addressState() === 'Call note unconfirmed' && await checkAgain.isVisible());
        const beforeLeave = await leaveByLink(page, dialogs, setPolicy, false);
        check(scenario + ': leave warns and Cancel stays on the call',
          beforeLeave.prompts.join() === 'confirm' && !beforeLeave.left, beforeLeave);
        if (!beforeLeave.left) await leaveByLink(page, dialogs, setPolicy, true);
        const departed = !onSellerCall(page);
        await page.goto(base + HARNESS + '?start=' + encodeURIComponent('/contacts/' + A + '/seller-call'));
        await tid(page, 'sc-card').waitFor();
        await press(page, 'sc-nav-address');
        const reopenedDraft = await tid(page, 'sc-field-address-street').inputValue().catch(() => null);
        await press(page, 'sc-nav-summary');
        const reopened = { result: await noteResult(), field: await addressState(), property: await property(), reopenedDraft };
        check(scenario + ': actual departure and reopen retain the unresolved note and offer Check again',
          departed && reopened.result === 'uncertain' && await checkAgain.isVisible() && writes.length === 1, reopened);
        await checkAgain.click();
        const expectedMessage = landed ? /Found on the record/ : /Not found on the record yet/;
        await page.waitForFunction((source) => new RegExp(source).test(
          document.querySelector('[data-testid="sc-save-result-note"]')?.textContent || ''
        ), expectedMessage.source);
        const result = await noteResult();
        const field = await addressState();
        const message = await tid(page, 'sc-save-result-note').textContent();
        console.log('NOTE  ' + scenario + ' recovery ' + JSON.stringify({ reopened, result, field, message }));
        check(scenario + ': readback settles only the exact landed note',
          result === (landed ? 'confirmed' : 'uncertain')
          && (field === null || field === (landed ? 'Saved in call note' : 'Call note unconfirmed')),
          { result, field, message });
        const afterProperty = await property();
        check(scenario + ': property still reads 71 and never claims the typed address as an update',
          [reopened.property, afterProperty].every((label) => label.includes('Address on record: 71 Example St') && !label.includes(street)),
          { before: reopened.property, after: afterProperty });
        const stored = fx.state.notes.filter((note) => note.body.includes(street));
        check(scenario + ': zero automatic resends or duplicate notes',
          writes.length === 1 && fx.state.createdNotes === Number(landed) && stored.length === Number(landed)
          && (!landed || stored[0].body === writes[0].args.body),
          { attempts: writes.length, notes: stored.length, reopenedDraft });
      } finally {
        await context.close();
      }
    }
  }

  if (REOPEN) await typedAddressReopen();
  else {
  /* L1: Reason typed, note confirmed -> leaving loses nothing: no prompt on either leave action. */
  {
    const { context, page, writes, dialogs, setPolicy } = await open((w) => land(w));
    await typeAndSave(page, writes);
    const acts = await planActions(page);
    check('L1 Save wrote exactly one note (write count unchanged)', writes.length === 1 && writes[0].operation === 'note.create' && writes[0].targetId === A, writes);
    check('L1 the note is confirmed and the Reason is listed as "not enabled" (save behaviour unchanged)', (await itemAttr(page, 'note', 'data-result')) === 'confirmed' && (await itemAttr(page, 'reason', 'data-action')) === 'not_saved', acts);
    const full = await leaveByFullNavigation(page, dialogs, setPolicy);
    check('L1 full-page navigation: no "Leave page?" prompt, the page leaves', full.prompts.length === 0 && !full.stayed, { full, acts });
    await context.close();
  }
  {
    const { context, page, writes, dialogs, setPolicy } = await open((w) => land(w));
    await typeAndSave(page, writes);
    const link = await leaveByLink(page, dialogs, setPolicy, false);
    check('L1 in-app link: no prompt, the page leaves', link.prompts.length === 0 && link.left, link);
    check('L1 leaving sent nothing more (still one write)', writes.length === 1, writes.length);
    await context.close();
  }

  /* L2: Reason edited after the confirmed save -> the warning stays on both leave actions; drafts intact. */
  {
    const { context, page, writes, dialogs, setPolicy } = await open((w) => land(w));
    await typeAndSave(page, writes);
    await press(page, 'sc-nav-reason'); await fill(page, 'sc-field-reason-reason', `${REASON} Wants to close by spring.`);
    await page.waitForTimeout(200);
    const link = await leaveByLink(page, dialogs, setPolicy, false);
    check('L2 Reason edited after save: the in-app link asks first; Cancel stays', link.prompts.length === 1 && link.prompts[0] === 'confirm' && !link.left, link);
    check('L2 Cancel keeps the edited Reason exactly as typed', (await tid(page, 'sc-field-reason-reason').inputValue()) === `${REASON} Wants to close by spring.`);
    const full = await leaveByFullNavigation(page, dialogs, setPolicy);
    check('L2 full-page navigation: the browser "Leave page?" prompt appears; dismissing stays', full.prompts.length === 1 && full.prompts[0] === 'beforeunload' && full.stayed, full);
    check('L2 nothing was sent by editing or leaving (one write)', writes.length === 1, writes.length);
    await context.close();
  }

  /* L3: another answer unsaved (an invalid price) beside the confirmed note -> the warning stays. */
  {
    const { context, page, writes, dialogs, setPolicy } = await open((w) => land(w));
    await typeAndSave(page, writes, { price: 'about four hundred' });
    const acts = await planActions(page);
    check('L3 Save wrote one note; the invalid price is "not saved"', writes.length === 1 && (await itemAttr(page, 'note', 'data-result')) === 'confirmed' && (await itemAttr(page, 'price', 'data-action')) === 'not_saved', { writes, acts });
    const link = await leaveByLink(page, dialogs, setPolicy, false);
    check('L3 another answer unsaved: the in-app link asks first; Cancel stays', link.prompts.length === 1 && !link.left, link);
    const full = await leaveByFullNavigation(page, dialogs, setPolicy);
    check('L3 full-page navigation: the browser prompt appears; dismissing stays', full.prompts.length === 1 && full.prompts[0] === 'beforeunload' && full.stayed, full);
    await context.close();
  }

  /* L4: the note save uncertain (network abort) -> the warning stays; nothing re-sent. */
  {
    const { context, page, writes, dialogs, setPolicy } = await open(() => 'abort');
    await typeAndSave(page, writes);
    const acts = await planActions(page);
    check('L4 the note save is uncertain (one attempt, nothing re-sent)', writes.length === 1 && (await itemAttr(page, 'note', 'data-result')) === 'uncertain', { writes: writes.length, acts });
    const link = await leaveByLink(page, dialogs, setPolicy, false);
    check('L4 uncertain: the in-app link asks first; Cancel stays', link.prompts.length === 1 && !link.left, link);
    const full = await leaveByFullNavigation(page, dialogs, setPolicy);
    check('L4 full-page navigation: the browser prompt appears; dismissing stays', full.prompts.length === 1 && full.prompts[0] === 'beforeunload' && full.stayed, full);
    check('L4 leaving sent nothing (still one write)', writes.length === 1, writes.length);
    await context.close();
  }

  /* L5: Reason blank, note confirmed -> no prompt (unchanged behaviour). */
  {
    const { context, page, writes, dialogs, setPolicy } = await open((w) => land(w));
    await typeAndSave(page, writes, { reason: '' });
    check('L5 Reason blank: Save wrote one note, confirmed', writes.length === 1 && (await itemAttr(page, 'note', 'data-result')) === 'confirmed', writes);
    const link = await leaveByLink(page, dialogs, setPolicy, false);
    check('L5 Reason blank: the in-app link leaves without asking', link.prompts.length === 0 && link.left, link);
    await context.close();
  }

  /* L6: nothing saved yet with a typed Reason -> the warning is on (OK leaves: an explicit choice). */
  {
    const { context, page, writes, dialogs, setPolicy } = await open((w) => land(w));
    await press(page, 'sc-nav-opening'); await fill(page, 'sc-field-opening-response', 'Open to talking');
    await press(page, 'sc-nav-reason'); await fill(page, 'sc-field-reason-reason', REASON);
    const link = await leaveByLink(page, dialogs, setPolicy, true);
    check('L6 unsaved Reason, nothing saved: the link asks first and OK leaves', link.prompts.length === 1 && link.left, link);
    check('L6 nothing was sent', writes.length === 0, writes.length);
    await context.close();
  }

  /* L7: a typed address (with and without the Reason) carried by the confirmed note -> no prompt; the save list says the
     property address itself still needs updating if it is wrong; the address is never written on its own. */
  for (const reason of ['', REASON]) {
    const label = reason ? 'address + Reason' : 'address only';
    const { context, page, writes, dialogs, setPolicy } = await open((w) => land(w));
    await typeAndSave(page, writes, { reason, street: '77 Corrected Ave' });
    check(`L7 ${label}: one write, the note, carrying the typed address`, writes.length === 1 && writes[0].operation === 'note.create' && /77 Corrected Ave/.test(writes[0].args.body), writes);
    const line = await tid(page, 'sc-save-text-address').textContent().catch(() => null);
    check(`L7 ${label}: after Save the screen says the property address itself may still need updating`, (await tid(page, 'sc-save-text-address').isVisible()) && /it still needs updating\./.test(line || ''), line);
    const full = await leaveByFullNavigation(page, dialogs, setPolicy);
    check(`L7 ${label}: full-page navigation leaves without asking`, full.prompts.length === 0 && !full.stayed, full);
    check(`L7 ${label}: leaving sent nothing more`, writes.length === 1, writes.length);
    await context.close();
  }
  {
    const { context, page, writes, dialogs, setPolicy } = await open((w) => land(w));
    await typeAndSave(page, writes, { reason: '', street: '77 Corrected Ave' });
    const link = await leaveByLink(page, dialogs, setPolicy, false);
    check('L7 in-app link leaves without asking', link.prompts.length === 0 && link.left, link);
    await context.close();
  }
  /* L8: the address edited after the save, and an uncertain note -> the warning stays. */
  {
    const { context, page, writes, dialogs, setPolicy } = await open((w) => land(w));
    await typeAndSave(page, writes, { reason: '', street: '77 Corrected Ave' });
    await press(page, 'sc-nav-address'); await fill(page, 'sc-field-address-street', '78 Corrected Ave'); await page.waitForTimeout(200);
    const link = await leaveByLink(page, dialogs, setPolicy, false);
    check('L8 address edited after save: the in-app link asks first; Cancel stays', link.prompts.length === 1 && !link.left, link);
    const full = await leaveByFullNavigation(page, dialogs, setPolicy);
    check('L8 address edited after save: the browser prompt appears', full.prompts.length === 1 && full.prompts[0] === 'beforeunload' && full.stayed, full);
    await context.close();
  }
  {
    const { context, page, writes, dialogs, setPolicy } = await open(() => 'abort');
    await typeAndSave(page, writes, { reason: '', street: '77 Corrected Ave' });
    const link = await leaveByLink(page, dialogs, setPolicy, false);
    check('L8 a typed address with an uncertain note save: the link asks first', writes.length === 1 && link.prompts.length === 1 && !link.left, { link, writes: writes.length });
    await context.close();
  }

  {
    let finish;
    const held = new Promise((resolve) => { finish = resolve; });
    const { context, page, writes } = await open(async (write) => { await held; return land(write); }, { addressAvailable: true });
    const state = (id) => tid(page, `sc-save-state-${id}`).textContent();
    const address = tid(page, 'seller-call-address-on-record');
    const shot = async (name) => {
      if (!SHOTS) return;
      fs.mkdirSync(SHOTS, { recursive: true });
      const panel = tid(page, 'sc-save-panel');
      const text = await address.textContent();
      console.log(`NOTE  ${name} property label: ${text.trim()}`);
      await panel.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    };
    try {
      await press(page, 'sc-nav-address'); await fill(page, 'sc-field-address-street', '77 Corrected Ave');
      await press(page, 'sc-nav-reason'); await fill(page, 'sc-field-reason-reason', REASON);
      await press(page, 'sc-nav-summary');
      check('INV-163 independently loaded property is 71 on record', /Address on record: 71 Example St/.test(await address.textContent()));
      check('INV-163 typed address and reason are drafts for the note', (await state('address')) === 'Draft for call note' && (await state('reason')) === 'Draft for call note');
      await shot('draft-77');
      await press(page, 'sc-save');
      await page.waitForFunction(() => document.querySelector('[data-testid="sc-save-item-note"]')?.getAttribute('data-result') === 'saving');
      check('INV-163 pending is explicit for the note and its fields', (await state('note')) === 'Saving…' && /Saving the call note/.test(await tid(page, 'sc-save-text-note').textContent()) && /Saving in call note/.test(await state('address')));
      finish();
      await page.waitForFunction(() => document.querySelector('[data-testid="sc-save-item-note"]')?.getAttribute('data-result') === 'confirmed');
      check('INV-163 77 and reason confirmed in exactly one note', (await state('address')) === 'Saved in call note' && (await state('reason')) === 'Saved in call note' && writes.length === 1 && writes[0].operation === 'note.create' && writes[0].args.body.includes('77 Corrected Ave') && writes[0].args.body.includes(REASON));
      check('INV-163 saved 77 leaves property record at 71', /Address on record: 71 Example St/.test(await address.textContent()));
      if (SHOTS) await address.screenshot({ path: path.join(SHOTS, 'property-71.png') });
      await shot('saved-note-77');
      await press(page, 'sc-nav-address'); await fill(page, 'sc-field-address-street', '78 Corrected Ave');
      await press(page, 'sc-nav-summary');
      await tid(page, 'sc-save-preview-note').locator('summary').click();
      check('INV-163 78 stays draft and cannot inherit 77 confirmation', (await state('address')) === 'Draft for call note' && (await tid(page, 'sc-save-result-note').count()) === 0 && /78 Corrected Ave/.test(await tid(page, 'sc-save-note-preview').textContent()));
      check('INV-163 78 is unsent and the property still says 71', writes.length === 1 && /Address on record: 71 Example St/.test(await address.textContent()));
      await shot('draft-78');
    } finally { finish(); await context.close(); }
  }
  {
    const { context, page, writes } = await open(() => 'abort', { addressAvailable: false });
    await typeAndSave(page, writes, { street: '77 Corrected Ave' });
    check('INV-163 unavailable property does not use the typed address', (await tid(page, 'seller-call-address-on-record').textContent()).trim() === 'Address on record unavailable');
    check('INV-163 uncertain note does not confirm its fields', (await tid(page, 'sc-save-state-address').textContent()) === 'Call note unconfirmed' && (await tid(page, 'sc-save-state-reason').textContent()) === 'Call note unconfirmed');
    check('INV-163 uncertainty offers the existing Check again, with only one note request', await tid(page, 'sc-save-check-note').isVisible() && writes.length === 1 && writes[0].operation === 'note.create');
    await context.close();
  }
  }
  if (CONTROL && !controlApplied) throw new Error('INV-163 control did not apply');

  check('W zero foreign requests', log.foreign.length === 0, log.foreign);
  check('W zero page errors', log.pageErrors.length === 0, log.pageErrors);
  await browser.close();
  await server.close();
}

(async () => {
  if (!REOPEN) model();
  try { await rendered(); } catch (e) { check('rendered run completed', false, String(e && e.stack || e)); }
  clearTimeout(watchdog);
  const ok = failures === 0 && checks >= FLOOR;
  console.log(`\nB15-04 INV-101 leave after save: ${checks - failures}/${checks} checks passed${checks < FLOOR ? ` (below floor ${FLOOR})` : ''}`);
  process.exit(ok ? 0 : 1);
})();
