/**
 * INV-131 offer-sales test server. Adapted from Scotty's scratch walkthrough server (2026-12-03). LOCAL and fictional:
 * serves this app on 127.0.0.1 and answers every function request from this process. One seller, two deals.
 *   node scripts/harness/offer-sales-walk/server.cjs <port>      (?evidence=off serves the page with saved sales switched off)
 */
'use strict';
const http = require('node:http'); const fs = require('node:fs'); const path = require('node:path');
const APP = path.resolve(__dirname, '../../..'); const PORT = Number(process.argv[2]);
if (!(PORT > 1024)) { console.error('port required'); process.exit(2); }
require(path.join(APP, 'scripts/harness/ts-loader.cjs'));
const F = require(path.join(APP, 'scripts/harness/seller-call-offer-ready-fixture.cjs'));
const { createBarrierFixture } = require(path.join(APP, 'scripts/harness/current-offer-barrier-fixture.cjs'));
const RC = require(path.join(APP, 'src/lib/seller-call-readiness-carriers.ts'));
const { parseOutcomeNote, latestOutcomeNoteForOpportunity } = require(path.join(APP, 'src/lib/seller-call-outcome.ts'));
const { CALL_LOG_RESULTS } = require(path.join(APP, 'src/lib/call-outcome-copy.ts'));
const CFG = require(path.join(APP, 'shared/ghl-config.ts')).getConfig('test');
const CSV = path.join(APP, 'scripts/fixtures/seller-workspace-comps-austin.csv');
const HTML = (evidence) => `<!doctype html><html lang="en"><head><meta charset="UTF-8" /><title>offer sales test</title>
<script>window.__iaosHarnessOverride = { writeSession: true, sellerConversationSave: true, repairApproval: true, arvEvidence: ${evidence} };</script></head>
<body><div id="root"></div><script type="module" src="/scripts/harness/app-routes/main.tsx"></script></body></html>`;
const WALK_HTML = '/scripts/harness/seller-workspace-walk/index.html';

const C = 'danaFixtureContact'; const A = 'danaFixture-FixtureLn-opp'; const B = 'danaFixture-CedarHollow-opp';
const NAMES = { [A]: '123 Fixture Ln', [B]: '41 Cedar Hollow Dr' };
const FACTS = [['contact.property_type', 'w-type', 'Single Family Residential'], ['contact.building_sqft', 'w-sqft', 1800], ['contact.bedrooms', 'w-beds', 3], ['contact.total_bathrooms', 'w-baths', 2], ['contact.effective_year_built', 'w-year', 1995]];
/* INV-150 / INV-131 selected property: each deal's OWN address in GHL. Both default to the seller's (123 Fixture Ln); a test may change one. */
const SELLER_ADDRESS = { address1: '123 Fixture Ln', city: 'Austin', state: 'TX', postalCode: '78701' };
const fresh = () => ({ address: { [A]: SELLER_ADDRESS, [B]: SELLER_ADDRESS }, arv: { [A]: null, [B]: null }, offer: { [A]: null, [B]: null }, evidence: {}, made: 0, writes: [],
  faults: { evidenceList: false, notes: false, slow: {}, oppSlow: {}, repairSlow: 0, repairFail: false },
  contactFields: [{ id: F.IDS.contactRepairs, value: F.REPAIRS }, ...FACTS.map(([, id, value]) => ({ id, value }))],
  notes: [A, B].map((opportunityId, i) => ({ id: `seed-tx-${i}`, dateAdded: '2026-12-01T15:00:00.000Z', body: RC.formatTransactionAssumptionsNote({ opportunityId, at: '2026-12-01T15:00:00.000Z', operator: null,
    transactionStructure: { kind: 'value', value: 'Assignment of contract' }, closingPossession: { kind: 'value', value: 'Close in 30 days; vacant at closing' }, titleComplications: { kind: 'none' } }) })) });
let S = fresh();
const save = () => {};
const newBarrier = () => createBarrierFixture({ contactOf: (o) => (o in S.arv ? C : null) });
let bf = newBarrier();

const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
const body = (req) => new Promise((ok) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => ok(b)); });
const fields = (id, key) => [{ id: F.IDS.assignmentMode, [key === 'list' ? 'fieldValueString' : 'fieldValue']: 'Standard Minimum' },
  ...(S.arv[id] === null ? [] : [{ id: F.IDS.oppArv, [key === 'list' ? 'fieldValueNumber' : 'fieldValue']: S.arv[id] }]),
  ...(S.offer[id] === null ? [] : [{ id: F.IDS.currentOffer, [key === 'list' ? 'fieldValueNumber' : 'fieldValue']: S.offer[id] }])];
const refusal = (status, error) => ({ status, error });

function precheck(r) {
  const a = r.args || {};
  if (r.op === 'opportunity.arv') return r.target in S.arv && typeof a.value === 'number' ? null : refusal(400, 'fixture: bad ARV');
  if (r.op === 'opportunity.currentOffer') { if (!(r.target in S.offer)) return refusal(400, 'fixture: unknown deal'); const o = latestOutcomeNoteForOpportunity(S.notes, r.target); return o && o.kind === 'accept' ? refusal(409, 'Current Offer is frozen') : null; }
  if (r.op === 'note.create') { if (r.target !== C) return refusal(400, 'fixture: unknown contact'); const o = parseOutcomeNote(a.body);
    return o && o.kind === 'accept' && o.snapshot.currentOffer !== S.offer[o.opportunityId] ? refusal(409, 'Accepted price must match the confirmed Current Offer') : null; }
  if (r.op === 'contact.lastCallAttempt') return r.target === C ? null : refusal(400, 'fixture: unknown contact');
  if (r.op === 'contact.callLogResult') return r.target === C && CALL_LOG_RESULTS.includes(a.value) ? null : refusal(400, 'fixture: bad result');
  if (r.op === 'contact.callback') return r.target === C && (a.value === null || Number.isFinite(Date.parse(a.value))) ? null : refusal(400, 'fixture: bad callback');
  if (r.op === 'contact.occupancy') return r.target === C ? null : refusal(400, 'fixture: unknown contact');
  return refusal(400, `fixture does not model ${r.op}`);
}
function apply(r) {
  const a = r.args || {}; let out = { confirmed: true };
  if (r.op === 'opportunity.arv') S.arv[r.target] = a.value;
  else if (r.op === 'opportunity.currentOffer') S.offer[r.target] = a.value;
  else if (r.op === 'note.create') { S.made += 1; const n = { id: `made-${S.made}`, body: a.body, dateAdded: new Date().toISOString() }; S.notes.push(n); out = { confirmed: true, note: { id: n.id } }; }
  else if (r.op === 'contact.callback') { const ids = [CFG.fields.callbackDatetime, CFG.fields.callbackDatetimePrecise]; S.contactFields = S.contactFields.filter((f) => !ids.includes(f.id)); if (a.value !== null) S.contactFields.push({ id: ids[0], value: a.value.slice(0, 10) }, { id: ids[1], value: a.value }); }
  else { const id = r.op === 'contact.occupancy' ? CFG.fields.occupancyStatus ?? CFG.fields.occupancy : r.op === 'contact.callLogResult' ? CFG.fields.callDisposition : F.IDS.lastCallAttempt; S.contactFields = S.contactFields.filter((f) => f.id !== id); S.contactFields.push({ id, value: a.value }); }
  return out;
}

async function fn(req, res, u) {
  const url = u.href; const raw = req.method === 'POST' ? await body(req) : ''; let post = null; try { post = raw ? JSON.parse(raw) : null; } catch { /* none */ }
  const name = u.pathname.replace('/.netlify/functions/', '');
  if (name === 'arv-evidence-standin') {
    if (req.method === 'GET') {
      const opp = u.searchParams.get('opportunityId'); const v = u.searchParams.get('version');
      const wait = (S.faults.slow || {})[opp]; if (wait) await new Promise((ok) => setTimeout(ok, wait));
      if (S.faults.evidenceList) return send(res, 503, { error: 'stand-in unavailable (walkthrough)' });
      const mine = S.evidence[opp] || {};
      return v ? (mine[v] ? send(res, 200, { record: mine[v] }) : send(res, 404, { error: 'not found' })) : send(res, 200, { records: Object.values(mine) });
    }
    const rec = post && post.record; if (!rec || !(rec.opportunityId in S.arv)) return send(res, 400, { error: 'bad record' });
    const mine = (S.evidence[rec.opportunityId] ||= {}); const cur = mine[rec.version];
    if (cur) return send(res, cur.fingerprint === rec.fingerprint ? 200 : 409, {});
    mine[rec.version] = rec; S.writes.push({ op: 'evidence.put', target: rec.opportunityId }); save(); return send(res, 201, {});
  }
  const r = F.classify(url, req.method, post);
  if (r.kind === 'app-read-session') return send(res, 200, { signedIn: true, expiresAt: new Date(Date.now() + 8 * 3600_000).toISOString() });
  if (r.kind === 'app-write-token') return send(res, 200, { token: 'offline-walk', expiresAt: '2099-01-01T00:00:00.000Z' });
  if (r.kind === 'call-log-barrier') { const x = await bf.handleCallLog(req.method, url, post); return send(res, x.status, x.body); }
  if (r.kind === 'current-offer-barrier') { const x = await bf.handle(req.method, url, post); return send(res, x.status, x.body); }
  if (r.kind === 'repair-approval-status') {
    if (S.faults.repairSlow) await new Promise((ok) => setTimeout(ok, S.faults.repairSlow));
    if (S.faults.repairFail) return send(res, 503, { error: 'repair approval unavailable (walkthrough)' });
  }
  if (r.kind === 'repair-approval-status') return send(res, 200, { kind: 'checked', text: 'Recorded repair approval, checked (walkthrough fixture)', checkedAt: '2026-12-01T15:00:01.000Z', total: F.REPAIRS });
  if (F.isDealFieldDefinitions(r)) return send(res, 200, { customFields: F.DEAL_ADDRESS_FIELDS });
  if (r.kind === 'proxy-other' && /\/customFields$/.test(r.path)) return send(res, 200, { customFields: FACTS.map(([fieldKey, id]) => ({ id, fieldKey, name: fieldKey.replace('contact.', ''), dataType: 'TEXT' })) });
  if (r.kind === 'write') {
    const pre = precheck(r); const done = () => { const out = apply(r); S.writes.push({ op: r.op, target: r.target }); save(); return out; };
    if (r.op === 'opportunity.arv') return pre ? send(res, pre.status, { error: pre.error, outcome: 'not_sent' }) : send(res, 200, done());
    const out = await bf.write({ operation: r.op, targetId: r.target, requestId: post && post.requestId, contactId: C, args: r.args }, done,
      { refuse: pre, outcome: r.op === 'note.create' ? parseOutcomeNote(r.args.body) : null });
    return send(res, out.status, out.body);
  }
  if (req.method !== 'GET') { S.writes.push({ op: `refused:${name}` }); save(); return send(res, 405, { error: 'walkthrough: not modelled, nothing saved', outcome: 'not_sent' }); }
  const person = { id: C, firstName: 'Dana', lastName: 'Fixture', phone: '+15555550177' };
  switch (r.kind) {
    case 'notes': return S.faults.notes ? send(res, 503, { error: 'notes unavailable (walkthrough)' }) : send(res, 200, { notes: r.contact === C ? S.notes : [] });
    case 'detail': return send(res, 200, { contact: { ...person, address1: '123 Fixture Ln', city: 'Austin', state: 'TX', postalCode: '78701', customFields: S.contactFields } });
    case 'row': return send(res, 200, { ...person, tags: [] });
    case 'opp-read': if (S.faults.oppSlow[r.target]) await new Promise((ok) => setTimeout(ok, S.faults.oppSlow[r.target]));
      return r.target in S.arv ? send(res, 200, { opportunity: { id: r.target, contactId: C, customFields: [...fields(r.target, 'one'), ...F.dealAddressFields(S.address[r.target])] } }) : send(res, 404, { error: 'unknown deal' });
    case 'ghl-opportunities': return send(res, 200, { pipelineId: 'fixture-pipeline', stages: [], opportunities: [A, B].map((id) => ({ id, contactId: C, contactName: 'Dana Fixture', opportunityName: NAMES[id], phone: '', email: '', stageId: 'fixture-stage', customFields: fields(id, 'list') })) });
    case 'ghl-underwriting-policy': return send(res, 200, { values: F.POLICY_VALUES });
    default: { const a = F.answer(r); return send(res, a.status, a.body); }
  }
}

async function main() {
  const { createRequire } = require('node:module'); const { pathToFileURL } = require('node:url');
  const rq = createRequire(path.join(APP, 'package.json')); const imp = (n) => import(pathToFileURL(rq.resolve(n)).href);
  const { createServer } = await imp('vite'); const react = (await imp('@vitejs/plugin-react')).default; const tailwindcss = (await imp('@tailwindcss/vite')).default;
  const vite = await createServer({ root: APP, configFile: false, cacheDir: path.join(require('node:os').tmpdir(), `iaos-offer-sales-vite-${PORT}`), plugins: [react(), tailwindcss(), { name: 'no-push', enforce: 'post', handleHotUpdate() { return []; } }], logLevel: 'warn', clearScreen: false, appType: 'custom',
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { entries: [WALK_HTML.slice(1)], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react-router-dom', 'lucide-react'] } });
  http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
      if (u.pathname.startsWith('/.netlify/functions/')) return await fn(req, res, u);
      if (u.pathname === '/comps.csv') { res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="dana-fixture-ln-comps.csv"' }); return res.end(fs.readFileSync(CSV)); }
      if (u.pathname === '/__walk/state') return send(res, 200, { arv: S.arv, offer: S.offer, writes: S.writes, notes: S.notes.length, faults: S.faults, evidence: Object.fromEntries(Object.entries(S.evidence).map(([k, v]) => [k, Object.keys(v)])) });
      if (u.pathname === '/__walk/raw') { if (req.method === 'POST') { S = JSON.parse(await body(req)); bf = newBarrier(); } return send(res, 200, S); }
      if (u.pathname === '/__walk/reset' && req.method === 'POST') { S = fresh(); bf = newBarrier(); save(); return send(res, 200, { ok: true }); }
      if (u.pathname === '/') { res.writeHead(302, { Location: `/contacts/${C}/seller-call?deal=${A}` }); return res.end(); }
      const asset = /\.[a-z0-9]+$/i.test(u.pathname) || u.pathname.startsWith('/@') || u.pathname.startsWith('/node_modules/');
      if (!asset && req.method === 'GET') { const html = await vite.transformIndexHtml(WALK_HTML, HTML(u.searchParams.get('evidence') !== 'off')); res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(html); }
      vite.middlewares(req, res, () => { res.statusCode = 404; res.end('not found'); });
    } catch (e) { console.error(e && e.stack || e); if (!res.headersSent) send(res, 500, { error: 'walk server error' }); }
  }).listen(PORT, '127.0.0.1', () => console.log(`ready http://127.0.0.1:${PORT}/`));
}
main().catch((e) => { console.error(e); process.exit(1); });
