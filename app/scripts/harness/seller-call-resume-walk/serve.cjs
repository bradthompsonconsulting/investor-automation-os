/**
 * B15-30 / INV-140 -- a LOCAL walkthrough server for finish-and-resume (fictional seller Alex Morgan, two deals).
 * Never deployed. Serves the REAL app (Vite, this worktree's source) on 127.0.0.1 only; every /.netlify/functions
 * request is answered by scripts/harness/seller-call-resume-fixture.cjs in this process's memory. No GHL, no Netlify,
 * no credential. Save at Summary is enabled HERE ONLY (index.html), as the Test projection would enable it.
 *
 * Walkthrough controls (on the page):
 *   - the NEXT note save: succeed / be refused / be uncertain (it landed) / be uncertain (it was lost), then ok again;
 *   - the clock: "now" or "Fri Dec 4, 9:55 AM CT" (the page's Date is shifted, so the Dashboard shows the callback due);
 *   - reset the fixture.
 *
 * Usage (from app/ of the worktree):  node scripts/harness/seller-call-resume-walk/serve.cjs [port]
 *   then open http://127.0.0.1:<port>/contacts/alexMorganContact/seller-call   (or /  for the Dashboard)
 */
'use strict';
const http = require('node:http');
const path = require('node:path');
const APP = path.resolve(__dirname, '..', '..', '..');
require(path.join(APP, 'scripts/harness/ts-loader.cjs'));
const F = require(path.join(APP, 'scripts/harness/seller-call-resume-fixture.cjs'));
const { createBarrierFixture } = require(path.join(APP, 'scripts/harness/current-offer-barrier-fixture.cjs'));
const { parseOutcomeNote } = require(path.join(APP, 'src/lib/seller-call-outcome.ts'));
const { parseSellerConversationNote } = require(path.join(APP, 'src/lib/seller-conversation-note.ts'));
const { parseCallbackCancelNote } = require(path.join(APP, 'src/lib/callback-cancel-note.ts'));
const { CALL_LOG_RESULTS } = require(path.join(APP, 'src/lib/call-outcome-copy.ts'));
const CALL_RESULT_FIELD = require(path.join(APP, 'shared/ghl-config.ts')).getConfig('test').fields.callDisposition;

const PORT = Number(process.argv[2] || 5188);
const WALK_HTML = '/scripts/harness/seller-call-resume-walk/index.html';
let mode = 'ok';
let faultOp = 'note.create';
let writes = 0;
let bf;

function resetWalk() {
  F.reset();
  bf = createBarrierFixture({ contactOf: (o) => (o === F.OPP || o === F.OPP_B ? F.CONTACT : null) });
  mode = 'ok';
  faultOp = 'note.create';
  writes = 0;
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
  // Far future: the page's walkthrough clock may be shifted days ahead.
  if (r.kind === 'app-read-session') return send(res, 200, { signedIn: true, expiresAt: '2099-01-01T00:00:00.000Z' });
  if (r.kind === 'app-write-token') return send(res, 200, { token: 'offline-walk', expiresAt: '2099-01-01T00:00:00.000Z' });
  if (r.kind === 'call-log-barrier') { const x = await bf.handleCallLog(req.method, url, post); return send(res, x.status, x.body); }
  if (r.kind === 'current-offer-barrier') { const x = await bf.handle(req.method, url, post); return send(res, x.status, x.body); }
  if (r.kind === 'repair-approval-status') return send(res, 200, { kind: 'clear' });
  if (r.kind === 'proxy-other' && /\/customFields$/.test(r.path)) return send(res, 200, { customFields: [] });
  if (r.kind === 'repair-approval-save') return send(res, 200, { outcome: 'not_sent', code: 'walkthrough', text: 'Walkthrough: repair approval is not modelled on this fixture. Nothing was saved.' });
  /* B15-30 / INV-140: a Follow-Up's notes (the callback note and the outcome note) are written under the deal's durable
     reservation, so a forced fault goes THROUGH the barrier fixture, as on the server: an uncertain answer keeps the
     reserved step unresolved (Check again), never a silent clear. Other notes keep the simple fault below. */
  if (r.kind === 'write' && r.op === 'note.create' && mode !== 'ok' && faultOp === 'note.create' && post && post.requestId
    && (parseOutcomeNote((r.args || {}).body) || /^Callback scheduled for /.test((r.args || {}).body || ''))) {
    const m = mode; mode = 'ok';
    console.log(`[resume-walk] reserved note.create answered as ${m} (through the barrier)`);
    const pre = F.precheckWrite(r);
    const fault = m === 'refuse' ? { refuse: { status: 422, error: 'Walkthrough: forced refusal. Nothing was saved.' } }
      : m === 'uncertain-landed' ? { failAfterSend: true } : { sentNotApplied: true };
    const out = await bf.write({ operation: r.op, targetId: r.target, requestId: post.requestId, contactId: F.CONTACT, args: r.args },
      () => { F.applyWrite(r); return { confirmed: true }; },
      { refuse: pre ? { status: pre.status, error: pre.body.error } : null, outcome: parseOutcomeNote(r.args.body), ...fault });
    if (out.status === 200) writes += 1;
    return send(res, out.status, out.body);
  }
  if (r.kind === 'write' && r.op === 'note.create' && mode !== 'ok' && faultOp === 'note.create') {
    const m = mode; mode = 'ok';
    console.log(`[resume-walk] note.create answered as ${m}`);
    if (m === 'refuse') return send(res, 422, { error: 'Walkthrough: forced refusal. Nothing was saved.', outcome: 'not_sent' });
    if (m === 'uncertain-landed') { const pre = F.precheckWrite(r); if (!pre) { F.applyWrite(r); writes += 1; } }
    await new Promise((ok) => setTimeout(ok, 1200));
    return send(res, 504, { error: 'Walkthrough: forced timeout; it may have been saved', outcome: 'indeterminate' });
  }
  /* B15-30 / INV-140 (Bones REVISE on 68ec21e): the fault switch may target the contact's callback field write instead
     (POST /__walk/fault?mode=...&op=contact.explicitCallback), for a cancellation whose field update is uncertain. */
  if (r.kind === 'write' && r.op === 'contact.explicitCallback' && faultOp === 'contact.explicitCallback' && mode !== 'ok') {
    const m = mode; mode = 'ok'; faultOp = 'note.create';
    console.log(`[resume-walk] contact.explicitCallback answered as ${m}`);
    if (m === 'refuse') return send(res, 422, { error: 'Walkthrough: forced refusal. Nothing was saved.', outcome: 'not_sent' });
    if (m === 'uncertain-landed') { const pre = F.precheckWrite(r); if (!pre) { F.applyWrite(r); writes += 1; } }
    await new Promise((ok) => setTimeout(ok, 800));
    return send(res, 504, { error: 'Walkthrough: forced timeout; it may have been saved', outcome: 'indeterminate' });
  }
  if (r.kind === 'write' && r.op === 'contact.callLogResult') {
    const ok = r.target === F.CONTACT && CALL_LOG_RESULTS.includes((r.args || {}).value);
    const out = await bf.write({ operation: r.op, targetId: r.target, requestId: post && post.requestId, contactId: F.CONTACT, args: r.args },
      () => { F.state.contactFields = F.state.contactFields.filter((f) => f.id !== CALL_RESULT_FIELD); F.state.contactFields.push({ id: CALL_RESULT_FIELD, value: r.args.value }); F.state.writeLog.push({ op: r.op, target: r.target }); return { confirmed: true }; },
      { refuse: ok ? null : { status: 400, error: 'fixture: bad call log result' } });
    if (out.status === 200) writes += 1;
    return send(res, out.status, out.body);
  }
  if (r.kind === 'write') {
    const pre = F.precheckWrite(r);
    const out = await bf.write({ operation: r.op, targetId: r.target, requestId: post && post.requestId, contactId: F.CONTACT, args: r.args },
      () => { F.applyWrite(r); return { confirmed: true }; },
      { refuse: pre ? { status: pre.status, error: pre.body.error } : null, outcome: r.op === 'note.create' ? parseOutcomeNote(r.args.body) : null });
    if (out.status === 200) { writes += 1; console.log(`[resume-walk] ${r.op} saved in the fixture`); }
    else console.log(`[resume-walk] ${r.op} answered ${out.status}: ${JSON.stringify(out.body).slice(0, 160)}`);
    return send(res, out.status, out.body);
  }
  const a = F.answer(r);
  return send(res, a.status, a.body);
}

function walkState() {
  const s = F.state;
  return {
    mode, writes,
    writeLog: s.writeLog,
    currentOffer: s.currentOffer,
    callback: (s.contactFields.find((f) => f.id === F.IDS.callbackPrecise) || {}).value ?? null,
    outcomes: s.notes.map((n) => parseOutcomeNote(n.body)).filter(Boolean).map((o) => ({ kind: o.kind, opportunityId: o.opportunityId, followUpAt: o.followUpAt })),
    cancellations: s.notes.map((n) => parseCallbackCancelNote(n.body)).filter(Boolean).map((c) => ({ opportunityId: c.opportunityId, cancelledCallback: c.cancelledCallback })),
    conversations: s.notes.map((n) => parseSellerConversationNote(n.body)).filter(Boolean).map((c) => ({ opportunityId: c.opportunityId, callId: c.callId, at: c.at,
      summary: (c.questions.find((q) => q.id === 'summary') || { answers: {} }).answers.next ?? '' })),
  };
}

async function main() {
  const { createRequire } = require('node:module'); const { pathToFileURL } = require('node:url');
  const appRequire = createRequire(path.join(APP, 'package.json')); const imp = (n) => import(pathToFileURL(appRequire.resolve(n)).href);
  const { createServer } = await imp('vite'); const react = (await imp('@vitejs/plugin-react')).default; const tailwindcss = (await imp('@tailwindcss/vite')).default;
  const vite = await createServer({ root: APP, configFile: false, plugins: [react(), tailwindcss(), { name: 'walk-no-push', enforce: 'post', handleHotUpdate() { return []; } }], logLevel: 'warn', clearScreen: false, appType: 'mpa',
    server: { middlewareMode: true, hmr: { port: 20000 + Number(PORT), overlay: false } },
    optimizeDeps: { entries: [WALK_HTML.slice(1)], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react-router-dom', 'lucide-react'] } });
  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
      if (u.pathname.startsWith('/.netlify/functions/')) return await fn(req, res);
      if (u.pathname === '/__walk/state') return send(res, 200, walkState());
      if (u.pathname === '/__walk/fault' && req.method === 'POST') {
        const m = u.searchParams.get('mode');
        if (['ok', 'refuse', 'uncertain-landed', 'uncertain-lost'].includes(m)) mode = m;
        faultOp = u.searchParams.get('op') === 'contact.explicitCallback' ? 'contact.explicitCallback' : 'note.create';
        return send(res, 200, { mode, writes });
      }
      if (u.pathname === '/__walk/reset' && req.method === 'POST') { resetWalk(); return send(res, 200, { mode, writes }); }
      const isAsset = /\.[a-z0-9]+$/i.test(u.pathname) || u.pathname.startsWith('/@') || u.pathname.startsWith('/node_modules/');
      if (!isAsset && req.method === 'GET') req.url = WALK_HTML;
      vite.middlewares(req, res, () => { res.statusCode = 404; res.end('not found'); });
    } catch (e) {
      console.error('[resume-walk] error', e && e.stack || e);
      if (!res.headersSent) send(res, 500, { error: 'walk server error' });
    }
  });
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`[resume-walk] ready: http://127.0.0.1:${PORT}/contacts/${F.CONTACT}/seller-call`);
  });
}
main().catch((e) => { console.error('[resume-walk] failed to start', e && e.stack || e); process.exit(1); });
