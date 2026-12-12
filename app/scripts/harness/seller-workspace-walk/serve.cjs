/**
 * Seller Workspace Plan v3, Part 1 -- a LOCAL walkthrough server for the Captain's own Chrome. Never deployed.
 *
 * Serves the REAL app (Vite, this worktree's source) on 127.0.0.1 only, and answers every /.netlify/functions request
 * from the repo's in-memory fixture (scripts/harness/seller-call-offer-ready-fixture.cjs: fictional seller "Ready
 * Fixture", 123 Fixture Ln, Austin TX 78701, 555 number), whose write rules mirror the server's. NOTHING leaves this
 * machine: there is no GHL, no Netlify and no credential; writes land only in this process's memory.
 *
 * Walk state: the fixture as shipped, minus its property identity and Seller price position notes, so that Property
 * verification and Price expectations each have a real save for Confirm & Next to make (ARV, repairs and the
 * transaction assumptions stay recorded).
 *
 * Fault switch (the "Walkthrough controls" box on the page, or POST /__walk/fault?mode=...): the NEXT note save only
 *   ok               -- saved, confirmed;
 *   refuse           -- refused, nothing saved (the server's not_sent answer);
 *   uncertain-landed -- saved, but the answer is indeterminate (Check again then finds it);
 *   uncertain-lost   -- not saved, and the answer is indeterminate (Check again cannot find it).
 * then it returns to ok. POST /__walk/reset restores the walk state.
 *
 * Usage (from app/ of the worktree):  node scripts/harness/seller-workspace-walk/serve.cjs [port]
 *   then open http://127.0.0.1:<port>/contacts/fixtureReadyContact/seller-call
 */
'use strict';
const http = require('node:http');
const path = require('node:path');
const APP = path.resolve(__dirname, '..', '..', '..');
require(path.join(APP, 'scripts/harness/ts-loader.cjs'));
const F = require(path.join(APP, 'scripts/harness/seller-call-offer-ready-fixture.cjs'));
const { createBarrierFixture } = require(path.join(APP, 'scripts/harness/current-offer-barrier-fixture.cjs'));
const { parsePropertyIdentityConfirmationNote, parseSellerPricePositionNote } = require(path.join(APP, 'src/lib/seller-call-readiness-carriers.ts'));
const { parseOutcomeNote } = require(path.join(APP, 'src/lib/seller-call-outcome.ts'));

const { CALL_LOG_RESULTS } = require(path.join(APP, 'src/lib/call-outcome-copy.ts'));
const CALL_RESULT_FIELD = require(path.join(APP, 'shared/ghl-config.ts')).getConfig('test').fields.callDisposition;

const PORT = Number(process.argv[2] || 5178);
const WALK_HTML = '/scripts/harness/seller-workspace-walk/index.html';
let mode = 'ok';
let writes = 0;
let bf;
/* Part 2: Comparable Sales' Approve ARV writes opportunity.arv in memory; the repair approval is answered locally
   (status: none recorded; save: refused as not modelled here -- nothing pretends to be saved). */
let walkArv = null;
const SUBJECT_FACTS = [
  ['contact.property_type', 'walk-property-type', 'Single Family Residential'],
  ['contact.building_sqft', 'walk-building-sqft', 1800],
  ['contact.bedrooms', 'walk-bedrooms', 3],
  ['contact.total_bathrooms', 'walk-total-bathrooms', 2],
  ['contact.effective_year_built', 'walk-year-built', 1995],
];
let approvals = [];

function resetWalk() {
  F.reset();
  // Drop the seeded identity and seller price notes: those two steps are open, as on a fresh call.
  F.state.notes = F.state.notes.filter((n) => !parsePropertyIdentityConfirmationNote(n.body) && !parseSellerPricePositionNote(n.body));
  bf = createBarrierFixture({ contactOf: (o) => (o === F.OPP ? F.CONTACT : null) });
  // Part 2 correction: the subject's own facts on the contact (the existing B7-03 carriers), so Comparable Sales seeds
  // them instead of asking for them. Fictional values matching the sample CSV's subject.
  F.state.contactFields.push(...SUBJECT_FACTS.map(([, id, value]) => ({ id, value })));
  mode = 'ok';
  writes = 0;
  walkArv = null;
  approvals = [];
}
resetWalk();

function readBody(req) {
  return new Promise((resolve) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => resolve(b)); req.on('error', () => resolve('')); });
}
const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };

async function fn(req, res) {
  const url = `http://127.0.0.1:${PORT}${req.url}`;
  const raw = req.method === 'POST' ? await readBody(req) : '';
  let post = null; try { post = raw ? JSON.parse(raw) : null; } catch { post = null; }
  const r = F.classify(url, req.method, post);
  if (r.kind === 'app-read-session') return send(res, 200, { signedIn: true, expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString() });
  if (r.kind === 'app-write-token') return send(res, 200, { token: 'offline-walk', expiresAt: '2099-01-01T00:00:00.000Z' });
  if (r.kind === 'call-log-barrier') { const x = await bf.handleCallLog(req.method, url, post); return send(res, x.status, x.body); }
  if (r.kind === 'current-offer-barrier') { const x = await bf.handle(req.method, url, post); return send(res, x.status, x.body); }
  // Part 3: the fixture's $40,000 repairs are reported as an approved (checked) Underwriting approval, as on the offer-ready
  // fixture, so the walk deal can reach OFFER READY once the property and seller price are confirmed in the conversation.
  if (r.kind === 'repair-approval-status') return send(res, 200, { kind: 'checked', text: 'Recorded repair approval — checked (walkthrough fixture)', checkedAt: '2026-11-21T15:00:01.000Z', total: F.REPAIRS });
  if (r.kind === 'proxy-other' && /\/customFields$/.test(r.path)) {
    return send(res, 200, { customFields: SUBJECT_FACTS.map(([fieldKey, id]) => ({ id, fieldKey, name: fieldKey.replace('contact.', ''), dataType: 'TEXT' })) });
  }
  if (r.kind === 'repair-approval-save') {
    approvals.push(post);
    console.log(`[walk] repair approval requested: ${JSON.stringify(post).slice(0, 200)}`);
    return send(res, 200, { outcome: 'not_sent', code: 'walkthrough', text: 'Walkthrough: the repair approval is not modelled on this local fixture. Nothing was saved.' });
  }
  if (r.kind === 'write' && r.op === 'opportunity.arv') {
    if (r.target !== F.OPP || typeof (r.args || {}).value !== 'number') return send(res, 400, { error: 'fixture: bad ARV write', outcome: 'not_sent' });
    walkArv = r.args.value; writes += 1; console.log(`[walk] opportunity.arv saved in the fixture: ${walkArv}`);
    return send(res, 200, { confirmed: true });
  }
  if (r.kind === 'write' && r.op === 'note.create' && mode !== 'ok') {
    const m = mode; mode = 'ok';
    console.log(`[walk] note.create answered as ${m}`);
    if (m === 'refuse') return send(res, 422, { error: 'Walkthrough: forced refusal. Nothing was saved.', outcome: 'not_sent' });
    if (m === 'uncertain-landed') { const pre = F.precheckWrite(r); if (!pre) { F.applyWrite(r); writes += 1; } }
    await new Promise((ok) => setTimeout(ok, 1200));
    return send(res, 504, { error: 'Walkthrough: forced timeout; it may have been saved', outcome: 'indeterminate' });
  }
  /* Part 4 (Finish Call, 2026-11-30): the contact call log's result write (contact.callLogResult -- the call-result field
     ONLY, as the server's operation allows), through the barrier fixture like every other write. The call note and the
     last-touch time already go through the fixture's own note.create / contact.lastCallAttempt rules below. */
  if (r.kind === 'write' && r.op === 'contact.callLogResult') {
    const ok = r.target === F.CONTACT && CALL_LOG_RESULTS.includes((r.args || {}).value);
    const out = await bf.write({ operation: r.op, targetId: r.target, requestId: post && post.requestId, contactId: F.CONTACT, args: r.args },
      () => { F.state.contactFields = F.state.contactFields.filter((f) => f.id !== CALL_RESULT_FIELD); F.state.contactFields.push({ id: CALL_RESULT_FIELD, value: r.args.value }); return { confirmed: true }; },
      { refuse: ok ? null : { status: 400, error: 'fixture: bad call log result' } });
    if (out.status === 200) { writes += 1; console.log(`[walk] contact.callLogResult saved in the fixture: ${r.args.value}`); }
    return send(res, out.status, out.body);
  }
  /* Part 3 walkthrough fix (2026-11-30): a write goes through the barrier fixture exactly as ghl-write does (the reservation
     is claimed and the result recorded), so a second Current Offer save is not left blocked behind the first. */
  if (r.kind === 'write') {
    const pre = F.precheckWrite(r);
    // The walkthrough fault switch also applies to the next Current Offer save, using the barrier fixture's own faults.
    let fault = {};
    if (r.op === 'opportunity.currentOffer' && mode !== 'ok') {
      const m = mode; mode = 'ok'; console.log(`[walk] opportunity.currentOffer answered as ${m}`);
      fault = m === 'refuse' ? { refuse: { status: 422, error: 'Walkthrough: forced refusal. Nothing was saved.' } }
        : m === 'uncertain-landed' ? { failAfterSend: true } : { sentNotApplied: true };
    }
    const out = await bf.write({ operation: r.op, targetId: r.target, requestId: post && post.requestId, contactId: F.CONTACT, args: r.args },
      () => { F.applyWrite(r); return { confirmed: true }; },
      { refuse: pre ? { status: pre.status, error: pre.body.error } : null, outcome: r.op === 'note.create' ? parseOutcomeNote(r.args.body) : null, ...fault });
    if (out.status === 200) { writes += 1; console.log(`[walk] ${r.op} saved in the fixture${r.op === 'opportunity.currentOffer' ? `: ${r.args.value}` : ''}`); }
    else console.log(`[walk] ${r.op} answered ${out.status}: ${JSON.stringify(out.body).slice(0, 160)}`);
    return send(res, out.status, out.body);
  }
  const a = F.answer(r);
  if (walkArv !== null && a.status === 200) {
    const patch = (list, key) => (list || []).map((f) => (f.id === F.IDS.oppArv ? { ...f, [key]: walkArv } : f));
    if (r.kind === 'opp-read') a.body.opportunity.customFields = patch(a.body.opportunity.customFields, 'fieldValue');
    if (r.kind === 'ghl-opportunities') a.body.opportunities = a.body.opportunities.map((o) => ({ ...o, customFields: patch(o.customFields, 'fieldValueNumber') }));
  }
  return send(res, a.status, a.body);
}

async function main() {
  const { createRequire } = require('node:module'); const { pathToFileURL } = require('node:url');
  const appRequire = createRequire(path.join(APP, 'package.json')); const imp = (n) => import(pathToFileURL(appRequire.resolve(n)).href);
  const { createServer } = await imp('vite'); const react = (await imp('@vitejs/plugin-react')).default; const tailwindcss = (await imp('@tailwindcss/vite')).default;
  const vite = await createServer({ root: APP, configFile: false, plugins: [react(), tailwindcss(), { name: 'walk-no-push', enforce: 'post', handleHotUpdate() { return []; } }], logLevel: 'warn', clearScreen: false, appType: 'mpa',
    /* Each walk server has its OWN Vite socket port (20000 + its port), so a second local walk server no longer collides
       with the first on Vite's default 24678 ("WebSocket closed without opened" in the page). Files are still watched (an
       edit is served on the next reload), but the no-push plugin sends nothing to an open page, as before. (Integration: this
       replaces Part 4's ws:false, which stopped the bind failure but left the page's "WebSocket closed" error.) */
    server: { middlewareMode: true, hmr: { port: 20000 + Number(PORT), overlay: false } },
    optimizeDeps: { entries: [WALK_HTML.slice(1)], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react-router-dom', 'lucide-react'] } });
  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
      if (u.pathname.startsWith('/.netlify/functions/')) return await fn(req, res);
      if (u.pathname === '/__walk/state') return send(res, 200, { mode, writes, walkArv, approvals, currentOffer: F.state.currentOffer,
        /* Part 4: what a Finish Call left behind -- the outcome notes (seller responses) and the call-result field. */
        outcomes: F.state.notes.map((n) => parseOutcomeNote(n.body)).filter(Boolean).map((o) => ({ kind: o.kind, opportunityId: o.opportunityId })),
        callNotes: F.state.notes.filter((n) => /^Call \(reported by Brad in IAOS\):/.test(n.body)).map((n) => n.body.split('\n')[0]),
        callResult: (F.state.contactFields.find((f) => f.id === CALL_RESULT_FIELD) || {}).value ?? null });
      if (u.pathname === '/__walk/fault' && req.method === 'POST') {
        const m = u.searchParams.get('mode');
        if (['ok', 'refuse', 'uncertain-landed', 'uncertain-lost'].includes(m)) mode = m;
        return send(res, 200, { mode, writes });
      }
      if (u.pathname === '/__walk/reset' && req.method === 'POST') { resetWalk(); return send(res, 200, { mode, writes }); }
      // An app route (no file extension, not a Vite path): the walk page; the router reads the address bar.
      const isAsset = /\.[a-z0-9]+$/i.test(u.pathname) || u.pathname.startsWith('/@') || u.pathname.startsWith('/node_modules/');
      if (!isAsset && req.method === 'GET') req.url = WALK_HTML;
      vite.middlewares(req, res, () => { res.statusCode = 404; res.end('not found'); });
    } catch (e) {
      console.error('[walk] error', e && e.stack || e);
      if (!res.headersSent) send(res, 500, { error: 'walk server error' });
    }
  });
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`[walk] ready: http://127.0.0.1:${PORT}/contacts/${F.CONTACT}/seller-call`);
  });
}
main().catch((e) => { console.error('[walk] failed to start', e && e.stack || e); process.exit(1); });
