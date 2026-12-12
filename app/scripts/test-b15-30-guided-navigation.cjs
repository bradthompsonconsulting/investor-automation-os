/**
 * B15-30 guided navigation (Captain 2026-11-20, Brad's two Test walkthrough findings) -- the REAL App
 * (scripts/harness/app-routes), offline, 1440x900. Fixture: scripts/harness/b15-30/nav-deals-fixture.cjs -- one seller:
 *   Deal A "7 of 8" (offer review next) · Deal B "6 of 8" (seller's price next) · Probe deal = the IAOS Test Probe state
 *   (Agreement Reached at $415,000, Contract Ready checklist complete, Current Offer empty, no seller's price).
 * Every write is refused and counted.
 *
 * Finding 1 -- the destination after an agreement:
 *   C1  Probe deal: "Agreement reached at $415,000. Your contract checklist is complete." and "Next: open Contract Ready"
 *       -- never the seller's price
 *   C2  ONE click opens the Contract Workspace for THAT deal (?deal=, no picker although the seller has three deals)
 *   C3  a deal with no agreement still gets its own next step (Deal B: the seller's price)
 *   C4  Previous from Contract Ready -> the contract checklist, in place, the panel focused (never a checkbox: Space
 *       would toggle and save it); Next -> "open Contract Ready" again
 *
 * Finding 2 -- Previous beside the suggested next action, RESTATED for the Captain's second walkthrough (2026-11-25):
 * the header Previous no longer walks the guided step order or opens a review position; like every Previous on the
 * page it returns to where the operator came from (one shared per-deal back history), and is disabled while there is
 * nothing to go back to. The suggested next action is labelled "Suggested next step" and unchanged.
 *   C4  (replaces "Previous from Contract Ready -> the checklist") on open, the header Previous is disabled ("Nothing
 *       to go back to yet") beside "Next: open Contract Ready", tagged "Suggested next step"
 *   P1  (replaces "visible, enabled Previous") Deal A at 7 of 8: a visible "◀ Previous", disabled on open, beside
 *       "Next: review the offer"
 *   D1  (restated) a Current Offer draft (typed, not saved), then the suggested action and the header Previous: no
 *       write, the draft stays in the field, no review position
 *   B1  (restated: Previous x3 to Underwriting no longer exists) an unsaved $300,000 survives a round trip to
 *       Underwriting (its return link) with zero writes; off Deal B; kept across a reload; clearing it removes it
 *   P2-P6 (replace the guided Previous walk seller's price -> transaction -> Assignment Mode -> Next x3) the shared
 *       history: sidebar to Price, tab to Property Condition, header Previous back to Price, back to the Opening,
 *       then disabled; the card's Previous uses the same history; the draft and "7 of 8" never change; no prompt
 *   P7  (replaces "Previous disabled at the first guided step" and "Previous onto the property focuses the panel") a
 *       return link's review position (?step=property) opens "Reviewing", and the header Previous is disabled there
 *       (nothing to go back to on this page) and does nothing
 *   P8  (replaces "Deal B Previous -> transaction") Deal B: the suggested action jumps in place to the seller's price
 *       field; the header Previous returns to where the operator was, with no review position
 *   P9  the review position belongs to its deal (unchanged)
 *   P10 a reload of Underwriting's return link resumes the position; Next moves forward from it (unchanged)
 *   W   ZERO writes in the whole run; nothing left the machine; no page errors
 *
 * NEGATIVE CONTROLS (NAV_MUTATION=..., dev server only; each must exit 1):
 *   agreement_ignored | contract_link_without_deal | previous_enabled_at_first | no_policy_skip | review_not_deal_bound |
 *   return_drops_review | review_focuses_button | review_focuses_checkbox | next_ignores_review | navigation_blur_saves |
 *   review_in_url | offer_draft_not_kept | offer_draft_shared_across_deals
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
require('./harness/ts-loader.cjs');
const { navDeals, N, OPP_A, OPP_B, OPP_C } = require('./harness/b15-30/nav-deals-fixture.cjs');
const { createBarrierFixture } = require('./harness/current-offer-barrier-fixture.cjs');
const APP = path.resolve(__dirname, '..');
const HARNESS = '/scripts/harness/app-routes/index.html';
const fx = navDeals();

const MODEL = '/src/lib/deal-next-step.ts';
const PAGE = '/src/pages/SellerCallWorkspace.tsx';
const PANEL = '/src/components/DealNextStepPanel.tsx';
const FOCUS = '/src/lib/focus-target.ts';
const BLUR = '/src/lib/lifecycle-blur.ts';
const MUTATIONS = {
  /* CAP-073 S10: the correction reverted -- the suggested action records a plain jump again (Previous lands on a heading). */
  suggested_plain_jump: [[PAGE, 'onJump: () => { conversationNav.current?.pushScroll("suggested"); },', 'onJump: () => { conversationNav.current?.pushScroll(); },']],
  agreement_ignored: [[MODEL, '  if (s.agreement && s.agreement.kind === "accepted") {', '  if (false) {']],
  contract_link_without_deal: [[PANEL, 'to={`/contacts/${encodeURIComponent(contactId)}/contract${dealId ? `?deal=${encodeURIComponent(dealId)}` : ""}`}>', 'to={`/contacts/${encodeURIComponent(contactId)}/contract`}>']],
  previous_enabled_at_first: [[PANEL, 'aria-label="Previous" disabled={off}', 'aria-label="Previous" disabled={false}']],   // 2026-11-25: enabled state now follows the back history
  no_policy_skip: [[MODEL, 'export const GUIDED_FIELD_STEPS: readonly DealStepId[] = NAV_ORDER.filter((id) => id !== "policy");', 'export const GUIDED_FIELD_STEPS: readonly DealStepId[] = NAV_ORDER.filter(() => true);']],
  review_not_deal_bound: [[PAGE, 'reviewPosition !== null && reviewPosition.deal === guidedDealId ? reviewCursor', 'reviewPosition !== null ? reviewCursor']],
  return_drops_review: [[PANEL, '${reviewStep ? `&step=${encodeURIComponent(reviewStep)}` : ""}', '']],
  review_focuses_button: [[FOCUS, '  const control = opts?.review\n    ? (preferred && preferred.matches(FIELD) ? preferred : el.querySelector<HTMLElement>(FIELD))\n    : preferred ??', '  const control = preferred ??']],
  review_focuses_checkbox: [[FOCUS, ':not([type=checkbox]):not([type=radio])', '']],
  next_ignores_review: [[PAGE, '    onForward: () => goToGuidedStep(navForward),', '    onForward: () => goToGuidedStep(null),']],
  navigation_blur_saves: [[BLUR, '  if (guidedNavigationUntil > Date.now()) { guidedNavigationUntil = 0; return true; }', '']],
  offer_draft_not_kept: [[PAGE, '      store.save({ version: CONTACT_DRAFT_VERSION, identity: offerDraftId,', '      if (false) store.save({ version: CONTACT_DRAFT_VERSION, identity: offerDraftId,']],
  offer_draft_shared_across_deals: [[PAGE, 'contactId: writeTarget.contactId, opportunityId: writeTarget.opportunityId };\n      contactDraftKey(id);', 'contactId: writeTarget.contactId, opportunityId: "one-for-every-deal" };\n      contactDraftKey(id);'],
    /* the restore guard also binds the draft to the deal on screen: drop it too, so this control shows a shared draft LEAKING */
    [PAGE, '    if (!offerDraftId || offerDraftId.opportunityId !== currentDealId || loading) return;', '    if (!offerDraftId || loading) return;']],
  review_in_url: [[PAGE, '    setReviewPosition(review ? { deal: guidedDealId, step: target.id } : null);', '    setReviewPosition(review ? { deal: guidedDealId, step: target.id } : null);\n    navigate({ search: `?deal=${encodeURIComponent(guidedDealId)}${review ? `&step=${target.id}` : ""}` }, { replace: true });']],
};
const MUTATION = process.env.NAV_MUTATION || '';
if (MUTATION && !MUTATIONS[MUTATION]) { console.error(`FAIL  unknown mutation ${MUTATION}`); process.exit(2); }
for (const [file, from] of MUTATIONS[MUTATION] || []) { const t = fs.readFileSync(path.join(APP, file), 'utf8').replace(/\r\n/g, '\n'); if (t.split(from).length !== 2) { console.error(`FAIL  mutation ${MUTATION}: anchor not found exactly once in ${file}`); process.exit(2); } }

let checks = 0, failures = 0;
function check(name, ok, detail) { checks += 1; if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : ` -- ${JSON.stringify(detail).slice(0, 700)}`}`); }
const FLOOR = 30;   // 21 + CAP-073 S3, F1 focus, F1 selection, S7 (x2), S8 (x2), S9, S6
const SHOTS = process.env.NAV_SHOTS || '';
const watchdog = setTimeout(() => { console.error('FAIL  did not finish within 12 minutes'); process.exit(1); }, 12 * 60_000);

function classify(url, method, post) {
  const u = new URL(url); const fn = u.pathname.replace('/.netlify/functions/', '');
  if (fn === 'ghl-write' && method === 'POST') return { kind: 'write', op: post && post.operation };
  if (fn === 'ghl-proxy') { const p = u.searchParams.get('path') || ''; let m;
    if ((m = p.match(/^\/contacts\/([^/?]+)\/notes$/))) return { kind: 'notes', contact: m[1] };
    if ((m = p.match(/^\/contacts\/([^/?]+)$/))) return { kind: 'detail', contact: m[1] };
    if ((m = p.match(/^\/opportunities\/([^/?]+)$/))) return { kind: 'opp-read', target: m[1] };
    if (/\/customFields\/[^/]+$/.test(p)) return { kind: 'folder' };
    if (/\/customFields$/.test(p)) return { kind: 'defs' };
    return { kind: 'proxy-other', path: p }; }
  if (fn === 'ghl-contact') return { kind: 'row', contact: u.searchParams.get('id') };
  return { kind: fn };
}

async function main() {
  if (MUTATION) console.log(`NEGATIVE CONTROL: mutation ${MUTATION}; this run must fail.`);
  const bf = createBarrierFixture({ contactOf: fx.contactOf });
  const { createServer } = await import('vite');
  const react = (await import('@vitejs/plugin-react')).default;
  const tailwindcss = (await import('@tailwindcss/vite')).default;
  const { chromium } = require('playwright');
  const mutate = { name: 'nav-mutation', enforce: 'pre', transform(code, id) {
    if (!MUTATION) return null;
    const mine = MUTATIONS[MUTATION].filter(([f]) => id.replace(/\\/g, '/').split('?')[0].endsWith(f));
    if (mine.length === 0) return null;
    let out = code.replace(/\r\n/g, '\n'); for (const [, from, to] of mine) out = out.replace(from, () => to); return out;
  } };
  const server = await createServer({ root: APP, configFile: false, plugins: [mutate, react(), tailwindcss()], logLevel: 'error', clearScreen: false,
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
    optimizeDeps: { entries: [HARNESS.slice(1)], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react-router-dom', 'lucide-react'] } });
  await server.listen();
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const browser = await chromium.launch();
  const log = []; const foreign = []; const unmodelled = []; const pageErrors = []; const dialogs = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Chicago' });
    await context.addInitScript(() => { window.__iaosHarnessOverride = { writeSession: true }; });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)));
    page.on('dialog', (d) => { dialogs.push(d.message()); d.accept().catch(() => {}); });   // Brad answers OK, as on a real leave prompt
    await context.route('**/*', async (route) => {
      const r = route.request(); const url = r.url();
      if (url.startsWith(base) && !url.includes('/.netlify/functions/')) return route.continue();
      if (!url.includes('/.netlify/functions/')) { foreign.push(url); return route.abort(); }
      let post = null; try { post = r.postDataJSON(); } catch { /* none */ }
      const req = classify(url, r.method(), post); req.method = r.method(); log.push(req);
      const json = (s, b) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) });
      if (req.kind === 'app-read-session') return json(200, { signedIn: true, expiresAt: new Date(Date.now() + 3600_000).toISOString() });
      if (req.kind === 'call-log-barrier') { const x = await bf.handleCallLog(r.method(), url, post); return json(x.status, x.body); }
      if (req.kind === 'current-offer-barrier') { const x = await bf.handle(r.method(), url, post); return json(x.status, x.body); }
      if (req.kind === 'write' || r.method() !== 'GET') return json(409, { outcome: 'not_sent', error: 'navigation fixture: every write is refused' });
      const a = fx.answer(req); if (a) return json(a.status, a.body);
      unmodelled.push(`${r.method()} ${req.kind}${req.path ? ' ' + req.path : ''}`); return json(404, { error: 'unmodelled' });
    });
    const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {}); };
    const nonGets = () => log.filter((x) => x.method !== 'GET').length;
    const state = () => page.evaluate(() => {
      const e = document.querySelector('[data-testid="deal-next-step"]'); const t = (sel) => document.querySelector(sel)?.textContent.replace(/\s+/g, ' ').trim() ?? null;
      const prev = document.querySelector('[data-testid="deal-previous-step-go"]'); const a = document.activeElement; const go = document.querySelector('[data-testid="deal-next-step-go"]');
      return { tag: e?.querySelector('span')?.textContent.trim() ?? null, scrollTop: document.querySelector('main') ? Math.round(document.querySelector('main').scrollTop) : null,
        card: document.querySelector('[data-testid="sc-card"]')?.getAttribute('data-question') ?? null, activity: document.querySelector('[data-testid="sc-activity-card"]')?.getAttribute('data-activity') ?? null,
        url: location.pathname + location.search, deal: e?.getAttribute('data-deal') ?? null, step: e?.getAttribute('data-step') ?? null, reviewing: e?.getAttribute('data-reviewing') ?? null,
        next: t('[data-testid="deal-next-step-go"]'), nextHref: go?.getAttribute('href') ?? null, reason: t('[data-testid="deal-next-step-reason"]'), progress: t('[data-testid="deal-next-step-progress"]'),
        previous: prev ? { text: prev.textContent.trim(), disabled: prev.disabled, title: prev.getAttribute('title') } : null,
        focused: a && a !== document.body ? (a.getAttribute('data-testid') || a.tagName) : null, focusedTag: a ? a.tagName : null, focusedType: a ? a.getAttribute('type') : null,
        draft: document.querySelector('[data-testid="sc-call-notes"]')?.value ?? null, offer: document.querySelector('[data-testid="negotiation-current-offer-input"]')?.value ?? null,
        bar: t('[data-testid="guided-return"]'), barReviewing: document.querySelector('[data-testid="guided-return"]')?.getAttribute('data-reviewing') ?? null,
        backHref: document.querySelector('[data-testid="guided-return-back"]')?.getAttribute('href') ?? null };
    });
    const settledOn = async (deal) => { const t0 = Date.now(); while (Date.now() - t0 < 30000) { const s = await state(); if (s.deal === deal && s.step && s.step !== 'checking') { await page.waitForTimeout(400); return state(); } await page.waitForTimeout(100); } return state(); };
    const start = async (route) => { await page.goto(`${base}${HARNESS}?start=${encodeURIComponent(route)}`); await page.waitForFunction(() => typeof window.__iaosAppSource === 'string', null, { timeout: 90000 }); };
    const pick = (name) => page.getByRole('button', { name, exact: true }).click({ timeout: 60000 });
    const click = async (tid) => { await page.getByTestId(tid).click(); await page.waitForTimeout(500); };
    const OFFER = 'Next: review the offer — your decision (Seller Call)';
    const PRICE = "Next: record the seller's price position (Seller Call)";
    const SELLER_CALL = `/contacts/${N}/seller-call`;
    const A = encodeURIComponent(OPP_A);

    // ── Finding 1 ──────────────────────────────────────────────────────────────
    await start(SELLER_CALL);
    await pick('Probe deal');
    const c1 = await settledOn(OPP_C);
    check('C1 the IAOS Test Probe deal (Agreement $415,000, checklist complete, Current Offer empty): "Agreement reached at $415,000. Your contract checklist is complete." and "Next: open Contract Ready" -- not the seller\'s price',
      c1.next === 'Next: open Contract Ready' && c1.reason === 'Agreement reached at $415,000. Your contract checklist is complete.' && c1.step === 'contract_ready', c1);
    await shot('01-probe-deal-next-open-contract-ready');
    // C4 (restated 2026-11-25), then C2 (leaves the page)
    await page.getByTestId('deal-previous-step-go').click({ force: true, timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(300);
    const c4a = await state();
    check('C4 on open there is nothing to go back to: the header Previous is disabled ("Nothing to go back to yet") and does nothing; the suggested action, tagged "Suggested next step", is still "Next: open Contract Ready"',
      c1.previous && c1.previous.disabled === true && c1.previous.title === 'Nothing to go back to yet' && c1.tag === 'Suggested next step'
        && c4a.reviewing === '' && c4a.url === c1.url && c4a.next === 'Next: open Contract Ready', { c1: c1.previous, c4a });
    const writesC = nonGets();
    await page.getByTestId('deal-next-step-go').click();
    const t2 = Date.now(); let c2 = null;
    while (Date.now() - t2 < 30000) {
      c2 = await page.evaluate(() => ({ url: location.pathname + location.search, heading: !!document.querySelector('[data-testid="contract-workspace-heading"]'),
        chooser: !!document.querySelector('[data-testid="deal-chooser"]'), body: document.body.innerText.includes('415,000') }));
      if (c2.heading && c2.body) break; await page.waitForTimeout(200);
    }
    check('C2 ONE click opens the Contract Workspace for THAT deal (?deal=, no deal picker although the seller has three deals), showing the $415,000 agreement; no write',
      c2 && c2.url === `/contacts/${N}/contract?deal=${encodeURIComponent(OPP_C)}` && c2.heading && !c2.chooser && c2.body && nonGets() === writesC, c2);
    await shot('02-contract-ready-workspace-probe-deal');
    // C3
    await start(SELLER_CALL);
    await pick('Deal B');
    const c3 = await settledOn(OPP_B);
    check('C3 a deal with no agreement still gets its own next step (Deal B: "Next: record the seller\'s price position", 6 of 8)', c3.next === PRICE && c3.progress === '6 of 8 steps done', c3);

    // ── Finding 2 ──────────────────────────────────────────────────────────────
    await start(SELLER_CALL);
    await pick('Deal A');
    const p1 = await settledOn(OPP_A);
    check('P1 Deal A resumed at "7 of 8 steps done": a visible "◀ Previous" beside "Next: review the offer", disabled on open (nothing to go back to yet)',
      p1.progress === '7 of 8 steps done' && p1.next === OFFER && p1.previous && p1.previous.text === '◀ Previous' && p1.previous.disabled === true && p1.reviewing === '' && p1.tag === 'Suggested next step', p1);
    await shot('03-deal-a-resumed-7-of-8');
    // D1 -- an offer-field draft (typed, NOT saved), then the suggested action and the header Previous
    const before = nonGets();
    await page.getByTestId('negotiation-current-offer-input').fill('300000');   // focus stays in the field: a draft
    await click('deal-next-step-go');
    const d1a = await state();
    await click('deal-previous-step-go');
    const d1b = await state();
    check('D1 with a Current Offer draft (typed, not saved), the suggested action and the header Previous make NO write, the draft stays in the field, and no review position opens',
      nonGets() === before && d1a.offer === '300000' && d1b.offer === '300000' && d1a.reviewing === '' && d1b.reviewing === '' && d1a.previous && d1a.previous.disabled === false,
      { writes: nonGets() - before, d1a: { offer: d1a.offer, prev: d1a.previous }, d1b: d1b.offer });
    await page.getByTestId('negotiation-current-offer-input').fill('');   // clear the offer draft so later leaves don't depend on it
    await page.waitForTimeout(300);

    // B1 -- Bones's path (REVISE on 5ae8883, 2026-11-21), restated 2026-11-25: the header Previous no longer walks to
    // Underwriting, so the round trip is made through Underwriting's own return link. An unsaved $300,000 survives it.
    const b1Writes = nonGets();
    await page.getByTestId('negotiation-current-offer-input').fill('300000');      // typed, NOT saved (no blur, no Enter)
    await page.waitForTimeout(400);
    await start(`/contacts/${N}/underwriting?deal=${A}&focus=assignment_mode&step=assignment_mode`);
    const tb = Date.now(); let b1c = await state();
    while (Date.now() - tb < 30000 && !(b1c.bar && b1c.focused)) { await page.waitForTimeout(150); b1c = await state(); }
    await page.getByTestId('guided-return-back').click();                         // return to Seller Call
    const b1d = await settledOn(OPP_A);
    await click('deal-next-step-go');                                              // the review position's Next moves on
    const b1e = await state();
    check('B1 Deal A, type 300000 in Current Offer, go to Assignment Mode on Underwriting and back by its return link: the field still holds 300000 (an unsaved draft), with ZERO writes',
      b1c.url === `/contacts/${N}/underwriting?deal=${A}&focus=assignment_mode&step=assignment_mode` && b1d.reviewing === 'assignment_mode' && b1d.offer === '300000'
        && b1e.offer === '300000' && nonGets() === b1Writes,
      { b1c: b1c.url, b1d: { reviewing: b1d.reviewing, offer: b1d.offer }, b1e: { reviewing: b1e.reviewing, offer: b1e.offer }, writes: nonGets() - b1Writes });
    await shot('07-offer-draft-kept-after-round-trip');
    await start(SELLER_CALL); await pick('Deal B'); const b1f = await settledOn(OPP_B);
    await start(SELLER_CALL); await pick('Deal A'); const b1g = await settledOn(OPP_A);
    check('B1 the $300,000 draft stays off Deal B (its Current Offer is empty) and is still Deal A\'s after a reload; no write',
      b1f.offer === '' && b1g.offer === '300000' && nonGets() === b1Writes, { dealB: b1f.offer, dealA: b1g.offer, writes: nonGets() - b1Writes });
    await page.getByTestId('negotiation-current-offer-input').fill('');   // Brad clears it: the draft is removed
    await page.waitForTimeout(300);
    await start(SELLER_CALL); await pick('Deal A'); const b1h = await settledOn(OPP_A);
    check('B1 clearing the field removes the draft (Deal A reopens with an empty Current Offer); still no write', b1h.offer === '' && nonGets() === b1Writes, { offer: b1h.offer });
    // a conversation draft, kept in the browser for this deal
    await page.getByTestId('sc-call-notes').fill('Seller wants a 30-day close; tenant leaves in December.');
    const writes0 = nonGets();
    const p2s = await state();
    // P2 -- the shared back history: sidebar to Price, tab to Property Condition, then the header Previous
    await click('sc-nav-price');
    await click('sc-activity-condition');
    const p2a = await state();
    await click('deal-previous-step-go');
    const p2 = await state();
    check('P2 every move records where it came from: sidebar to Price, tab to Property Condition, then the header Previous returns to Price, in place (no navigation, no prompt, no review position)',
      p2s.card === 'opening' && p2a.activity === 'condition' && p2.url === p2s.url && p2.card === 'price' && p2.activity === null && p2.reviewing === '' && p2.next === OFFER && dialogs.length === 0, { p2s: p2s.card, p2a: p2a.activity, p2, dialogs });
    await shot('04-previous-back-to-price');
    // P3
    await click('deal-previous-step-go');
    const p3 = await state();
    check('P3 the header Previous again -> back to the Opening (where the operator started)', p3.card === 'opening' && p3.url === p2s.url && p3.reviewing === '', p3);
    // P4
    check('P4 with the history used up and the Opening on screen, the header Previous is disabled ("Nothing to go back to yet")',
      p3.previous && p3.previous.disabled === true && p3.previous.title === 'Nothing to go back to yet', p3.previous);
    // P5 -- the card's Previous shares the same history
    await click('sc-nav-summary');
    const p5a = await state();
    await click('sc-prev');   // 2026-11-25 third walkthrough: the top pair is gone; the card's (bottom) Previous
    const p5 = await state();
    check('P5 the card\'s Previous uses the same history: sidebar to Summary, the card\'s Previous back to the Opening; the header Previous was enabled meanwhile and is disabled again',
      p5a.card === 'summary' && p5a.previous && p5a.previous.disabled === false && p5.card === 'opening' && p5.previous && p5.previous.disabled === true, { p5a: { card: p5a.card, prev: p5a.previous }, p5: { card: p5.card, prev: p5.previous } });
    check('P6 the conversation draft survives every move and the "7 of 8" progress never changes; no leave prompt',
      p5.draft === 'Seller wants a 30-day close; tenant leaves in December.' && [p2s, p2a, p2, p3, p5a, p5].every((x) => x.progress === '7 of 8 steps done') && dialogs.length === 0,
      { draft: p5.draft, progress: [p2s, p2a, p2, p3, p5a, p5].map((x) => x.progress), dialogs });
    await shot('06-previous-history-draft-kept');
    // P7
    await start(`${SELLER_CALL}?deal=${A}&step=property`);
    const p7 = await settledOn(OPP_A);
    await page.getByTestId('deal-previous-step-go').click({ force: true, timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(500);
    const p7b = await state();
    check('P7 a return link\'s review position (?step=property) opens "Reviewing" the property, and the header Previous is disabled there (nothing to go back to on this page)',
      p7.reviewing === 'property' && p7.tag === 'Reviewing' && p7.previous && p7.previous.disabled === true && p7.previous.title === 'Nothing to go back to yet', p7);
    check('P7 pressing the disabled header Previous does nothing (same position, same page)', p7b.reviewing === 'property' && p7b.url === p7.url && p7b.card === p7.card, { p7, p7b });
    // P8 + P9
    await start(SELLER_CALL);
    await pick('Deal B');
    const p8 = await settledOn(OPP_B);
    await click('deal-next-step-go'); const p8a = await state();
    await click('deal-previous-step-go'); const p8b = await state();
    check('P8 Deal B (6 of 8): the suggested action jumps in place to its own seller\'s price field; the header Previous then returns to where the operator was, with no review position',
      p8.next === PRICE && p8a.deal === OPP_B && p8a.focused === 'sc-field-price-amount' && p8a.previous && p8a.previous.disabled === false
        && p8b.reviewing === '' && p8b.next === PRICE && p8b.url === p8.url && p8b.scrollTop === p8.scrollTop && p8b.previous && p8b.previous.disabled === true, { p8, p8a, p8b });
    /* P9: on Seller Call a different deal is reached only by re-entering the page, so the realistic way a position could
       follow Brad to the wrong deal is a return link that names a deal which is no longer this seller's, after which
       Brad deliberately chooses another deal (B15-30 R1). That deal must open on its own live step. */
    await start(`${SELLER_CALL}?deal=${encodeURIComponent(`${N}-gone`)}&step=transaction`);
    await page.getByTestId('deal-chooser').waitFor({ timeout: 60000 });
    await page.getByTestId('deal-chooser').getByRole('button', { name: 'Deal B', exact: true }).click();
    const p9 = await settledOn(OPP_B);
    check('P9 the review position belongs to the deal it names: a return link for an unavailable deal, then Deal B chosen deliberately -> Deal B opens on its own live step, not the link\'s review position',
      p9.reviewing === '' && p9.next === PRICE && p9.deal === OPP_B, p9);
    // P10
    await start(`${SELLER_CALL}?deal=${A}&step=transaction`);
    const p10 = await settledOn(OPP_A);
    await click('deal-next-step-go'); const p10b = await state();
    check('P10 a reload of the return link (?deal=&step=transaction) resumes the position; Next moves forward to the seller\'s price', p10.reviewing === 'transaction' && p10b.reviewing === 'seller_price', { p10, p10b });
    /* CAP-073 (Spock 21266f05 S3, S6-S9, F1): Deal B's suggested action jumps in place to the seller's price; Previous
       unwinds it to the exact position and the conversation field the operator was in. */
    const scrollMain = async (y) => { await page.evaluate((v) => { document.querySelector('main').scrollTop = v; }, y); await page.waitForTimeout(250); };
    const openB = async () => { await start(SELLER_CALL); await pick('Deal B'); await settledOn(OPP_B); };
    // S3 + F1: from a conversation field, scrolled; the CARD's Previous shares the history with the header's
    await openB();
    await page.getByTestId('sc-field-opening-response').fill('Open to talking about the sale');
    await page.getByTestId('sc-field-opening-response').evaluate((e) => e.setSelectionRange(2, 9, 'backward'));
    await scrollMain(150);
    const s3a = await state();
    await click('deal-next-step-go'); const s3b = await state();
    await click('sc-prev'); const s3c = await state();
    check('CAP-073 S3 the card Previous unwinds the suggested-action jump like the header Previous: back on the earlier screen at the same scroll position, no review position, Previous disabled after',
      s3a.scrollTop > 0 && s3b.card === 'price' && s3c.card === s3a.card && s3c.scrollTop === s3a.scrollTop && s3c.reviewing === '' && s3c.previous && s3c.previous.disabled === true, { s3a, s3b, s3c });
    check('CAP-073 F1 focus returns to the conversation field the operator was in before the jump (never the disabled Previous)', s3c.focused === 'sc-field-opening-response', { s3a: s3a.focused, s3c: s3c.focused });
    const s3sel = await page.evaluate(() => { const e = document.activeElement; return e && 'selectionStart' in e ? { v: e.value, s: e.selectionStart, e: e.selectionEnd, d: e.selectionDirection } : null; });
    check('CAP-073 F1 the initiating selection (2-9, backward) and the typed text are restored with the focus (Jess 3520e61d)',
      !!s3sel && s3sel.v === 'Open to talking about the sale' && s3sel.s === 2 && s3sel.e === 9 && s3sel.d === 'backward', s3sel);
    // S7: suggested action -> Deal tools -> Previous -> Previous
    await openB(); await scrollMain(150);
    const s7a = await state();
    await click('deal-next-step-go'); const s7b = await state();
    await click('seller-call-deal-tools-jump'); const s7c = await state();
    await click('deal-previous-step-go'); const s7d = await state();
    await click('deal-previous-step-go'); const s7e = await state();
    check('CAP-073 S7 first Previous after suggested action then Deal tools: the Deal tools return (the price screen, its field focused, its position)',
      s7c.scrollTop !== s7b.scrollTop && s7d.card === 'price' && s7d.focused === 'sc-field-price-amount' && Math.abs(s7d.scrollTop - s7b.scrollTop) <= 5, { s7b, s7c, s7d });
    check('CAP-073 S7 second Previous: the position before the suggested action, Previous disabled',
      s7e.card === s7a.card && s7e.scrollTop === s7a.scrollTop && s7e.previous && s7e.previous.disabled === true, { s7a, s7e });
    // S8: suggested action -> ordinary move (Summary) -> Previous -> Previous
    await openB(); await scrollMain(150);
    const s8a = await state();
    await click('deal-next-step-go');
    await click('sc-nav-summary'); const s8c = await state();
    await click('deal-previous-step-go'); const s8d = await state();
    await click('deal-previous-step-go'); const s8e = await state();
    check('CAP-073 S8 first Previous after an ordinary move: the earlier screen (price) at its heading, as INV-159', s8c.card !== 'price' && s8d.card === 'price' && /^H\d$/.test(s8d.focusedTag || ''), { s8c, s8d });
    check('CAP-073 S8 second Previous: the position before the suggested action', s8e.card === s8a.card && s8e.scrollTop === s8a.scrollTop && s8e.previous && s8e.previous.disabled === true, { s8a, s8e });
    // S9: a reload drops the history: nothing restored from before it, no error
    await openB(); await scrollMain(150);
    await click('deal-next-step-go');
    await openB(); const s9a = await state();
    await page.getByTestId('deal-previous-step-go').click({ force: true, timeout: 3000 }).catch(() => {}); await page.waitForTimeout(400); const s9b = await state();
    /* The kept draft resumes on the price question, so Previous falls back to "the screen before" (INV-159); the jump's
       remembered screen and position (opening, 150 px) are NOT restored after the reload. */
    check('CAP-073 S9 after a reload the jump is forgotten: Previous uses the ordinary "screen before" fallback, never the remembered pre-jump position; no page error',
      s9a.card === 'price' && s9b.card !== 'price' && s9b.card !== 'opening' && /^H\d$/.test(s9b.focusedTag || '') && pageErrors.length === 0, { s9a, s9b, pageErrors });
    // S6 (source): only the suggested action records a return frame; the price link, Open outcome and Enter a counter stay plain jumps
    {
      const src = fs.readFileSync(path.join(APP, 'src/pages/SellerCallWorkspace.tsx'), 'utf8');
      const plain = src.split('conversationNav.current?.pushScroll();').length - 1;
      const suggested = src.split('conversationNav.current?.pushScroll("suggested");').length - 1;
      check('CAP-073 S6 only the suggested action records a return frame: 3 plain jumps (price link, Open outcome, Enter a counter) and 1 suggested', plain === 3 && suggested === 1, { plain, suggested });
    }
    // W
    check('W zero writes in the whole run: every move, the offer draft, the conversation draft and both page changes sent no write', nonGets() === 0 && writes0 === 0,
      log.filter((x) => x.method !== 'GET').map((x) => `${x.method} ${x.kind} ${x.op || ''}`));
    check('W nothing left the machine; no page errors', foreign.length === 0 && pageErrors.length === 0, { foreign: foreign.slice(0, 3), pageErrors: pageErrors.slice(0, 3) });
    if (unmodelled.length) console.log(`NOTE  unmodelled GETs answered 404 (reads only): ${JSON.stringify([...new Set(unmodelled)])}`);
  } catch (e) { check(`run completed (${String(e && e.message).split('\n')[0]})`, false); }
  clearTimeout(watchdog);
  await browser.close().catch(() => {}); await server.close().catch(() => {});
  if (checks < FLOOR) check(`at least ${FLOOR} checks ran`, false, checks);
  console.log(`\nB15-30 guided navigation: ${checks - failures}/${checks} checks passed${MUTATION ? ` (mutation ${MUTATION})` : ''}`);
  process.exit(failures === 0 ? 0 : 1);
}
main();
