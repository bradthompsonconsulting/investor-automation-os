/**
 * B15-26 B1 repair-save completion -- the ENABLED browser path, on the real
 * page, offline (closes the e0af556 "no enabled-browser coverage" gap).
 *
 * Vite serves scripts/harness/repair-approval, which renders the REAL
 * UnderwritingWorkspace in headless Chromium. The repair-approval switch is
 * enabled ONLY inside this test's Vite server (a resolveId alias to
 * harness/repair-approval/enabled-config.ts). The committed
 * shared/repair-approval-config.ts (switched on for Test by the enabling
 * commit) is checked in H1; the legacy viewer is served the switch-OFF
 * capability, i.e. what a rollback (revert of that commit) serves.
 *
 * Every /.netlify/functions request is answered here. repair-approval-save and
 * repair-approval-status are the REAL handlers (module ea525f6 unchanged),
 * run in this process against loopback fake GHL and Blob services; the page's
 * own reads (contact, pipeline, policy) come from the same fake GHL state. Any
 * other network request is aborted and counted. No credential, no provider.
 *
 * Harness translations (stated, not hidden): the route adapter plays the
 * Netlify edge -- it maps the page's own http://127.0.0.1 Origin to the
 * configured https test origin (requireAppWriteOrigin accepts https only) and
 * attaches the read-session cookie for a viewer who has one (a __Host- cookie
 * cannot be set on http). Netlify duration limits are not modelled.
 */
'use strict';
require('./lib/one-login-legacy-pin.cjs');   // H5a: this suite drives the real handlers with legacy sessions -- one IAOS sign-in OFF in-process (and in its child processes)
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');

const APP = path.resolve(__dirname, '..');
const HARNESS = path.join(APP, 'scripts', 'harness', 'repair-approval');
const ENABLED_CONFIG = path.join(HARNESS, 'enabled-config.ts');
/** Literal check() call-site count in this file, never back-filled from a run. */
const FLOOR = 99;
let checks = 0; let failures = 0;
function check(name, ok, detail) {
  checks += 1; if (!ok) failures += 1;
  console[ok ? 'log' : 'error'](`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`);
}

// ------------------------------------------------------- server-side loader ---
const appRequire = Module.createRequire(path.join(APP, 'package.json'));
const realBlobs = appRequire('@netlify/blobs');
const memStore = new Map();
const memBlobStore = {
  async get(key) { return memStore.has(key) ? memStore.get(key) : null; },
  async delete(key) { memStore.delete(key); },
  async setJSON(key, value, options) { if (options && options.onlyIfNew && memStore.has(key)) return { modified: false }; memStore.set(key, value); return { modified: true }; },
};
const EDGE_ORIGIN = 'https://edge-blobs.example.invalid'; const EDGE_SITE = 'site-edge-synthetic';
// API mode -> the REAL SDK; the save's recorded claim (getStore({ name, fetch })) -> the REAL SDK in edge mode against
// the loopback edge fake; anything else -> the in-memory stand-in.
const blobsShim = { ...realBlobs, connectLambda: () => {}, getStore: (opts) => (opts && typeof opts === 'object' && opts.siteID && opts.token ? realBlobs.getStore(opts)
  : opts && typeof opts === 'object' && typeof opts.fetch === 'function' ? realBlobs.getStore({ name: opts.name, fetch: opts.fetch, edgeURL: EDGE_ORIGIN, siteID: EDGE_SITE, token: 'edge-synthetic-token' })
    : memBlobStore) };
const realCfg = (() => { const m = { exports: {} }; const src = ts.transpileModule(fs.readFileSync(path.join(APP, 'shared', 'repair-approval-config.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText; new Function('module', 'exports', 'require', src)(m, m.exports, (id) => (id === './ghl-config' ? require('./ghl-config-loader.cjs') : require(id))); return m.exports; })();
const APPROVAL_FIELD = 'fldApprovalSynthetic01';
const cfgShim = {
  REPAIR_APPROVAL_CONFIG: Object.freeze({ ...realCfg.REPAIR_APPROVAL_CONFIG, enabled: true, approvalFieldId: Object.freeze({ test: APPROVAL_FIELD, production: realCfg.REPAIR_APPROVAL_FIELD_NOT_PROVISIONED }), verifyPassDelayMs: 40 }),
  REPAIR_APPROVAL_FIELD_NOT_PROVISIONED: realCfg.REPAIR_APPROVAL_FIELD_NOT_PROVISIONED,
  REPAIR_APPROVAL_DISABLED: realCfg.REPAIR_APPROVAL_DISABLED,
  // Bones R3 ACCEPT: the ownership window, the REAL function on whichever config this test has selected.
  REPAIR_OWNER_WINDOW_FLOOR_MS: realCfg.REPAIR_OWNER_WINDOW_FLOOR_MS,
  repairOwnerWindowMs: (config) => realCfg.repairOwnerWindowMs(config === undefined ? cfgShim.REPAIR_APPROVAL_CONFIG : config),
  // The REAL predicate, evaluated on this test's enabled config unless another is given.
  repairApprovalActiveFor: (env, config) => (typeof realCfg.repairApprovalActiveFor === 'function' ? realCfg.repairApprovalActiveFor(env, config === undefined ? cfgShim.REPAIR_APPROVAL_CONFIG : config) : false),
};
// The switch OFF with both pins unprovisioned: main ecbfbc7's committed config, and the state a rollback restores.
const OFF_CFG = Object.freeze({ ...realCfg.REPAIR_APPROVAL_CONFIG, enabled: false, approvalFieldId: Object.freeze({ test: realCfg.REPAIR_APPROVAL_FIELD_NOT_PROVISIONED, production: realCfg.REPAIR_APPROVAL_FIELD_NOT_PROVISIONED }) });
const originalResolve = Module._resolveFilename; const originalLoad = Module._load;
Module._resolveFilename = function (name, parent, ...rest) {
  if (name.startsWith('.') && parent && parent.filename) { const c = path.resolve(path.dirname(parent.filename), name + '.ts'); if (fs.existsSync(c)) return c; }
  return originalResolve.call(this, name, parent, ...rest);
};
Module._extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, resolveJsonModule: true } }).outputText, filename);
Module._load = function (name, parent, ...rest) {
  if (name === '@netlify/blobs') return blobsShim;
  if (/repair-approval-config$/.test(name)) return cfgShim;
  return originalLoad.call(this, name, parent, ...rest);
};

const ORIGIN = 'https://iaos-app-test.example';
Object.assign(process.env, {
  NODE_ENV: 'test', IAOS_ENV: 'test',
  IAOS_APP_WRITE_GOOGLE_CLIENT_ID: 'offline-client', IAOS_APP_WRITE_BRAD_EMAILS: 'operator@example.invalid',
  IAOS_APP_WRITE_SESSION_SECRET: 'offline-write-secret-not-real-0123456789', IAOS_APP_WRITE_ALLOWED_ORIGIN: ORIGIN,
  IAOS_APP_READ_GOOGLE_CLIENT_ID: 'offline-read-client', IAOS_APP_READ_BRAD_EMAILS: 'operator@example.invalid',
  IAOS_APP_READ_SESSION_SECRET: 'offline-read-secret-not-real-9876543210', IAOS_APP_READ_ALLOWED_ORIGIN: ORIGIN,
  GHL_PRIVATE_API_KEY: 'ghl-synthetic-offline-key', IAOS_REPAIR_AUTHORITY_SITE_ID: 'site-synthetic-repair-approval', IAOS_REPAIR_AUTHORITY_TOKEN: 'netlify-synthetic-offline-token',
});
const OPERATOR = 'operator@example.invalid';

// -------------------------------------------------------------------- fakes ---
function listen(handler) {
  const server = http.createServer((req, res) => { const c = []; req.on('data', (x) => c.push(x)); req.on('end', () => handler(req, res, Buffer.concat(c).toString('utf8'))); });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((q) => server.close(q)) })));
}
const SIGNED_HOST = 'fake-netliblob.s3.us-east-2.amazonaws.com';
function blobFake() {
  const store = new Map(); const signed = new Map(); const log = []; let etagN = 0;
  const edge = new Map();
  const api = { store, log, edge };
  api.ready = listen((req, res, body) => {
    const url = new URL(req.url, 'http://x'); const m = req.method;
    if (url.pathname.startsWith(`/${EDGE_SITE}/`)) {
      // Edge-mode receipts (the save's recorded claim): conditional create only; not part of the authority's request log.
      const key = url.pathname;
      if (m === 'PUT') { if (req.headers['if-none-match'] === '*' && edge.has(key)) { res.writeHead(412); return res.end(); } edge.set(key, body); res.writeHead(200, { etag: `"x${++etagN}"` }); return res.end(); }
      res.writeHead(405); return res.end();
    }
    if (url.pathname.startsWith('/api/v1/blobs/')) {
      log.push({ stage: 'sign', method: m });
      const key = decodeURIComponent(url.pathname.slice('/api/v1/blobs/'.length)).split('/').slice(2).join('/');
      const id = crypto.randomUUID(); signed.set(id, { key, method: m });
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ url: `https://${SIGNED_HOST}/signed/${id}` }));
    }
    const sg = signed.get(url.pathname.replace('/signed/', '')); log.push({ stage: 'blob', method: m });
    if (!sg || sg.method !== m) { res.writeHead(403); return res.end(); }
    const cur = store.get(sg.key);
    if (m === 'GET') { if (!cur) { res.writeHead(404); return res.end(); } res.writeHead(200, { etag: cur.etag }); return res.end(cur.text); }
    const inm = req.headers['if-none-match']; const im = req.headers['if-match'];
    if ((inm === '*' && cur) || (im && (!cur || cur.etag !== im)) || (!inm && !im)) { res.writeHead(412); return res.end(); }
    const etag = `"e${++etagN}"`; store.set(sg.key, { text: body, etag }); res.writeHead(200, { etag }); return res.end();
  });
  return api;
}
/** GHL fake. A rule may `hold` (await a promise before answering), answer a `status`, or `hide` a note once. */
function ghlFake() {
  const contacts = new Map(); const opps = new Map(); const notes = new Map(); const log = []; let rules = []; const nth = {}; let noteN = 0;
  const api = { contacts, opps, notes, log, script(r) { rules.push(...r); }, reset() { rules = []; for (const k of Object.keys(nth)) delete nth[k]; } };
  api.ready = listen(async (req, res, raw) => {
    const url = new URL(req.url, 'http://x'); const m = req.method; const p = url.pathname.split('/').filter(Boolean);
    const kind = p[0] === 'contacts' && p.length === 2 && m === 'GET' ? 'contactGet'
      : p[0] === 'contacts' && p[2] === 'notes' && p.length === 3 && m === 'POST' ? 'notePost'
      : p[0] === 'contacts' && p[2] === 'notes' && p.length === 4 && m === 'GET' ? 'noteGet'
      : p[0] === 'opportunities' && m === 'GET' ? 'oppGet' : p[0] === 'opportunities' && m === 'PUT' ? 'oppPut' : 'other';
    nth[kind] = (nth[kind] || 0) + 1;
    const rule = rules.find((x) => x.kind === kind && (x.n === undefined || x.n === nth[kind])); if (rule) rules = rules.filter((x) => x !== rule);
    log.push({ kind, method: m, path: url.pathname, body: raw });
    if (rule && rule.hold) await rule.hold;
    const send = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    let body = null; try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
    if (kind === 'contactGet') { const c = contacts.get(p[1]); return c ? send(200, { contact: c }) : send(404, {}); }
    if (kind === 'oppGet') { const o = opps.get(p[1]); return o ? send(200, { opportunity: JSON.parse(JSON.stringify(o)) }) : send(404, {}); }
    if (kind === 'oppPut') {
      const o = opps.get(p[1]);
      if (o && body && Array.isArray(body.customFields) && !(rule && rule.noApply)) for (const f of body.customFields) o.customFields = o.customFields.filter((e) => e.id !== f.id).concat([{ id: f.id, fieldValue: f.field_value }]);
      return send(rule && rule.status ? rule.status : 200, { opportunity: o });
    }
    if (kind === 'notePost') {
      const note = { id: `note${++noteN}x`, body: body && body.body };
      if (!notes.has(p[1])) notes.set(p[1], []); notes.get(p[1]).push(note);
      return send(rule && rule.status ? rule.status : 201, { note: { ...note, contactId: p[1] } });
    }
    if (kind === 'noteGet') {
      if (rule && rule.hide) return send(404, {});
      for (const [cid, list] of notes) { const x = list.find((e) => e.id === p[3]); if (x) return send(200, { note: { id: x.id, body: x.body, contactId: cid } }); }
      return send(404, {});
    }
    return send(404, {});
  });
  return api;
}
function gate() { let open; const promise = new Promise((r) => { open = r; }); return { promise, open }; }

async function main() {
  const blobs = blobFake(); const ghl = ghlFake();
  const [B, G] = [await blobs.ready, await ghl.ready];
  const realFetch = globalThis.fetch; const offlineBlocked = [];
  const MAP = { 'https://services.leadconnectorhq.com': G.origin, 'https://api.netlify.com': B.origin, [`https://${SIGNED_HOST}`]: B.origin, [EDGE_ORIGIN]: B.origin };
  globalThis.fetch = (url, init) => { const u = new URL(String(url)); const o = MAP[u.origin]; if (!o) { offlineBlocked.push(u.origin); return Promise.reject(new Error('offline guard: blocked ' + u.origin)); } return realFetch(o + u.pathname + u.search, init); };

  const saveHandler = require('../netlify/functions/repair-approval-save.ts').handler;
  const statusHandler = require('../netlify/functions/repair-approval-status.ts').handler;
  const recheckHandler = require('../netlify/functions/repair-approval-recheck.ts').handler;   // Bones R3 ACCEPT: Check again
  const { issueAppSession } = require('../netlify/functions/lib/app-write-auth.ts');
  const { issueReadSession, appReadConfig } = require('../netlify/functions/lib/app-read-auth.ts');
  const { getConfig, projectRuntimeConfig } = require('../shared/ghl-config.ts');
  // The browser's capability comes from the REAL iaos-runtime-config handler (module scope: IAOS_ENV test, this test's enabled config).
  const runtimeMod = require('../netlify/functions/iaos-runtime-config.ts');
  const runtimeCalls = [];
  const BA = require('../netlify/functions/lib/blob-authority.ts');
  const { PROVISIONAL_HEADLINE } = require('../src/lib/provisional-repairs.ts');
  const OM = require('../src/lib/repair-estimation/operator-model.ts');
  const config = getConfig('test'); const LOC = config.locationId; const F_EST = config.opportunityFacts.repairs;
  const ROWS = OM.OPERATOR_ROWS.length;
  const NEEDS_REVIEW = BA.READER_TEXT.needsReview; const NOT_VERIFIED = BA.READER_TEXT.notVerified;
  /* Bones R3 ACCEPT wording: the save still owns the operation (ADMITTED / NOTED within the window) -> Saving; handed off
     -> Verification pending (with Check again). Needs review only after an expired ADMITTED or an established HELD. */
  const SAVING = BA.READER_TEXT.saving; const PENDING = BA.READER_TEXT.pendingVerification;
  /* The handlers run in THIS process and read Date.now per request: shifting it puts a request after every ownership
     window (admittedAt + 110 s) without touching any record. */
  const realDateNow = Date.now;
  const afterWindow = async (fn) => { Date.now = () => realDateNow() + BA.OWNER_WINDOW_FLOOR_MS + 1_000; try { return await fn(); } finally { Date.now = realDateNow; } };

  let n = 0;
  const fixture = () => {
    n += 1; const opp = `oppBrowser${String(n).padStart(3, '0')}`; const contact = `contactBrowser${String(n).padStart(3, '0')}`;
    ghl.contacts.set(contact, { id: contact, locationId: LOC, firstName: 'Fixture', lastName: `Browser${n}`, customFields: [] });
    ghl.opps.set(opp, { id: opp, locationId: LOC, contactId: contact, pipelineId: config.pipelines.sellerLeads, customFields: [] });
    return { opp, contact, scope: `repair-approval:test:${LOC}:${opp}` };
  };
  const stored = (fx) => { const s = blobs.store.get(BA.authorityKey(fx.scope)); return s ? JSON.parse(s.text) : null; };
  const oppValue = (fx, id) => { const f = ghl.opps.get(fx.opp).customFields.find((x) => x.id === id); return f ? f.fieldValue : undefined; };
  const notesOf = (fx) => (ghl.notes.get(fx.contact) || []).length;

  // ----------------------------------------------------- route adapter state ---
  const calls = [];           // { fn, method, status, outcome?, kind? }
  const foreign = [];
  const unmodeled = [];
  let statusHolds = [];       // gates applied to the NEXT status responses, in order (handler runs first; the reply waits)
  let statusUnconfigured = false;
  let saveReplyHolds = [];    // gates applied to the NEXT save responses, in order (handler runs first; the reply waits)
  let statusOverride = null;  // harness-fabricated body for the NEXT status response (only RC5: a reason code the reader never returns today)
  const readCookie = () => `__Host-iaos_read=${issueReadSession(OPERATOR, appReadConfig()).token}`;
  const pipelineFor = () => ({
    pipelineId: config.pipelines.sellerLeads, stages: [],
    opportunities: [...ghl.opps.values()].map((o) => ({ id: o.id, contactId: o.contactId, contactName: 'Fixture', opportunityName: `${o.id} deal`, phone: '', email: '', stageId: 'fixture-stage',
      customFields: o.customFields.map((f) => (typeof f.fieldValue === 'number' ? { id: f.id, fieldValueNumber: f.fieldValue, fieldValue: f.fieldValue } : { id: f.id, fieldValueString: f.fieldValue, fieldValue: f.fieldValue })) })),
  });

  const { createServer } = await import('vite');
  const react = (await import('@vitejs/plugin-react')).default;
  const { chromium } = require('playwright');
  const enableAlias = {
    name: 'iaos-repair-approval-enabled-for-this-test-only', enforce: 'pre',
    resolveId(source, importer) {
      if (!/repair-approval-config(\.ts)?$/.test(source) || !importer) return null;
      if (path.resolve(importer.split('?')[0]) === path.resolve(ENABLED_CONFIG)) return null; // the stand-in itself reads the committed file
      return ENABLED_CONFIG;
    },
  };
  const server = await createServer({
    root: APP, configFile: false, plugins: [enableAlias, react()], logLevel: 'error', clearScreen: false,
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
    optimizeDeps: { entries: ['scripts/harness/repair-approval/index.html'], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react-router-dom', 'lucide-react'] },
  });
  await server.listen();
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  // The LEGACY (switch off) path: the same harness served WITHOUT the alias; its viewer is served the switch-off capability.
  const legacyServer = await createServer({
    root: APP, configFile: false, plugins: [react()], logLevel: 'error', clearScreen: false, cacheDir: path.join(APP, 'node_modules', '.vite-repair-approval-legacy'),
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
    optimizeDeps: { entries: ['scripts/harness/repair-approval/index.html'], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react-router-dom', 'lucide-react'] },
  });
  await legacyServer.listen();
  const legacyBase = legacyServer.resolvedUrls.local[0].replace(/\/$/, '');
  const legacyWrites = []; let legacyHold = null;
  /* Repairs approval (Jess D1/D6, 2026-11-20): the legacy Approve, after a CONFIRMED total, appends the deal-and-amount
     approval note to the deal's contact. Recorded here apart from legacyWrites (which stays the repair-total writes). */
  const legacyNotes = [];
  const browser = await chromium.launch();
  const pageErrors = [];
  const seenBodies = [];

  async function adapter(route, viewer) {
    const req = route.request(); const url = req.url();
    if ((url.startsWith(base) || url.startsWith(legacyBase)) && !url.includes('/.netlify/functions/')) return route.continue();
    if (!url.includes('/.netlify/functions/')) { foreign.push(url); return route.abort(); }
    const u = new URL(url); const fn = u.pathname.replace('/.netlify/functions/', ''); const method = req.method();
    const fulfill = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (fn === 'iaos-runtime-config') { // as main.tsx fetches it; the REAL handler unless this viewer asks for another case
      const mode = viewer.capability || (viewer.legacy ? 'off' : 'server'); const rc = { mode }; runtimeCalls.push(rc);
      if (mode === 'error') { rc.status = 500; return fulfill(500, { error: 'synthetic configuration failure' }); }
      const served = async () => JSON.parse((await runtimeMod.handler({ httpMethod: 'GET' })).body);
      const pay = typeof runtimeMod.runtimePayload === 'function' ? runtimeMod.runtimePayload : (env) => projectRuntimeConfig(getConfig(env));
      const offActive = (env) => (typeof realCfg.repairApprovalActiveFor === 'function' ? realCfg.repairApprovalActiveFor(env, OFF_CFG) : false);
      let b;
      if (mode === 'server') b = await served();
      else if (mode === 'off') b = pay('test', offActive);
      else if (mode === 'production') b = pay('production');
      else if (mode === 'missing') { b = await served(); delete b.repairApproval; }
      else if (mode === 'malformed') { b = await served(); b.repairApproval = { active: 'true' }; }
      rc.status = 200; rc.active = b.repairApproval ? b.repairApproval.active : undefined;
      return fulfill(200, b);
    }
    if (fn === 'ghl-proxy') {
      const p = u.searchParams.get('path') || ''; const m = p.match(/^\/contacts\/([^/?]+)$/);
      if (m && ghl.contacts.has(m[1])) return fulfill(200, { contact: ghl.contacts.get(m[1]) });
      // B15-22: the ARV workspace's approved-ARV-on-record line reads the contact's notes (GET, read-only).
      const nl = p.match(/^\/contacts\/([^/?]+)\/notes$/);
      if (nl && ghl.contacts.has(nl[1]) && req.method() === 'GET') return fulfill(200, { notes: (ghl.notes.get(nl[1]) || []).map((x) => ({ id: x.id, body: x.body, dateAdded: x.dateAdded || '' })) });
      if (/^\/locations\/[^/]+\/customFields(\?model=opportunity)?$/.test(p)) return fulfill(200, { customFields: [] }); // field definitions (labels only)
      const o = p.match(/^\/opportunities\/([^/?]+)$/); // the legacy save's readback
      if (o && ghl.opps.has(o[1])) return fulfill(200, { opportunity: JSON.parse(JSON.stringify(ghl.opps.get(o[1]))) });
      unmodeled.push(`ghl-proxy ${p}`); return fulfill(404, { error: 'fixture does not model this path' });
    }
    if (fn === 'ghl-opportunities') return fulfill(200, pipelineFor());
    if (fn === 'ghl-underwriting-policy') return fulfill(200, { values: [] });
    if (fn === 'ghl-write' && method === 'POST') { // the legacy repair-total write, as ghl-write's opportunity.repairs applies it
      const b = JSON.parse(req.postData() || '{}');
      if (b.operation === 'note.create') { // the approval note after a confirmed total (stored where the page reads notes)
        legacyNotes.push({ contact: b.targetId, body: String(b.args && b.args.body), after: legacyWrites.length });
        const list = ghl.notes.get(b.targetId) || []; list.push({ id: `approval-${legacyNotes.length}`, body: String(b.args && b.args.body), dateAdded: new Date().toISOString() }); ghl.notes.set(b.targetId, list);
        return fulfill(200, { confirmed: true, note: { id: `approval-${legacyNotes.length}` } });
      }
      const w = { op: b.operation, targetId: b.targetId, value: b.args && b.args.value }; legacyWrites.push(w);
      if (legacyHold) await legacyHold.promise;
      const o = ghl.opps.get(b.targetId);
      if (b.operation !== 'opportunity.repairs' || !o) return fulfill(400, { outcome: 'not_sent', error: 'fixture models opportunity.repairs only' });
      o.customFields = o.customFields.filter((f) => f.id !== F_EST).concat([{ id: F_EST, fieldValue: w.value }]);
      return fulfill(200, { confirmed: true });
    }
    if (fn === 'repair-approval-save' || fn === 'repair-approval-status' || fn === 'repair-approval-recheck') {
      const h = await req.allHeaders();
      const headers = {};
      if (h.authorization) headers.authorization = h.authorization;
      if (h.origin) headers.origin = h.origin === base || h.origin === legacyBase ? ORIGIN : h.origin; // the edge: same-origin page -> the configured https origin
      if (viewer.readSession) headers.cookie = readCookie();
      const event = { httpMethod: method, isBase64Encoded: false, headers, queryStringParameters: Object.fromEntries(u.searchParams), body: req.postData() ?? null };
      let opp = u.searchParams.get('opportunityId'); try { if (!opp && req.postData()) opp = JSON.parse(req.postData()).opportunityId; } catch { /* not JSON */ }
      const call = { fn, method, opp }; calls.push(call);
      if (fn === 'repair-approval-status' && statusOverride) { const b = statusOverride; statusOverride = null; call.status = 200; call.kind = b.kind; return fulfill(200, b); }
      let r;
      if (fn === 'repair-approval-status' && statusUnconfigured) {
        const saved = process.env.IAOS_REPAIR_AUTHORITY_TOKEN; delete process.env.IAOS_REPAIR_AUTHORITY_TOKEN;
        try { r = await statusHandler(event); } finally { process.env.IAOS_REPAIR_AUTHORITY_TOKEN = saved; }
      } else r = await (fn === 'repair-approval-save' ? saveHandler(event, { getRemainingTimeInMillis: () => 60_000 })
        : fn === 'repair-approval-recheck' ? recheckHandler(event, { getRemainingTimeInMillis: () => 60_000 }) : statusHandler(event)); // the save and Check again read their runtime budget
      if (fn === 'repair-approval-save' && saveReplyHolds.length) { const g = saveReplyHolds.shift(); await g.promise; }
      call.status = r.statusCode; try { const b = JSON.parse(r.body); call.outcome = b.outcome; call.kind = b.kind; call.code = b.code; } catch { /* not JSON */ }
      if (fn === 'repair-approval-status' && statusHolds.length) { const g = statusHolds.shift(); await g.promise; }
      return route.fulfill({ status: r.statusCode, contentType: 'application/json', body: r.body });
    }
    unmodeled.push(fn); return fulfill(404, { error: `fixture does not model ${fn}` });
  }

  /** A fresh browser context per viewer: its own JS state, write session (or none) and read session. */
  async function open(fx, viewer = { write: true, readSession: true }) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, timezoneId: 'America/Chicago' });
    if (viewer.write) {
      const s = viewer.badToken ? { token: 'not-a-valid-session-token', expiresAt: '2099-01-01T00:00:00.000Z' } : issueAppSession(OPERATOR);
      await context.addInitScript((sess) => { window.__iaosWriteSession = sess; }, s);
    }
    const page = await context.newPage();
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) pageErrors.push(`console: ${m.text()}`); });
    await page.route('**/*', (route) => adapter(route, viewer));
    // The harness page, then the real route inside its router (a direct /contacts/... load would be the app's own index.html).
    await page.goto(`${viewer.legacy ? legacyBase : base}/scripts/harness/repair-approval/index.html`);
    if (viewer.expectUnavailable) { await page.getByTestId('config-unavailable').waitFor({ timeout: 60000 }); return { page, context, T: (id) => page.getByTestId(id) }; }
    await page.getByTestId('elsewhere').waitFor({ timeout: 60000 });
    await page.evaluate((c) => window.__iaosNavigate(`/contacts/${c}/underwriting`), fx.contact);
    try { await (viewer.legacy || viewer.expectLegacy ? page.getByRole('button', { name: 'Approve and save repair total', exact: true }) : page.getByTestId('repair-approval-approve')).waitFor({ timeout: 60000 }); }
    catch (e) { console.error('OPEN FAILED', { body: (await page.locator('body').innerText().catch(() => '')).slice(0, 1500), pageErrors, unmodeled, calls }); throw e; }
    return { page, context, T: (id) => page.getByTestId(id) };
  }
  const settle = (page, ms = 300) => page.waitForTimeout(ms);
  const pick = async (page, i, label) => page.getByRole('button', { name: label, exact: true }).nth(i).click();
  /** Row 0 Repair (an approved amount), every other row Good: a complete estimate. */
  const completeEstimate = async (page) => { await pick(page, 0, 'Repair'); for (let i = 1; i < ROWS; i++) await pick(page, i, 'Good'); };
  const shownTotal = async (page) => Number((await page.getByTestId('repair-preliminary-total').textContent()).replace(/[^0-9.]/g, ''));
  const saves = () => calls.filter((c) => c.fn === 'repair-approval-save');
  const text = async (loc) => ((await loc.count()) ? (await loc.textContent()).trim() : null);
  const waitText = (loc, re, timeout = 15000) => loc.filter({ hasText: re }).first().waitFor({ timeout }).then(() => true, () => false);
  const usd = (v) => v.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const recordedLine = (v) => `Recorded repair total: ${usd(v)}.`;
  const EDITS_NOT_APPROVED = 'Current edits have not been approved.';
  const EDITS_NOT_CHECKED = 'Current edits have not been checked against the recorded approval.';
  const CHECKED_EXACT = /^Recorded repair approval — checked as of \S+$/;
  /** Row 1 to Repair, then its Known Amount typed as 0: different answers, the same total. */
  const sameTotalEdit = async (page) => { await pick(page, 1, 'Repair'); await page.getByPlaceholder('Known amount').nth(1).fill('0'); };

  try {
    // ------------------------------------------------------------- harness ---
    const committedSrc = fs.readFileSync(path.join(APP, 'shared', 'repair-approval-config.ts'), 'utf8');
    { const fx = fixture(); const { page, context, T } = await open(fx);
      check('H1 committed switch is the enabling commit (shared/repair-approval-config.ts enabled: true; Test pinned, Production unprovisioned; active for Test only); the page\'s capability came from the REAL iaos-runtime-config handler',
        /\n\s+enabled: true,\n/.test(committedSrc.replace(/\r\n/g, '\n')) && realCfg.REPAIR_APPROVAL_CONFIG.enabled === true && realCfg.REPAIR_APPROVAL_CONFIG.approvalFieldId.production === realCfg.REPAIR_APPROVAL_FIELD_NOT_PROVISIONED && realCfg.repairApprovalActiveFor('test') === true && realCfg.repairApprovalActiveFor('production') === false && runtimeCalls.some((r) => r.mode === 'server' && r.active === true), runtimeCalls);
      check('H2 the enabled action bar rendered on the real page (enabled-only control present, W2 as ruled)', (await T('repair-approval-approve').count()) === 1 && (await page.getByText('Approve saves the repair total and approval ID on this deal, adds an evidence note to its contact in GHL, and verifies the saved details.').count()) === 1);
      await settle(page);
      const st = calls.filter((c) => c.fn === 'repair-approval-status');
      check('H3 one status read on load (no polling), answered by the real handler: none for a deal with no total', st.length === 1 && st[0].status === 200 && st[0].kind === 'none' && (await T('repair-approval-status').count()) === 0, st);
      // ------------------------------------------------------- incomplete ---
      const btn = T('repair-approval-approve');
      check('I1 nothing answered: Approve is disabled and the provisional headline is shown', (await btn.isDisabled()) && (await text(T('repair-approval-incomplete'))) === PROVISIONAL_HEADLINE);
      for (let i = 0; i < ROWS - 1; i++) await pick(page, i, 'Good');
      await settle(page);
      /* Captain 2026-11-21 (Brad's acceptance case) supersedes "six of seven stays disabled": untouched "Not asked" rows
         stay unknown and out of the total, and the estimate may be approved as it stands. Nothing is clicked here. */
      check('I2 six of seven rows answered, the seventh untouched: Approve ENABLED, no provisional headline, "1 row is Not asked -- unknown, not in this total."; nothing sent',
        !(await btn.isDisabled()) && (await T('repair-approval-incomplete').count()) === 0 && (await text(T('repair-approval-not-asked'))) === '1 row is Not asked -- unknown, not in this total.' && saves().length === 0);
      await pick(page, ROWS - 1, 'Repair'); await page.getByPlaceholder('Known amount').nth(ROWS - 1).fill(''); await settle(page);
      await btn.click({ force: true }).catch(() => {}); await settle(page);
      check('I2b a row whose condition was chosen and its amount then cleared still BLOCKS (unresolved, never quietly unknown): disabled, provisional headline; a forced click sends nothing',
        (await btn.isDisabled()) && (await text(T('repair-approval-incomplete'))) === PROVISIONAL_HEADLINE && saves().length === 0);
      await pick(page, ROWS - 1, 'Good');
      check('I3 the seventh answer completes the estimate: Approve enabled, headline gone', !(await btn.isDisabled()) && (await T('repair-approval-incomplete').count()) === 0);
      await context.close();
    }

    // -------------------------------------- success, with duplicate clicks ---
    { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx);
      await completeEstimate(page); const total = await shownTotal(page);
      const hold = gate(); ghl.reset(); ghl.script([{ kind: 'notePost', hold: hold.promise }]);
      const btn = T('repair-approval-approve');
      await btn.evaluate((b) => { b.click(); b.click(); b.click(); }); // three clicks in one task, before React re-renders
      await page.getByText('Saving the repair approval to this deal, then verifying it in GHL').waitFor({ timeout: 10000 });
      check('S1 while saving: "Saving…" on a disabled button plus the saving line', (await btn.isDisabled()) && (await text(btn)) === 'Saving…');
      await btn.click({ force: true }).catch(() => {}); await settle(page);
      check('S2 duplicate clicks (3 in one task + 1 forced while saving): exactly ONE save request reached the server', saves().length === 1, saves());
      hold.open();
      const ok = await waitText(T('repair-approval-result'), /^Recorded repair approval — checked as of /);
      check('S3 verified: the result is the accepted checked text', ok, await text(T('repair-approval-result')));
      await waitText(T('repair-approval-status'), /^Recorded repair approval — checked as of /);
      check('S4 the status line re-read after the save shows checked (one read on load + one after the save)', /^Recorded repair approval — checked as of /.test(await text(T('repair-approval-status'))) && calls.filter((c) => c.fn === 'repair-approval-status').length === 2);
      const recorded = await text(T('repair-approval-recorded-total'));
      check('DT1 checked: the accepted sentence is unchanged and the reader\'s total is labelled on its own line ("Recorded repair total: $X."); the answers just saved read "have not been checked against the recorded approval" (the reply names no operation, so this visit\'s own save is not proof of the record shown)',
        CHECKED_EXACT.test(await text(T('repair-approval-status'))) && recorded === recordedLine(total) && (await text(T('repair-approval-draft-notice'))) === EDITS_NOT_CHECKED, { recorded, total });
      const a = stored(fx);
      check('S5 GHL holds the shown total and the approval id; one note; the authority record is COMPLETED for that op', oppValue(fx, F_EST) === total && a && a.state === 'COMPLETED' && oppValue(fx, APPROVAL_FIELD) === a.op.opId && notesOf(fx) === 1, { total, ghl: oppValue(fx, F_EST), state: a && a.state, notes: notesOf(fx) });
      check('S6 settled: Approve stays disabled for the same estimate (no second submit of a verified approval)', await btn.isDisabled());

      // ------------------------- changed estimate -> explicit re-approval (D-2) ---
      const before = saves().length; const firstOp = a.op.opId;
      await pick(page, 1, 'Repair'); await settle(page);
      const total2 = await shownTotal(page);
      check('R1 an edit re-enables Approve and clears the previous result, without sending anything', !(await btn.isDisabled()) && (await T('repair-approval-result').count()) === 0 && saves().length === before && total2 !== total);
      const stale = await text(T('repair-approval-status'));
      check('R2 after a changed-total edit: the status keeps the accepted sentence, the recorded total still names the APPROVED total (never the draft), and "Current edits have not been approved." is shown',
        CHECKED_EXACT.test(stale) && (await text(T('repair-approval-recorded-total'))) === recordedLine(total) && (await text(T('repair-approval-draft-notice'))) === EDITS_NOT_APPROVED, { stale, total, total2 });
      await btn.click();
      const ok2 = await waitText(T('repair-approval-result'), /^Recorded repair approval — checked as of /);
      const a2 = stored(fx);
      check('R3 the explicit second approval verifies: new total in GHL, new op id, a second note; the first op is no longer the record', ok2 && oppValue(fx, F_EST) === total2 && a2.state === 'COMPLETED' && a2.op.opId !== firstOp && oppValue(fx, APPROVAL_FIELD) === a2.op.opId && notesOf(fx) === 2 && saves().length === before + 1);
      await context.close();
    }

    // ----------------------------------------- blocked (uncertain note) ---
    { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx);
      await completeEstimate(page);
      ghl.reset(); ghl.script([{ kind: 'notePost', status: 500 }]);
      await T('repair-approval-approve').click();
      const ok = await waitText(T('repair-approval-result'), SAVING);
      check('B1 an uncertain note write (no note id established): result is "Saving repair estimate…" while the save owns it (Bones R3 ACCEPT)', ok && (await text(T('repair-approval-result'))) === SAVING);
      await waitText(T('repair-approval-status'), SAVING);
      check('B2 status "Saving repair estimate…"; Approve disabled; Check again hidden; no retry was sent', (await text(T('repair-approval-status'))) === SAVING && (await T('repair-approval-approve').isDisabled()) && (await T('repair-approval-check-again').count()) === 0 && saves().length === 1 && stored(fx).state === 'ADMITTED');
      await context.close();
      const v2 = await open(fx); await completeEstimate(v2.page); await settle(v2.page);
      check('B3 a fresh page for the blocked deal: "Saving repair estimate…" on load (still within its window), Approve disabled even with a complete estimate; nothing sent', (await text(v2.T('repair-approval-status'))) === SAVING && (await v2.T('repair-approval-approve').isDisabled()) && saves().length === 1);
      await v2.context.close();
      const v3 = await afterWindow(async () => { const v = await open(fx); await waitText(v.T('repair-approval-status'), NEEDS_REVIEW); await settle(v.page); return v; });
      check('B3b after the ownership window (no note id was ever recorded): "Repair save needs review. Do not retry this approval." on load; no Check again; Approve disabled (R3 ruling case 1)',
        (await text(v3.T('repair-approval-status'))) === NEEDS_REVIEW && (await v3.T('repair-approval-check-again').count()) === 0 && (await v3.T('repair-approval-approve').isDisabled()) && saves().length === 1);
      await v3.context.close();
    }

    // ------------------- pending verification pass, and a second viewer mid-save ---
    { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx);
      await completeEstimate(page);
      const hold = gate(); ghl.reset(); ghl.script([{ kind: 'oppPut', hold: hold.promise }, { kind: 'noteGet', n: 1, hide: true }]);
      await T('repair-approval-approve').click();
      await page.getByText('Saving the repair approval to this deal').waitFor();
      for (let i = 0; i < 50 && ghl.log.filter((e) => e.kind === 'oppPut').length === 0; i++) await settle(page, 100);
      const other = await open(fx); await settle(other.page);
      check('P1 a second viewer during the outstanding save sees "Saving repair estimate…" (the save still owns it; Bones R3 ACCEPT), no Check again, and cannot submit', (await text(other.T('repair-approval-status'))) === SAVING && (await other.T('repair-approval-check-again').count()) === 0 && (await other.T('repair-approval-approve').isDisabled()));
      hold.open();
      const ok = await waitText(T('repair-approval-result'), /^Recorded repair approval — checked as of /);
      check('P2 a pending first verification pass (note 404 once) then verified on the next pass', ok && ghl.log.filter((e) => e.kind === 'noteGet').length >= 2 && stored(fx).state === 'COMPLETED');
      await other.page.evaluate(() => window.__iaosNavigate('/elsewhere')); await other.page.getByTestId('elsewhere').waitFor();
      await other.page.evaluate((c) => window.__iaosNavigate(`/contacts/${c}/underwriting`), fx.contact);
      await other.T('repair-approval-approve').waitFor(); await settle(other.page);
      check('P3 the second viewer, after leaving and returning (no automatic polling), reads checked', /^Recorded repair approval — checked as of /.test(await text(other.T('repair-approval-status'))));
      await other.context.close(); await context.close();
    }

    // ------------------------------------------------------ unavailable ---
    { const fx = fixture(); statusUnconfigured = true; calls.length = 0; const { page, context, T } = await open(fx);
      await settle(page); statusUnconfigured = false;
      const s = await text(T('repair-approval-status'));
      check('U1 status read refused (503: authority not configured) -> "Repair approval could not be verified", never checked', s === NOT_VERIFIED, s);
      await completeEstimate(page);
      check('U2 OBSERVED (D-7): an unavailable status does not disable Approve; the server decides admission', !(await T('repair-approval-approve').isDisabled()));
      await context.close();
    }
    { const fx = fixture(); ghl.opps.get(fx.opp).customFields.push({ id: F_EST, fieldValue: 41000 });
      const { page, context, T } = await open(fx); await settle(page);
      const s = await text(T('repair-approval-status'));
      check('U3 a legacy total with no authority record (D-5): the lead sentence plus "No recorded approval is available for this total."; no raw code, no recorded-total line',
        s === `${NOT_VERIFIED}. No recorded approval is available for this total.` && (await T('repair-approval-recorded-total').count()) === 0, s);
      seenBodies.push(await page.locator('body').innerText());
      await context.close();
    }

    // ------------------------- reason codes in plain language (Jess 2026-10-22) ---
    const completedDeal = async () => { const fx = fixture(); const { page, context, T } = await open(fx); await completeEstimate(page); await T('repair-approval-approve').click();
      await waitText(T('repair-approval-result'), /^Recorded repair approval — checked as of /); await context.close(); return fx; };
    const reasonView = async (fx, before) => { const { page, context, T } = await open(fx); if (before) await before(); await waitText(T('repair-approval-status'), /./); await settle(page);
      const r = { s: await text(T('repair-approval-status')), recorded: await T('repair-approval-recorded-total').count(), notice: await T('repair-approval-draft-notice').count() };
      seenBodies.push(await page.locator('body').innerText()); await context.close(); return r; };
    const plain = (r, sentence) => r.s === `${NOT_VERIFIED}. ${sentence}` && r.recorded === 0 && r.notice === 0;
    { const fx = await completedDeal(); ghl.reset(); ghl.script([{ kind: 'noteGet', hide: true }]);
      const r = await reasonView(fx); ghl.reset();
      check('RC1 evidence_unavailable (the recorded note reads 404): "The approval evidence could not be read."', plain(r, 'The approval evidence could not be read.'), r);
    }
    { const fx = await completedDeal(); const o = ghl.opps.get(fx.opp);
      o.customFields = o.customFields.map((f) => (f.id === APPROVAL_FIELD ? { ...f, fieldValue: 'opSomeoneElseSynthetic' } : f));
      const r = await reasonView(fx);
      check('RC2 evidence_mismatch (the approval id on the deal changed): "The saved details do not match the recorded approval."', plain(r, 'The saved details do not match the recorded approval.'), r);
    }
    { const fx = fixture(); ghl.opps.get(fx.opp).customFields.push({ id: F_EST, fieldValue: 41000 }, { id: F_EST, fieldValue: 42000 });
      const r = await reasonView(fx);
      check('RC3 evidence_ambiguous (two Repairs values on the deal): "The saved approval details are ambiguous."', plain(r, 'The saved approval details are ambiguous.'), r);
    }
    { const fx = await completedDeal(); const held = gate(); ghl.reset(); ghl.script([{ kind: 'noteGet', hold: held.promise }]);
      const notesBefore = ghl.log.filter((x) => x.kind === 'noteGet').length;
      const r = await reasonView(fx, async () => {
        for (let i = 0; i < 100 && ghl.log.filter((x) => x.kind === 'noteGet').length === notesBefore; i++) await new Promise((q) => setTimeout(q, 50));
        const k = BA.authorityKey(fx.scope); blobs.store.set(k, { ...blobs.store.get(k), etag: '"changed-mid-check"' }); held.open();
      });
      ghl.reset();
      check('RC4 record_changed (the authority record changed between the two reads): "The approval record changed during the check."', plain(r, 'The approval record changed during the check.'), r);
    }
    { const fx = fixture(); statusOverride = { kind: 'not_verified', reason: 'some_future_reason', text: NOT_VERIFIED, total: 1234 };
      const r = await reasonView(fx); statusOverride = null;
      check('RC5 a reason this page does not know (harness-fabricated response): the lead sentence alone; the code is not shown', r.s === NOT_VERIFIED && r.recorded === 0, r);
    }
    { const codes = ['no_recorded_approval', 'evidence_unavailable', 'evidence_mismatch', 'evidence_ambiguous', 'record_changed', 'some_future_reason'];
      const shown = seenBodies.flatMap((b) => codes.filter((c) => b.includes(c)));
      check('RC6 no raw reason code appears anywhere on the page in U3 or RC1-RC5', seenBodies.length === 6 && shown.length === 0, { pages: seenBodies.length, shown });
    }

    // -------------------------------------------------------- view-only ---
    { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx, { write: false, readSession: true });
      await settle(page);
      check('V1 view-only (read session, no write session): the status loads', calls.filter((c) => c.fn === 'repair-approval-status' && c.status === 200).length === 1);
      await completeEstimate(page); await T('repair-approval-approve').click(); await settle(page, 600);
      const r = await text(T('repair-approval-result'));
      check('V2 view-only click: no save request leaves the browser, and nothing is written', saves().length === 0 && notesOf(fx) === 0 && stored(fx) === null);
      check('V3 view-only click says sign-in is needed and nothing was submitted -- never "could not be confirmed / Do not retry"', r !== null && /Sign in for application writes/.test(r) && !/Do not retry|could not be confirmed/.test(r), r);
      check('V4 view-only: Approve stays available after signing in would be possible (not settled by a refusal)', !(await T('repair-approval-approve').isDisabled()));
      await context.close();
    }
    { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx, { write: true, badToken: true, readSession: true });
      await completeEstimate(page); await T('repair-approval-approve').click(); await settle(page, 600);
      const r = await text(T('repair-approval-result'));
      check('V5 a write session the server refuses (401): one request, refused before any I/O, nothing written', saves().length === 1 && saves()[0].status === 401 && notesOf(fx) === 0 && stored(fx) === null);
      check('V6 a 401 refusal reads as sign-in needed / nothing submitted -- never "could not be confirmed / Do not retry"', r !== null && /Sign in for application writes/.test(r) && !/Do not retry|could not be confirmed/.test(r), r);
      await context.close();
    }

    // ------------------------------------ navigation during an outstanding save ---
    { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx);
      await completeEstimate(page);
      const hold = gate(); ghl.reset(); ghl.script([{ kind: 'notePost', hold: hold.promise }]);
      await T('repair-approval-approve').click();
      await page.getByText('Saving the repair approval to this deal').waitFor();
      for (let i = 0; i < 50 && ghl.log.filter((e) => e.kind === 'notePost').length === 0; i++) await settle(page, 100);
      await page.evaluate(() => window.__iaosNavigate('/elsewhere')); await page.getByTestId('elsewhere').waitFor();
      await page.evaluate((c) => window.__iaosNavigate(`/contacts/${c}/underwriting`), fx.contact);
      await T('repair-approval-approve').waitFor(); await settle(page);
      check('N1 back on the deal while the first save is still open: "Saving repair estimate…" on remount (its own fresh read), Approve disabled, the old saving line gone', (await text(T('repair-approval-status'))) === SAVING && (await T('repair-approval-approve').isDisabled()) && (await page.getByText('Saving the repair approval').count()) === 0);
      await completeEstimate(page); await settle(page);
      check('N2 remount with a complete estimate still cannot submit: one save request in total', (await T('repair-approval-approve').isDisabled()) && saves().length === 1);
      hold.open();
      for (let i = 0; i < 60 && stored(fx).state !== 'COMPLETED'; i++) await settle(page, 100);
      check('N3 the abandoned page\'s save completes server-side (verified, COMPLETED) with no browser error', stored(fx).state === 'COMPLETED' && saves()[0].outcome === 'verified');
      await page.evaluate(() => window.__iaosNavigate('/elsewhere')); await page.getByTestId('elsewhere').waitFor();
      await page.evaluate((c) => window.__iaosNavigate(`/contacts/${c}/underwriting`), fx.contact);
      await T('repair-approval-approve').waitFor(); await settle(page);
      check('N4 the next visit reads checked', /^Recorded repair approval — checked as of /.test(await text(T('repair-approval-status'))));
      await context.close();
    }

    // ------------------------------------------ editing during an outstanding save ---
    { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx);
      await completeEstimate(page); const submitted = await shownTotal(page);
      const hold = gate(); ghl.reset(); ghl.script([{ kind: 'notePost', hold: hold.promise }]);
      await T('repair-approval-approve').click();
      await page.getByText('Saving the repair approval to this deal').waitFor();
      await pick(page, 1, 'Repair'); const edited = await shownTotal(page);
      hold.open();
      for (let i = 0; i < 60 && !(stored(fx) && stored(fx).state === 'COMPLETED'); i++) await settle(page, 100);
      await settle(page);
      check('E1 an edit during the save does not change what is saved: GHL holds the SUBMITTED total, not the edited one', oppValue(fx, F_EST) === submitted && edited !== submitted);
      check('E2 OBSERVED (D-3): the result for the superseded estimate is not shown; the status line reads checked (the submitted total) beside the edited total, and Approve is enabled for the edit',
        (await T('repair-approval-result').count()) === 0 && /^Recorded repair approval — checked as of /.test(await text(T('repair-approval-status'))) && !(await T('repair-approval-approve').isDisabled()));
      check('E3 the recorded total names the SUBMITTED total, not the edited draft, and the edit reads "Current edits have not been approved."',
        (await text(T('repair-approval-recorded-total'))) === recordedLine(submitted) && (await text(T('repair-approval-draft-notice'))) === EDITS_NOT_APPROVED);
      await context.close();
    }
    { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx);
      await completeEstimate(page); const submitted = await shownTotal(page);
      const hold = gate(); ghl.reset(); ghl.script([{ kind: 'notePost', hold: hold.promise }]);
      await T('repair-approval-approve').click();
      await page.getByText('Saving the repair approval to this deal').waitFor();
      await sameTotalEdit(page);
      hold.open();
      for (let i = 0; i < 60 && !(stored(fx) && stored(fx).state === 'COMPLETED'); i++) await settle(page, 100);
      await waitText(T('repair-approval-recorded-total'), /Recorded repair total/); await settle(page);
      check('E4 a SAME-total edit during an outstanding save: once the submitted answers verify, the edited answers read "have not been checked against the recorded approval" (never a match claim from the local snapshot); Approve enabled; one save',
        oppValue(fx, F_EST) === submitted && (await shownTotal(page)) === submitted && (await text(T('repair-approval-recorded-total'))) === recordedLine(submitted)
        && (await text(T('repair-approval-draft-notice'))) === EDITS_NOT_CHECKED && !(await T('repair-approval-approve').isDisabled()) && saves().length === 1);
      await context.close();
    }

    // ------------------- same total, different answers; a later visit (Jess 2026-10-22) ---
    { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx);
      await completeEstimate(page); const total = await shownTotal(page);
      await T('repair-approval-approve').click();
      await waitText(T('repair-approval-result'), /^Recorded repair approval — checked as of /);
      await waitText(T('repair-approval-recorded-total'), /Recorded repair total/);
      const before = saves().length;
      await sameTotalEdit(page); await settle(page);
      check('DS1 same total, different answers after a verified save: "have not been checked against the recorded approval" (the local snapshot is not bound to the record shown), recorded total unchanged, Approve enabled, nothing sent',
        (await shownTotal(page)) === total && (await text(T('repair-approval-draft-notice'))) === EDITS_NOT_CHECKED && (await text(T('repair-approval-recorded-total'))) === recordedLine(total)
        && !(await T('repair-approval-approve').isDisabled()) && saves().length === before);
      await context.close();
      const v = await open(fx); await waitText(v.T('repair-approval-recorded-total'), /Recorded repair total/); await settle(v.page);
      check('DF1 a fresh visit with no edits: the recorded total is shown and no draft notice', (await text(v.T('repair-approval-recorded-total'))) === recordedLine(total) && (await v.T('repair-approval-draft-notice').count()) === 0);
      await pick(v.page, 0, 'Repair'); for (let i = 1; i < ROWS - 1; i++) await pick(v.page, i, 'Good'); await settle(v.page);
      /* Captain 2026-11-21: six of seven with the seventh untouched is approvable, so at the recorded total it reads like
         any other same-total draft ("not checked"), never as approved and never as blocked. */
      check('DI1 a draft at the recorded total with one row untouched (six of seven): approvable, "Current edits have not been checked against the recorded approval."',
        (await shownTotal(v.page)) === total && (await v.T('repair-approval-incomplete').count()) === 0 && (await text(v.T('repair-approval-draft-notice'))) === EDITS_NOT_CHECKED);
      await completeEstimate(v.page); await settle(v.page);
      check('DF2 LIMITATION (disclosed): the same answers re-entered on a later visit cannot be compared with the recorded answers -- "have not been checked against the recorded approval", never a match claim',
        (await shownTotal(v.page)) === total && (await text(v.T('repair-approval-draft-notice'))) === EDITS_NOT_CHECKED);
      await pick(v.page, 1, 'Repair'); await settle(v.page);
      check('DF3 a changed total on that later visit: "Current edits have not been approved."; the recorded total still names the approved total',
        (await shownTotal(v.page)) !== total && (await text(v.T('repair-approval-draft-notice'))) === EDITS_NOT_APPROVED && (await text(v.T('repair-approval-recorded-total'))) === recordedLine(total));
      await v.context.close();
    }

    // ---------- a same-total approval replaced by another viewer (Bones, 2026-10-22) ---
    { const fx = fixture(); calls.length = 0;
      const first = await open(fx); const second = await open(fx);
      await completeEstimate(first.page); await completeEstimate(second.page);
      const total = await shownTotal(first.page);
      await pick(second.page, 0, 'Good'); await pick(second.page, 1, 'Repair');
      await second.page.getByPlaceholder('Known amount', { exact: true }).nth(1).fill(total.toFixed(2));
      const heldReply = gate(); saveReplyHolds = [heldReply];
      await first.T('repair-approval-approve').click();                       // A saves X; its verified reply is held
      for (let i = 0; i < 100 && !(stored(fx) && stored(fx).state === 'COMPLETED'); i++) await settle(first.page, 100);
      const originalOp = stored(fx)?.op.opId;
      await second.T('repair-approval-approve').click();                      // B records Y at the same total
      await waitText(second.T('repair-approval-result'), /^Recorded repair approval — checked as of /);
      const latestOp = stored(fx)?.op.opId;
      heldReply.open();                                                        // A's older reply, then A reads B's approval
      await waitText(first.T('repair-approval-result'), /^Recorded repair approval — checked as of /);
      await settle(first.page, 1000);
      const r = { originalOp, latestOp, recordOp: oppValue(fx, APPROVAL_FIELD), total, shown: await shownTotal(first.page), secondShown: await shownTotal(second.page),
        recorded: await text(first.T('repair-approval-recorded-total')), notice: await text(first.T('repair-approval-draft-notice')), saves: saves().length };
      check('RP1 A\'s save of X replied late, after B recorded different answers Y at the same total: beside A\'s X the page shows "have not been checked against the recorded approval", never no notice',
        originalOp && latestOp && originalOp !== latestOp && r.recordOp === latestOp && r.shown === total && r.secondShown === total && r.recorded === recordedLine(total)
        && r.notice === EDITS_NOT_CHECKED && r.saves === 2, r);
      await second.context.close(); await first.context.close();
    }

    // ------------------------------------------------- out-of-order status reads ---
    { const fx = fixture(); const late = gate(); statusHolds = [late]; // the load-time read is answered LAST
      calls.length = 0; const { page, context, T } = await open(fx);
      await completeEstimate(page); await T('repair-approval-approve').click();
      await waitText(T('repair-approval-result'), /^Recorded repair approval — checked as of /);
      await waitText(T('repair-approval-status'), /^Recorded repair approval — checked as of /, 5000);
      late.open(); await settle(page, 500);
      const s = await text(T('repair-approval-status'));
      check('O1 a slow load-time status read ("none") answered after the post-save read never replaces the newer checked status', s !== null && /^Recorded repair approval — checked as of /.test(s), s);
      await context.close(); statusHolds = [];
    }

    // ------------- direct deal navigation A -> B inside the underwriting route (Bones P1, bf18928 REVISE) ---
    const goDeal = (page, fx) => page.evaluate((c) => window.__iaosNavigate(`/contacts/${c}/underwriting`), fx.contact);
    const leaks = async (T, page) => ({ status: await text(T('repair-approval-status')), result: await text(T('repair-approval-result')),
      saving: await page.getByText('Saving the repair approval').count(), button: await text(T('repair-approval-approve')) });
    { const fxA = fixture(); const fxB = fixture();
      ghl.opps.get(fxA.opp).customFields.push({ id: F_EST, fieldValue: 41000 }); // A's delayed load-time read is visible if it leaks (no_recorded_approval)
      const lateA = gate(); statusHolds = [lateA]; calls.length = 0;
      const { page, context, T } = await open(fxA);
      await completeEstimate(page);
      const hold = gate(); ghl.reset(); ghl.script([{ kind: 'notePost', hold: hold.promise }]);
      await T('repair-approval-approve').click();
      for (let i = 0; i < 50 && !ghl.log.some((e) => e.kind === 'notePost'); i++) await settle(page, 100);
      await goDeal(page, fxB); await page.waitForURL(new RegExp(fxB.contact)); await settle(page, 800);
      const bStatus = calls.filter((c) => c.fn === 'repair-approval-status' && c.opp === fxB.opp);
      const l1 = await leaks(T, page);
      check('NAV1 A->B with A\'s save held: B\'s own status read is "none", B has no authority record, and B shows no status, result or saving state from A',
        bStatus.length === 1 && bStatus[0].kind === 'none' && stored(fxB) === null && l1.status === null && l1.result === null && l1.saving === 0 && l1.button === 'Approve and save repair total', { bStatus, l1 });
      hold.open();
      for (let i = 0; i < 60 && !(stored(fxA) && stored(fxA).state === 'COMPLETED'); i++) await settle(page, 100);
      await settle(page, 800); lateA.open(); await settle(page, 800); statusHolds = [];
      const l2 = await leaks(T, page);
      check('NAV2 after A\'s save verifies and A\'s delayed load-time status is answered, B still shows none of A\'s approval, errors, blocked or save state (Bones repro)',
        page.url().includes(fxB.contact) && stored(fxA).state === 'COMPLETED' && stored(fxB) === null && l2.status === null && l2.result === null && l2.saving === 0 && l2.button === 'Approve and save repair total', l2);
      const aAfter = calls.filter((c) => c.fn === 'repair-approval-status' && c.opp === fxA.opp);
      check('NAV3 the stale A completion started no status request (only A\'s own load-time read exists) and B sent no save', aAfter.length === 1 && saves().filter((c) => c.opp === fxB.opp).length === 0, aAfter);
      check('NAV4 the dispatched A write was neither cancelled nor retried: one A save, verified, one note', saves().length === 1 && saves()[0].outcome === 'verified' && notesOf(fxA) === 1);
      await context.close();
    }
    { const fxA = fixture(); const fxB = fixture(); calls.length = 0;
      const { page, context, T } = await open(fxA);
      await completeEstimate(page);
      const hold = gate(); ghl.reset(); ghl.script([{ kind: 'notePost', hold: hold.promise }]);
      await T('repair-approval-approve').click();
      for (let i = 0; i < 50 && !ghl.log.some((e) => e.kind === 'notePost'); i++) await settle(page, 100);
      await goDeal(page, fxB); await page.waitForURL(new RegExp(fxB.contact)); await settle(page, 600);
      await goDeal(page, fxA); await page.waitForURL(new RegExp(fxA.contact)); await settle(page, 800);
      const back = await leaks(T, page);
      check('NAV5 A->B->A while the first A save is open: the new A visit shows its own fresh read ("Saving repair estimate…": ADMITTED, still owned), not the old save\'s saving line or result', back.status === SAVING && back.saving === 0 && back.result === null, back);
      const aReads = calls.filter((c) => c.fn === 'repair-approval-status' && c.opp === fxA.opp).length;
      hold.open();
      for (let i = 0; i < 60 && !(stored(fxA) && stored(fxA).state === 'COMPLETED'); i++) await settle(page, 100);
      await settle(page, 800);
      const after = await leaks(T, page);
      check('NAV6 the old A operation completing does not pass on the revisit merely because the id matches again: no result text and no status request from it',
        stored(fxA).state === 'COMPLETED' && after.result === null && after.saving === 0 && after.status === SAVING && calls.filter((c) => c.fn === 'repair-approval-status' && c.opp === fxA.opp).length === aReads, { after, aReads });
      await goDeal(page, fxB); await page.waitForURL(new RegExp(fxB.contact)); await settle(page, 400);
      await goDeal(page, fxA); await page.waitForURL(new RegExp(fxA.contact)); await settle(page, 800);
      check('NAV7 the next A visit reads checked (its own fresh read); exactly one save was ever sent', /^Recorded repair approval — checked as of /.test(await text(T('repair-approval-status'))) && saves().length === 1);
      await context.close();
    }
    { const fxA = fixture(); const fxB = fixture(); calls.length = 0;
      ghl.opps.get(fxA.opp).customFields.push({ id: F_EST, fieldValue: 41000 }); // A's held read answers not_verified: visible if it leaks
      const lateA = gate(); statusHolds = [lateA];
      const { page, context, T } = await open(fxA);
      await goDeal(page, fxB); await page.waitForURL(new RegExp(fxB.contact)); await settle(page, 600);
      lateA.open(); await settle(page, 800); statusHolds = [];
      check('NAV8 a delayed A status read (no save involved) answered after A->B never reaches B', (await text(T('repair-approval-status'))) === null);
      await context.close();
    }

    // ------------- repair ANSWERS belong to the opportunity being edited (Jess ruling on 628d70a) ---
    const unanswered = (page) => page.locator('[data-testid^="repair-unanswered-"]').count();
    const fresh = async (page) => (await unanswered(page)) === ROWS && (await shownTotal(page)) === 0;
    const onDeal = async (page, fx, sel) => { await goDeal(page, fx); await page.waitForURL(new RegExp(fx.contact)); await sel.waitFor({ timeout: 30000 }); await settle(page, 500); };
    // Enabled path.
    { const fxA = fixture(); const fxB = fixture(); calls.length = 0;
      const { page, context, T } = await open(fxA);
      await completeEstimate(page);
      check('CA1 A answered: complete, Approve enabled', (await unanswered(page)) === 0 && !(await T('repair-approval-approve').isDisabled()));
      await onDeal(page, fxB, T('repair-approval-approve'));
      check('CA2 A->B: B opens with a FRESH estimate (7 unanswered, $0), Approve disabled as incomplete; nothing sent',
        (await fresh(page)) && (await T('repair-approval-approve').isDisabled()) && (await T('repair-approval-incomplete').count()) === 1 && saves().length === 0);
      await onDeal(page, fxA, T('repair-approval-approve'));
      check('CA3 A->B->A: A also opens fresh -- no answers or approval state carried across deals in either direction', (await fresh(page)) && (await T('repair-approval-result').count()) === 0 && (await T('repair-approval-approve').isDisabled()));
      await context.close();
    }
    { const fxA = fixture(); const fxB = fixture(); calls.length = 0;
      const { page, context, T } = await open(fxA);
      await completeEstimate(page);
      // Navigate and click in the SAME task, then again on the next ticks: whatever Approve exists then.
      await page.evaluate((c) => { window.__iaosNavigate(`/contacts/${c}/underwriting`); document.querySelector('[data-testid="repair-approval-approve"]')?.click();
        setTimeout(() => document.querySelector('[data-testid="repair-approval-approve"]')?.click(), 0); setTimeout(() => document.querySelector('[data-testid="repair-approval-approve"]')?.click(), 60); }, fxB.contact);
      await page.waitForURL(new RegExp(fxB.contact)); await T('repair-approval-approve').waitFor(); await settle(page, 1500);
      check('CA4 immediate save attempts during A->B: no save request ever names B, B holds no record or total, and no A answers reached B',
        saves().every((c) => c.opp === fxA.opp) && stored(fxB) === null && oppValue(fxB, F_EST) === undefined && (await fresh(page)), saves());
      check('CA5 B shows no result, saving line or status from those attempts', (await T('repair-approval-result').count()) === 0 && (await page.getByText('Saving the repair approval').count()) === 0 && (await T('repair-approval-status').count()) === 0);
      await context.close();
    }
    { const fxA = fixture(); const fxB = fixture(); calls.length = 0;
      const { page, context, T } = await open(fxA);
      await completeEstimate(page);
      const hold = gate(); ghl.reset(); ghl.script([{ kind: 'notePost', hold: hold.promise }]);
      await T('repair-approval-approve').click();
      for (let i = 0; i < 50 && !ghl.log.some((e) => e.kind === 'notePost'); i++) await settle(page, 100);
      await onDeal(page, fxB, T('repair-approval-approve'));
      hold.open();
      for (let i = 0; i < 60 && !(stored(fxA) && stored(fxA).state === 'COMPLETED'); i++) await settle(page, 100);
      await settle(page, 800);
      check('CA6 A\'s save held across A->B then completed: B stays fresh and incomplete with no A result; A\'s write was not cancelled or retried',
        (await fresh(page)) && (await T('repair-approval-result').count()) === 0 && (await T('repair-approval-approve').isDisabled()) && stored(fxA).state === 'COMPLETED' && saves().length === 1 && stored(fxB) === null);
      await onDeal(page, fxA, T('repair-approval-approve'));
      check('CA7 back on A after its save completed: fresh answers (nothing re-derived from the saved total), no old result; status is A\'s own fresh read',
        (await fresh(page)) && (await T('repair-approval-result').count()) === 0 && /^Recorded repair approval — checked as of /.test(await text(T('repair-approval-status'))));
      await completeEstimate(page); await pick(page, 1, 'Repair');
      await T('repair-approval-approve').click();
      const ok = await waitText(T('repair-approval-result'), /^Recorded repair approval — checked as of /);
      await settle(page, 1200); // the save's own page re-read (onPersisted) on the same deal
      check('CA8 same deal: a normal save verifies and the page re-read after it keeps this deal\'s answers (no remount on the same opportunity)',
        ok && (await unanswered(page)) === 0 && (await T('repair-approval-result').count()) === 1 && oppValue(fxA, F_EST) === (await shownTotal(page)));
      await context.close();
    }
    // ------------- browser capability = the server's (Jess 2026-10-23): Production, missing, malformed, failed load ---
    const legacyOnly = async (capability) => { const fx = fixture(); calls.length = 0; const before = runtimeCalls.length;
      const { page, context, T } = await open(fx, { write: true, readSession: true, capability, expectLegacy: true });
      await completeEstimate(page); await settle(page);
      const r = { approvalControl: await T('repair-approval-approve').count(), legacyButton: await page.getByRole('button', { name: 'Approve and save repair total', exact: true }).count(),
        approvalRequests: calls.filter((c) => c.fn.startsWith('repair-approval')).length, served: runtimeCalls.slice(before).map((x) => [x.mode, x.active]) };
      await context.close(); return r; };
    const legacyShown = (r) => r.approvalControl === 0 && r.legacyButton === 1 && r.approvalRequests === 0;
    { const r = await legacyOnly('production');
      check('CP1 Production with the shared switch ON (the real predicate, IAOS_ENV production): capability false -> the legacy control only; no repair-approval request', legacyShown(r) && r.served.length === 1 && r.served[0][1] === false, r);
    }
    { const r = await legacyOnly('missing');
      check('CP2 a runtime configuration WITHOUT the capability -> the legacy control only (whose write ghl-write refuses where the path is active: integration L1); no repair-approval request', legacyShown(r) && r.served.length === 1 && r.served[0][1] === undefined, r);
    }
    { const r = await legacyOnly('malformed');
      check('CP3 a malformed capability ({ active: "true" }) -> the legacy control only; no repair-approval request', legacyShown(r) && r.served.length === 1 && r.served[0][1] === 'true', r);
    }
    { const fx = fixture(); calls.length = 0; const before = runtimeCalls.length;
      const { page, context } = await open(fx, { write: true, readSession: true, capability: 'error', expectUnavailable: true });
      await settle(page);
      const r = { unavailable: await page.getByTestId('config-unavailable').count(), approve: await page.getByRole('button', { name: 'Approve and save repair total', exact: true }).count(), approvalControl: await page.getByTestId('repair-approval-approve').count(), functionCalls: calls.length, runtime: runtimeCalls.slice(before).map((x) => [x.mode, x.status]) };
      await context.close();
      check('CP4 failed capability loading (runtime configuration 500) -> the application is not started: no save control of either kind, no other function request', r.unavailable === 1 && r.approve === 0 && r.approvalControl === 0 && r.functionCalls === 0 && r.runtime.length === 1, r);
    }

    // Legacy (switch off: the rollback state) path, on the same page served without the alias.
    { const fxA = fixture(); const fxB = fixture(); legacyWrites.length = 0; calls.length = 0;
      const legacy = { write: true, readSession: true, legacy: true };
      const { page, context } = await open(fxA, legacy);
      const approve = page.getByRole('button', { name: 'Approve and save repair total', exact: true });
      await settle(page);
      check('LG1 legacy harness: the disabled UI is rendered (no enabled control, no repair-approval request)', (await page.getByTestId('repair-approval-approve').count()) === 0 && !calls.some((c) => c.fn.startsWith('repair-approval')));
      await completeEstimate(page);
      await onDeal(page, fxB, approve);
      check('LG2 legacy A->B: B opens with a fresh estimate (7 unanswered, $0)', await fresh(page));
      await onDeal(page, fxA, approve);
      check('LG3 legacy A->B->A: A opens fresh too', await fresh(page));
      await completeEstimate(page); const totalA = await shownTotal(page);
      legacyHold = gate(); await approve.click();
      for (let i = 0; i < 50 && legacyWrites.length === 0; i++) await settle(page, 100);
      await onDeal(page, fxB, approve);
      legacyHold.open(); legacyHold = null; await settle(page, 1200);
      check('LG4 legacy save held across A->B then confirmed: it wrote A only, once, with A\'s total; B has no total', legacyWrites.length === 1 && legacyWrites[0].targetId === fxA.opp && oppValue(fxA, F_EST) === totalA && oppValue(fxB, F_EST) === undefined, legacyWrites);
      check('LG5 legacy: B shows no "saved" / "Sent" / error line from A\'s save and stays fresh', (await page.getByText('Repair total saved to this deal').count()) === 0 && (await page.getByText(/^Sent \$/).count()) === 0 && (await fresh(page)));
      await completeEstimate(page);
      await page.evaluate((c) => { window.__iaosNavigate(`/contacts/${c}/underwriting`); [...document.querySelectorAll('button')].find((b) => b.textContent === 'Approve and save repair total')?.click(); }, fxA.contact);
      await page.waitForURL(new RegExp(fxA.contact)); await approve.waitFor(); await settle(page, 1200);
      check('LG6 legacy immediate save during B->A: any write from that task is B\'s own (never A with B\'s answers), A keeps its total, and A opens fresh',
        legacyWrites.slice(1).every((w) => w.targetId === fxB.opp) && oppValue(fxA, F_EST) === totalA && (await fresh(page)), legacyWrites);
      await completeEstimate(page); await pick(page, 1, 'Repair'); const totalA2 = await shownTotal(page);
      await approve.click();
      const saved = await page.getByText('Repair total saved to this deal').first().waitFor({ timeout: 10000 }).then(() => true, () => false);
      await settle(page, 1200);
      check('LG7 legacy same-deal save still works: "Repair total saved", GHL holds it, and the re-read keeps this deal\'s answers',
        saved && oppValue(fxA, F_EST) === totalA2 && (await unanswered(page)) === 0);
      { const { parseRepairApprovalNote } = require(path.join(APP, 'src/lib/repair-approval-ledger.ts'));
        const parsed = legacyNotes.map((n) => ({ contact: n.contact, after: n.after, p: parseRepairApprovalNote(n.body) }));
        const confirmedA = legacyWrites.filter((w) => w.targetId === fxA.opp);
        check('LG8 each confirmed legacy save appended exactly ONE approval note, to that deal\'s contact, for that deal and the saved amount, after its total (underwriting_approve)',
          parsed.length === legacyWrites.length && parsed.every((n, i) => n.p && n.p.kind === 'underwriting_approve' && n.after === i + 1 && n.p.opportunityId === legacyWrites[i].targetId && n.p.amount === legacyWrites[i].value
            && n.contact === (legacyWrites[i].targetId === fxA.opp ? fxA.contact : fxB.contact)) && confirmedA.length >= 2,
          { parsed, legacyWrites }); }
      await context.close();
    }

    // ------------- Brad's acceptance case (Captain 2026-11-21): untouched rows stay "Not asked"; ONE explicit approval ---
    { const LEDGER = require(path.join(APP, 'src/lib/repair-approval-ledger.ts'));
      /** What Seller Call reads for this deal: the ONE shared rule on the deal's GHL value and the contact's notes. */
      const IA = require(path.join(APP, 'netlify/functions/lib/repair-approval-integration.ts'));
      /* Seller Call as the page computes it (Bones R3 ACCEPT): the SAME status read Underwriting shows, mapped by
         repairAuthorityVerdict, into the shared rule. Server readiness: the actual acceptance path's authority. */
      const statusOf = async (fx) => { const r = await statusHandler({ httpMethod: 'GET', headers: { cookie: readCookie() }, queryStringParameters: { opportunityId: fx.opp } }); try { return JSON.parse(r.body); } catch { return null; } };
      const ruleWith = (fx, authority) => { const v = oppValue(fx, F_EST);
        return LEDGER.repairApprovalState({ opportunityId: fx.opp, contactId: fx.contact, oppRepairs: v === undefined || v === null || v === '' ? null : Number(v), seedRepairs: null, notes: ghl.notes.get(fx.contact) || [], authority }); };
      const surfaces = async (fx) => { const st = await statusOf(fx); const sc = ruleWith(fx, LEDGER.repairAuthorityVerdict(st)); const sv = ruleWith(fx, await IA.serverRepairAuthority(fx.opp));
        return { uw: st && st.kind, uwTotal: st && st.total, seller: sc.kind, sellerStage: sc.stage ?? null, sellerAmount: sc.amount ?? null, server: sv.kind, serverStage: sv.stage ?? null, serverAmount: sv.amount ?? null }; };
      const sellerCall = (fx) => { const v = oppValue(fx, F_EST);
        return LEDGER.repairApprovalState({ opportunityId: fx.opp, contactId: fx.contact, oppRepairs: v === undefined || v === null || v === '' ? null : Number(v), seedRepairs: null, notes: ghl.notes.get(fx.contact) || [] }); };
      const evidenceLines = (fx) => (ghl.notes.get(fx.contact) || []).map((x) => x.body).filter((b) => /^IAOS REPAIR APPROVAL EVIDENCE — iaos-repair-approval-evidence-v1\n/.test(b || ''));
      const misc = (page, v) => page.getByTestId('repair-misc-amount').fill(v);
      const roofNotAsked = (page) => page.getByTestId('repair-unanswered-roof').count().then((c) => c === 1);
      const approveOnce = async (page, T) => { const before = saves().length; await T('repair-approval-approve').click({ timeout: 5000 }).catch(() => {}); const ok = await waitText(T('repair-approval-result'), /./, 20000); return { ok, sent: saves().length - before, text: await text(T('repair-approval-result')) }; };

      // AC1-AC5: Brad's screenshot -- Miscellaneous $5,000, Roof "Not asked", every other row Good ($0)
      { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx);
        for (let i = 1; i < ROWS; i++) await pick(page, i, 'Good');
        await misc(page, '5000'); await settle(page);
        check('AC1 Misc $5,000 + Roof "Not asked" + every other row Good: the total is $5,000, Roof still says Not asked (unknown, not in the total), and Approve is ENABLED',
          (await shownTotal(page)) === 5000 && (await roofNotAsked(page)) && (await unanswered(page)) === 1 && !(await T('repair-approval-approve').isDisabled()), { total: await shownTotal(page), unanswered: await unanswered(page) });
        const r = await approveOnce(page, T);
        await waitText(T('repair-approval-status'), CHECKED_EXACT);
        const a = stored(fx);
        check('AC2 ONE click sends ONE save; it verifies ("checked"); GHL holds $5,000 and the approval id; one evidence note; the authority record is COMPLETED',
          r.sent === 1 && /^Recorded repair approval — checked as of /.test(r.text || '') && Number(oppValue(fx, F_EST)) === 5000 && a && a.state === 'COMPLETED' && oppValue(fx, APPROVAL_FIELD) === a.op.opId && notesOf(fx) === 1, { r, ghl: oppValue(fx, F_EST), state: a && a.state, notes: notesOf(fx) });
        const ev = evidenceLines(fx);
        check('AC3 the evidence note is honest about the unanswered row: "Total: 5000" and "Complete: false" (the estimate was approved with Roof not asked)',
          ev.length === 1 && /\nTotal: 5000\n/.test(ev[0]) && /\nComplete: false\n/.test(ev[0]), ev);
        await context.close();
        calls.length = 0; const v = await open(fx); await waitText(v.T('repair-approval-status'), CHECKED_EXACT); await settle(v.page);
        check('AC4 reopening the same deal: "checked", "Recorded repair total: $5,000.", and Roof (with every row: answers are never stored) still says Not asked; nothing sent on reopen',
          CHECKED_EXACT.test(await text(v.T('repair-approval-status'))) && (await text(v.T('repair-approval-recorded-total'))) === recordedLine(5000) && (await roofNotAsked(v.page)) && (await unanswered(v.page)) === ROWS && saves().length === 0,
          { status: await text(v.T('repair-approval-status')), recorded: await text(v.T('repair-approval-recorded-total')), unanswered: await unanswered(v.page) });
        await v.context.close();
        const sc = sellerCall(fx);
        check('AC5 Seller Call\'s shared repairs rule on that deal reads APPROVED at $5,000 (the evidence note is recognised)', sc.kind === 'approved' && sc.amount === 5000, sc);
      }

      // AC6: Miscellaneous is the ONLY answered row
      { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx);
        await misc(page, '5000'); await settle(page);
        const enabled = !(await T('repair-approval-approve').isDisabled()); const un = await unanswered(page);
        const r = await approveOnce(page, T);
        await context.close();
        calls.length = 0; const v = await open(fx); await waitText(v.T('repair-approval-status'), CHECKED_EXACT); await settle(v.page);
        const sc = sellerCall(fx);
        check('AC6 Misc $5,000 as the ONLY answer (all 7 rows Not asked): Approve enabled; one save verifies; GHL $5,000; reopened: checked $5,000, every row Not asked; Seller Call reads approved $5,000',
          enabled && un === ROWS && r.sent === 1 && /^Recorded repair approval — checked as of /.test(r.text || '') && Number(oppValue(fx, F_EST)) === 5000
            && (await text(v.T('repair-approval-recorded-total'))) === recordedLine(5000) && (await unanswered(v.page)) === ROWS && sc.kind === 'approved' && sc.amount === 5000,
          { enabled, un, r, ghl: oppValue(fx, F_EST), sc });
        await v.context.close();
      }

      // AC7: an entirely blank estimate stays unknown -- in the browser and at the server
      { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx);
        const btn = T('repair-approval-approve');
        await btn.click({ force: true }).catch(() => {}); await settle(page);
        const RAI = require(path.join(APP, 'netlify/functions/lib/repair-approval-integration.ts'));
        const server = RAI.recomputeRepairs({}, { description: '', amount: '' });
        check('AC7 an entirely blank estimate: Approve disabled with the provisional headline; a forced click sends nothing; the server recompute refuses it (incomplete); Seller Call reads blank (unknown)',
          (await btn.isDisabled()) && (await text(T('repair-approval-incomplete'))) === PROVISIONAL_HEADLINE && saves().length === 0 && server.kind === 'incomplete' && sellerCall(fx).kind === 'blank',
          { server, sc: sellerCall(fx) });
        await context.close();
      }

      // AC8: an explicitly entered $0 can be approved
      { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx);
        await misc(page, '0'); await settle(page);
        const enabled = !(await T('repair-approval-approve').isDisabled());
        const r = await approveOnce(page, T);
        await context.close();
        const sc = sellerCall(fx);
        check('AC8 an explicit $0 (Misc "0", nothing else answered): Approve enabled; one save verifies; GHL holds 0; Seller Call reads approved at $0',
          enabled && r.sent === 1 && /^Recorded repair approval — checked as of /.test(r.text || '') && Number(oppValue(fx, F_EST)) === 0 && sc.kind === 'approved' && sc.amount === 0, { enabled, r, ghl: oppValue(fx, F_EST), sc });
      }

      // AC9: the SAVE fails (the evidence note write is uncertain) -> says so; the total stays unapproved
      { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx);
        for (let i = 1; i < ROWS; i++) await pick(page, i, 'Good');
        await misc(page, '5000'); await settle(page);
        ghl.reset(); ghl.script([{ kind: 'notePost', status: 500 }]);
        const r = await approveOnce(page, T);
        await waitText(T('repair-approval-status'), SAVING);
        const sf = await surfaces(fx);
        check('AC9 the save fails (evidence note write uncertain, no note id established): "Saving repair estimate…", Approve disabled, no retry; Seller Call and server readiness agree: NOT approved (pending, saving)',
          r.sent === 1 && r.text === SAVING && (await T('repair-approval-approve').isDisabled()) && saves().length === 1 && sf.uw === 'saving' && sf.seller === 'pending' && sf.sellerStage === 'saving' && sf.server === 'pending' && sf.serverStage === 'saving', { r, sf });
        await context.close();
      }

      // AC10: the save lands but VERIFICATION cannot read the evidence back -> never "checked"; the total stays unapproved
      { const fx = fixture(); calls.length = 0; const { page, context, T } = await open(fx);
        await misc(page, '5000'); await settle(page);
        ghl.reset(); ghl.script([{ kind: 'noteGet', hide: true }, { kind: 'noteGet', hide: true }, { kind: 'noteGet', hide: true }, { kind: 'noteGet', hide: true }]);
        const r = await approveOnce(page, T);
        await settle(page, 600);
        const status = await text(T('repair-approval-status'));
        ghl.reset();
        const sf = await surfaces(fx);
        /* CLOSED by Bones R3 ACCEPT (was the 3b97b36 OPEN item): the note and the fields DID land, but verification failed;
           Seller Call and server readiness now read the server's verdict, so all three agree -- pending, never approved. */
        check('AC10 verification fails (the evidence note cannot be read back): result and status "Verification pending", Check again offered, never "checked"; Approve disabled; no retry; Seller Call and server readiness agree: NOT approved (pending)',
          r.sent === 1 && r.text === PENDING && status === PENDING && (await T('repair-approval-check-again').count()) === 1 && (await T('repair-approval-approve').isDisabled()) && saves().length === 1
            && sf.seller === 'pending' && sf.sellerStage === 'verification' && sf.server === 'pending' && sf.serverStage === 'verification', { r, status, sf });
        await context.close();
      }

      /* BR (Bones R3 ACCEPT proof): Brad's main case on the REAL Underwriting page -- Misc $5,000, ALL other rows Not asked,
         ONE Approve -- with a delayed save: the amount PUT's outcome unknown -> Verification pending -> Check again -> GHL
         applies the original PUT AFTER the 60 s margin -> Check again verifies with no second GHL write; reload; Seller Call
         and server readiness agree at every step. */
      { const fx = fixture(); calls.length = 0; ghl.reset(); const { page, context, T } = await open(fx);
        const ghlWrites = () => ghl.log.filter((e) => (e.kind === 'notePost' || e.kind === 'oppPut') && (e.path.includes(fx.opp) || e.path.includes(fx.contact))).length;
        await misc(page, '5000'); await settle(page);
        const before = { unanswered: await unanswered(page), total: await shownTotal(page), enabled: !(await T('repair-approval-approve').isDisabled()) };
        ghl.script([{ kind: 'oppPut', status: 500, noApply: true }]);
        const r = await approveOnce(page, T);
        await waitText(T('repair-approval-status'), PENDING);
        const s1 = await surfaces(fx);
        check('BR1 Misc $5,000, all 7 rows Not asked (unknown, total $5,000), ONE Approve; the amount PUT is uncertain -> result and status "Verification pending", Check again offered, Approve disabled; all three surfaces: pending',
          before.unanswered === ROWS && before.total === 5000 && before.enabled && r.sent === 1 && r.text === PENDING && (await T('repair-approval-check-again').count()) === 1 && (await T('repair-approval-approve').isDisabled())
            && s1.uw === 'pending_verification' && s1.seller === 'pending' && s1.server === 'pending' && ghlWrites() === 2, { before, r, s1 });
        await T('repair-approval-check-again').click(); await waitText(T('repair-approval-recheck-result'), PENDING); await settle(page, 400);
        check('BR2 Check again while GHL still shows the prior values: "Verification pending" (still unapproved), no GHL write, still exactly one save',
          (await text(T('repair-approval-recheck-result'))) === PENDING && (await text(T('repair-approval-status'))) === PENDING && ghlWrites() === 2 && saves().length === 1, await text(T('repair-approval-recheck-result')));
        // GHL applies the ORIGINAL PUT now, after the ownership window (admittedAt + 110 s)
        const put = ghl.log.filter((e) => e.kind === 'oppPut' && e.path.endsWith(`/${fx.opp}`)).pop(); const o = ghl.opps.get(fx.opp);
        for (const f of JSON.parse(put.body).customFields) o.customFields = o.customFields.filter((e) => e.id !== f.id).concat([{ id: f.id, fieldValue: f.field_value }]);
        await afterWindow(async () => { await T('repair-approval-check-again').click(); await waitText(T('repair-approval-status'), CHECKED_EXACT, 20000); });
        await settle(page, 400);
        const s2 = await surfaces(fx);
        check('BR3 after the window, with the late original PUT applied: Check again -> "checked", "Recorded repair total: $5,000.", Check again gone; ZERO further GHL writes (one note POST + one PUT in all); all three surfaces agree: verified $5,000',
          CHECKED_EXACT.test(await text(T('repair-approval-status'))) && (await text(T('repair-approval-recorded-total'))) === recordedLine(5000) && (await T('repair-approval-check-again').count()) === 0 && ghlWrites() === 2
            && s2.uw === 'checked' && s2.uwTotal === 5000 && s2.seller === 'approved' && s2.sellerAmount === 5000 && s2.server === 'approved' && s2.serverAmount === 5000, s2);
        await context.close();
        const v = await open(fx); await waitText(v.T('repair-approval-status'), CHECKED_EXACT); await settle(v.page);
        check('BR4 reload: checked, "Recorded repair total: $5,000.", every row still Not asked (answers are never stored), no Check again', CHECKED_EXACT.test(await text(v.T('repair-approval-status'))) && (await text(v.T('repair-approval-recorded-total'))) === recordedLine(5000) && (await unanswered(v.page)) === ROWS && (await v.T('repair-approval-check-again').count()) === 0);
        await v.context.close();
      }
      // BR5: Brad's main case, first save succeeds: all three surfaces agree right away
      { const fx = fixture(); calls.length = 0; ghl.reset(); const { page, context, T } = await open(fx);
        await misc(page, '5000'); await settle(page);
        const r = await approveOnce(page, T); await waitText(T('repair-approval-status'), CHECKED_EXACT);
        const sf = await surfaces(fx);
        check('BR5 Misc $5,000 with every other row Not asked, ONE Approve, first save verifies: Underwriting checked $5,000, Seller Call and server readiness approved $5,000; one save',
          r.sent === 1 && CHECKED_EXACT.test(r.text || '') && sf.uw === 'checked' && sf.uwTotal === 5000 && sf.seller === 'approved' && sf.sellerAmount === 5000 && sf.server === 'approved' && sf.serverAmount === 5000 && saves().length === 1, sf);
        await context.close();
      }
    }

    check('X1 no page errors or console errors in any scenario', pageErrors.length === 0, pageErrors);
    check('X2 no request left the machine, and every function request was modelled', foreign.length === 0 && offlineBlocked.length === 0 && unmodeled.length === 0, { foreign, offlineBlocked, unmodeled });
  } finally {
    await browser.close().catch(() => {}); await server.close().catch(() => {}); await legacyServer.close().catch(() => {});
    globalThis.fetch = realFetch; await B.close(); await G.close();
  }
}

main().then(() => {
  console.log(`\nB1 repair approval, enabled browser path (offline): ${checks - failures}/${checks} checks passed${failures ? ` (failures=${failures})` : ''}`);
  if (checks < FLOOR) { console.error(`FLOOR only ${checks} checks ran (floor ${FLOOR})`); process.exit(1); }
  process.exit(failures ? 1 : 0);
}, (e) => { console.error('ABORT', e); process.exit(1); });
