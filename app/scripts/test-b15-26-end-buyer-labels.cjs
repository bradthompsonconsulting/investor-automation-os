/**
 * B15-26 (INV-134) end-buyer cost labels -- Jess approval 2026-11-11 ("END-BUYER COST LABEL CLARITY").
 *
 * The two Investor Policy assumptions that price the END BUYER's maximum (selling cost %, closing cost)
 * are named as end-buyer costs wherever IAOS shows them: Deal Calculator (More Detail -> Investor Policy),
 * Underwriting ("Where each assumption came from"), the shared missing-input names (view-model.ts) and the
 * operator underwriting question (next-best-question.ts). Label text only.
 *
 *   A  source/pure: new labels present, old bare labels gone from those maps, keys unchanged; starter
 *      defaults, the engine's numbers and its own End-Buyer breakdown labels unchanged; the wholesaler's
 *      own closing-cost lines (net panel) unchanged and distinct.
 *   B  rendered Deal Calculator (scripts/harness/deal-calculator): More Detail shows the end-buyer labels
 *      with the unchanged starter values ($2,500, 10%).
 *   C  rendered Underwriting (scripts/harness/repair-approval entry, lean offline responder, repair
 *      approval off): the provenance list names both assumptions as end-buyer costs.
 *
 * Offline: every /.netlify/functions request is answered here; anything else is aborted and counted.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
require('./harness/ts-loader.cjs');

const APP = path.resolve(__dirname, '..');
/** Checks a complete run makes, counted from this file (A3 runs twice; the catch-path check does not run). */
const FLOOR = 20;
let checks = 0; let failures = 0;
function check(name, ok, detail) {
  checks += 1; if (!ok) failures += 1;
  console[ok ? 'log' : 'error'](`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`);
}
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8').replace(/\r\n/g, '\n');

// ── A. source / pure ───────────────────────────────────────────────────────
const calc = read('src/pages/DealCalculator.tsx');
const uw = read('src/pages/UnderwritingWorkspace.tsx');
const vm = read('src/lib/underwriting/view-model.ts');
const nbq = read('src/lib/underwriting/next-best-question.ts');
check('A1 Deal Calculator: "End-Buyer Selling Cost %" and "End-Buyer Closing Cost" read the same policy keys and starters',
  calc.includes('{policyRow("End-Buyer Selling Cost %", parsedPolicy.sellingCostPct, IAOS_STARTERS.sellingCostPct, pct)}')
  && calc.includes('{policyRow("End-Buyer Closing Cost", parsedPolicy.closingCost, IAOS_STARTERS.closingCost, money)}'));
check('A2 Deal Calculator: the bare "Selling Cost %" / "Closing Cost" policy rows are gone',
  !calc.includes('policyRow("Selling Cost %"') && !calc.includes('policyRow("Closing Cost"'));
for (const [name, src] of [['Underwriting ASSUMPTION_LABEL', uw], ['view-model MISSING_LABELS', vm]]) {
  check(`A3 ${name}: sellingCostPct / closingCost keys name end-buyer costs`,
    src.includes('  sellingCostPct: "End-Buyer Selling Cost Percentage",\n  closingCost: "End-Buyer Closing Cost Estimate",'));
}
check('A4 operator question labels name end-buyer costs (same keys)',
  nbq.includes('  sellingCostPct: "the end-buyer selling cost percentage",\n  closingCost: "the end-buyer closing cost estimate",'));
check('A5 no bare "Selling Cost Percentage" / "Closing Cost Estimate" label left in the four sources',
  [calc, uw, vm, nbq].every((s) => !/"(Selling Cost Percentage|Closing Cost Estimate|the selling cost percentage|the closing cost estimate)"/.test(s)));

const ST = require('../src/lib/underwriting/starters.ts');
const starters = ST.IAOS_STARTERS || ST.STARTERS || ST;
check('A6 starter defaults unchanged: closing cost 2500, selling cost 10%', starters.closingCost === 2500 && starters.sellingCostPct === 0.1,
  { closingCost: starters.closingCost, sellingCostPct: starters.sellingCostPct });
const { computeUnderwriting } = require('../src/lib/underwriting/compute.ts');
const V = (v) => ({ kind: 'value', value: v, level: 'iaos_starter' });
const D = (v) => ({ kind: 'value', value: v });
const r = computeUnderwriting({ arv: D(315000), repairs: D(41000), sellingCostPct: V(0.10), closingCost: V(2500), monthlyCarry: V(500), holdMonths: V(5),
  buyerProfitPct: V(0.15), financing: { kind: 'on', level: 'iaos_starter', ltv: V(0.70), rate: V(0.12), points: V(0.02) },
  assignment: { kind: 'standard' }, standardMinimum: V(5000), profitSharePct: V(0.25) });
check('A7 engine numbers unchanged (golden deal: end-buyer max $181,363, Seller MAO $176,363)',
  r.status === 'resolved' && Math.round(r.figures.endBuyerMaxPrice) === 181363 && Math.round(r.figures.sellerMAO) === 176363, r.status === 'resolved' ? r.figures : r);
check('A8 engine breakdown still labels them End-Buyer Selling / Purchase-Closing Costs',
  /\{ label: "End-Buyer Selling Costs", amount: -sellingCosts \}/.test(read('src/lib/underwriting/compute.ts'))
  && /\{ label: "End-Buyer Purchase\/Closing Costs", amount: -closingCosts \}/.test(read('src/lib/underwriting/compute.ts')));
const NP = require('../src/lib/wholesaler-net-proceeds.ts');
check('A9 the wholesaler\'s own closing lines (net panel) are unchanged and distinct',
  JSON.stringify(NP.COST_LINES.double_close.slice(0, 2).map((l) => l.label)) === JSON.stringify(['Your closing costs: buying from the seller', 'Your closing costs: selling to the end buyer']));

// ── B / C. rendered ────────────────────────────────────────────────────────
(async () => {
  const { createServer } = await import('vite');
  const react = (await import('@vitejs/plugin-react')).default;
  const { chromium } = require('playwright');
  const { getConfig, projectRuntimeConfig } = require('../shared/ghl-config.ts');
  const cfg = getConfig('test');
  const entries = ['scripts/harness/deal-calculator/index.html', 'scripts/harness/repair-approval/index.html'];
  const server = await createServer({
    root: APP, configFile: false, plugins: [react()], logLevel: 'error', clearScreen: false, cacheDir: path.join(APP, 'node_modules', '.vite-b15-26-labels'),
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
    optimizeDeps: { entries, include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react-router-dom', 'lucide-react'] },
  });
  await server.listen();
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const browser = await chromium.launch();
  const foreign = []; const unmodeled = []; const writes = []; const pageErrors = [];
  const CONTACT = 'contactLabels001'; const OPP = 'oppLabels001';
  const opp = { id: OPP, locationId: cfg.locationId, contactId: CONTACT, pipelineId: cfg.pipelines.sellerLeads, customFields: [
    { id: cfg.opportunityFacts.arv, fieldValueNumber: 315000, fieldValue: 315000 },
    { id: cfg.opportunityFacts.repairs, fieldValueNumber: 41000, fieldValue: 41000 },
    { id: cfg.opportunityFields.assignmentMode, fieldValueString: 'Standard Minimum', fieldValue: 'Standard Minimum' },
  ] };
  const contact = { id: CONTACT, locationId: cfg.locationId, firstName: 'Fixture', lastName: 'Labels', customFields: [] };
  async function adapter(route) {
    const req = route.request(); const url = req.url();
    if (url.startsWith(base) && !url.includes('/.netlify/functions/')) return route.continue();
    if (!url.includes('/.netlify/functions/')) { foreign.push(url); return route.abort(); }
    const u = new URL(url); const fn = u.pathname.replace('/.netlify/functions/', '');
    const fulfill = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() !== 'GET') { writes.push(`${req.method()} ${fn}`); return fulfill(405, { error: 'offline label test: no writes' }); }
    if (fn === 'iaos-runtime-config') return fulfill(200, projectRuntimeConfig(cfg));
    if (fn === 'ghl-underwriting-policy') return fulfill(200, { values: [] });
    if (fn === 'ghl-opportunities') return fulfill(200, { pipelineId: cfg.pipelines.sellerLeads, stages: [], opportunities: [{ id: OPP, contactId: CONTACT, contactName: 'Fixture Labels', opportunityName: 'Labels deal', phone: '', email: '', stageId: 'fixture-stage', customFields: opp.customFields }] });
    if (fn === 'ghl-proxy') {
      const p = u.searchParams.get('path') || '';
      if (p === `/contacts/${CONTACT}`) return fulfill(200, { contact });
      if (p === `/contacts/${CONTACT}/notes`) return fulfill(200, { notes: [] });
      if (p === `/opportunities/${OPP}`) return fulfill(200, { opportunity: opp });
      if (/^\/locations\/[^/]+\/customFields$/.test(p)) return fulfill(200, { customFields: [] });
      unmodeled.push(`ghl-proxy ${p}`); return fulfill(404, { error: 'not modeled' });
    }
    unmodeled.push(fn); return fulfill(404, { error: `not modeled: ${fn}` });
  }
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, timezoneId: 'America/Chicago' });
    const page = await context.newPage();
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    await page.route('**/*', adapter);

    // B -- Deal Calculator.
    await page.goto(`${base}/scripts/harness/deal-calculator/index.html`);
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('iaos-calculator-draft:')) localStorage.removeItem(k); });
    await page.reload();
    await page.getByTestId('deal-calc-more-detail-toggle').waitFor({ timeout: 60000 });
    await page.getByTestId('deal-calc-more-detail-toggle').click();
    await page.getByTestId('deal-calc-investor-policy').waitFor({ timeout: 10000 });
    await page.waitForFunction(() => !/Loading Investor Policy/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
    const pol = await page.getByTestId('deal-calc-investor-policy').innerText();
    check('B1 Deal Calculator shows "End-Buyer Selling Cost %: 10%"', /End-Buyer Selling Cost %: 10(\.0)?%/.test(pol), pol);
    check('B2 Deal Calculator shows "End-Buyer Closing Cost: $2,500"', /End-Buyer Closing Cost: \$2,500/.test(pol), pol);
    check('B3 no bare "Selling Cost %" / "Closing Cost:" row is shown', !/(^|\n)Selling Cost %|(^|\n)Closing Cost:/.test(pol), pol);
    check('B4 the other policy rows are unchanged (Monthly Carry, Hold Months, Buyer Profit %)', /Monthly Carry: /.test(pol) && /Hold Months: /.test(pol) && /Buyer Profit %: /.test(pol), pol);

    // C -- Underwriting.
    await page.goto(`${base}/scripts/harness/repair-approval/index.html`);
    await page.getByTestId('elsewhere').waitFor({ timeout: 60000 });
    await page.evaluate((c) => window.__iaosNavigate(`/contacts/${c}/underwriting`), CONTACT);
    const ok = await page.waitForFunction(() => /Where each assumption came from/i.test(document.body.innerText), null, { timeout: 30000 }).then(() => true).catch(() => false);
    const body = await page.locator('body').innerText();
    check('C1 Underwriting resolves for the synthetic deal and shows where each assumption came from', ok, ok ? undefined : body.slice(0, 1200));
    check('C2 Underwriting names "End-Buyer Selling Cost Percentage" and "End-Buyer Closing Cost Estimate"',
      /End-Buyer Selling Cost Percentage: /.test(body) && /End-Buyer Closing Cost Estimate: /.test(body), body.slice(0, 1500));
    check('C3 Underwriting shows no bare "Selling Cost Percentage:" / "Closing Cost Estimate:" label',
      !/(^|[^-])\b(?<!End-Buyer )Selling Cost Percentage: /.test(body) && !/(?<!End-Buyer )Closing Cost Estimate: /.test(body));
    check('C4 Underwriting breakdown still reads End-Buyer Selling Costs / End-Buyer Purchase/Closing Costs',
      /End-Buyer Selling Costs/.test(body) && /End-Buyer Purchase\/Closing Costs/.test(body));
    await context.close();
  } catch (e) {
    check(`suite ran to completion (${String(e.message).split('\n')[0]})`, false);
  }
  check('no request left the machine and no write was attempted', foreign.length === 0 && writes.length === 0, { foreign: foreign.slice(0, 5), writes });
  check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 5));
  await browser.close().catch(() => {}); await server.close().catch(() => {});
  if (unmodeled.length) console.log(`# unmodeled (answered 404): ${[...new Set(unmodeled)].join(', ')}`);
  console.log(`\nchecksRun=${checks} failures=${failures} floor=${FLOOR}`);
  if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(2); }
  if (failures > 0) { console.error('FAILED'); process.exit(1); }
  console.log('OK');
  process.exit(0);
})();
