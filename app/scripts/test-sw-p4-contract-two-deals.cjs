/**
 * Seller Workspace Part 4 (Captain GO 2026-11-30; plan v4 Part 4 / v3 G9) -- after a verified agreement, every Contract
 * entry point on Seller Call opens the Contract Workspace for THAT deal, with no picker, also when the seller has two or
 * more deals. The REAL App (scripts/harness/app-routes), offline, 1440x900.
 *
 * Fixture: scripts/harness/b15-30/nav-deals-fixture.cjs -- one seller "Nav Fixture", three deals: Deal A and Deal B (no
 * agreement), and "Probe deal" (Agreement Reached at $415,000, its Contract Ready checklist complete). A second run of the
 * same seller hides the checklist note, so the agreed deal's checklist is incomplete (0 of 5). Every write is refused
 * and counted: navigation makes none.
 *
 *   A1  agreed deal, checklist complete: the Contract tab shows the agreement and links to /contract?deal=<Probe deal>
 *   A2  ... the guided Next and the checklist link carry the same ?deal=
 *   A3  the checklist link (agreement banner) opens the Contract Workspace for the Probe deal: no picker, $415,000
 *   A4  the Contract tab's link does the same
 *   A5  agreed deal, checklist INCOMPLETE: the guided Next reads "Next: open the Contract Workspace" (0 of 5 in the
 *       reason) and ONE click opens the Contract Workspace for the Probe deal, no picker
 *   A6  ... and the checklist link carries the same ?deal=
 *   A7  a deal with no agreement (Deal B): the Contract tab lists what is missing and offers no Contract Workspace link
 *   W   zero writes; nothing left the machine; no page errors
 *
 * NEGATIVE CONTROLS (P4_MUTATION=..., each must exit 1):
 *   checklist_link_without_deal | contract_tab_without_deal | next_stays_on_checklist
 */
'use strict';
const path = require('node:path');
require('./harness/ts-loader.cjs');
const { navDeals, N, OPP_B, OPP_C } = require('./harness/b15-30/nav-deals-fixture.cjs');
const { createBarrierFixture } = require('./harness/current-offer-barrier-fixture.cjs');
const APP = path.resolve(__dirname, '..');
const HARNESS = '/scripts/harness/app-routes/index.html';
const fx = navDeals();
let hideChecklist = false;

const MUTATIONS = {
  checklist_link_without_deal: [['/src/pages/SellerCallWorkspace.tsx', 'to={dealBarOppId !== null ? contractWorkspaceHref(contactId, dealBarOppId) : `/contacts/${contactId}/contract`}', 'to={`/contacts/${contactId}/contract`}']],
  contract_tab_without_deal: [['/src/lib/contract-tab.ts', 'return `/contacts/${encodeURIComponent(contactId)}/contract?deal=${encodeURIComponent(dealId)}`;', 'return `/contacts/${encodeURIComponent(contactId)}/contract`;']],
  next_stays_on_checklist: [['/src/lib/deal-next-step.ts', 'return { id, label: "Next: open the Contract Workspace", destination: { kind: "contract" },', 'return { id, label: "Next: finish the contract checklist (Seller Call)", destination: { kind: "seller_call", target: STEP_TARGET.contract_checklist },']],
};
const MUTATION = process.env.P4_MUTATION || '';
if (MUTATION && !MUTATIONS[MUTATION]) { console.error(`FAIL  unknown mutation ${MUTATION}`); process.exit(2); }
for (const [file, from] of MUTATIONS[MUTATION] || []) {
  const t = require('node:fs').readFileSync(path.join(APP, file), 'utf8').replace(/\r\n/g, '\n');
  if (t.split(from).length !== 2) { console.error(`FAIL  mutation ${MUTATION}: anchor not found exactly once in ${file}`); process.exit(2); }
}

let checks = 0, failures = 0;
function check(name, ok, detail) { checks += 1; if (!ok) failures += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : ` -- ${JSON.stringify(detail).slice(0, 700)}`}`); }
const FLOOR = 9;
const SHOTS = process.env.P4_SHOTS || '';
const watchdog = setTimeout(() => { console.error('FAIL  did not finish within 10 minutes'); process.exit(1); }, 10 * 60_000);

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
  const mutate = { name: 'p4-mutation', enforce: 'pre', transform(code, id) {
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
  console.log(`(harness on ${base})`);
  const browser = await chromium.launch();
  const log = []; const foreign = []; const pageErrors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Chicago' });
    await context.addInitScript(() => { window.__iaosHarnessOverride = { writeSession: true }; });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 300)));
    page.on('dialog', (d) => { d.accept().catch(() => {}); });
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
      if (req.kind === 'write' || r.method() !== 'GET') return json(409, { outcome: 'not_sent', error: 'P4 fixture: every write is refused' });
      const a = fx.answer(req);
      if (a && req.kind === 'notes' && hideChecklist) a.body.notes = a.body.notes.filter((n) => n.id !== 'nc-checklist');
      if (a) return json(a.status, a.body);
      return json(404, { error: 'unmodelled' });
    });
    const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }).catch(() => {}); };
    const writesNow = () => log.filter((x) => x.kind === 'write').length;
    const hrefOf = (tid) => page.evaluate((t) => document.querySelector(`[data-testid="${t}"]`)?.getAttribute('href') ?? null, tid);
    const textOf = (tid) => page.evaluate((t) => document.querySelector(`[data-testid="${t}"]`)?.textContent.replace(/\s+/g, ' ').trim() ?? null, tid);
    const start = async (route) => { await page.goto(`${base}${HARNESS}?start=${encodeURIComponent(route)}`); await page.waitForFunction(() => typeof window.__iaosAppSource === 'string', null, { timeout: 90000 }); };
    const pick = (name) => page.getByRole('button', { name, exact: true }).click({ timeout: 60000 });
    const settled = async (deal) => { const t0 = Date.now(); while (Date.now() - t0 < 30000) {
      const s = await page.evaluate(() => { const e = document.querySelector('[data-testid="deal-next-step"]'); return { deal: e?.getAttribute('data-deal') ?? null, step: e?.getAttribute('data-step') ?? null }; });
      if (s.deal === deal && s.step && s.step !== 'checking') { await page.waitForTimeout(400); return true; } await page.waitForTimeout(100); } return false; };
    const workspaceFor = async () => { const t0 = Date.now(); let c = null; while (Date.now() - t0 < 30000) {
      c = await page.evaluate(() => ({ url: location.pathname + location.search, heading: !!document.querySelector('[data-testid="contract-workspace-heading"]'),
        chooser: !!document.querySelector('[data-testid="deal-chooser"]'), agreed: document.body.innerText.includes('415,000') }));
      if (c.heading && c.agreed) break; await page.waitForTimeout(200); } return c; };
    const SELLER_CALL = `/contacts/${N}/seller-call`;
    const WANT = `/contacts/${N}/contract?deal=${encodeURIComponent(OPP_C)}`;
    const openContractTab = async () => { await page.getByTestId('sc-activity-contract').click(); await page.getByTestId('contract-tab').waitFor({ timeout: 30000 }); await page.waitForTimeout(300); };

    // ── agreed deal, checklist complete ──
    await start(SELLER_CALL); await pick('Probe deal'); await settled(OPP_C);
    await openContractTab();
    const a1 = { state: await page.getByTestId('contract-tab').getAttribute('data-state'), text: await textOf('contract-tab'), href: await hrefOf('contract-tab-open-workspace') };
    check('A1 agreed deal (checklist complete): the Contract tab shows "Agreement reached at $415,000", 5 of 5, and links to the Contract Workspace for THIS deal (?deal=Probe deal)',
      a1.state === 'agreed' && /Agreement reached at \$415,000/.test(a1.text) && /5 of 5 done/.test(a1.text) && a1.href === WANT, a1);
    await shot('p4-01-contract-tab-agreed');
    const a2 = { next: await hrefOf('deal-next-step-go'), nextText: await textOf('deal-next-step-go'), checklist: await hrefOf('open-contract-workspace-link') };
    check('A2 the guided Next and the checklist link carry the same ?deal= (three deals for this seller)', a2.next === WANT && a2.checklist === WANT, a2);
    const w3 = writesNow();
    await page.getByTestId('open-contract-workspace-link').click();
    const a3 = await workspaceFor();
    check('A3 the checklist link opens the Contract Workspace for the Probe deal: no picker, the $415,000 agreement shown, no write', a3 && a3.url === WANT && a3.heading && !a3.chooser && writesNow() === w3, a3);
    await shot('p4-02-contract-workspace-from-checklist');
    await start(SELLER_CALL); await pick('Probe deal'); await settled(OPP_C); await openContractTab();
    await page.getByTestId('contract-tab-open-workspace').click();
    const a4 = await workspaceFor();
    check('A4 the Contract tab\'s link opens the same Contract Workspace for the Probe deal, no picker', a4 && a4.url === WANT && a4.heading && !a4.chooser, a4);

    // ── agreed deal, checklist INCOMPLETE ──
    hideChecklist = true;
    await start(SELLER_CALL); await pick('Probe deal'); await settled(OPP_C);
    const a5pre = { next: await textOf('deal-next-step-go'), reason: await textOf('deal-next-step-reason'), href: await hrefOf('deal-next-step-go'), step: await page.getByTestId('deal-next-step').getAttribute('data-step') };
    await page.getByTestId('deal-next-step-go').click();
    const a5 = await workspaceFor();
    check('A5 checklist incomplete: Next reads "Next: open the Contract Workspace" (0 of 5 in the reason) and ONE click opens the Contract Workspace for the Probe deal, no picker',
      a5pre.step === 'contract_checklist' && a5pre.next === 'Next: open the Contract Workspace' && /0 of 5 contract checklist items done/.test(a5pre.reason || '') && a5pre.href === WANT
        && a5 && a5.url === WANT && a5.heading && !a5.chooser, { a5pre, a5 });
    await shot('p4-03-next-opens-contract-workspace');
    await start(SELLER_CALL); await pick('Probe deal'); await settled(OPP_C);
    check('A6 checklist incomplete: the checklist link carries the same ?deal=', (await hrefOf('open-contract-workspace-link')) === WANT, await hrefOf('open-contract-workspace-link'));
    hideChecklist = false;

    // ── a deal with no agreement ──
    await start(SELLER_CALL); await pick('Deal B'); await settled(OPP_B); await openContractTab();
    const a7 = { state: await page.getByTestId('contract-tab').getAttribute('data-state'), items: await page.evaluate(() => [...document.querySelectorAll('[data-testid^="contract-missing-"][data-testid$="-go"]')].map((b) => b.getAttribute('data-testid'))),
      link: await page.getByTestId('contract-tab-open-workspace').count() };
    check('A7 Deal B (no agreement): the Contract tab lists what is missing, ending with the seller\'s acceptance, and offers no Contract Workspace link',
      a7.state === 'missing' && a7.items.length >= 1 && a7.items[a7.items.length - 1] === 'contract-missing-acceptance-go' && a7.link === 0, a7);

    check('W zero writes: every Contract entry point and the tab only navigate', writesNow() === 0, log.filter((x) => x.kind === 'write'));
    check('W nothing left the machine; no page errors', foreign.length === 0 && pageErrors.length === 0, { foreign: foreign.slice(0, 3), pageErrors: pageErrors.slice(0, 3) });
  } catch (e) {
    console.error(e); failures += 1;
  }
  await browser.close().catch(() => {}); await server.close().catch(() => {});
  clearTimeout(watchdog);
  console.log(`checksRun=${checks} failures=${failures} floor=${FLOOR}`);
  if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(1); }
  console.log(`\nSeller Workspace Part 4, Contract after agreement (two+ deals): ${checks - failures}/${checks} checks passed`);
  process.exit(failures === 0 ? 0 : 1);
}
main();
