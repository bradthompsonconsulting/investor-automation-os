/**
 * B15-26 B1 repair-save completion INTEGRATION -- offline tests.
 *
 * Drives the real handlers (repair-approval-save, repair-approval-status,
 * ghl-write) and the accepted module (blob-authority.ts, unchanged) against
 * loopback fakes: GHL (contacts, opportunities, notes) and the Netlify Blobs
 * API (signing + signed URLs). The module's API-mode Blob calls go through the
 * REAL @netlify/blobs 11.1.0; the environment-context store (claimWrite,
 * lockContact) is an in-memory stand-in, as in the existing handler suites.
 * Every https origin is routed to a loopback fake; anything else is refused.
 * Credentials, ids and sessions are synthetic.
 *
 * Shows the INTEGRATION's behaviour against fakes only. Nothing here proves
 * GHL, Netlify or browser behaviour.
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
/** Literal count of check() executions below (loops expanded by hand); never back-filled from a run. */
const FLOOR = 98; // Bones REVISE on ef7d230 (F8): +8 R3-P (setup, prior_values, exact completion, contrast, 4 parity cases); Bones REVISE on 48a08bf: +3 R3-K, +1 R3-L; R3 (Bones R3 ACCEPT): +31 (R3-B1..R3-J, loops expanded); 49 check() call sites (+V2b, V2c, Captain 2026-11-21) (+S3 omitted customFields) + 4 extra V1 iterations (5 cases) + 2 extra M1 iterations (3 cases)
let checks = 0; let failures = 0;
function check(name, ok, detail) {
  checks += 1; if (!ok) failures += 1;
  console[ok ? 'log' : 'error'](`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`);
}

// ------------------------------------------------------------------ loader ---
const appRequire = Module.createRequire(path.join(APP, 'package.json'));
const realBlobs = appRequire('@netlify/blobs');
const memStore = new Map();
const memBlobStore = {
  async get(key) { return memStore.has(key) ? memStore.get(key) : null; },
  async delete(key) { memStore.delete(key); },
  async setJSON(key, value, options) { if (options && options.onlyIfNew && memStore.has(key)) return { modified: false }; memStore.set(key, value); return { modified: true }; },
};
const EDGE_ORIGIN = 'https://edge-blobs.example.invalid'; const EDGE_SITE = 'site-edge-synthetic';
const blobsShim = {
  ...realBlobs,
  connectLambda: () => {},
  // API mode (siteID + token, the module's authority client) -> the REAL SDK. The save's recorded claim
  // (getStore({ name, fetch })) -> the REAL SDK in edge mode against the loopback edge fake, so the claim's
  // recorder sees real requests. Anything else (ghl-write's claimWrite / lockContact) -> the in-memory stand-in.
  getStore: (opts) => (opts && typeof opts === 'object' && opts.siteID && opts.token ? realBlobs.getStore(opts)
    : opts && typeof opts === 'object' && typeof opts.fetch === 'function' ? realBlobs.getStore({ name: opts.name, fetch: opts.fetch, edgeURL: EDGE_ORIGIN, siteID: EDGE_SITE, token: 'edge-synthetic-token' })
      : memBlobStore),
};
let cfgMode = 'real';
const realCfg = (() => { const m = { exports: {} }; const src = ts.transpileModule(fs.readFileSync(path.join(APP, 'shared', 'repair-approval-config.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText; new Function('module', 'exports', 'require', src)(m, m.exports, (id) => (id === './ghl-config' ? require('./ghl-config-loader.cjs') : require(id))); return m.exports; })();
const APPROVAL_FIELD = 'fldApprovalSynthetic01';
const cfgVariants = {
  enabled: Object.freeze({ ...realCfg.REPAIR_APPROVAL_CONFIG, enabled: true, approvalFieldId: Object.freeze({ test: APPROVAL_FIELD, production: realCfg.REPAIR_APPROVAL_FIELD_NOT_PROVISIONED }), verifyPassDelayMs: 30 }),
  enabledUnprovisioned: Object.freeze({ ...realCfg.REPAIR_APPROVAL_CONFIG, enabled: true, approvalFieldId: Object.freeze({ test: realCfg.REPAIR_APPROVAL_FIELD_NOT_PROVISIONED, production: realCfg.REPAIR_APPROVAL_FIELD_NOT_PROVISIONED }), verifyPassDelayMs: 30 }),
  // The switch OFF with both pins unprovisioned: main ecbfbc7's committed config, and the state a rollback (revert of the enabling commit) restores.
  disabled: Object.freeze({ ...realCfg.REPAIR_APPROVAL_CONFIG, enabled: false, approvalFieldId: Object.freeze({ test: realCfg.REPAIR_APPROVAL_FIELD_NOT_PROVISIONED, production: realCfg.REPAIR_APPROVAL_FIELD_NOT_PROVISIONED }) }),
};
const cfgShim = {
  get REPAIR_APPROVAL_CONFIG() { return cfgMode === 'real' ? realCfg.REPAIR_APPROVAL_CONFIG : cfgVariants[cfgMode]; },
  REPAIR_APPROVAL_FIELD_NOT_PROVISIONED: realCfg.REPAIR_APPROVAL_FIELD_NOT_PROVISIONED,
  REPAIR_APPROVAL_DISABLED: realCfg.REPAIR_APPROVAL_DISABLED,
  // Bones R3 ACCEPT: the ownership window, the REAL function on whichever config this test has selected.
  REPAIR_OWNER_WINDOW_FLOOR_MS: realCfg.REPAIR_OWNER_WINDOW_FLOOR_MS,
  repairOwnerWindowMs: (config) => realCfg.repairOwnerWindowMs(config === undefined ? cfgShim.REPAIR_APPROVAL_CONFIG : config),
  // The REAL predicate, evaluated on whichever config this test has selected.
  repairApprovalActiveFor: (env, config) => (typeof realCfg.repairApprovalActiveFor === 'function' ? realCfg.repairApprovalActiveFor(env, config === undefined ? cfgShim.REPAIR_APPROVAL_CONFIG : config) : false),
};
const originalResolve = Module._resolveFilename;
const originalLoad = Module._load;
Module._resolveFilename = function (name, parent, ...rest) {
  if (name.startsWith('.') && parent) {
    for (const ext of ['.ts', '.tsx']) { const c = path.resolve(path.dirname(parent.filename), name + ext); if (fs.existsSync(c)) return c; }
  }
  return originalResolve.call(this, name, parent, ...rest);
};
/* NEGATIVE CONTROLS for the R3 implementation (R3_MUTATION=<name>; the source is rewritten IN THIS PROCESS ONLY,
   before transpiling; each must make this suite exit 1). Every anchor must match exactly once, else exit 2. */
const R3_MUTATIONS = {
  drop_operation_binding: ['blob-authority.ts', ' || e.opId !== op.opId || e.admittedAt !== op.admittedAt\n    || e.payload.opportunityId !== op.target.opportunityId || e.payload.contactId !== op.target.contactId || e.payload.operator !== op.operator) return { kind: "third", why: "note_binding" };', ' || e.admittedAt !== op.admittedAt\n    || e.payload.opportunityId !== op.target.opportunityId || e.payload.contactId !== op.target.contactId || e.payload.operator !== op.operator) return { kind: "third", why: "note_binding" };'],
  drop_admission_time_binding: ['blob-authority.ts', ' || e.opId !== op.opId || e.admittedAt !== op.admittedAt\n    || e.payload.opportunityId !== op.target.opportunityId || e.payload.contactId !== op.target.contactId || e.payload.operator !== op.operator) return { kind: "third", why: "note_binding" };', ' || e.opId !== op.opId\n    || e.payload.opportunityId !== op.target.opportunityId || e.payload.contactId !== op.target.contactId || e.payload.operator !== op.operator) return { kind: "third", why: "note_binding" };'],
  ignore_owner_window: ['blob-authority.ts', 'const stillOwned = (cfg: { ownerWindowMs: number; now: () => number }, op: AuthorityOp) => cfg.now() <= ownerUntilMs(op, cfg.ownerWindowMs);', 'const stillOwned = (cfg: { ownerWindowMs: number; now: () => number }, op: AuthorityOp) => false && cfg.now() <= ownerUntilMs(op, cfg.ownerWindowMs);'],
  ambiguous_as_committed: ['blob-authority.ts', '  const r = await strongRead(cfg, key, readLimit(cfg, writeCapMs(cfg)));\n  if (r.kind === "unreadable") return { kind: "unknown" };\n  if (r.kind === "present" && r.text === attemptedText) return { kind: "landed", etag: r.etag };', '  return { kind: "landed", etag: pre.etag };\n  const r = await strongRead(cfg, key, readLimit(cfg, writeCapMs(cfg)));\n  if (r.kind === "unreadable") return { kind: "unknown" };\n  if (r.kind === "present" && r.text === attemptedText) return { kind: "landed", etag: r.etag };'],
  uncertain_mismatch_to_review: ['blob-authority.ts', '  if (cur.fields === "uncertain" || m.kind === "stale") return { kind: "pending", reason: m.why };', '  if (m.kind === "stale") return { kind: "pending", reason: m.why };'],
  expired_noted_as_definite: ['blob-authority.ts', 'reason: "owner_expired", fields: "uncertain" };', 'reason: "owner_expired", fields: "definite" };'],
  no_same_deal_precedence: ['repair-approval-ledger.ts', '  if (authority.kind === "unresolved") return { kind: "pending", amount: args.oppRepairs, stage: authority.stage };', ''],
  // Bones REVISE on 48a08bf: the 48a08bf mapping (a current Underwriting evidence mismatch read as "clear") -- R3-J / R3-K must fail.
  mismatch_as_clear: ['repair-approval-ledger.ts', '      return s.reason === "no_recorded_approval" ? { kind: "clear" } : { kind: "unverified" };', '      return s.reason === "no_recorded_approval" || s.reason === "evidence_mismatch" || s.reason === "evidence_ambiguous" ? { kind: "clear" } : { kind: "unreadable" };'],
  approve_on_ghl_alone: ['repair-approval-ledger.ts', '  const acceptTest = authority.kind === "inactive" ? () => true', '  const acceptTest = true ? () => true'],
  // Bones REVISE on ef7d230 (F8): prior-value recognition disabled -- a definite save whose deal still shows its populated
  // admission-time prior pair would read as a THIRD value (needs review) instead of pending/prior_values. R3-P must fail.
  ignore_prior_values: ['blob-authority.ts', '  if (pEst.ok && pAppr.ok && priorDigest(op.target.contactId, pEst.value, pAppr.value) === op.preconditionDigest) return { kind: "stale", why: "prior_values" };', '  if (false) return { kind: "stale", why: "prior_values" };'],
};
const R3_MUTATION = process.env.R3_MUTATION || '';
if (R3_MUTATION && !R3_MUTATIONS[R3_MUTATION]) { console.error(`FAIL  unknown R3 mutation ${R3_MUTATION}`); process.exit(2); }
if (R3_MUTATION) {
  const [file, from] = R3_MUTATIONS[R3_MUTATION];
  const src = fs.readFileSync(path.join(APP, file.startsWith('repair-approval-ledger') ? 'src/lib' : 'netlify/functions/lib', file), 'utf8').replace(/\r\n/g, '\n');
  if (src.split(from).length !== 2) { console.error(`FAIL  R3 mutation ${R3_MUTATION}: STALE ANCHOR in ${file} (exit 2 is not a negative-control result)`); process.exit(2); }
  console.log(`NEGATIVE CONTROL: R3 mutation ${R3_MUTATION}; this run must fail.`);
}
const mutateSource = (filename, text) => {
  if (!R3_MUTATION) return text;
  const [file, from, to] = R3_MUTATIONS[R3_MUTATION];
  return filename.replace(/\\/g, '/').endsWith('/' + file) ? text.replace(/\r\n/g, '\n').replace(from, () => to) : text;
};
for (const ext of ['.ts', '.tsx']) Module._extensions[ext] = (module, filename) => module._compile(ts.transpileModule(mutateSource(filename, fs.readFileSync(filename, 'utf8')), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, resolveJsonModule: true, jsx: ts.JsxEmit.ReactJSX } }).outputText, filename);
let appWriteFetchStub = null; let readFetchStub = null;
class SignInRequiredStub extends Error {}
Module._load = function (name, parent, ...rest) {
  if (name === '@netlify/blobs') return blobsShim;
  if (/repair-approval-config$/.test(name)) return cfgShim;
  if (/\/app-write-session$/.test(name) && appWriteFetchStub) return { appWriteFetch: (...a) => appWriteFetchStub(...a), AppWriteSignInRequired: SignInRequiredStub };
  if (/\/read-session$/.test(name) && readFetchStub) return { readFetch: (...a) => readFetchStub(...a), isReadAuthRefusal: async () => false, ReadUnavailableError: class extends Error {} };
  return originalLoad.call(this, name, parent, ...rest);
};

// --------------------------------------------------------------- environment ---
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

// ------------------------------------------------------------------- fakes ---
function listen(handler) {
  const server = http.createServer((req, res) => { const c = []; req.on('data', (x) => c.push(x)); req.on('end', () => handler(req, res, Buffer.concat(c).toString('utf8'))); });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((q) => server.close(q)) })));
}
const SIGNED_HOST = 'fake-netliblob.s3.us-east-2.amazonaws.com';
function blobFake() {
  const store = new Map(); const signed = new Map(); const log = []; let rules = []; const nth = {}; let etagN = 0;
  const edge = new Map(); const edgeLog = [];
  const take = (stage, method) => { const k = `${stage}:${method}`; nth[k] = (nth[k] || 0) + 1; const r = rules.find((x) => x.stage === stage && x.method === method && (x.n === undefined || x.n === nth[k])); if (r) rules = rules.filter((x) => x !== r); return r; };
  const api = { store, log, edge, edgeLog, script(r) { rules.push(...r); }, reset() { rules = []; for (const k of Object.keys(nth)) delete nth[k]; log.length = 0; edgeLog.length = 0; } };
  api.ready = listen((req, res, body) => {
    const url = new URL(req.url, 'http://x'); const m = req.method;
    if (url.pathname.startsWith(`/${EDGE_SITE}/`)) {
      // Edge-mode receipts (the save's recorded claim and, since main's PR #143, ghl-write's recorded lock/claim): create, read, delete. Logged separately from the authority's requests.
      const key = url.pathname; edgeLog.push({ method: m });
      if (m === 'PUT') { if (req.headers['if-none-match'] === '*' && edge.has(key)) { res.writeHead(412); return res.end(); } const etag = `"x${++etagN}"`; edge.set(key, body); res.writeHead(200, { etag }); return res.end(); }
      if (m === 'GET') { if (!edge.has(key)) { res.writeHead(404); return res.end(); } res.writeHead(200); return res.end(edge.get(key)); }
      // main's repaired lock release (PR #143) deletes through the same edge store; answer like a store does.
      if (m === 'DELETE') { edge.delete(key); res.writeHead(204); return res.end(); }
      res.writeHead(405); return res.end();
    }
    if (url.pathname.startsWith('/api/v1/blobs/')) {
      const rule = take('sign', m); log.push({ stage: 'sign', method: m });
      if (rule && rule.status) { res.writeHead(rule.status); return res.end('{}'); }
      const key = decodeURIComponent(url.pathname.slice('/api/v1/blobs/'.length)).split('/').slice(2).join('/');
      const id = crypto.randomUUID(); signed.set(id, { key, method: m });
      res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ url: `https://${SIGNED_HOST}/signed/${id}` }));
    }
    const sg = signed.get(url.pathname.replace('/signed/', '')); const rule = take('blob', m); log.push({ stage: 'blob', method: m });
    if (!sg || sg.method !== m) { res.writeHead(403); return res.end(); }
    if (rule && rule.status && !rule.applyStatus) { res.writeHead(rule.status); return res.end(); }
    const cur = store.get(sg.key);
    if (m === 'GET') { if (!cur) { res.writeHead(404); return res.end(); } res.writeHead(200, { etag: cur.etag }); return res.end(cur.text); }
    const inm = req.headers['if-none-match']; const im = req.headers['if-match'];
    if ((inm === '*' && cur) || (im && (!cur || cur.etag !== im)) || (!inm && !im)) { res.writeHead(412); return res.end(); }
    const etag = `"e${++etagN}"`; store.set(sg.key, { text: body, etag });
    if (rule && rule.applyStatus) { res.writeHead(rule.applyStatus); return res.end(); }   // applied, reply lost
    res.writeHead(200, { etag }); return res.end();
  });
  return api;
}
function ghlFake() {
  const contacts = new Map(); const opps = new Map(); const notes = new Map(); const log = []; let rules = []; const nth = {}; let noteN = 0;
  const api = { contacts, opps, notes, log, script(r) { rules.push(...r); }, reset() { rules = []; for (const k of Object.keys(nth)) delete nth[k]; log.length = 0; } };
  api.ready = listen(async (req, res, raw) => {
    const url = new URL(req.url, 'http://x'); const m = req.method; const p = url.pathname.split('/').filter(Boolean);
    const kind = p[0] === 'contacts' && p.length === 2 && m === 'GET' ? 'contactGet'
      : p[0] === 'contacts' && p[2] === 'notes' && p.length === 3 && m === 'POST' ? 'notePost'
      : p[0] === 'contacts' && p[2] === 'notes' && p.length === 3 && m === 'GET' ? 'notesList'
      : p[0] === 'contacts' && p[2] === 'notes' && p.length === 4 && m === 'GET' ? 'noteGet'
      : p[0] === 'opportunities' && m === 'GET' ? 'oppGet' : p[0] === 'opportunities' && m === 'PUT' ? 'oppPut' : 'other';
    nth[kind] = (nth[kind] || 0) + 1;
    const rule = rules.find((x) => x.kind === kind && (x.n === undefined || x.n === nth[kind])); if (rule) rules = rules.filter((x) => x !== rule);
    log.push({ kind, method: m, path: url.pathname, auth: req.headers.authorization || null, body: raw });
    if (rule && rule.hold) await rule.hold;   // R3: the request waits (and is applied only) once released
    const send = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(typeof o === 'string' ? o : JSON.stringify(o)); };
    let body = null; try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
    if (kind === 'contactGet') { const c = contacts.get(p[1]); return c ? send(200, { contact: c }) : send(404, {}); }
    if (kind === 'oppGet') { const o = opps.get(p[1]); return o ? send(200, { opportunity: JSON.parse(JSON.stringify(o)) }) : send(404, {}); }
    if (kind === 'oppPut') {
      const o = opps.get(p[1]);
      if (o && body && Array.isArray(body.customFields) && !(rule && rule.status && !rule.apply)) for (const f of body.customFields) o.customFields = o.customFields.filter((e) => e.id !== f.id).concat([{ id: f.id, fieldValue: rule && rule.alter && f.id === rule.alter.id ? rule.alter.value : f.field_value }]);
      return send(rule && rule.status ? rule.status : 200, { opportunity: o });
    }
    if (kind === 'notePost') {
      const note = { id: `note${++noteN}x`, body: body && body.body };
      if (!(rule && rule.status && !rule.apply)) { if (!notes.has(p[1])) notes.set(p[1], []); notes.get(p[1]).push(note); }
      if (rule && rule.respond) return send(201, rule.respond(note));
      return send(rule && rule.status ? rule.status : 201, { note: { ...note, contactId: p[1] } });
    }
    if (kind === 'noteGet') {
      if (rule && rule.hide) return send(404, {});
      for (const [cid, list] of notes) { const x = list.find((e) => e.id === p[3]); if (x) return send(200, { note: { id: x.id, body: rule && rule.body ? rule.body(x.body) : x.body, contactId: rule && rule.contactId ? rule.contactId : cid } }); }
      return send(404, {});
    }
    if (kind === 'notesList') return send(200, { notes: notes.get(p[1]) || [] });
    return send(404, {});
  });
  return api;
}

async function main() {
  const blobs = blobFake(); const ghl = ghlFake();
  const [B, G] = [await blobs.ready, await ghl.ready];
  const realFetch = globalThis.fetch; const blocked = [];
  const MAP = { 'https://services.leadconnectorhq.com': G.origin, 'https://api.netlify.com': B.origin, [`https://${SIGNED_HOST}`]: B.origin, [EDGE_ORIGIN]: B.origin };
  globalThis.fetch = (url, init) => { const u = new URL(String(url)); const o = MAP[u.origin]; if (!o) { blocked.push(u.origin); return Promise.reject(new Error('offline guard: blocked ' + u.origin)); } return realFetch(o + u.pathname + u.search, init); };

  // The save reads the runtime budget from its context (deadline r3 §2); these checks give it a full ~60 s budget.
  const saveRaw = require('../netlify/functions/repair-approval-save.ts').handler;
  const save = (event) => saveRaw(event, { getRemainingTimeInMillis: () => 60_000 });
  const status = require('../netlify/functions/repair-approval-status.ts').handler;
  const ghlWrite = require('../netlify/functions/ghl-write.ts').handler;
  const { issueAppSession } = require('../netlify/functions/lib/app-write-auth.ts');
  const { issueReadSession, appReadConfig } = require('../netlify/functions/lib/app-read-auth.ts');
  const { getConfig } = require('../shared/ghl-config.ts');
  const OM = require('../src/lib/repair-estimation/operator-model.ts');
  const { computeRepairEstimate } = require('../src/lib/repair-estimation/compute.ts');
  const EV = require('../netlify/functions/lib/repair-evidence.ts');
  const BA = require('../netlify/functions/lib/blob-authority.ts');
  const { PROVISIONAL_HEADLINE } = require('../src/lib/provisional-repairs.ts');
  const config = getConfig('test'); const LOC = config.locationId; const F_EST = config.opportunityFacts.repairs;

  const writeToken = () => issueAppSession(OPERATOR).token;
  const readCookie = () => `__Host-iaos_read=${issueReadSession(OPERATOR, appReadConfig()).token}`;
  const saveEvent = (body, o = {}) => ({ httpMethod: o.method || 'POST', isBase64Encoded: false, queryStringParameters: {}, headers: { ...(o.auth === false ? {} : { authorization: `Bearer ${o.token || writeToken()}` }), ...(o.origin === null ? {} : { origin: o.origin || ORIGIN }), ...(o.cookie ? { cookie: o.cookie } : {}) }, body: JSON.stringify(body) });
  const statusEvent = (opportunityId, o = {}) => ({ httpMethod: 'GET', headers: { ...(o.cookie === false ? {} : { cookie: readCookie() }), ...(o.auth ? { authorization: `Bearer ${writeToken()}` } : {}) }, queryStringParameters: { opportunityId } });
  const parse = (r) => { try { return JSON.parse(r.body); } catch { return null; } };

  const complete = () => { const a = {}; OM.OPERATOR_ROWS.forEach((row, i) => { a[row.system] = OM.applyCondition(row, i < 2 ? 'repair' : 'good', OM.EMPTY_ANSWER); }); return a; };
  const expectedTotal = (answers, misc) => OM.operatorEstimate(answers, (lines) => computeRepairEstimate({ lines, property: { squareFeet: null, bathroomCount: null } }), misc).total;
  const MISC = { description: '', amount: '' };
  let n = 0;
  const fixture = () => {
    n += 1; const opp = `oppInteg${String(n).padStart(3, '0')}`; const contact = `contactInteg${String(n).padStart(3, '0')}`;
    ghl.contacts.set(contact, { id: contact, locationId: LOC, customFields: [] });
    ghl.opps.set(opp, { id: opp, locationId: LOC, contactId: contact, pipelineId: config.pipelines.sellerLeads, customFields: [] });
    return { opp, contact, scope: `repair-approval:test:${LOC}:${opp}` };
  };
  const body = (fx, over = {}) => ({ opportunityId: fx.opp, requestId: crypto.randomUUID(), answers: complete(), misc: MISC, ...over });
  const keyOf = (scope) => BA.authorityKey(scope);
  const stored = (fx) => { const s = blobs.store.get(keyOf(fx.scope)); return s ? JSON.parse(s.text) : null; };
  /* Bones R3 ACCEPT: the handlers read Date.now (their authority clients are created per request), so moving it
     forward puts every request after the ownership window (admittedAt + 110 s) without touching the records. */
  const realDateNow = Date.now;
  const afterWindow = async (fn, extraMs = 1_000) => { Date.now = () => realDateNow() + BA.OWNER_WINDOW_FLOOR_MS + extraMs; try { return await fn(); } finally { Date.now = realDateNow; } };
  const writes = () => ghl.log.filter((e) => e.kind === 'notePost' || e.kind === 'oppPut').length;
  const mark = () => ({ g: ghl.log.length, b: blobs.log.length });
  const since = (m) => ({ g: ghl.log.slice(m.g), b: blobs.log.slice(m.b) });
  const reset = () => { ghl.reset(); blobs.reset(); };

  try {
    // ===================================================== COMMITTED SWITCH ===
    { const c = realCfg.REPAIR_APPROVAL_CONFIG; const P = realCfg.repairApprovalActiveFor;
      const seen = { enabled: c.enabled, environments: c.environments, approvalFieldId: c.approvalFieldId, test: P('test'), production: P('production') };
      check('C0 committed switch (the enabling commit): enabled, environments exactly ["test"], the Test pin is the verified field BqncWEZQ6Uim67qBC7xr, the Production pin stays unprovisioned; active for Test only',
        c.enabled === true && JSON.stringify(c.environments) === '["test"]' && c.approvalFieldId.test === 'BqncWEZQ6Uim67qBC7xr' && c.approvalFieldId.production === realCfg.REPAIR_APPROVAL_FIELD_NOT_PROVISIONED && seen.test === true && seen.production === false, seen);
    }
    // ====================================== DISABLED (switch off / rollback) ===
    cfgMode = 'disabled';
    { reset(); const fx = fixture(); const m = mark();
      const r1 = await save(saveEvent(body(fx), { auth: false, origin: null }));
      const r2 = await status(statusEvent(fx.opp, { cookie: false }));
      check('D1 disabled: save and status answer 404 (by iaos-repair-approval-disabled) before auth or any I/O; zero GHL and Blob requests',
        r1.statusCode === 404 && parse(r1).by === 'iaos-repair-approval-disabled' && r2.statusCode === 404 && since(m).g.length === 0 && since(m).b.length === 0, [r1.statusCode, r2.statusCode]);
      const w = await ghlWrite({ httpMethod: 'POST', isBase64Encoded: false, queryStringParameters: {}, headers: { authorization: `Bearer ${writeToken()}`, origin: ORIGIN }, body: JSON.stringify({ operation: 'opportunity.repairs', targetId: fx.opp, requestId: 'legacyReq001', args: { value: 4321 } }) });
      const o = ghl.opps.get(fx.opp);
      check('D2 disabled: the existing ghl-write opportunity.repairs path is unchanged (PUT sent, readback confirmed)', w.statusCode === 200 && parse(w).confirmed === true && o.customFields.some((f) => f.id === F_EST && f.fieldValue === 4321), [w.statusCode, w.body.slice(0, 160)]);
    }
    { const now = fs.readFileSync(path.join(APP, 'src', 'pages', 'UnderwritingWorkspace.tsx'), 'utf8').replace(/\r\n/g, '\n');
      // Baseline = main 6a96960b3b7d5791ecb713936fc845320ad6c730:app/src/pages/UnderwritingWorkspace.tsx, committed as a fixture (CI's
      // checkout is shallow, so git history is not available). Fail closed unless the fixture's git blob id is exactly that file's.
      const BASE_BLOB = '724999cd8d89427b7a2583650ce5b4bc21f1ce69';
      const baseFile = path.join(APP, 'scripts', 'fixtures', 'b15-26-underwriting-workspace-6a96960.tsx.txt');
      const base = fs.existsSync(baseFile) ? fs.readFileSync(baseFile, 'utf8').replace(/\r\n/g, '\n') : '';
      const baseBlob = crypto.createHash('sha1').update(`blob ${Buffer.byteLength(base)}\0`).update(base).digest('hex');
      check('D3a baseline fixture is main 6a96960 UnderwritingWorkspace.tsx (git blob 724999cd…)', baseBlob === BASE_BLOB, baseBlob);
      const OPEN = '        <div style={{ display: "flex", alignItems: "center", gap: "12px", marginTop: "14px", flexWrap: "wrap" }}>\n';
      const a = base.indexOf(OPEN) + OPEN.length; const d = base.indexOf('        <div style={{ marginTop: "12px", fontSize: "11px", color: "#475569", lineHeight: 1.5 }}>\n', a);
      const original = base.slice(a, d); const children = original.slice(0, original.lastIndexOf('        </div>\n'));
      check('D3 disabled UI: the original action-bar JSX is preserved verbatim in the disabled branch, gated only by the server-confirmed capability (approvalActive)',
        baseBlob === BASE_BLOB && children.length > 0 && now.includes('          ) : (\n          <>\n' + children + '          </>\n          )}\n') && /\{approvalActive \? \(\n\s+<RepairApprovalActions/.test(now) && !/REPAIR_APPROVAL_CONFIG/.test(now));
    }
    // =========================================================== AUTHORITY ===
    cfgMode = 'enabled';
    { reset(); const fx = fixture(); const m = mark();
      const unauth = await save(saveEvent(body(fx), { auth: false }));
      const viewOnly = await save(saveEvent(body(fx), { auth: false, cookie: readCookie() }));
      const badOrigin = await save(saveEvent(body(fx), { origin: 'https://evil.example' }));
      // Flip the FIRST signature character (every bit significant; the last base64url char has unused low bits -- found when controls K1/K5 showed A3 flaking).
      const forgedToken = (() => { const p = writeToken().split('.'); p[2] = (p[2][0] === 'A' ? 'B' : 'A') + p[2].slice(1); return p.join('.'); })();
      const forged = await save(saveEvent(body(fx), { token: forgedToken }));
      const st = await status(statusEvent(fx.opp, { cookie: false, auth: true }));
      check('A1 unauthenticated save -> 401; zero requests', unauth.statusCode === 401);
      check('A2 view-only session (read cookie, no write session) -> save 401', viewOnly.statusCode === 401);
      check('A3 wrong origin -> 403; forged write token -> 401', badOrigin.statusCode === 403 && forged.statusCode === 401);
      check('A4 status without a read session (write bearer only) -> 401', st.statusCode === 401);
      check('A5 none of the refused requests reached GHL or Blobs', since(m).g.length === 0 && since(m).b.length === 0, since(m));
    }
    // ======================================================= CONFIGURATION ===
    { reset(); const fx = fixture(); const m = mark();
      cfgMode = 'enabledUnprovisioned';
      const r1 = await save(saveEvent(body(fx)));
      cfgMode = 'enabled';
      const savedTok = process.env.IAOS_REPAIR_AUTHORITY_TOKEN; delete process.env.IAOS_REPAIR_AUTHORITY_TOKEN;
      const r2 = await save(saveEvent(body(fx)));
      process.env.IAOS_REPAIR_AUTHORITY_TOKEN = savedTok;
      check('C1 enabled but repair_approval_id not provisioned -> 503 not_sent (approval_field_not_provisioned)', r1.statusCode === 503 && parse(r1).outcome === 'not_sent' && parse(r1).code === 'approval_field_not_provisioned');
      check('C2 enabled but no authority credentials -> 503 not_sent (authority_credentials_missing)', r2.statusCode === 503 && parse(r2).code === 'authority_credentials_missing');
      check('C3 missing configuration never falls back: zero GHL and Blob requests; no legacy write', since(m).g.length === 0 && since(m).b.length === 0 && writes() === 0);
      const se3 = saveEvent(body(fx)); const te3 = statusEvent(fx.opp); // built under Test: only the handlers see Production
      process.env.IAOS_ENV = 'production';
      const r3 = await save(se3); const s3 = await status(te3);
      process.env.IAOS_ENV = 'test';
      check('C4 Production with the shared switch ON: save and status answer 404 (by iaos-repair-approval-disabled) before auth or any I/O -- the approval path does not exist there', r3.statusCode === 404 && parse(r3).by === 'iaos-repair-approval-disabled' && s3.statusCode === 404 && since(m).g.length === 0 && since(m).b.length === 0, [r3.statusCode, s3.statusCode]);
    }
    // ===================================================== REQUEST SHAPE ===
    for (const [label, over] of [
      ['a client-supplied total', { total: 1 }],
      ['a client-supplied contactId', { contactId: 'contactAttacker' }],
      ['a client-supplied operator', { operator: 'someone@else.invalid' }],
      ['an unknown repair row', { answers: { ...complete(), notARow: { condition: 'good', amount: '0', quantity: '', dirty: false } } }],
      ['an answer with an extra key', { answers: { ...complete(), [OM.OPERATOR_ROWS[0].system]: { condition: 'good', amount: '0', quantity: '', dirty: false, total: 9 } } }],
    ]) {
      reset(); const fx = fixture(); const m = mark();
      const b = { ...body(fx), ...over };
      const r = await save(saveEvent(b));
      check(`V1 ${label} -> 400 not_sent; zero GHL/Blob requests`, r.statusCode === 400 && parse(r).outcome === 'not_sent' && since(m).g.length === 0 && since(m).b.length === 0, [r.statusCode]);
    }
    /* Captain 2026-11-21 (Brad's acceptance case): untouched "Not asked" rows alone no longer block -- such an estimate is
       admitted with complete: false (V2c; the full flow is proven in test-repair-approval-browser.cjs AC1-AC6). What
       stays refused: an ENTIRELY BLANK estimate (V2) and an unresolved row, a condition whose amount was cleared (V2b). */
    { reset(); const fx = fixture(); const m = mark();
      const r = await save(saveEvent(body(fx, { answers: {}, misc: { description: '', amount: '' } })));
      check('V2 an entirely blank estimate (every row Not asked, no Miscellaneous) -> 422 not_sent with "Provisional — repairs incomplete."; never admitted; zero requests', r.statusCode === 422 && parse(r).code === 'incomplete' && parse(r).text === PROVISIONAL_HEADLINE && since(m).g.length === 0 && since(m).b.length === 0);
    }
    { reset(); const fx = fixture(); const m = mark();
      const a = complete(); a[OM.OPERATOR_ROWS[3].system] = { condition: 'repair', amount: '', quantity: '', dirty: true };
      const r = await save(saveEvent(body(fx, { answers: a })));
      check('V2b an unresolved row (a condition whose amount was cleared) -> 422 not_sent "incomplete"; never admitted; zero requests', r.statusCode === 422 && parse(r).code === 'incomplete' && since(m).g.length === 0 && since(m).b.length === 0, [r.statusCode, parse(r)]);
    }
    { const RAI = require('../netlify/functions/lib/repair-approval-integration.ts');
      const one = complete(); delete one[OM.OPERATOR_ROWS[3].system];
      const p1 = RAI.recomputeRepairs(one, MISC), pAll = RAI.recomputeRepairs(complete(), MISC), pMisc = RAI.recomputeRepairs({}, { description: '', amount: '5000' });
      check('V2c one row untouched -> admissible with complete: false; every row answered -> complete: true; Miscellaneous $5,000 alone -> admissible, total 5000, complete: false',
        p1.kind === 'complete' && p1.complete === false && pAll.kind === 'complete' && pAll.complete === true && pMisc.kind === 'complete' && pMisc.total === 5000 && pMisc.complete === false, { p1, pAll, pMisc });
    }
    // =========================================================== HAPPY PATH ===
    { reset(); const fx = fixture(); const m = mark();
      const answers = complete(); const want = expectedTotal(answers, MISC);
      const r = await save(saveEvent(body(fx, { answers })));
      const s = stored(fx); const notes = ghl.notes.get(fx.contact) || []; const o = ghl.opps.get(fx.opp);
      const e = notes[0] ? EV.parseEvidence(notes[0].body) : null;
      check('H1 complete estimate -> 200 verified with "Recorded repair approval — checked as of ..."', r.statusCode === 200 && parse(r).outcome === 'verified' && /^Recorded repair approval — checked as of /.test(parse(r).text), [r.statusCode, r.body.slice(0, 200)]);
      check('H2 the evidence note went to the contact DERIVED from the Opportunity, once', notes.length === 1 && ghl.log.filter((x) => x.kind === 'notePost').every((x) => x.path === `/contacts/${fx.contact}/notes`));
      check('H3 server-derived values: E operator = the authenticated writer; E total = the server recompute; E contact/opportunity = the Opportunity\'s', e && e.payload.operator === OPERATOR && e.payload.total === want && e.payload.contactId === fx.contact && e.payload.opportunityId === fx.opp, e && e.payload);
      check('H4 fields: repair_estimate = recomputed total, repair_approval_id = the admitted opId; A = COMPLETED with that op', s && s.state === 'COMPLETED' && o.customFields.some((f) => f.id === F_EST && f.fieldValue === want) && o.customFields.some((f) => f.id === APPROVAL_FIELD && f.fieldValue === s.op.opId));
      check('H5 no notes-LIST read; every GHL request carried the server credential', since(m).g.every((x) => x.kind !== 'notesList' && x.auth === `Bearer ${process.env.GHL_PRIVATE_API_KEY}`));
      const st = await status(statusEvent(fx.opp));
      check('H6 approval display: status reads "checked" with the same total', st.statusCode === 200 && parse(st).kind === 'checked' && parse(st).total === want && /^Recorded repair approval — checked as of /.test(parse(st).text), parse(st));
    }
    // ============================================================ DUPLICATES ===
    { reset(); const fx = fixture(); const b = body(fx);
      const r1 = await save(saveEvent(b)); const w1 = writes();
      const r2 = await save(saveEvent(b));
      check('DUP1 the same request id submitted twice -> second 409 not_sent (duplicate_request); no further GHL write', r1.statusCode === 200 && r2.statusCode === 409 && parse(r2).code === 'duplicate_request' && writes() === w1, [r1.statusCode, r2.statusCode]);
    }
    { reset(); const fx = fixture();
      const [r1, r2] = await Promise.all([save(saveEvent(body(fx))), save(saveEvent(body(fx)))]);
      const codes = [parse(r1), parse(r2)];
      check('DUP2 two concurrent saves for one opportunity -> exactly one note POST and one PUT; the other refused at admission (scope_blocked, or the conditional-write race: admission_refused), never a second write',
        ghl.log.filter((x) => x.kind === 'notePost').length === 1 && ghl.log.filter((x) => x.kind === 'oppPut').length === 1 && codes.some((c) => c.outcome === 'verified') && codes.some((c) => (c.outcome === 'blocked' && c.code === 'scope_blocked') || (c.outcome === 'not_sent' && c.code === 'admission_refused')), codes);
    }
    // ================================================ UNCERTAIN / UNBOUND ===
    { reset(); const fx = fixture(); ghl.script([{ kind: 'notePost', status: 500, apply: true }]);
      const r = await save(saveEvent(body(fx)));
      const st = await status(statusEvent(fx.opp));
      const w = writes(); const again = await save(saveEvent(body(fx)));
      check('U1 note 500 (uncertain) -> blocked; the save still owns it: "Saving repair estimate…"; fields never sent', r.statusCode === 409 && parse(r).code === 'note_uncertain' && parse(r).text === 'Saving repair estimate…' && ghl.log.filter((x) => x.kind === 'oppPut').length === 0);
      const stx = await afterWindow(() => status(statusEvent(fx.opp)));
      check('U1 stays blocked: status Saving within the window and Needs review after it (R3 ruling case 1: no note id established); a later save is refused (scope_blocked) with no GHL write',
        parse(st).kind === 'saving' && parse(stx).kind === 'needs_review' && parse(again).code === 'scope_blocked' && writes() === w, [parse(st), parse(stx)]);
    }
    { reset(); const fx = fixture(); ghl.script([{ kind: 'notePost', respond: () => ({ note: {} }) }]);
      const r = await save(saveEvent(body(fx)));
      check('U2 note 2xx without a usable id (unbound) -> blocked note_halted; fields never sent; A ADMITTED', parse(r).code === 'note_halted' && ghl.log.filter((x) => x.kind === 'oppPut').length === 0 && stored(fx).state === 'ADMITTED');
    }
    { reset(); const fx = fixture(); ghl.script([{ kind: 'oppPut', status: 500, apply: true }]);
      const r = await save(saveEvent(body(fx)));
      check('U3 fields 500 (uncertain) -> blocked fields_uncertain; no verification read of the note', parse(r).code === 'fields_uncertain' && ghl.log.filter((x) => x.kind === 'noteGet').length === 0);
    }
    // ===================================================== MISMATCH NEVER VERIFIES ===
    for (const [label, rule, want] of [
      ['the bound note body differs by one value', { kind: 'noteGet', body: (b) => b.replace('Line count:', 'Line count: 9') }, 'verify_mismatch'],
      ['the bound note answers on another contact', { kind: 'noteGet', contactId: 'contactElsewhere' }, 'verify_mismatch'],
      ['repair_estimate landed as a different value', { kind: 'oppPut', alter: { id: F_EST, value: 1 } }, 'verify_mismatch'],
    ]) {
      reset(); const fx = fixture(); ghl.script([rule]);
      const r = await save(saveEvent(body(fx)));
      const st = await status(statusEvent(fx.opp));
      /* R3: the owner hands off (VERIFY_PENDING, fields definite); Check again later finds the contradiction and labels
         it needs review (proven in R3 below). Never checked. */
      check(`M1 ${label} -> blocked (${want}); handed off (VERIFY_PENDING, fields definite); display Verification pending, never checked`,
        parse(r).outcome === 'blocked' && parse(r).code === want && parse(r).text === 'Verification pending' && stored(fx).state === 'VERIFY_PENDING' && stored(fx).fields === 'definite' && parse(st).kind === 'pending_verification', [parse(r), parse(st)]);
    }
    // ===================================================== NOT SENT / PENDING ===
    { reset(); const fx = fixture(); blobs.script([{ stage: 'sign', method: 'GET', n: 2, status: 500 }]); // GET signs: 1 = admission read, 2 = the note's D1 read
      const r = await save(saveEvent(body(fx)));
      const s = stored(fx);
      check('N1 note dispatch not_sent (D1 unreadable) -> one zero-send abandonment -> 503 not_sent "Nothing was sent; the save could not start"; A IDLE; no GHL write', r.statusCode === 503 && parse(r).code === 'note_not_sent' && parse(r).error === 'Nothing was sent; the save could not start' && s.state === 'IDLE' && writes() === 0, parse(r));
      const again = await save(saveEvent(body(fx)));
      check('N1 after the release a new approval can be saved and verified', parse(again).outcome === 'verified');
    }
    { reset(); const fx = fixture(); ghl.script([{ kind: 'noteGet', n: 1, hide: true }]);
      const r = await save(saveEvent(body(fx)));
      check('P1 bound note 404 on pass 1 (pending), found on pass 2 -> verified within the one request', parse(r).outcome === 'verified' && ghl.log.filter((x) => x.kind === 'noteGet').length === 2);
    }
    { reset(); const fx = fixture(); ghl.script([1, 2, 3].map((k) => ({ kind: 'noteGet', n: k, hide: true })));
      const r = await save(saveEvent(body(fx)));
      check('P2 bound note 404 on every pass -> blocked (missing after the window); handed off as Verification pending; never verified', parse(r).outcome === 'blocked' && parse(r).text === 'Verification pending' && stored(fx).state === 'VERIFY_PENDING');
    }
    // ============================================================= DISPLAY ===
    { reset(); const fx = fixture();
      const st = await status(statusEvent(fx.opp));
      check('S1 display: no approval and no GHL total -> kind none (nothing claimed)', parse(st).kind === 'none');
      await save(saveEvent(body(fx)));
      ghl.notes.get(fx.contact)[0].body += '\nedited';
      const st2 = await status(statusEvent(fx.opp));
      check('S2 display: completed approval whose note was edited -> "Repair approval could not be verified" (evidence_mismatch), total kept', parse(st2).kind === 'not_verified' && parse(st2).reason === 'evidence_mismatch' && parse(st2).text === 'Repair approval could not be verified' && typeof parse(st2).total === 'number');
    }
    { reset(); const fx = fixture(); delete ghl.opps.get(fx.opp).customFields; const before = ghl.log.length;
      const st = await status(statusEvent(fx.opp));
      check('S3 display: GHL omits customFields on a never-written Opportunity (the B1 Test fixture shape, 2026-10-25) -> 200 kind none, not evidence_ambiguous; the Opportunity was read, nothing written', st.statusCode === 200 && parse(st).kind === 'none' && ghl.log.slice(before).some((e) => e.kind === 'oppGet') && ghl.log.slice(before).every((e) => e.kind !== 'notePost' && e.kind !== 'oppPut'), [st.statusCode, st.body, ghl.log.slice(before).map((e) => e.kind)]);
    }
    // ============================================== LEGACY PATH WHILE ENABLED ===
    { reset(); const fx = fixture();
      const w = await ghlWrite({ httpMethod: 'POST', isBase64Encoded: false, queryStringParameters: {}, headers: { authorization: `Bearer ${writeToken()}`, origin: ORIGIN }, body: JSON.stringify({ operation: 'opportunity.repairs', targetId: fx.opp, requestId: 'legacyReq002', args: { value: 4321 } }) });
      check('L1 enabled: the legacy opportunity.repairs write is refused (409 not_sent) and sends nothing -- no alternate approval path', w.statusCode === 409 && parse(w).outcome === 'not_sent' && ghl.log.length === 0, [w.statusCode, w.body]);
    }
    // ================================== TEST-ONLY SCOPING (Jess, 2026-10-23) ===
    { const P = realCfg.repairApprovalActiveFor; const on = cfgVariants.enabled; const off = cfgVariants.disabled;
      const table = typeof P === 'function' ? [P('test', on), P('production', on), P('staging', on), P(undefined, on), P('TEST', on), P('test', off), P('test', { ...on, environments: [] })] : null;
      check('T1 one predicate: active ONLY with the switch on, IAOS_ENV exactly "test" and listed (production, unknown, absent, wrong case, switch off, unlisted -> inactive)', JSON.stringify(table) === JSON.stringify([true, false, false, false, false, false, false]), table);
    }
    { reset(); const fx = fixture(); const m = mark();
      const se = saveEvent(body(fx)); const te = statusEvent(fx.opp); // built under Test: only the handlers see the unknown environment
      process.env.IAOS_ENV = 'staging';
      const r = await save(se); const s = await status(te);
      process.env.IAOS_ENV = 'test';
      check('T2 unknown environment with the switch ON: save and status answer 404 before auth or any I/O', r.statusCode === 404 && s.statusCode === 404 && since(m).g.length === 0 && since(m).b.length === 0, [r.statusCode, s.statusCode]);
    }
    { const legacyWrite = async (requestId) => { reset(); const fx = fixture();
        const w = await ghlWrite({ httpMethod: 'POST', isBase64Encoded: false, queryStringParameters: {}, headers: { authorization: `Bearer ${writeToken()}`, origin: ORIGIN }, body: JSON.stringify({ operation: 'opportunity.repairs', targetId: fx.opp, requestId, args: { value: 4321 } }) });
        const b = (() => { try { return JSON.parse(w.body); } catch { return null; } })();
        return { status: w.statusCode, outcome: b && b.outcome, confirmed: b && b.confirmed, error: b && b.error, wrote: ghl.opps.get(fx.opp).customFields.some((f) => f.id === F_EST && f.fieldValue === 4321), ghlRequests: ghl.log.length }; };
      process.env.IAOS_ENV = 'production';
      cfgMode = 'disabled'; const committed = await legacyWrite('legacyProdReq01');
      cfgMode = 'enabled'; const switchedOn = await legacyWrite('legacyProdReq02');
      process.env.IAOS_ENV = 'test';
      const same = ['status', 'outcome', 'confirmed', 'error', 'wrote', 'ghlRequests'].every((k) => committed[k] === switchedOn[k]);
      console.log('INFO T3 observed (IAOS_ENV production, ghl-write opportunity.repairs):', JSON.stringify({ committed, switchedOn }));
      check('T3 Production with the shared switch ON keeps its legacy repair save: ghl-write opportunity.repairs behaves exactly as with the switch off, never the approval refusal', same && !/saved through repair approval/.test(String(switchedOn.error)), { committed, switchedOn });
    }
    { cfgMode = 'enabled'; let r;
      try {
        const RC = require('../netlify/functions/iaos-runtime-config.ts'); const GC = require('../shared/ghl-config.ts');
        const body = JSON.parse((await RC.handler({ httpMethod: 'GET' })).body);
        const pay = typeof RC.runtimePayload === 'function' ? RC.runtimePayload : null;
        r = { served: body.repairApproval, restUnchanged: JSON.stringify({ ...body, repairApproval: undefined }) === JSON.stringify(GC.projectRuntimeConfig(getConfig('test'), 'test')),
          production: pay && pay('production').repairApproval, off: pay && pay('test', (env) => realCfg.repairApprovalActiveFor(env, cfgVariants.disabled)).repairApproval,
          committedTest: pay && pay('test', (env) => realCfg.repairApprovalActiveFor(env, realCfg.REPAIR_APPROVAL_CONFIG)).repairApproval,
          committedProduction: pay && pay('production', (env) => realCfg.repairApprovalActiveFor(env, realCfg.REPAIR_APPROVAL_CONFIG)).repairApproval };
      } catch (err) { r = { error: String(err) }; }
      check('T4 iaos-runtime-config serves the SERVER-computed capability: { active: true } in Test with the switch on; { active: false } for Production with the switch on and for the switch off; the committed switch gives Test { active: true } and Production { active: false }; the rest of the payload unchanged',
        !!(r.served && r.served.active === true && r.restUnchanged && r.production && r.production.active === false && r.off && r.off.active === false && r.committedTest && r.committedTest.active === true && r.committedProduction && r.committedProduction.active === false), r);
    }
    // ============================================================== CLIENT ===
    { let seen = null;
      appWriteFetchStub = async (url, init) => { seen = { url, init }; return new Response(JSON.stringify({ outcome: 'verified', total: 1, text: 'x' }), { status: 200 }); };
      readFetchStub = async () => new Response('{}', { status: 503 });
      const C = require('../src/lib/repair-approval-client.ts');
      const a = complete();
      const r = await C.saveRepairApproval('oppClient01', a, MISC, 'reqClient01');
      const sent = JSON.parse(seen.init.body);
      check('CL1 client sends ONLY { opportunityId, requestId, answers, misc } to repair-approval-save (no total, contact or operator)', seen.url === '/.netlify/functions/repair-approval-save' && Object.keys(sent).join() === 'opportunityId,requestId,answers,misc' && r.outcome === 'verified');
      appWriteFetchStub = async () => { throw new Error('network'); };
      const u = await C.saveRepairApproval('oppClient01', a, MISC, 'reqClient02');
      check('CL2 a failed or unreadable save response -> "unknown" with "Do not retry" (never "nothing was sent")', u.outcome === 'unknown' && /Do not retry/.test(u.error));
      const st = await C.fetchRepairApprovalStatus('oppClient01');
      check('CL3 a failed status read -> "unavailable" (never checked)', st.kind === 'unavailable');
      // Browser-suite defect V3/V6: refusals proven to precede any request read as "not sent", nothing else does.
      appWriteFetchStub = async () => { throw new SignInRequiredStub('Sign in for application writes before saving. Your edits have not been submitted.'); };
      const si = await C.saveRepairApproval('oppClient01', a, MISC, 'reqClient03');
      const as401 = (error) => { appWriteFetchStub = async () => new Response(JSON.stringify({ error }), { status: 401 }); return C.saveRepairApproval('oppClient01', a, MISC, 'reqClient04'); };
      const r401 = await as401('Application write sign-in required'); const other401 = await as401('something else');
      check('CL4 no write session (thrown before sending) and the exact save-handler 401 -> not_sent "Sign in…"; any other 401 body stays unknown',
        si.outcome === 'not_sent' && /^Sign in for application writes/.test(si.error) && r401.outcome === 'not_sent' && /^Sign in for application writes/.test(r401.error) && other401.outcome === 'unknown', [si, r401, other401]);
      const A = C.repairApprovalAvailable;
      const avail = typeof A === 'function' ? [A({ repairApproval: { active: true } }), A({}), A(null), A({ repairApproval: null }), A({ repairApproval: { active: 'true' } }), A({ repairApproval: { active: 1 } }), A({ repairApproval: true })] : null;
      check('T5 browser availability is the server capability only: true for { repairApproval: { active: true } }; an absent or malformed capability -> false (the legacy control, which ghl-write refuses wherever the path is active)', JSON.stringify(avail) === JSON.stringify([true, false, false, false, false, false, false]), avail);
    }
    // ============================== R3: pending verification, Check again, three-surface agreement (Bones R3 ACCEPT) ===
    {
      const recheckRaw = require('../netlify/functions/repair-approval-recheck.ts').handler;
      const recheck = (fx) => recheckRaw(saveEvent({ opportunityId: fx.opp, requestId: crypto.randomUUID() }), { getRemainingTimeInMillis: () => 60_000 });
      const IA = require('../netlify/functions/lib/repair-approval-integration.ts');
      const LEDGER = require('../src/lib/repair-approval-ledger.ts');
      const MISC5000 = { description: '', amount: '5000' };
      const brad = (fx, misc = MISC5000) => body(fx, { answers: {}, misc });   // every row Not asked; Miscellaneous only
      const ghlW = (m) => since(m).g.filter((x) => x.kind === 'notePost' || x.kind === 'oppPut').length;
      const ops = (m) => { const b = since(m).b; const g = since(m).g; return { authorityReads: b.filter((x) => x.stage === 'sign' && x.method === 'GET').length, cas: b.filter((x) => x.stage === 'sign' && x.method === 'PUT').length,
        ghlReads: g.filter((x) => x.kind === 'oppGet' || x.kind === 'noteGet' || x.kind === 'contactGet').length, ghlWrites: g.filter((x) => x.kind === 'notePost' || x.kind === 'oppPut').length }; };
      const text = (fx) => (blobs.store.get(keyOf(fx.scope)) || {}).text;
      const oppRepairs = (fx) => { const f = ghl.opps.get(fx.opp).customFields.find((e) => e.id === F_EST); return f ? Number(f.fieldValue) : null; };
      /** What each surface says about this deal, from the SAME records:
       *  Underwriting = repair-approval-status (the page's status read);
       *  Seller Call  = that same status read -> repairAuthorityVerdict -> the shared rule on GHL notes and the deal total;
       *  server       = the actual readiness path's authority (serverRepairAuthority, behind GhlBoundary.repairAuthority) -> the shared rule. */
      const surfaces = async (fx) => {
        const st = parse(await status(statusEvent(fx.opp)));
        const rule = (authority) => LEDGER.repairApprovalState({ opportunityId: fx.opp, contactId: fx.contact, oppRepairs: oppRepairs(fx), seedRepairs: null, notes: ghl.notes.get(fx.contact) || [], authority });
        const seller = rule(LEDGER.repairAuthorityVerdict(st));
        const server = rule(await IA.serverRepairAuthority(fx.opp));
        return { uw: st.kind, uwTotal: st.total ?? null, seller: seller.kind, sellerStage: seller.stage ?? null, sellerAmount: seller.amount ?? null, server: server.kind, serverStage: server.stage ?? null, serverAmount: server.amount ?? null };
      };
      const verifiedAt = (sf, total) => sf.uw === 'checked' && sf.uwTotal === total && sf.seller === 'approved' && sf.sellerAmount === total && sf.server === 'approved' && sf.serverAmount === total;
      const pendingAll = (sf, uwKind, stage) => sf.uw === uwKind && sf.seller === 'pending' && sf.sellerStage === stage && sf.server === 'pending' && sf.serverStage === stage;
      const applyLatePut = (fx) => { const put = ghl.log.filter((e) => e.kind === 'oppPut' && e.path.endsWith(`/${fx.opp}`)).pop(); const b = JSON.parse(put.body); const o = ghl.opps.get(fx.opp);
        for (const f of b.customFields) o.customFields = o.customFields.filter((e) => e.id !== f.id).concat([{ id: f.id, fieldValue: f.field_value }]); };
      const COUNTS = {};

      // ---- Brad's main case, first save succeeds: Misc $5,000, every other row Not asked, ONE approval ----
      { reset(); const fx = fixture(); const m = mark();
        const r = await save(saveEvent(brad(fx)));
        const ev = (ghl.notes.get(fx.contact) || []).map((x) => x.body);
        COUNTS.save_success = ops(m);
        check('R3-B1 Brad\'s main case: Misc $5,000 with ALL other rows Not asked, ONE approval -> verified; exactly one note POST and one amount/approval-id PUT; the record COMPLETED; the evidence says Total 5000, Complete false (untouched rows unknown)',
          parse(r).outcome === 'verified' && parse(r).total === 5000 && ghlW(m) === 2 && stored(fx).state === 'COMPLETED' && ev.length === 1 && ev[0].split('\n').includes('Total: 5000') && ev[0].split('\n').includes('Complete: false'), [parse(r), COUNTS.save_success]);
        const sf = await surfaces(fx);
        check('R3-B1 Underwriting, Seller Call and server readiness AGREE: verified $5,000', verifiedAt(sf, 5000), sf);
        const m2 = mark(); const again = parse(await recheck(fx)); COUNTS.recheck_completed = ops(m2);
        check('R3-B1 Check again on an already COMPLETED deal reports checked $5,000 through the full reader, with zero GHL writes and zero conditional writes', again.outcome === 'checked' && again.total === 5000 && COUNTS.recheck_completed.ghlWrites === 0 && COUNTS.recheck_completed.cas === 0, [again, COUNTS.recheck_completed]);
      }

      // ---- failed verification (the amount PUT's outcome unknown) -> Verification pending -> late PUT after the window -> Check again ----
      { reset(); const fx = fixture(); ghl.script([{ kind: 'oppPut', status: 500 }]);   // sent; GHL answers 500 and does NOT apply it (yet)
        const m = mark(); const r = parse(await save(saveEvent(brad(fx)))); COUNTS.save_fields_uncertain = ops(m);
        check('R3-B2 the amount PUT\'s outcome is unknown -> blocked fields_uncertain, "Verification pending"; handed off VERIFY_PENDING with fields "uncertain"; one note POST and one PUT attempt',
          r.outcome === 'blocked' && r.code === 'fields_uncertain' && r.text === 'Verification pending' && stored(fx).state === 'VERIFY_PENDING' && stored(fx).fields === 'uncertain' && ghlW(m) === 2, [r, stored(fx)]);
        const sf1 = await surfaces(fx);
        check('R3-B2 all three surfaces agree: Verification pending, NOT approved', pendingAll(sf1, 'pending_verification', 'verification'), sf1);
        const t0 = text(fx); const m2 = mark(); const c1 = parse(await recheck(fx)); COUNTS.recheck_pending_prior = ops(m2);
        check('R3-B2 Check again after the explicit hand-off (before the nominal window ends) is allowed: the deal still shows its PRIOR values -> stays pending; zero GHL writes; the record unchanged',
          c1.outcome === 'pending' && c1.text === 'Verification pending' && COUNTS.recheck_pending_prior.ghlWrites === 0 && text(fx) === t0, [c1, COUNTS.recheck_pending_prior]);
        const c2 = parse(await afterWindow(() => recheck(fx)));
        const sf2 = await afterWindow(() => surfaces(fx));
        check('R3-B2 past the 60 s margin, no timeout alone changes it: Check again still pending, every surface still pending, the record unchanged, no GHL write',
          c2.outcome === 'pending' && pendingAll(sf2, 'pending_verification', 'verification') && text(fx) === t0 && ghlW(m) === 2, [c2, sf2]);
        applyLatePut(fx);   // GHL applies the ORIGINAL PUT now -- after the ownership window
        const m3 = mark(); const c3 = parse(await afterWindow(() => recheck(fx))); COUNTS.recheck_verifies = ops(m3);
        const sf3 = await surfaces(fx);
        check('R3-B2 GHL applies the original PUT AFTER the window: Check again verifies the exact original operation -> checked $5,000, COMPLETED, with ZERO further GHL writes (one note POST + one PUT in all)',
          c3.outcome === 'checked' && c3.total === 5000 && stored(fx).state === 'COMPLETED' && COUNTS.recheck_verifies.ghlWrites === 0 && ghlW(m) === 2, [c3, COUNTS.recheck_verifies]);
        check('R3-B2 after Check again all three surfaces agree: verified $5,000 (and on a reload: a fresh status read)', verifiedAt(sf3, 5000) && parse(await status(statusEvent(fx.opp))).kind === 'checked', sf3);
      }

      // ---- ruling case 1: ownership expires with NO recorded note id (ADMITTED) -> Needs review; nothing clears it ----
      { reset(); const fx = fixture(); ghl.script([{ kind: 'notePost', status: 500, apply: true }]);   // the note may have landed; its id is not established
        const r = parse(await save(saveEvent(brad(fx))));
        const t0 = text(fx); const m = mark();
        const within = parse(await recheck(fx)); const stWithin = parse(await status(statusEvent(fx.opp)));
        check('R3-C1 no note id established: "Saving repair estimate…" while the save owns it; a forced Check again makes no mutation (record unchanged, zero GHL writes)',
          r.code === 'note_uncertain' && r.text === 'Saving repair estimate…' && within.outcome === 'saving' && stWithin.kind === 'saving' && text(fx) === t0 && ghlW(m) === 0, [r, within, stWithin]);
        const after = parse(await afterWindow(() => recheck(fx)));
        // the amount and a NEWER Seller Call confirmation appear on the deal: they cannot clear it
        ghl.opps.get(fx.opp).customFields.push({ id: F_EST, fieldValue: 5000 });
        ghl.notes.get(fx.contact).push({ id: 'conf-newer', body: LEDGER.formatRepairApprovalNote({ opportunityId: fx.opp, amount: 5000, kind: 'confirmed_existing', at: new Date(Date.now() + 3_600_000).toISOString(), operator: null }) });
        const sf = await afterWindow(() => surfaces(fx));
        check('R3-C1 after the window: Needs review on every surface (never verified); Check again changes nothing and reads no note list; neither the amount nor a newer Seller Call confirmation clears it',
          after.outcome === 'needs_review' && pendingAll(sf, 'needs_review', 'review') && text(fx) === t0 && !since(m).g.some((x) => x.kind === 'notesList'), [after, sf]);
      }

      // ---- recovered expired NOTED (the owner stopped before its hand-off): fields outcome UNKNOWN, never inferred ----
      { reset(); const fx = fixture(); ghl.script([{ kind: 'oppPut', status: 500 }]); blobs.script([{ stage: 'sign', method: 'PUT', n: 3, status: 500 }]);   // the 3rd authority write (the hand-off) is never sent
        const r = parse(await save(saveEvent(brad(fx))));
        const t0 = text(fx);
        const within = parse(await recheck(fx));
        check('R3-C2 the owner could not hand off: the record stays NOTED; within the window "Saving repair estimate…" and a forced Check again makes no mutation',
          stored(fx).state === 'NOTED' && r.text === 'Saving repair estimate…' && within.outcome === 'saving' && text(fx) === t0, [r, within, stored(fx).state]);
        const stx = parse(await afterWindow(() => status(statusEvent(fx.opp))));
        const m = mark(); const c = parse(await afterWindow(() => recheck(fx))); COUNTS.recheck_from_expired_noted = ops(m);
        check('R3-C2 after the window it is recoverable: "Verification pending"; Check again hands off as owner_expired with fields "uncertain" (never inferred definite) and the prior values keep it pending; zero GHL writes',
          stx.kind === 'pending_verification' && c.outcome === 'pending' && stored(fx).state === 'VERIFY_PENDING' && stored(fx).reason === 'owner_expired' && stored(fx).fields === 'uncertain' && COUNTS.recheck_from_expired_noted.ghlWrites === 0, [stx, c, stored(fx), COUNTS.recheck_from_expired_noted]);
        applyLatePut(fx);
        const c2 = parse(await afterWindow(() => recheck(fx)));
        check('R3-C2 the late original PUT then verifies through Check again: checked $5,000 with no second GHL write', c2.outcome === 'checked' && c2.total === 5000 && ghl.log.filter((x) => x.kind === 'notePost' || x.kind === 'oppPut').length === 2, c2);
      }

      // ---- definite fields, stale read (2xx but not yet visible) -> pending, NOT needs review; then verified ----
      { reset(); const fx = fixture(); ghl.script([{ kind: 'oppPut', status: 200 }]);   // 2xx (definite) but not applied: GHL has not settled
        const r = parse(await save(saveEvent(brad(fx))));
        const c1 = parse(await recheck(fx));
        applyLatePut(fx); const c2 = parse(await recheck(fx));
        check('R3-D1 definite PUT whose values are not yet readable: handed off pending (fields definite); Check again sees the PRIOR values -> pending (never Needs review); once settled -> checked, no further GHL write',
          r.text === 'Verification pending' && stored(fx).state === 'COMPLETED' && c1.outcome === 'pending' && c2.outcome === 'checked' && ghl.log.filter((x) => x.kind === 'oppPut').length === 1, [r, c1, c2]);
      }

      // ---- definite fields + a THIRD value -> Needs review; uncertain fields + third value -> stays pending ----
      { reset(); const fx = fixture(); ghl.script([{ kind: 'oppPut', alter: { id: F_EST, value: 7777 } }]);
        await save(saveEvent(brad(fx))); const c = parse(await recheck(fx)); const sf = await surfaces(fx);
        check('R3-D2 both writes definite and the deal now shows a THIRD value: Check again -> Needs review (HELD_RECOVERY verify_mismatch), not approved on every surface', c.outcome === 'needs_review' && stored(fx).state === 'HELD_RECOVERY' && stored(fx).reason === 'verify_mismatch' && pendingAll(sf, 'needs_review', 'review'), [c, sf]);
      }
      { reset(); const fx = fixture(); ghl.script([{ kind: 'oppPut', status: 500 }]);
        await save(saveEvent(brad(fx)));
        const o = ghl.opps.get(fx.opp); o.customFields = [{ id: F_EST, fieldValue: 7777 }, { id: APPROVAL_FIELD, fieldValue: 'someone-elses-op' }];
        const c = parse(await afterWindow(() => recheck(fx)));
        check('R3-D3 ruling case 2: the amount write\'s outcome unknown and a THIRD value on the deal -> stays Verification pending (no timeout converts it), never checked', c.outcome === 'pending' && stored(fx).state === 'VERIFY_PENDING', [c, stored(fx).state]);
      }

      // ---- R3-P (Bones REVISE on ef7d230, F8): the deal still shows its POPULATED admission-time prior pair ----
      /* Through the public path only: the REAL save reads the deal's prior amount and approval id and admits with the
         save's own preconditionDigest; GHL answers the amount PUT 2xx without applying it, so the owner hands off
         VERIFY_PENDING with fields "definite" and a valid recorded note. Check again must then recognise the PRIOR pair
         (pending, reason prior_values) -- not a third value -- with no GHL write and no conditional write. The reason is
         read from the exported reverifyPending, called exactly as the recheck handler calls it (same client and
         transport construction); priorDigest stays module-private. With prior-value recognition disabled
         (R3_MUTATION=ignore_prior_values) the same read is a third value -> needs review, and R3-P fails. */
      const RAC = require('../shared/repair-approval-config');   // the suite's config shim, as the handlers see it
      const directRecheck = (fx) => {
        const D = RAC.REPAIR_APPROVAL_CONFIG.saveDeadline; const setup = IA.approvalSetup();
        const client = BA.createAuthorityClient({ siteID: setup.siteID, token: setup.token, timeoutMs: D.authorityTimeoutMs, deadline: IA.saveDeadline(Date.now(), 60_000, D), minStartMs: D.minStartMs, ownerWindowMs: RAC.repairOwnerWindowMs() });
        const transport = BA.createProductionTargetTransport({ fieldIds: { repairEstimate: config.opportunityFacts.repairs, repairApprovalId: setup.approvalFieldId }, readTimeoutMs: D.ghlReadTimeoutMs, readFetch: globalThis.fetch });
        return BA.reverifyPending(client, transport, fx.scope, fx.opp);
      };
      /** A deal that already carries a prior pair, saved by the real handler with a definite (2xx, unapplied) PUT. */
      const savedOverPriors = async (priorFields) => {
        reset(); const fx = fixture(); ghl.opps.get(fx.opp).customFields = priorFields.map((f) => ({ ...f }));
        ghl.script([{ kind: 'oppPut', status: 200 }]);
        const r = parse(await save(saveEvent(brad(fx))));
        return { fx, r };
      };
      const PRIOR_MAIN = [{ id: F_EST, fieldValue: 3250.5 }, { id: APPROVAL_FIELD, fieldValue: 'prior-op-approved-01' }];
      { const { fx, r } = await savedOverPriors(PRIOR_MAIN);
        const s0 = stored(fx);
        check('R3-P setup: the real save over a deal showing $3,250.50 / "prior-op-approved-01" hands off VERIFY_PENDING with fields "definite" and a recorded note; its preconditionDigest is the save\'s own digest of that prior pair',
          r.text === 'Verification pending' && s0 && s0.state === 'VERIFY_PENDING' && s0.fields === 'definite' && typeof s0.noteId === 'string' && s0.op.preconditionDigest === IA.preconditionDigest(fx.contact, 3250.5, 'prior-op-approved-01')
          && JSON.stringify(ghl.opps.get(fx.opp).customFields) === JSON.stringify(PRIOR_MAIN), [r, s0 && { state: s0.state, fields: s0.fields }]);
        const t0 = text(fx); const m = mark();
        const d = await directRecheck(fx); COUNTS.recheck_prior_values_direct = ops(m);
        const m2 = mark(); const c = parse(await recheck(fx)); COUNTS.recheck_prior_values = ops(m2);
        check('R3-P Check again while the deal still shows its PRIOR pair: pending, reason prior_values (not a third value / needs review); the handler answers "Verification pending"; the authority record unchanged; ZERO GHL writes and ZERO conditional writes',
          d.kind === 'pending' && d.reason === 'prior_values' && c.outcome === 'pending' && c.text === 'Verification pending' && text(fx) === t0
          && COUNTS.recheck_prior_values_direct.ghlWrites === 0 && COUNTS.recheck_prior_values_direct.cas === 0 && COUNTS.recheck_prior_values.ghlWrites === 0 && COUNTS.recheck_prior_values.cas === 0,
          [d, c, COUNTS.recheck_prior_values_direct, COUNTS.recheck_prior_values]);
        applyLatePut(fx);   // GHL now shows the EXACT current pair: $5,000 and this save's own approval id
        const m3 = mark(); const c3 = parse(await recheck(fx)); COUNTS.recheck_prior_then_exact = ops(m3);
        const g3 = since(m3).g;
        check('R3-P the exact current pair then completes the local record: checked $5,000 through the full read-only reader; COMPLETED with this operation; ZERO GHL writes (GHL reads only) and exactly one conditional write',
          c3.outcome === 'checked' && c3.total === 5000 && stored(fx).state === 'COMPLETED' && stored(fx).op.opId === s0.op.opId
          && COUNTS.recheck_prior_then_exact.ghlWrites === 0 && g3.length > 0 && g3.every((x) => x.kind === 'oppGet' || x.kind === 'noteGet' || x.kind === 'contactGet') && COUNTS.recheck_prior_then_exact.cas === 1,
          [c3, COUNTS.recheck_prior_then_exact]);
      }
      { const { fx } = await savedOverPriors(PRIOR_MAIN);
        ghl.opps.get(fx.opp).customFields = [{ id: F_EST, fieldValue: 7777 }, { id: APPROVAL_FIELD, fieldValue: 'someone-elses-op' }];   // a genuinely DIFFERENT populated pair
        const m = mark(); const c = parse(await recheck(fx));
        check('R3-P contrast: a genuinely different populated pair ($7,777 / "someone-elses-op") with fields definite -> Needs review (HELD_RECOVERY verify_mismatch); ZERO GHL writes',
          c.outcome === 'needs_review' && stored(fx).state === 'HELD_RECOVERY' && stored(fx).reason === 'verify_mismatch' && ops(m).ghlWrites === 0, [c, stored(fx) && stored(fx).state]);
      }
      /* Digest parity across representative raw prior values: $0, cents, an approval id stored as null, an absent approval
         field (both normalise to null) -- each recognised as prior_values with nothing written. */
      for (const [label, priors, est, appr] of [
        ['$0 with an approval id', [{ id: F_EST, fieldValue: 0 }, { id: APPROVAL_FIELD, fieldValue: 'prior-op-zero-02' }], 0, 'prior-op-zero-02'],
        ['cents ($1,234.56) with an approval id', [{ id: F_EST, fieldValue: 1234.56 }, { id: APPROVAL_FIELD, fieldValue: 'prior-op-cents-03' }], 1234.56, 'prior-op-cents-03'],
        ['an amount with the approval id stored as null', [{ id: F_EST, fieldValue: 4100 }, { id: APPROVAL_FIELD, fieldValue: null }], 4100, null],
        ['an amount with no approval field at all', [{ id: F_EST, fieldValue: 12000 }], 12000, null],
      ]) {
        const { fx, r } = await savedOverPriors(priors);
        const t0 = text(fx); const m = mark(); const d = await directRecheck(fx); const o = ops(m);
        const s = stored(fx);
        check(`R3-P parity, ${label}: the save digests the raw prior pair and Check again recognises it -> pending prior_values; record unchanged; zero GHL writes, zero conditional writes`,
          r.text === 'Verification pending' && s && s.fields === 'definite' && s.op.preconditionDigest === IA.preconditionDigest(fx.contact, est, appr)
          && d.kind === 'pending' && d.reason === 'prior_values' && text(fx) === t0 && o.ghlWrites === 0 && o.cas === 0, [r, d, o]);
      }

      // ---- binding: wrong operation / admission time / contact never verify, even with the exact amount on the deal ----
      for (const [label, alterNote] of [
        ['another operation id in the note', (b) => b.replace(/\nOperation: [^\n]+/, '\nOperation: op-forged-0001')],
        ['another admission time in the note', (b) => b.replace(/\nRecorded at: [^\n]+/, '\nRecorded at: 2026-01-01T00:00:00.000Z')],
      ]) {
        reset(); const fx = fixture(); ghl.script([{ kind: 'oppPut', status: 500 }]);
        await save(saveEvent(brad(fx))); applyLatePut(fx);
        const note = ghl.notes.get(fx.contact)[0]; note.body = alterNote(note.body);
        const c = parse(await recheck(fx));
        check(`R3-E ${label} (deal fields exact): never checked -- stays pending (fields uncertain); nothing written`, c.outcome === 'pending' && stored(fx).state === 'VERIFY_PENDING', c);
      }
      { reset(); const fx = fixture(); ghl.script([{ kind: 'oppPut', status: 500 }]);
        await save(saveEvent(brad(fx))); applyLatePut(fx); ghl.script([{ kind: 'noteGet', contactId: 'contactElsewhere' }]);
        const c = parse(await recheck(fx));
        check('R3-E the recorded note answering for another contact: never checked (pending)', c.outcome === 'pending' && stored(fx).state === 'VERIFY_PENDING', c);
      }
      { reset(); const fx = fixture(); const other = fixture(); ghl.script([{ kind: 'oppPut', status: 500 }]);
        await save(saveEvent(brad(fx))); applyLatePut(fx);
        const wrong = parse(await recheck(other));
        check('R3-E Check again for another deal reads only that deal\'s record (none): this deal\'s pending record is untouched', wrong.outcome === 'none' && stored(fx).state === 'VERIFY_PENDING', wrong);
      }

      // ---- $0 and cents, through the late-PUT path ----
      for (const [amount, total] of [['0', 0], ['1234.56', 1234.56]]) {
        reset(); const fx = fixture(); ghl.script([{ kind: 'oppPut', status: 500 }]);
        await save(saveEvent(brad(fx, { description: '', amount }))); applyLatePut(fx);
        const c = parse(await recheck(fx)); const sf = await surfaces(fx);
        check(`R3-F explicit ${amount === '0' ? '$0' : 'cents ($1,234.56)'}: pending, then Check again verifies the EXACT total ${total}; all three surfaces agree`, c.outcome === 'checked' && c.total === total && verifiedAt(sf, total), [c, sf]);
      }

      // ---- same-deal precedence: older AND newer Seller Call confirmations; a prior verified approval; another deal unaffected ----
      { reset(); const done = fixture(); await save(saveEvent(brad(done)));   // a prior VERIFIED approval on deal A ($5,000)
        ghl.script([{ kind: 'oppPut', status: 500 }]);
        const r2 = parse(await save(saveEvent(brad(done, { description: '', amount: '6000' }))));   // a NEW save on the same deal, unresolved
        const at = (ms) => new Date(Date.now() + ms).toISOString();
        ghl.notes.get(done.contact).push({ id: 'c-old', body: LEDGER.formatRepairApprovalNote({ opportunityId: done.opp, amount: 5000, kind: 'confirmed_existing', at: at(-3_600_000), operator: null }) });
        ghl.notes.get(done.contact).push({ id: 'c-new', body: LEDGER.formatRepairApprovalNote({ opportunityId: done.opp, amount: 5000, kind: 'confirmed_existing', at: at(3_600_000), operator: null }) });
        const sf = await surfaces(done);
        const B = fixture(); ghl.opps.get(B.opp).customFields.push({ id: F_EST, fieldValue: 4000 });
        ghl.notes.set(B.contact, [{ id: 'cb', body: LEDGER.formatRepairApprovalNote({ opportunityId: B.opp, amount: 4000, kind: 'confirmed_existing', at: at(0), operator: null }) }]);
        const sfB = await surfaces(B);
        check('R3-G an unresolved NEW save on a deal beats its previous COMPLETED approval and both an OLDER and a NEWER Seller Call confirmation: not approved on every surface',
          r2.text === 'Verification pending' && pendingAll(sf, 'pending_verification', 'verification'), [r2, sf]);
        check('R3-G another deal\'s Seller Call confirmation is unaffected: approved $4,000 on Seller Call and server', sfB.seller === 'approved' && sfB.sellerAmount === 4000 && sfB.server === 'approved', sfB);
      }

      // ---- ambiguous conditional writes and fences ----
      { reset(); const fx = fixture(); blobs.script([{ stage: 'blob', method: 'PUT', n: 2, status: 500 }]);   // the note-record CAS: not applied, reply lost
        const m = mark(); const r = parse(await save(saveEvent(brad(fx)))); COUNTS.save_note_record_ambiguous = ops(m);
        check('R3-H the note-record CAS is ambiguous and NOT applied: classified (still possible) -> ONE fence keeps ADMITTED; the amount is never sent ("Saving repair estimate…")',
          stored(fx).state === 'ADMITTED' && stored(fx).v === 2 && r.text === 'Saving repair estimate…' && since(m).g.filter((x) => x.kind === 'oppPut').length === 0, [r, stored(fx).state, COUNTS.save_note_record_ambiguous]);
      }
      const pendingDeal = async () => { reset(); const fx = fixture(); ghl.script([{ kind: 'oppPut', status: 500 }]); await save(saveEvent(brad(fx))); applyLatePut(fx); blobs.reset(); return fx; };
      { const fx = await pendingDeal(); blobs.script([{ stage: 'blob', method: 'PUT', n: 1, applyStatus: 500 }]);   // Check again's close: applied, reply lost
        const m = mark(); const c = parse(await recheck(fx)); COUNTS.recheck_close_ambiguous_landed = ops(m);
        check('R3-H Check again\'s close CAS ambiguous but APPLIED: re-read finds the exact attempted record (landed) -> checked; no GHL write', c.outcome === 'checked' && stored(fx).state === 'COMPLETED' && COUNTS.recheck_close_ambiguous_landed.ghlWrites === 0, [c, COUNTS.recheck_close_ambiguous_landed]);
      }
      { const fx = await pendingDeal(); blobs.script([{ stage: 'blob', method: 'PUT', n: 1, status: 500 }]);   // not applied
        const v0 = stored(fx).v; const m = mark(); const c = parse(await recheck(fx)); COUNTS.recheck_close_ambiguous_fenced = ops(m);
        const fenced = stored(fx);
        const c2 = parse(await recheck(fx));
        check('R3-H Check again\'s close CAS ambiguous and NOT applied: ONE fence keeps VERIFY_PENDING (v+1, content unchanged) -> pending; the next Check again verifies',
          c.outcome === 'pending' && COUNTS.recheck_close_ambiguous_fenced.cas === 2 && fenced.state === 'VERIFY_PENDING' && fenced.v === v0 + 1 && fenced.fields === 'uncertain' && c2.outcome === 'checked', [c, c2, v0, COUNTS.recheck_close_ambiguous_fenced]);
      }
      { const fx = await pendingDeal(); blobs.script([{ stage: 'blob', method: 'PUT', n: 1, status: 500 }, { stage: 'blob', method: 'PUT', n: 2, status: 500 }]);   // close and its fence both ambiguous
        const t0 = text(fx); const m = mark(); const c = parse(await recheck(fx)); COUNTS.recheck_fence_ambiguous = ops(m);
        check('R3-H an ambiguous fence is UNKNOWN, never success: Check again reports "could not be verified", the record unchanged, no second fence', c.outcome === 'unknown' && text(fx) === t0 && COUNTS.recheck_fence_ambiguous.cas === 2, [c, COUNTS.recheck_fence_ambiguous]);
      }

      // ---- owner / recheck race: the owner's PUT held in flight ----
      { reset(); const fx = fixture(); let release; const held = new Promise((r) => { release = r; });
        ghl.script([{ kind: 'oppPut', hold: held }]);
        const owner = save(saveEvent(brad(fx)));
        for (let i = 0; i < 200 && !ghl.log.some((x) => x.kind === 'oppPut'); i++) await new Promise((r) => setTimeout(r, 10));
        const t0 = text(fx); const during = parse(await recheck(fx)); const t1 = text(fx);
        const overrun = parse(await afterWindow(() => recheck(fx)));   // as if the owner overran its window while its PUT is still in flight
        const afterHandOff = stored(fx).state;
        release();
        const o = parse(await owner);
        const fin = parse(await recheck(fx));
        check('R3-I race: while the owner holds the operation, Check again says "Saving" and changes nothing; a recovery after the window hands off first, and the owner can then NEVER report checked; the next Check again verifies; one note POST + one PUT in all',
          during.outcome === 'saving' && t1 === t0 && overrun.outcome === 'pending' && afterHandOff === 'VERIFY_PENDING' && o.outcome === 'blocked' && fin.outcome === 'checked' && ghl.log.filter((x) => x.kind === 'notePost' || x.kind === 'oppPut').length === 2, [during, overrun, o, fin]);
      }
      // ---- a raw COMPLETED record is never enough: the full reader must pass ----
      { reset(); const fx = fixture(); await save(saveEvent(brad(fx)));
        const o = ghl.opps.get(fx.opp); o.customFields = o.customFields.map((f) => (f.id === APPROVAL_FIELD ? { ...f, fieldValue: 'edited-in-ghl' } : f));   // someone edits the approval id
        const sf = await surfaces(fx);
        check('R3-J COMPLETED record but the full reader no longer validates (approval id edited in GHL): Underwriting not checked; Seller Call and server readiness: UNVERIFIED (pending, could not be verified) -- never approved on the evidence note alone',
          stored(fx).state === 'COMPLETED' && sf.uw === 'not_verified' && sf.seller === 'pending' && sf.sellerStage === 'unverifiable' && sf.server === 'pending' && sf.serverStage === 'unverifiable', sf);
      }
      // ---- a Test evidence note with NO authority record: the note alone never approves ----
      { reset(); const fx = fixture(); ghl.opps.get(fx.opp).customFields.push({ id: F_EST, fieldValue: 5000 });
        const pl = EV.validatePayload({ opportunityId: fx.opp, contactId: fx.contact, operator: OPERATOR, total: 5000, complete: false, lineCount: 8, basisDigest: 'c'.repeat(64) });
        ghl.notes.set(fx.contact, [{ id: 'orphan-evidence', body: EV.renderEvidence({ opId: 'op-orphan-0001', admittedAt: new Date(Date.now() - 3_600_000).toISOString() }, pl) }]);
        const sf = await surfaces(fx);
        check('R3-L a strictly valid Test evidence note for $5,000 with NO authority record (reader: no recorded approval): Underwriting not checked; Seller Call and server readiness NOT approved (unconfirmed) -- the note alone never approves',
          sf.uw === 'not_verified' && sf.seller === 'unconfirmed' && sf.server === 'unconfirmed', sf);
      }
      // ---- Bones REVISE on 48a08bf, his exact case on the REAL handlers ----
      { reset(); const fx = fixture();
        const early = new Date(Date.now() - 86_400_000).toISOString();
        ghl.notes.set(fx.contact, [{ id: 'bones-confirm', body: LEDGER.formatRepairApprovalNote({ opportunityId: fx.opp, amount: 5000, kind: 'confirmed_existing', at: early, operator: null }) }]);
        const r = parse(await save(saveEvent(brad(fx))));   // the CURRENT $5,000 Underwriting approval
        const sf0 = await surfaces(fx);
        const o = ghl.opps.get(fx.opp); o.customFields = o.customFields.map((f) => (f.id === APPROVAL_FIELD ? { ...f, fieldValue: 'approval-id-changed' } : f));
        const m = mark();
        const st = parse(await status(statusEvent(fx.opp)));
        const sf = await surfaces(fx);
        const rc = parse(await recheck(fx));
        check('R3-K Bones\'s case: an EARLIER $5,000 Seller Call confirmation, then a CURRENT $5,000 Underwriting approval (verified: all three agree $5,000)',
          r.outcome === 'verified' && verifiedAt(sf0, 5000), [r, sf0]);
        check('R3-K ...then the approval id changed in GHL: the reader answers exactly not_verified / evidence_mismatch / $5,000; Underwriting, Seller Call and server readiness ALL unverified (the earlier confirmation does not re-approve it)',
          st.kind === 'not_verified' && st.reason === 'evidence_mismatch' && st.total === 5000 && sf.uw === 'not_verified' && sf.seller === 'pending' && sf.sellerStage === 'unverifiable' && sf.server === 'pending' && sf.serverStage === 'unverifiable', [st, sf]);
        check('R3-K Check again on it never re-approves (the record is COMPLETED; the full reader does not validate): "could not be verified"; ZERO GHL writes and ZERO conditional writes since the change',
          rc.outcome === 'unknown' && ops(m).ghlWrites === 0 && ops(m).cas === 0 && stored(fx).state === 'COMPLETED', [rc, ops(m)]);
      }
      console.log(`INFO R3 operation counts (actual, per path): ${JSON.stringify(COUNTS)}`);
    }
    check('hygiene: no request left loopback', blocked.length === 0, blocked);
  } finally {
    globalThis.fetch = realFetch; await B.close(); await G.close();
  }
}

main().then(() => {
  console.log(`\nB1 repair approval integration: ${checks - failures}/${checks} checks passed${failures ? ` (failures=${failures})` : ''}`);
  if (checks < FLOOR) { console.error(`FLOOR only ${checks} checks ran (floor ${FLOOR})`); process.exit(1); }
  process.exit(failures ? 1 : 0);
}, (e) => { console.error('ABORT', e); process.exit(1); });
