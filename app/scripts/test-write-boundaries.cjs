/** INV-95 offline handler regressions. Every outbound call is intercepted. */
const receiptShim = require('./lib/receipt-recorder-shim.cjs'); // the repaired receipt helpers' recorded fetch (test-only)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const APP = path.resolve(__dirname, '..');
const originalResolve = Module._resolveFilename;
const originalLoad = Module._load;
const receipts = new Map();
const receiptEtags = new Map();
let receiptEtagSeq = 0;
// Gate-review closure -- PR #85 live failure. A SEPARATE map for raw
// artifact-upload bytes, additive only: ghl-write.ts's own receipt
// usage (JSON via setJSON/get) is completely untouched below.
const rawBlobs = new Map();
const rawBlobsMetadata = new Map();
let blobCalls = 0, blobConnections = 0;
const realBlobs = require('@netlify/blobs');
delete process.env.NETLIFY_BLOBS_CONTEXT;
const lambdaHeaders = {
  'x-nf-site-id': 'offline-site', 'x-nf-deploy-id': 'offline-deploy'
};
const lambdaBlobs = Buffer.from(JSON.stringify({
  url: 'https://blobs.example.invalid', token: 'offline-blob-fixture'
})).toString('base64');
Module._resolveFilename = function(name, parent, ...rest) {
  if (name.startsWith('.') && parent) {
    const candidate = path.resolve(path.dirname(parent.filename), name + '.ts');
    if (fs.existsSync(candidate)) return candidate;
  }
  return originalResolve.call(this, name, parent, ...rest);
};
Module._extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
Module._load = function(name, ...rest) {
  if (name === '@netlify/blobs') return receiptShim.wrap({
    connectLambda: event => { blobConnections++; realBlobs.connectLambda(event); },
    getStore: () => { blobCalls++; realBlobs.getStore('iaos-write-receipts'); return ({
      async get(key, options) {
        if (options?.type === 'arrayBuffer') { const v = rawBlobs.get(key); return v ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : null; }
        return receipts.get(key) ?? null;
      },
      async set(key, value, options) { rawBlobs.set(key, Buffer.isBuffer(value) ? value : Buffer.from(value)); if (options?.metadata) rawBlobsMetadata.set(key, options.metadata); },
      async delete(key) { receipts.delete(key); rawBlobs.delete(key); rawBlobsMetadata.delete(key); },
      async setJSON(key, value, options) {
        if (options?.onlyIfNew && receipts.has(key)) return { modified: false };
        if (options?.onlyIfMatch !== undefined && receiptEtags.get(key) !== options.onlyIfMatch) return { modified: false };
        receipts.set(key, value); const etag = 'etag-' + (++receiptEtagSeq); receiptEtags.set(key, etag); return { modified: true, etag };
      },
      async getMetadata(key) { if (!rawBlobs.has(key)) return null; return { etag: 'fixture-etag', metadata: rawBlobsMetadata.get(key) ?? {} }; },
      async getWithMetadata(key, options) {
        if (options?.type === 'json') return receipts.has(key) ? { data: receipts.get(key), etag: receiptEtags.get(key) } : null;
        if (!rawBlobs.has(key)) return null;
        const v = rawBlobs.get(key);
        const data = options?.type === 'arrayBuffer' ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v;
        return { data, etag: 'fixture-etag', metadata: rawBlobsMetadata.get(key) ?? {} };
      },
      async list(options) {
        const prefix = options?.prefix ?? '';
        const blobs = [...rawBlobs.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key, etag: 'fixture-etag' }));
        return { blobs, directories: [] };
      },
    }); } });
  return originalLoad.call(this, name, ...rest);
};
process.env.IAOS_ENV = 'test';
process.env.IAOS_APP_WRITE_GOOGLE_CLIENT_ID = 'offline-client';
process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN = 'https://proof.example.invalid';
process.env.IAOS_APP_WRITE_BRAD_EMAILS = 'brad@example.invalid';
process.env.IAOS_APP_WRITE_SESSION_SECRET = 'offline-fixture-only-not-a-real-secret';
process.env.GHL_PRIVATE_API_KEY = 'offline-fixture';
process.env.GHL_API_TOKEN = 'offline-fixture';
// Read authority (lib/app-read-auth.ts): its own settings, never the write ones.
process.env.IAOS_APP_READ_GOOGLE_CLIENT_ID = 'offline-read-client';
process.env.IAOS_APP_READ_SESSION_SECRET = 'offline-read-fixture-only-not-a-real-secret';
process.env.IAOS_APP_READ_BRAD_EMAILS = 'brad@example.invalid';
process.env.IAOS_APP_READ_ALLOWED_ORIGIN = 'https://proof.example.invalid';
const auth = require('../netlify/functions/lib/app-write-auth.ts');
const contracts = require('../netlify/functions/lib/write-contracts.ts');
const { getConfig } = require('../shared/ghl-config.ts');
const config = getConfig('test');
// B15-04: committed Test now carries the evaluation read budget (ENABLED, 100). This suite's subject is not the
// budget (test-supplemental-read-budget.cjs covers it), so its Test config pins the counter OFF explicitly.
{ const cfg = require('../shared/ghl-config.ts'); config.supplementalReadBudget = { enabled: cfg.SUPPLEMENTAL_READ_BUDGET_DISABLED, budgetId: 'offline-disabled', ceiling: 0 }; }
const boundaryLib = {...require('../netlify/functions/lib/ghl-write-boundary.ts'),...require('../netlify/functions/lib/write-receipts.ts')};
const contact = { id: 'fixture-contact', locationId: config.locationId, customFields: [], tags: [], phone: '+15555550101' };
const opportunity = { id: 'fixture-opportunity', contactId: contact.id, locationId: config.locationId, customFields: [] };
let notes = [], calls = [], writes = 0, omitReadback = false;
let inv104Seed = [];   // INV-104: the deal's readiness decision, seen by the server's fresh notes read only (never counted)
const INV104 = require('./lib/inv104-readiness-fixture.cjs');
// B15-13: field ids the fixture accepts in a PUT but does not apply, so a readback can be mixed.
const dropReadback = new Set();
const task = { id: 'fixture-task', contactId: contact.id, completed: false };
const reply = data => ({ ok: true, status: 200, json: async () => structuredClone(data), text: async () => JSON.stringify(data) });
global.fetch = async (url, init = {}) => {
  const parsed = new URL(url); const pathname = parsed.pathname; const method = init.method || 'GET';
  calls.push({ pathname, method });
  assert.equal(parsed.origin, 'https://services.leadconnectorhq.com', 'no external network');
  if (pathname === `/contacts/${contact.id}/notes`) {
    if (method === 'POST') { writes++; const note = { id: `note-${notes.length}`, body: JSON.parse(init.body).body }; notes.push(note); return reply({ note }); }
    return reply({ notes: [...inv104Seed, ...notes] });
  }
  if (pathname === `/locations/${config.locationId}/customValues`) return reply(INV104.policyReply([]));   // INV-104: the policy read
  if (pathname === `/contacts/${contact.id}/tasks/${task.id}`) return reply({ task });
  if (pathname === `/contacts/${contact.id}/tasks/${task.id}/completed`) { writes++; task.completed = true; return reply({}); }
  const object = pathname === `/contacts/${contact.id}` ? contact : pathname === `/opportunities/${opportunity.id}` ? opportunity : null;
  if (!object) throw new Error('Unexpected mocked request: ' + pathname);
  if (method === 'PUT') {
    writes++;
    const putBody = JSON.parse(init.body);
    if ('dndSettings' in putBody || 'dnd' in putBody) throw new Error('IAOS must never write DND (B14-12): ' + JSON.stringify(Object.keys(putBody)));
    if (!omitReadback) for (const field of putBody.customFields) {
      if (dropReadback.has(field.id)) continue;
      object.customFields = object.customFields.filter(f => f.id !== field.id);
      if (field.field_value !== '' && field.field_value !== null) object.customFields.push({ id: field.id, [object === contact ? 'value' : 'fieldValue']: field.field_value });
    }
  }
  return reply(object === contact ? { contact } : { opportunity });
};
const handler = require('../netlify/functions/ghl-write.ts').handler;
const uploadHandler = require('../netlify/functions/ghl-executed-artifact-upload.ts').handler;
// Board 15 / PR #126 stacked server PR: a Current Offer write needs a durable
// reservation (current-offer-barrier.ts) before it can be sent.
const barrierHandler = require('../netlify/functions/current-offer-barrier.ts').handler;
/* Board 15 / PR #131: a call result is sent only as the bound result attempt of
   a durable call-log OPERATION (approved lifecycle v3, lib/call-log-barrier.ts).
   An earlier case may have left an operation open: it is first finished through
   the server's own next actions (Check again), with its original derived ids.
   Returns the new operation's result request id. */
const callLogHandler = require('../netlify/functions/call-log-barrier.ts').handler;
let openCallLogOp = null;
async function reserveCallLog(result) {
  const headers = { ...lambdaHeaders, origin: process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN, authorization: `Bearer ${auth.issueAppSession('brad@example.invalid').token}` };
  const action = async (b) => JSON.parse((await callLogHandler({ blobs: lambdaBlobs, httpMethod: 'POST', headers, body: JSON.stringify(b) })).body);
  for (let i = 0; openCallLogOp && i < 6; i++) {
    const v = await action({ action: 'resume', contactId: contact.id, operationId: openCallLogOp });
    if (v.state !== 'open' || v.next.action !== 'send') break;
    const args = v.next.slot === 'note' ? { body: v.body } : { value: '2026-10-06T12:00:00.000Z' };
    const done = await handler(event(v.next.slot === 'note' ? 'note.create' : 'contact.lastCallAttempt', contact.id, args, v.next.requestId));
    assert.equal(done.statusCode, 200, done.body);
  }
  const op = require('node:crypto').randomUUID();
  const res = await action({ action: 'begin', contactId: contact.id, operationId: op, result, body: `Call (reported by Brad in IAOS): ${result}` });
  assert.equal(res.state, 'reserved', JSON.stringify(res));
  openCallLogOp = op;
  return `${op}-result-1`;
}
async function reserveFollowUpCallback(requestId) {
  const steps = [{ step: 'callback', requestId }, { step: 'callback_note', requestId: requestId + '-cbn' }, { step: 'touch', requestId: requestId + '-tch' }, { step: 'note', requestId: requestId + '-out' }];
  const res = await barrierHandler({ blobs: lambdaBlobs, httpMethod: 'POST', headers: { ...lambdaHeaders, origin: process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN, authorization: `Bearer ${auth.issueAppSession('brad@example.invalid').token}` }, body: JSON.stringify({ action: 'begin', opportunityId: opportunity.id, purpose: 'follow_up', steps }) });
  assert.equal(res.statusCode, 200, res.body);
}
async function reserveOffer(requestId) {
  // A previous case may have left a reservation with never-sent steps: reconcile withdraws them.
  await barrierHandler({ blobs: lambdaBlobs, httpMethod: 'POST', headers: { ...lambdaHeaders, origin: process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN, authorization: `Bearer ${auth.issueAppSession('brad@example.invalid').token}` }, body: JSON.stringify({ action: 'reconcile', opportunityId: opportunity.id }) });
  const res = await barrierHandler({ blobs: lambdaBlobs, httpMethod: 'POST', headers: { ...lambdaHeaders, origin: process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN, authorization: `Bearer ${auth.issueAppSession('brad@example.invalid').token}` }, body: JSON.stringify({ action: 'begin', opportunityId: opportunity.id, purpose: 'blur', steps: [{ step: 'offer', requestId }] }) });
  assert.equal(res.statusCode, 200, res.body);
}
let count = 0;
function check(name, fn) { return Promise.resolve().then(fn).then(() => { count++; console.log('PASS ' + name); }); }
let sequence = 0;
function event(operation, targetId, args, requestId = `request-${++sequence}`) {
  return { blobs: lambdaBlobs, httpMethod: 'POST', headers: { ...lambdaHeaders, origin: process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN, authorization: `Bearer ${auth.issueAppSession('brad@example.invalid').token}` }, body: JSON.stringify({ operation, targetId, args, requestId }) };
}
(async () => {

  await check('valid Lambda context initializes real SDK Blob access', async () => {
    delete process.env.NETLIFY_BLOBS_CONTEXT;
    const before = blobConnections;
    const e = event('note.create', contact.id, {body:'Lambda fixture'});
    assert.equal((await handler(e)).statusCode, 200);
    assert.equal(blobConnections, before + 1);
    let reads = 0;
    const store = realBlobs.getStore({name:'iaos-write-receipts',
      fetch: async (url, init) => {
        assert.equal(new URL(url).origin, 'https://blobs.example.invalid');
        assert.equal(init.method, 'get');
        reads++;
        return new Response(JSON.stringify({fixture:true}));
      }
    });
    assert.deepEqual(await store.get('fixture', {type:'json'}), {fixture:true});
    assert.equal(reads, 1);
  });
  for (const [label, mutate] of [
    ['missing', e => { delete e.blobs; }],
    ['invalid base64/JSON', e => { e.blobs = '%%%'; }],
    ['null JSON', e => { e.blobs = Buffer.from('null').toString('base64'); }],
    ['missing token', e => {
      e.blobs = Buffer.from(JSON.stringify({url:'https://blobs.example.invalid'}))
        .toString('base64');
    }],
    ['missing site', e => { delete e.headers['x-nf-site-id']; }]
  ]) await check('Lambda context fails closed: ' + label, async () => {
    // Seed a previous invocation to ensure bad context cannot reuse its access.
    realBlobs.connectLambda(event('note.create', contact.id, {body:'seed'}));
    const e = event('note.create', contact.id, {body:'must not write'});
    mutate(e);
    const before = {writes, receipts:[...receipts]};
    const result = await handler(e);
    assert.equal(result.statusCode, 409);
    assert.deepEqual(JSON.parse(result.body), {
      error:'Write refused or unconfirmed; refresh and inspect before retrying'
    });
    assert.deepEqual({writes, receipts:[...receipts]}, before);
  });

  // ============================================================
  // Gate-review closure -- PR #85 unattributable-409 diagnostics. The
  // response shapes/status codes asserted above and below must remain
  // byte-identical; this block additionally proves the new
  // console.error side channel fires on both 409 branches, carries only
  // correlation/error metadata, and never leaks the request body, note
  // contents, or the bearer token.
  // ============================================================
  {
    const originalConsoleError = console.error;
    function captureConsoleError(run) {
      const calls = [];
      console.error = (...args) => { calls.push(args); };
      return Promise.resolve().then(run)
        .finally(() => { console.error = originalConsoleError; })
        .then(() => calls);
    }
    function parsedLog(logCalls) {
      assert.equal(logCalls.length, 1, 'exactly one console.error call, got ' + logCalls.length);
      const [prefix, payload] = logCalls[0];
      assert.equal(prefix, '[ghl-write]');
      return JSON.parse(payload);
    }

    await check('generic Error 409 is logged with correlation/error metadata, response unchanged', async () => {
      realBlobs.connectLambda(event('note.create', contact.id, {body:'seed'}));
      const secretNoteBody = 'must-not-appear-in-logs — sensitive note contents';
      const e = event('note.create', contact.id, {body: secretNoteBody}, 'diagnostics-generic-request');
      delete e.blobs;
      const before = {writes, receipts:[...receipts]};
      const logCalls = await captureConsoleError(async () => {
        const result = await handler(e);
        assert.equal(result.statusCode, 409);
        assert.deepEqual(JSON.parse(result.body), {error:'Write refused or unconfirmed; refresh and inspect before retrying'});
      });
      assert.deepEqual({writes, receipts:[...receipts]}, before);
      const logged = parsedLog(logCalls);
      assert.equal(logged.requestId, 'diagnostics-generic-request');
      assert.equal(logged.operation, 'note.create');
      assert.equal(logged.isWriteUncertain, false);
      assert.equal(typeof logged.errorName, 'string');
      assert.equal(typeof logged.errorMessage, 'string');
      const serialized = JSON.stringify(logged);
      assert.equal(serialized.includes(secretNoteBody), false);
      assert.equal(serialized.includes(e.headers.authorization), false);
      assert.equal(serialized.toLowerCase().includes('bearer'), false);
    });

    await check('WriteUncertain 409 is logged with correlation/error metadata, response unchanged', async () => {
      const release = await boundaryLib.lockContact(contact.id);
      const secretValue = 'must-not-appear-in-logs-either';
      const e = event('contact.propertyNotes', contact.id, {value: secretValue}, 'diagnostics-writeuncertain-request');
      const before = writes;
      let logCalls;
      try {
        logCalls = await captureConsoleError(async () => {
          const result = await handler(e);
          assert.equal(result.statusCode, 409);
          const body = JSON.parse(result.body);
          assert.equal(body.outcome, 'indeterminate');
          assert.equal(typeof body.error, 'string');
        });
      } finally { await release(); }
      assert.equal(writes, before);
      const logged = parsedLog(logCalls);
      assert.equal(logged.requestId, 'diagnostics-writeuncertain-request');
      assert.equal(logged.operation, 'contact.propertyNotes');
      assert.equal(logged.isWriteUncertain, true);
      assert.equal(typeof logged.errorName, 'string');
      assert.equal(typeof logged.errorMessage, 'string');
      const serialized = JSON.stringify(logged);
      assert.equal(serialized.includes(secretValue), false);
    });

    await check('successful write logs nothing', async () => {
      const e = event('note.create', contact.id, {body:'quiet success fixture'});
      const logCalls = await captureConsoleError(async () => {
        const result = await handler(e);
        assert.equal(result.statusCode, 200, result.body);
      });
      assert.deepEqual(logCalls, []);
    });
  }

  for (const [label, status, mutate] of [
    ['method', 405, e => { e.httpMethod = 'GET'; }],
    ['auth', 401, e => { delete e.headers.authorization; }],
    ['origin', 403, e => { e.headers.origin = 'https://wrong.example.invalid'; }],
    ['JSON', 400, e => { e.body = '{'; }],
    ['operation', 400, e => {
      e.body = JSON.stringify({operation:'retired',targetId:contact.id,
        requestId:'offline-rejected',args:{}});
    }]
  ]) await check('rejection precedes Lambda/Blob access: ' + label, async () => {
    const e = event('note.create', contact.id, {body:'must not write'});
    delete e.blobs;
    mutate(e);
    const before = [calls.length, writes, blobCalls, blobConnections];
    assert.equal((await handler(e)).statusCode, status);
    assert.deepEqual([calls.length, writes, blobCalls, blobConnections], before);
  });

  // Origin failures must not instantiate Blob storage or call GHL.
  const approvedOrigin = process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN;
  for (const origin of [
    undefined, '', 'null', 'https://wrong.example.invalid',
    approvedOrigin + '.attacker.invalid', approvedOrigin + '/',
    approvedOrigin + '/path', approvedOrigin + '?x=1',
    approvedOrigin + '#fragment', approvedOrigin + ':443',
    'http://proof.example.invalid', 'https://user@proof.example.invalid',
    ' https://proof.example.invalid', approvedOrigin + ', ' + approvedOrigin,
    ['https://proof.example.invalid'], 'not a URL',
    // Gate-review closure, PR #85 deploy-preview origin repair -- sibling
    // Netlify sites, lookalike hostnames, and malformed variants of the
    // deploy-preview pattern must all still refuse.
    'https://deploy-preview-85--iaos-app.netlify.app',
    'https://deploy-preview-85--investor-automation-os.netlify.app',
    'https://deploy-preview-85--iaos-app-test.netlify.app.attacker.invalid',
    'https://deploy-preview-85--iaos-app-test.netlify.app/',
    'https://deploy-preview-85--iaos-app-test.netlify.app:443',
    'http://deploy-preview-85--iaos-app-test.netlify.app',
    'https://deploy-preview-85--iaos-app-testx.netlify.app',
    'https://xdeploy-preview-85--iaos-app-test.netlify.app',
    'https://deploy-preview-0--iaos-app-test.netlify.app',
    'https://deploy-preview-01--iaos-app-test.netlify.app',
    'https://deploy-preview---iaos-app-test.netlify.app',
    'https://deploy-preview-85-iaos-app-test.netlify.app',
    'https://branch-deploy--iaos-app-test.netlify.app',
  ]) {
    await check('Origin rejected: ' + JSON.stringify(origin), async () => {
      const e = event('note.create', contact.id, {body:'must not write'});
      if (origin === undefined) delete e.headers.origin;
      else e.headers.origin = origin;
      const before = [calls.length, blobCalls, writes, blobConnections];
      assert.equal((await handler(e)).statusCode, 403);
      assert.deepEqual([calls.length, blobCalls, writes, blobConnections], before);
    });
  }

  // ============================================================
  // Gate-review closure -- PR #85 deploy-preview origin repair. The
  // narrow, reusable exception: the `iaos-app-test` site's own deploy
  // previews, Test-only, full end-to-end through the real handler
  // (process.env.IAOS_ENV is already "test" throughout this file).
  // ============================================================
  for (const previewOrigin of [
    'https://deploy-preview-85--iaos-app-test.netlify.app', // the exact PR #85 origin that was observed refused
    'https://deploy-preview-42--iaos-app-test.netlify.app', // a different numeric preview, proving the pattern is reusable, not a one-off literal
  ]) {
    await check('Origin accepted (Test-only deploy preview): ' + previewOrigin, async () => {
      const e = event('note.create', contact.id, { body: 'deploy preview write' });
      e.headers.origin = previewOrigin;
      const before = writes;
      assert.equal((await handler(e)).statusCode, 200);
      assert.equal(writes, before + 1);
    });
  }

  {
    const { requireAppWriteOrigin, IAOS_APP_TEST_DEPLOY_PREVIEW_ORIGIN } = require('../netlify/functions/lib/app-write-origin.ts');
    const previewOrigin = 'https://deploy-preview-85--iaos-app-test.netlify.app';
    const baseEnv = { IAOS_APP_WRITE_ALLOWED_ORIGIN: approvedOrigin, IAOS_ENV: 'test' };
    const eventWithOrigin = (origin) => ({ headers: { origin } });

    await check('IAOS_APP_TEST_DEPLOY_PREVIEW_ORIGIN matches the exact PR #85 origin', async () => {
      assert.equal(IAOS_APP_TEST_DEPLOY_PREVIEW_ORIGIN.test(previewOrigin), true);
    });
    await check('requireAppWriteOrigin accepts the deploy-preview origin directly when IAOS_ENV=test', async () => {
      requireAppWriteOrigin(eventWithOrigin(previewOrigin), baseEnv); // must not throw
    });
    await check('requireAppWriteOrigin refuses the SAME deploy-preview origin OUTSIDE Test (IAOS_ENV=production)', async () => {
      assert.throws(() => requireAppWriteOrigin(eventWithOrigin(previewOrigin), { ...baseEnv, IAOS_ENV: 'production' }), /Write origin refused/);
    });
    await check('requireAppWriteOrigin refuses the SAME deploy-preview origin when IAOS_ENV is unset', async () => {
      assert.throws(() => requireAppWriteOrigin(eventWithOrigin(previewOrigin), { IAOS_APP_WRITE_ALLOWED_ORIGIN: approvedOrigin }), /Write origin refused/);
    });
    await check('requireAppWriteOrigin still accepts the explicitly configured origin when IAOS_ENV=test (existing behavior fully preserved)', async () => {
      requireAppWriteOrigin(eventWithOrigin(approvedOrigin), baseEnv); // must not throw
    });
  }

  for (const headers of [
    {Origin: approvedOrigin},
    {multi: {Origin:[approvedOrigin, approvedOrigin]}},
    {multi: {origin:[approvedOrigin], Origin:[approvedOrigin]}},
    {multi: {origin:[]}},
  ]) await check('ambiguous Origin refused ' + JSON.stringify(headers), async()=>{
    const e = event('note.create',contact.id,{body:'must not write'});
    if (headers.multi) e.multiValueHeaders = headers.multi;
    else Object.assign(e.headers,headers);
    const before = [calls.length,blobCalls,writes,blobConnections];
    assert.equal((await handler(e)).statusCode,403);
    assert.deepEqual([calls.length,blobCalls,writes,blobConnections],before);
  });
  for (const setting of [undefined,'','*','https://*.example.invalid',
    approvedOrigin+'/',approvedOrigin+',https://other.example.invalid']) {
    await check('invalid origin configuration fails closed '+setting,async()=>{
      const e=event('note.create',contact.id,{body:'must not write'});
      if(setting===undefined)delete process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN;
      else process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN=setting;
      const before=[calls.length,blobCalls,writes,blobConnections];
      try {
        assert.equal((await handler(e)).statusCode,403);
        assert.deepEqual([calls.length,blobCalls,writes,blobConnections],before);
      } finally {process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN=approvedOrigin;}
    });
  }
  for(const origin of [approvedOrigin,undefined,'https://wrong.example.invalid']){
    await check('unauthenticated retains 401 with Origin '+origin,async()=>{
      const e=event('note.create',contact.id,{body:'must not write'});
      e.headers=origin?{origin}:{};
      const before=[calls.length,blobCalls,writes,blobConnections];
      assert.equal((await handler(e)).statusCode,401);
      assert.deepEqual([calls.length,blobCalls,writes,blobConnections],before);
    });
  }
  await check('approved Origin reaches payload gate without upstream access',async()=>{
    const e=event('note.create',contact.id,{body:'must not write'});
    e.body='{';
    const before=[calls.length,blobCalls,writes,blobConnections];
    assert.equal((await handler(e)).statusCode,400);
    assert.deepEqual([calls.length,blobCalls,writes,blobConnections],before);
  });
  await check('capitalized Origin with consistent multi header writes note only',async()=>{
    const e=event('note.create',contact.id,{body:'origin fixture'});
    e.headers.Origin=e.headers.origin; delete e.headers.origin;
    e.multiValueHeaders={Origin:[approvedOrigin]};
    const before=calls.length;
    assert.equal((await handler(e)).statusCode,200);
    assert.deepEqual(calls.slice(before).filter(c=>c.method!=='GET'),
      [{pathname:'/contacts/'+contact.id+'/notes',method:'POST'}]);
  });

  await check('missing configuration fails closed', () => assert.throws(() => auth.appAuthConfig({})));
  await check('authorized application identity verifies', () => assert.equal(auth.requireAppWriter(event('', '', {})), 'brad@example.invalid'));
  await check('expired session refused', () => { const token = auth.issueAppSession('brad@example.invalid', process.env, Date.now() - 1000000).token; assert.throws(() => auth.requireAppWriter({ headers: { authorization: `Bearer ${token}` } })); });
  await check('voice audience refused even with valid app signature', () => {
    const crypto = require('node:crypto'); const parts = auth.issueAppSession('brad@example.invalid').token.split('.');
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url')); claims.aud = 'iaos-voice'; parts[1] = Buffer.from(JSON.stringify(claims)).toString('base64url'); parts[2] = crypto.createHmac('sha256', process.env.IAOS_APP_WRITE_SESSION_SECRET).update(parts.slice(0,2).join('.')).digest('base64url');
    assert.throws(() => auth.requireAppWriter({ headers: { authorization: `Bearer ${parts.join('.')}` } }));
  });
  await check('concurrent contact mutation refused until prior operation completes',async()=>{const release=await boundaryLib.lockContact(contact.id);const before=writes;assert.equal((await handler(event('contact.propertyNotes',contact.id,{value:'blocked'}))).statusCode,409);assert.equal(writes,before);await release();});
  const googleClaims={iss:'https://accounts.google.com',aud:process.env.IAOS_APP_WRITE_GOOGLE_CLIENT_ID,email:'brad@example.invalid',email_verified:true,exp:Math.floor(Date.now()/1000)+60};
  await check('Google-verified allowlisted application identity',async()=>assert.equal(await auth.googleAppIdentity('synthetic',async()=>reply(googleClaims)),'brad@example.invalid'));
  for(const [field,value] of [['aud','voice-client'],['email','other@example.invalid'],['email_verified',false],['iss','untrusted'],['exp',0]])await check('Google rejects invalid '+field,async()=>assert.rejects(()=>auth.googleAppIdentity('synthetic',async()=>reply({...googleClaims,[field]:value}))));
  const cases = [
    ['contact.lastCallAttempt', {value:'2026-09-18T01:00:00.000Z'}], ['contact.callback',{value:'2026-09-19T01:00:00.000Z'}],
    ['contact.propertyNotes',{value:'synthetic note'}], ['contact.arv',{value:250000}], ['contact.disposition',{value:'No Answer'}],
    ['contact.routing',{value:'Stay in Cold Outreach'}], ['contact.dispositionAt',{value:'2026-09-18T01:00:00.000Z'}], ['contact.occupancy',{value:'Vacant'}],
    ['contact.callLogResult',{value:'Spoke with Seller'}], ['contact.explicitCallback',{value:'2026-09-19T01:00:00.000Z'}],
    ['opportunity.askingPrice',{value:100000}], ['opportunity.arv',{value:250000}],
    ['opportunity.currentOffer',{value:110000}], ['opportunity.assignmentMode',{value:'Standard'}],
    ['opportunity.underwriting',{endBuyerMaxPrice:150000,sellerMAO:130000,assignmentMode:'Standard'}],
    ['note.create',{body:'synthetic operator note'}], ['task.complete',{taskId:task.id}],
  ];
  // Labels come from the governed model, not an invented fixture option.
  const mode = require('../src/lib/underwriting/resolver-types.ts').ASSIGNMENT_MODE_OPTIONS[0][0];
  cases.find(c=>c[0]==='opportunity.assignmentMode')[1].value=mode;
  cases.find(c=>c[0]==='opportunity.underwriting')[1].assignmentMode=mode;
  await check('an unreserved Current Offer write is refused before sending (outcome not_sent, nothing written)', async () => {
    const before = writes;
    const res = await handler(event('opportunity.currentOffer', opportunity.id, {value:110000}));
    assert.equal(res.statusCode, 409); assert.equal(JSON.parse(res.body).outcome, 'not_sent'); assert.equal(writes, before);
  });
  // B15-26 B1: repair approval is active in Test (shared/repair-approval-config.ts), so the approval path is the ONLY
  // repair-total writer there and the legacy opportunity.repairs write is refused before sending. Its Production/switch-off
  // behaviour is covered by test-repair-approval-integration.cjs (D2, T3).
  await check('opportunity.repairs is refused in Test while repair approval is active (409 not_sent, nothing written)', async () => {
    const before = writes;
    const res = await handler(event('opportunity.repairs', opportunity.id, {value:25000}));
    assert.equal(res.statusCode, 409); assert.equal(JSON.parse(res.body).outcome, 'not_sent'); assert.equal(writes, before);
  });
  for(const [op,args] of cases) await check('retained '+op, async () => {
    let requestId = `request-${++sequence}`;
    if (op === 'opportunity.currentOffer') await reserveOffer(requestId);
    // PR #126 stacked server PR: the Seller Call Follow-Up callback is reserved-only.
    if (op === 'contact.callback') await reserveFollowUpCallback(requestId);
    // PR #131: the call result is reserved-only (durable call-log ownership).
    if (op === 'contact.callLogResult') requestId = await reserveCallLog(args.value);
    const res=await handler(event(op, op.startsWith('opportunity.')||op.startsWith('contract.')?opportunity.id:contact.id,args,requestId)); assert.equal(res.statusCode,200,res.body); assert.notEqual(JSON.parse(res.body).confirmed,false);
  });
  // B14-12 recording-only call log: the operation-specific boundary.
  await check('call log: contact.callLogResult plans iaos_call_disposition only, for every call-log result', () => {
    assert.deepEqual(contracts.callLogResults, ['No Answer', 'Voicemail', 'Spoke with Seller', 'Follow Up', 'Not Interested', 'Incorrect Number']);
    for (const v of contracts.callLogResults) assert.deepEqual(contracts.planWrite('contact.callLogResult', { value: v }, config).fields.map((f) => f.id), [config.fields.callDisposition], v);
  });
  await check('call log: values outside the call-log list are refused', () => {
    for (const v of ['Requested Appointment', 'Do Not Call', '', 'spoke with seller', 'Long-Term Nurture']) assert.throws(() => contracts.planWrite('contact.callLogResult', { value: v }, config), undefined, JSON.stringify(v));
  });
  await check('call log: nothing can ride along (no routing, no timestamp, no extra key)', () => {
    assert.throws(() => contracts.planWrite('contact.callLogResult', { value: 'No Answer', routing: 'Long-Term Nurture' }, config));
    assert.throws(() => contracts.planWrite('contact.callLogResult', { value: 'No Answer', dispositionAt: '2026-10-02T00:00:00.000Z' }, config));
  });
  await check('explicit callback: the same two callback fields as contact.callback, set or clear, nothing else', () => {
    for (const value of ['2026-10-09T19:30:00.000Z', null]) {
      assert.deepEqual(contracts.planWrite('contact.explicitCallback', { value }, config).fields.map((f) => f.id), contracts.planWrite('contact.callback', { value }, config).fields.map((f) => f.id));
    }
    assert.throws(() => contracts.planWrite('contact.explicitCallback', { value: 'tomorrow' }, config));
    assert.throws(() => contracts.planWrite('contact.explicitCallback', { value: null, note: 'x' }, config));
  });
  // B14-12 Do Not Call, simplified (Brad, 2026-10-04): no reason, no note, no DNC write of any
  // kind. Brad sets Do Not Disturb in GHL itself; IAOS only reads it. The fixture above throws
  // on any PUT carrying dndSettings or dnd. A note shaped like the retired DNC note is now an
  // ordinary note: ghl-write applies no DND check to it.
  await check('Do Not Call: no DNC-specific note handling remains (the retired note text is an ordinary note; no DND read gates it)', async () => {
    const before = notes.length;
    const res = await handler(event('note.create', contact.id, { body: 'Do Not Call (recorded by Brad in IAOS): retired wording\nAt verification, GHL showed calls, SMS and email suppressed.' }));
    assert.equal(res.statusCode, 200, res.body);
    assert.notEqual(JSON.parse(res.body).by, 'iaos-dnc-not-held');
    assert.equal(notes.length, before + 1);
  });
  await check('contact.dnc no longer exists: refused as an unknown operation before any GHL call', async () => {
    const before = calls.length;
    const res = await handler(event('contact.dnc', contact.id, { confirm: 'DO_NOT_CALL' }));
    assert.equal(res.statusCode, 400, res.body);
    assert.equal(calls.length, before);
  });
  await check('call log: the webhook list is unchanged and does not gain Spoke with Seller', () => {
    assert.deepEqual(contracts.dispositions, ['No Answer', 'Voicemail', 'Follow Up', 'Requested Appointment', 'Not Interested', 'Incorrect Number']);
  });
  await check('call log handler: an unreserved call result is refused before sending (not_sent, nothing written)', async () => {
    const before = writes;
    const res = await handler(event('contact.callLogResult', contact.id, { value: 'Not Interested' }));
    assert.equal(res.statusCode, 409); assert.equal(JSON.parse(res.body).outcome, 'not_sent'); assert.equal(writes, before);
  });
  await check('call log handler: the result lands; iaos_call_routing and iaos_disposition_at are not touched', async () => {
    const val = (id) => contact.customFields.find((f) => f.id === id)?.value;
    const before = { routing: val(config.fields.callRouting), at: val(config.fields.dispositionAt) };
    const requestId = await reserveCallLog('Not Interested');
    const res = await handler(event('contact.callLogResult', contact.id, { value: 'Not Interested' }, requestId));
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(val(config.fields.callDisposition), 'Not Interested');
    assert.deepEqual({ routing: val(config.fields.callRouting), at: val(config.fields.dispositionAt) }, before);
  });
  await check('existing named operations keep their own rules (contact.disposition still refuses Spoke with Seller)', () => {
    assert.throws(() => contracts.planWrite('contact.disposition', { value: 'Spoke with Seller' }, config));
    assert.deepEqual(contracts.planWrite('contact.dispositionAt', { value: '2026-10-02T00:00:00.000Z' }, config).fields.map((f) => f.id), [config.fields.dispositionAt]);
  });
  const arvNote=require('../src/lib/arv-persist.ts').formatArvApprovalNote({kind:'approved',amount:250000,recommendedArv:250000,revision:3},{approvedAt:'2026-09-04T20:00:00.000Z',operator:'Brad Thompson',opportunityId:opportunity.id,evidenceState:'HIGH',reconciliationOutcome:'RECOMMENDED',acceptedCompCount:4,searchLevel:'STANDARD',source:{kind:'PROPSTREAM_COMPARABLE_CSV',version:'propstream-comparable-csv-v1',fileName:'synthetic.csv',importedAt:'2026-09-04T19:00:00.000Z'}});
  await check('retained ARV approval with existing Brad display name',async()=>{const res=await handler(event('note.create',contact.id,{body:arvNote}));assert.equal(res.statusCode,200,res.body);});
  await check('ARV ledger cannot claim a different amount',async()=>{const before=writes;assert.equal((await handler(event('note.create',contact.id,{body:arvNote.replace('Approved ARV: 250000','Approved ARV: 1')}))).statusCode,409);assert.equal(writes,before);});
  /* B15-25 Phase 2 (Jess RULING 2026-10-30): the Deal Calculation note is registered and refused unless the committed
     switch is ENABLED -- committed DISABLED is asserted first; only an in-memory copy is enabled, then restored. */
  { const dc=require('../src/lib/deal-calculation-carrier.ts'); const cfgLib=require('../shared/ghl-config.ts'); const rc=require('../src/lib/seller-call-readiness-carriers.ts');
    const calcNote=()=>dc.formatDealCalculationNote({opportunityId:opportunity.id,saved:new Date().toISOString(),operator:'brad',supersedes:dc.latestDealCalculationForOpportunity(notes,opportunity.id)?.saved??null,propertyIdentity:rc.latestPropertyIdentityNoteForOpportunity(notes,opportunity.id)?.at??null,arvInput:250000,repairsQuick:30000,testPrice:150000,assignmentMode:'profit_share',manualAmount:null,basis:dc.basisFromOpportunityFields(opportunity.customFields,{arv:config.opportunityFacts.arv,repairs:config.opportunityFacts.repairs,currentOffer:config.opportunityFacts.currentOffer})});
    await check('B15-25: committed Test carries DEAL_CALCULATION_SAVE_DISABLED; a valid Deal Calculation note is refused and nothing is sent',async()=>{assert.equal(config.dealCalculationSave.enabled,cfgLib.DEAL_CALCULATION_SAVE_DISABLED);const before=writes;assert.equal((await handler(event('note.create',contact.id,{body:calcNote()}))).statusCode,409);assert.equal(writes,before);});
    await check('B15-25: with only the in-memory switch ENABLED, the same valid note is sent exactly once',async()=>{const saved=config.dealCalculationSave.enabled;config.dealCalculationSave.enabled=cfgLib.DEAL_CALCULATION_SAVE_ENABLED;try{const before=writes;const res=await handler(event('note.create',contact.id,{body:calcNote()}));assert.equal(res.statusCode,200,res.body);assert.equal(writes,before+1);}finally{config.dealCalculationSave.enabled=saved;}});
    await check('B15-25: a malformed or undeclared IAOS DEAL note is refused before send (reserved prefix)',async()=>{const saved=config.dealCalculationSave.enabled;config.dealCalculationSave.enabled=cfgLib.DEAL_CALCULATION_SAVE_ENABLED;try{const before=writes;assert.equal((await handler(event('note.create',contact.id,{body:calcNote().replace('Status: working calculation (not approved)','Status: approved')}))).statusCode,409);assert.equal((await handler(event('note.create',contact.id,{body:'IAOS DEAL CALCULATION -- forged'}))).statusCode,409);assert.equal(writes,before);}finally{config.dealCalculationSave.enabled=saved;}});
  }
  for(const [name,mutate,status] of [
    ['extra envelope field',r=>({...r,method:'PUT'}),400], ['arbitrary operation',r=>({...r,operation:'workflow.execute'}),400],
    ['extra field',r=>({...r,args:{value:'x',pipelineStageId:'injected'}}),400], ['path traversal',r=>({...r,targetId:'../other'}),400],
    ['wrong identity',r=>({...r,targetId:'other-contact'}),409],
  ]) await check('reject '+name,async()=>{const e=event('contact.propertyNotes',contact.id,{value:'x'});e.body=JSON.stringify(mutate(JSON.parse(e.body)));const before=writes;assert.equal((await handler(e)).statusCode,status);assert.equal(writes,before);});
  await check('unauthenticated request makes zero upstream calls',async()=>{const e=event('contact.propertyNotes',contact.id,{value:'x'});e.headers={};const before=calls.length;assert.equal((await handler(e)).statusCode,401);assert.equal(calls.length,before);});
  await check('malformed JSON makes zero upstream calls',async()=>{const e=event('',contact.id,{});e.body='{';const before=calls.length;assert.equal((await handler(e)).statusCode,400);assert.equal(calls.length,before);});
  await check('duplicate request refused before a second write',async()=>{const e=event('note.create',contact.id,{body:'replay fixture'});assert.equal((await handler(e)).statusCode,200);const before=writes;assert.equal((await handler(e)).statusCode,409);assert.equal(writes,before);});


  await check('partial write is explicit and never confirmed',async()=>{omitReadback=true;const res=await handler(event('opportunity.arv',opportunity.id,{value:999}));assert.equal(JSON.parse(res.body).confirmed,false);omitReadback=false;});
  await check('duplicate readback field rejected',()=>assert.throws(()=>boundaryLib.fieldValue([{id:'x',value:1},{id:'x',value:1}],'x','contact')));
  await check('wrong field representation rejected',()=>assert.throws(()=>boundaryLib.fieldValue([{id:'x',fieldValueNumber:1}],'x','opportunity')));
  // INV-98 Board #9: GHL omits `customFields` on an opportunity with no custom values.
  const oppBoundary=(opp)=>new boundaryLib.GhlBoundary('offline-token',config.locationId,async(url)=>{
    const p=new URL(url).pathname;
    if(p===`/contacts/${contact.id}`)return reply({contact});
    if(p==='/opportunities/omitted-opp')return reply({opportunity:opp});
    throw new Error('Unexpected mocked request: '+p);
  });
  const omitted={id:'omitted-opp',contactId:contact.id,locationId:config.locationId};
  await check('opportunity read: omitted customFields is an empty field list, identity preserved',async()=>{
    const read=await oppBoundary(omitted).opportunity('omitted-opp');
    assert.deepEqual(read.customFields,[]);assert.equal(read.id,'omitted-opp');assert.equal(read.contactId,contact.id);assert.equal(read.locationId,config.locationId);
    assert.deepEqual(boundaryLib.fieldValue(read.customFields,config.opportunityFacts.arv,'opportunity'),{present:false,value:null});
  });
  for(const [label,opp] of [['wrong id',{...omitted,id:'other-opp'}],['wrong location',{...omitted,locationId:'other-location'}],['missing contactId',{id:omitted.id,locationId:config.locationId}],['non-string contactId',{...omitted,contactId:7}]])
    await check('opportunity read with omitted customFields still refuses '+label,()=>assert.rejects(oppBoundary(opp).opportunity('omitted-opp'),/Opportunity identity or field readback is ambiguous/));
  for(const [label,raw] of [['null',null],['an object',{}],['a string','x'],['a number',0],['false',false]])
    await check('opportunity read refuses customFields present as '+label,()=>assert.rejects(oppBoundary({...omitted,customFields:raw}).opportunity('omitted-opp'),/Opportunity identity or field readback is ambiguous/));
  await check('Production contract projection fails closed',()=>assert.throws(()=>contracts.planWrite('contract.projection',{entries:[{key:Object.keys(config.contractProjectionFields)[0],text:'synthetic'}],sellerCount:'One Seller'},getConfig('production'))));
  const fixture = require('./write-contract-fixture.cjs').contractFixture(name=>require('../src/lib/'+name+'.ts'), opportunity.id);
  Object.assign(contact,{firstName:'Jane',lastName:'Seller',email:'seller@example.com',address1:'123 Main St',city:'Austin',state:'TX',postalCode:'78701'});
  opportunity.customFields=opportunity.customFields.filter(f=>f.id!==config.opportunityFacts.currentOffer);
  opportunity.customFields.push({id:config.opportunityFacts.currentOffer,fieldValue:190000});
  // PR #126 stacked server PR: a negotiation-outcome note is sent only under a
  // reservation of its own kind (as the Seller Call page does), then reconciled.
  const parseOutcome = require('../src/lib/seller-call-outcome.ts').parseOutcomeNote;
  const barrierPost = (payload) => barrierHandler({ blobs: lambdaBlobs, httpMethod: 'POST', headers: { ...lambdaHeaders, origin: process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN, authorization: `Bearer ${auth.issueAppSession('brad@example.invalid').token}` }, body: JSON.stringify(payload) });
  for(const note of fixture.notes) await check('retained ledger '+note.body.split(' — ')[0],async()=>{
    const outcome = parseOutcome(note.body);
    let requestId;
    if (outcome) {
      await barrierPost({ action: 'reconcile', opportunityId: opportunity.id });
      const base = `outcome-${++sequence}`;
      const steps = { accept: ['offer', 'note', 'touch'], pass: ['note', 'touch'], follow_up: ['callback', 'callback_note', 'touch', 'note'] }[outcome.kind].map((step) => ({ step, requestId: `${base}-${step}` }));
      const reserved = await barrierPost({ action: 'begin', opportunityId: opportunity.id, purpose: outcome.kind, steps });
      assert.equal(reserved.statusCode, 200, reserved.body);
      requestId = `${base}-note`;
      // INV-104: before its agreement is recorded the synthetic deal gets a CURRENT readiness override, decided on the
      // evidence as it stands now (one second before the agreement), as an operator would.
      if (outcome.kind === 'accept') inv104Seed = [{ id: 'inv104-override', body: INV104.liveDecisionNote({ config, opportunity, contact, notes: [...notes], at: new Date(Date.parse(outcome.at) - 1000).toISOString() }) }];
    }
    const res=await handler(event('note.create',contact.id,{body:note.body},requestId));assert.equal(res.statusCode,200,res.body);
    if (outcome) assert.equal(JSON.parse((await barrierPost({ action: 'reconcile', opportunityId: opportunity.id })).body).state, 'clear');
  });
  const context = await require('../netlify/functions/lib/write-contract-context.ts').currentContractContext(boundaryLib.configuredBoundary(),opportunity.id);


  for (const environment of ['test', 'production']) {
    for (const [operation, args] of [
      ['contract.projection', {entries: context.projection.entries,
        sellerCount: context.sellerCount}],
      ['contract.draftRequest', {value: 'Requested'}],
      ['contract.draftRequest', {value: 'Idle'}],
    ]) await check('retired ' + operation + ' refused in ' + environment, async () => {
      process.env.IAOS_ENV = environment;
      const before = {calls: calls.length, writes, receipts: receipts.size};
      const response = await handler(event(operation, opportunity.id, args));
      assert.equal(response.statusCode, 400);
      assert.deepEqual({calls: calls.length, writes, receipts: receipts.size}, before);
      assert.throws(() => contracts.planWrite(operation, args, getConfig(environment)));
    });
  }
  process.env.IAOS_ENV = 'test';
  await check('canonical projection computation remains available',
    () => assert.equal(context.projection.ok, true));
  // Board #9 Phase B correction: the server now INDEPENDENTLY regenerates
  // the PDF from `context` to verify authorization currency (see
  // write-derived-note.ts / write-contract-context.ts), so a note claiming
  // a synthetic/fabricated artifact hash (the fixture's own placeholder)
  // can never pass. Build this note's claimed artifact facts from a REAL
  // regeneration against the same canonical context the server itself will
  // recompute, so this test still proves genuine end-to-end currency.
  const realArtifactFacts = await require('../netlify/functions/lib/write-contract-context.ts').currentGeneratedArtifactFacts(context);
  const realAuthorization = require('../src/lib/contract-authorization-model.ts').buildAuthorizationRecordArgs({opportunityId: opportunity.id, at: context.version.agreementAt, preview: context.preview, currentVersion: context.version, artifact: realArtifactFacts});
  assert.equal(realAuthorization.ok, true, JSON.stringify(realAuthorization));
  const authorization=require('../src/lib/contract-authorization-carriers.ts').formatBradContractAuthorizationNote(realAuthorization.value);
  await check('retained canonical Brad authorization',async()=>{const res=await handler(event('note.create',contact.id,{body:authorization}));assert.equal(res.statusCode,200,res.body);});
  await check('reject stale authorization content',async()=>{const before=writes;const res=await handler(event('note.create',contact.id,{body:authorization.replace('Jane Seller','Other Seller')}));assert.equal(res.statusCode,409);assert.equal(writes,before);});
  await check('freeze Current Offer after agreement',async()=>{const before=writes;const requestId=`request-${++sequence}`;await reserveOffer(requestId);const res=await handler(event('opportunity.currentOffer',opportunity.id,{value:195000},requestId));assert.equal(res.statusCode,409);assert.equal(JSON.parse(res.body).error,'Current Offer is frozen or invalid');assert.equal(JSON.parse(res.body).outcome,'not_sent');assert.equal(writes,before);});
  const sync={opportunityId:opportunity.id,at:'2026-09-18T01:00:00.000Z',attemptId:'2026-09-18T01:00:00.000Z',operator:'brad',status:'in_progress',version:fixture.version,entriesAttempted:context.projection.entries.length,entriesLanded:context.projection.entries.length,failedKeys:[],currentOfferCrossCheckOk:true,observedStateBeforeWrite:'Idle',intendedToState:'Requested',sentValue:null,observedValue:null,providerStatus:null,failureReason:null,sellerSigningEvidence:{sellerCountDiscriminator:'one_seller',seller1Ok:true,seller1ContactId:contact.id,seller1Capacity:'individual_own_capacity',seller2LegalName:null,seller2NormalizedEmail:null,seller2Capacity:null,printedPartyConsistencyOk:true,expectedSellerCountTransportValue:'One Seller',canonicalReady:true,sellerCountFieldProvisioned:true,sellerCountWriteReadbackOk:true,effectiveDateStatus:'pending_final_acceptance',recipientAssignmentStatus:'pending_manual_review',blockingReasons:[],sendOccurred:false}};
  const syncBody=require('../src/lib/contract-projection-sync-carriers.ts').formatContractProjectionSyncNote(sync);
  await check('retained projection reservation note',async()=>{const res=await handler(event('note.create',contact.id,{body:syncBody}));assert.equal(res.statusCode,200,res.body);});


  const rawProxy=require('../netlify/functions/ghl-proxy.ts').handler;
  // Every allowlist check below runs WITH a valid read session, so it proves
  // the proxy's own boundary; read-auth itself is test-app-read-auth.cjs.
  const readAuth=require('../netlify/functions/lib/app-read-auth.ts');
  const readCookie=readAuth.READ_COOKIE+'='+readAuth.issueReadSession('brad@example.invalid',readAuth.appReadConfig()).token;
  const proxy=(input)=>rawProxy({...input,headers:{...(input.headers||{}),cookie:readCookie}});
  await check('proxy refuses a request with no read session before any GHL call',async()=>{const before=calls.length;const res=await rawProxy({httpMethod:'GET',queryStringParameters:{path:`/contacts/${contact.id}`}});assert.equal(res.statusCode,401);assert.equal(JSON.parse(res.body).by,'iaos-app-read-auth');assert.equal(calls.length,before);});
  await check('proxy refuses an application WRITE session as a read session',async()=>{const before=calls.length;const res=await rawProxy({httpMethod:'GET',headers:{authorization:`Bearer ${auth.issueAppSession('brad@example.invalid').token}`},queryStringParameters:{path:`/contacts/${contact.id}`}});assert.equal(res.statusCode,401);assert.equal(calls.length,before);});
  for(const method of ['POST','PUT','PATCH','DELETE'])await check('generic proxy refuses '+method,async()=>{const before=calls.length;assert.equal((await proxy({httpMethod:method,queryStringParameters:{path:`/contacts/${contact.id}`},body:'{}'})).statusCode,403);assert.equal(calls.length,before);});
  // Encoding metadata alone never turns a bodyless GET into a write.
  for (const suffix of ['', '/notes']) {
    const pathname = '/contacts/' + contact.id + suffix;
    const base = {httpMethod:'GET', queryStringParameters:{path:pathname}};
    for (const body of [undefined, null, '']) {
      for (const flag of [undefined, false, true]) {
        await check('proxy GET ' + suffix + ' empty=' + String(body) +
          ' encoded=' + String(flag), async () => {
          const before = {calls:calls.length, writes, blobCalls};
          const input = {...base};
          if (body !== undefined) input.body = body;
          if (flag !== undefined) input.isBase64Encoded = flag;
          const result = await proxy(input);
          assert.equal(result.statusCode, 200, result.body);
          assert.deepEqual(calls.slice(before.calls),
            [{pathname, method:'GET'}]);
          assert.equal(writes, before.writes);
          assert.equal(blobCalls, before.blobCalls);
        });
      }
    }
    async function refused(label, extra) {
      await check('proxy refuses ' + suffix + ' ' + label, async () => {
        const before = {calls:calls.length, writes, blobCalls};
        const result = await proxy({...base, ...extra});
        assert.equal(result.statusCode, 403, result.body);
        assert.equal(JSON.parse(result.body).by, 'iaos-proxy-allowlist');
        assert.deepEqual({calls:calls.length, writes, blobCalls}, before);
      });
    }
    for (const body of ['{}', ' ', 'e30=', 'AA==', 0, false, {}, []]) {
      for (const flag of [false, true]) {
        await refused('body=' + JSON.stringify(body) + ' encoded=' + flag,
          {body, isBase64Encoded:flag});
      }
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']) {
      for (const flag of [false, true]) {
        await refused(method + ' empty encoded=' + flag,
          {httpMethod:method, body:'', isBase64Encoded:flag});
      }
    }
    for (const key of ['method', 'body', 'locationId']) {
      await refused('extra query ' + key,
        {queryStringParameters:{path:pathname, [key]:'unexpected'}});
    }
    for (const key of ['locationId', 'location_id', 'locationid']) {
      await refused('foreign location ' + key,
        {queryStringParameters:{path:pathname + '?' + key + '=foreign'}});
    }
    await refused('path suffix',
      {queryStringParameters:{path:pathname + '/forbidden'}});
  }
  for (const pathname of ['/proposals/templates/send', '/contacts/x/tasks']) {
    await check('proxy keeps path retired/disallowed ' + pathname, async () => {
      const before = {calls:calls.length, writes, blobCalls};
      const result = await proxy({httpMethod:'GET', body:'',
        isBase64Encoded:true, queryStringParameters:{path:pathname}});
      assert.equal(result.statusCode, 403);
      assert.deepEqual({calls:calls.length, writes, blobCalls}, before);
    });
  }
  const {requireWebhook}=require('../netlify/functions/lib/write-webhook-auth.ts');
  await check('root webhook does not inherit app session',()=>assert.throws(()=>requireWebhook(event('', '', {}),'IAOS_PHONE_LOOKUP_WEBHOOK_SECRET')));
  await check('root webhook exact dedicated secret accepted',()=>{requireWebhook({headers:{'x-iaos-secret':'offline-webhook-fixture-only-long-secret'}},'IAOS_PHONE_LOOKUP_WEBHOOK_SECRET',{IAOS_PHONE_LOOKUP_WEBHOOK_SECRET:'offline-webhook-fixture-only-long-secret'});});

  // ============================================================
  // Gate-review closure -- PR #85 live failure. ghl-executed-artifact-
  // upload.ts's own Netlify Blobs initialization, proven against the
  // REAL @netlify/blobs SDK's connectLambda/getStore (the SAME mock this
  // file already uses to prove ghl-write.ts's own Lambda-context
  // handling above -- getStore() here calls the real SDK's getStore for
  // its validation side effect before returning the fixture store, so a
  // missing/malformed Lambda Blobs context genuinely throws exactly as
  // it would in the real Netlify runtime).
  // ============================================================
  {
    const uploadVersion = { agreementAt: '2026-09-06T15:00:00.000Z', versionSeq: 1, supersedesVersionSeq: null, replacesAgreementAt: null };
    const uploadPdfBytes = Buffer.from('%PDF-1.4\n' + 'B'.repeat(200) + '\n%%EOF');
    const uploadExpectedFullSha256 = require('node:crypto').createHash('sha256').update(uploadPdfBytes).digest('hex');
    function uploadEvent(body, overrides = {}) {
      return {
        blobs: lambdaBlobs, httpMethod: 'POST',
        headers: { ...lambdaHeaders, origin: process.env.IAOS_APP_WRITE_ALLOWED_ORIGIN, authorization: `Bearer ${auth.issueAppSession('brad@example.invalid').token}` },
        body: JSON.stringify(body),
        ...overrides,
      };
    }

    await check('artifact upload source: connectLambda(event) is called before any getStore( call in the handler', () => {
      const src = fs.readFileSync(path.join(APP, 'netlify/functions/ghl-executed-artifact-upload.ts'), 'utf8');
      const connectIdx = src.indexOf('connectLambda(event)');
      const firstGetStoreIdx = src.indexOf('getStore(');
      assert.notEqual(connectIdx, -1, 'connectLambda(event) must be called somewhere in the handler');
      assert.notEqual(firstGetStoreIdx, -1, 'getStore( must be called somewhere in the handler');
      assert.equal(connectIdx < firstGetStoreIdx, true, 'connectLambda(event) must appear before the first getStore( call');
    });

    await check('artifact upload: chunk 0 succeeds under a genuinely valid Lambda-compatible environment (real connectLambda + real getStore validation, never only a mocked store)', async () => {
      const before = blobConnections;
      const res = await uploadHandler(uploadEvent({
        phase: 'chunk', opportunityId: opportunity.id, agreementAt: uploadVersion.agreementAt, version: uploadVersion,
        uploadId: 'boundary-upload-1', chunkIndex: 0, chunkCount: 1, totalByteCount: uploadPdfBytes.length,
        originalFileName: 'executed.pdf', expectedFullSha256: uploadExpectedFullSha256, chunkBase64: uploadPdfBytes.toString('base64'),
      }));
      assert.equal(res.statusCode, 200, res.body);
      assert.equal(blobConnections, before + 1, 'connectLambda was actually invoked for this request');
    });

    await check('artifact upload: a missing Lambda Blobs context on chunk 0 is refused safely (409) -- never an uncaught crash/502, and no chunk is stored', async () => {
      const e = uploadEvent({
        phase: 'chunk', opportunityId: opportunity.id, agreementAt: uploadVersion.agreementAt, version: uploadVersion,
        uploadId: 'boundary-upload-missing-context', chunkIndex: 0, chunkCount: 1, totalByteCount: uploadPdfBytes.length,
        originalFileName: 'executed.pdf', expectedFullSha256: uploadExpectedFullSha256, chunkBase64: uploadPdfBytes.toString('base64'),
      });
      delete e.blobs;
      const originalConsoleError = console.error;
      const logCalls = [];
      console.error = (...args) => { logCalls.push(args); };
      let res;
      try {
        res = await uploadHandler(e);
      } finally {
        console.error = originalConsoleError;
      }
      assert.equal(res.statusCode, 409, res.body);
      assert.deepEqual(JSON.parse(res.body), { error: 'Write refused or unconfirmed; refresh and inspect before retrying' });
      assert.equal(logCalls.length, 1, 'exactly one safe diagnostic log entry');
      const [prefix, payload] = logCalls[0];
      assert.equal(prefix, '[ghl-executed-artifact-upload]');
      const logged = JSON.parse(payload);
      assert.equal(logged.phase, 'chunk');
      assert.equal(logged.uploadId, 'boundary-upload-missing-context');
      assert.equal(typeof logged.errorName, 'string');
      assert.equal(typeof logged.errorMessage, 'string');
      const serialized = JSON.stringify(logged);
      assert.equal(serialized.includes(uploadPdfBytes.toString('base64')), false, 'chunk bytes are never logged');
      assert.equal(serialized.toLowerCase().includes('bearer'), false, 'no token/credential is ever logged');
    });
  }

  // ============================================================
  // B15-13 -- proxy and named-write rejection contract. Six categories: pipeline
  // stage, status, tags, unauthorized fields, encoded paths/parameters, partial
  // payloads. Every refusal is paired with an accepted control of the same
  // request without the offending element, so the refusal is attributable to
  // that element. No application guard is weakened; controls are fixtures.
  // ============================================================
  let b1513 = 0;
  const b1513Check = (name, fn) => check('B15-13 ' + name, fn).then(() => { b1513++; });
  const sideEffects = () => ({calls: calls.length, writes, blobCalls, blobConnections});
  async function proxyRefused(label, input) {
    await b1513Check('proxy refuses ' + label, async () => {
      const before = sideEffects();
      const result = await proxy(input);
      assert.equal(result.statusCode, 403, result.body);
      assert.equal(JSON.parse(result.body).by, 'iaos-proxy-allowlist');
      assert.deepEqual(sideEffects(), before);
    });
  }
  async function proxyReadsOnly(label, input, pathname) {
    await b1513Check('proxy control ' + label, async () => {
      const before = sideEffects();
      const result = await proxy(input);
      assert.equal(result.statusCode, 200, result.body);
      assert.deepEqual(calls.slice(before.calls), [{pathname, method: 'GET'}]);
      assert.equal(writes, before.writes);
      assert.equal(blobCalls, before.blobCalls);
    });
  }
  // A named-write request refused at the payload gate: 400, nothing read,
  // nothing written, no Blob access.
  async function writeRefused(label, mutate) {
    await b1513Check('named write refuses ' + label, async () => {
      const e = event('contact.propertyNotes', contact.id, {value: 'b15-13'});
      mutate(e);
      const before = sideEffects();
      const result = await handler(e);
      assert.equal(result.statusCode, 400, result.body);
      assert.deepEqual(JSON.parse(result.body), {error: 'Invalid named write request'});
      assert.deepEqual(sideEffects(), before);
    });
  }
  const setBody = (e, body) => { e.body = typeof body === 'string' ? body : JSON.stringify(body); };
  const envelope = (operation, targetId, args, extra = {}) => ({operation, targetId, requestId: `b1513-${++sequence}`, args, ...extra});
  const oppPath = '/opportunities/' + opportunity.id;
  const contactPath = '/contacts/' + contact.id;
  // The full ContractVersionIdentity the browser sends (initialVersionIdentity), so an extra key is the only defect.
  const ucVersion = {agreementAt: '2026-09-06T15:00:00.000Z', versionSeq: 1, supersedesVersionSeq: null, replacesAgreementAt: null};

  // Controls: the clean reads the refusals below are measured against.
  await proxyReadsOnly('GET ' + oppPath, {httpMethod: 'GET', queryStringParameters: {path: oppPath}}, oppPath);
  await proxyReadsOnly('GET ' + contactPath, {httpMethod: 'GET', queryStringParameters: {path: contactPath}}, contactPath);
  await b1513Check('named write control: clean contact.propertyNotes is accepted', async () => {
    const before = writes;
    const result = await handler(event('contact.propertyNotes', contact.id, {value: 'b15-13 control'}));
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(writes, before + 1);
  });

  // 1. Pipeline stage.
  for (const method of ['PUT', 'PATCH', 'POST']) {
    await proxyRefused(method + ' ' + oppPath + ' with pipelineStageId',
      {httpMethod: method, queryStringParameters: {path: oppPath}, body: JSON.stringify({pipelineStageId: 'injected'})});
  }
  await proxyRefused('GET ' + oppPath + ' carrying a pipelineStageId body',
    {httpMethod: 'GET', queryStringParameters: {path: oppPath}, body: JSON.stringify({pipelineStageId: 'injected'})});
  await proxyRefused('pipelineStageId as an extra query key',
    {httpMethod: 'GET', queryStringParameters: {path: oppPath, pipelineStageId: 'injected'}});
  for (const operation of ['opportunity.stage', 'opportunity.updateStage', 'opportunity.pipelineStage', 'opportunity.move']) {
    await writeRefused('unknown stage operation ' + operation, e => setBody(e, envelope(operation, opportunity.id, {value: 'injected'})));
  }
  await writeRefused('pipelineStageId in the envelope', e => setBody(e, envelope('opportunity.arv', opportunity.id, {value: 1}, {pipelineStageId: 'injected'})));
  for (const key of ['pipelineStageId', 'pipelineId']) {
    await writeRefused(key + ' in opportunity.arv args', e => setBody(e, envelope('opportunity.arv', opportunity.id, {value: 250000, [key]: 'injected'})));
  }
  await writeRefused('pipelineStageId beside underContractStage args',
    e => setBody(e, envelope('opportunity.underContractStage', opportunity.id, {agreementAt: ucVersion.agreementAt, version: ucVersion, pipelineStageId: 'injected'})));

  // 2. Status.
  for (const method of ['GET', 'PUT', 'PATCH', 'POST']) {
    await proxyRefused(method + ' ' + oppPath + '/status',
      {httpMethod: method, queryStringParameters: {path: oppPath + '/status'}, ...(method === 'GET' ? {} : {body: JSON.stringify({status: 'won'})})});
  }
  await proxyRefused('status as an extra query key', {httpMethod: 'GET', queryStringParameters: {path: oppPath, status: 'won'}});
  for (const operation of ['opportunity.status', 'opportunity.markWon', 'opportunity.markLost']) {
    await writeRefused('unknown status operation ' + operation, e => setBody(e, envelope(operation, opportunity.id, {value: 'won'})));
  }
  await writeRefused('status in the envelope', e => setBody(e, envelope('opportunity.arv', opportunity.id, {value: 1}, {status: 'won'})));
  await writeRefused('status in opportunity.arv args', e => setBody(e, envelope('opportunity.arv', opportunity.id, {value: 250000, status: 'won'})));
  await writeRefused('status in opportunity.underwriting args',
    e => setBody(e, envelope('opportunity.underwriting', opportunity.id, {endBuyerMaxPrice: 1, sellerMAO: 1, assignmentMode: mode, status: 'won'})));

  // 3. Contact tags.
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
    await proxyRefused(method + ' ' + contactPath + '/tags',
      {httpMethod: method, queryStringParameters: {path: contactPath + '/tags'}, ...(method === 'GET' ? {} : {body: JSON.stringify({tags: ['hot']})})});
  }
  await proxyRefused('PUT ' + contactPath + ' with a tags body',
    {httpMethod: 'PUT', queryStringParameters: {path: contactPath}, body: JSON.stringify({tags: ['hot']})});
  for (const operation of ['contact.tags', 'contact.addTag', 'contact.removeTag', 'tag.create']) {
    await writeRefused('unknown tag operation ' + operation, e => setBody(e, envelope(operation, contact.id, {value: 'hot'})));
  }
  await writeRefused('tags in the envelope', e => setBody(e, envelope('contact.propertyNotes', contact.id, {value: 'x'}, {tags: ['hot']})));
  await writeRefused('tags in contact.propertyNotes args', e => setBody(e, envelope('contact.propertyNotes', contact.id, {value: 'x', tags: ['hot']})));
  await writeRefused('tags in note.create args', e => setBody(e, envelope('note.create', contact.id, {body: 'x', tags: ['hot']})));

  // 4. Unknown or unauthorized fields: null/array args and envelopes, prototype keys.
  for (const [label, args] of [['null args', null], ['array args', ['x']], ['empty array args', []], ['string args', 'x'], ['number args', 1]]) {
    await writeRefused(label, e => setBody(e, envelope('contact.propertyNotes', contact.id, args)));
    await writeRefused(label + ' on note.create', e => setBody(e, envelope('note.create', contact.id, args)));
  }
  for (const [label, body] of [['null envelope', 'null'], ['array envelope', '[]'], ['string envelope', '"x"'], ['empty body', '']]) {
    await writeRefused(label, e => setBody(e, body));
  }
  // JSON.parse makes "__proto__" an own key, so each of these is an undeclared key.
  for (const [label, raw] of [
    ['__proto__ in args beside value', '{"value":"x","__proto__":{"pipelineStageId":"injected"}}'],
    ['__proto__ in args in place of value', '{"__proto__":{"value":"x"}}'],
    ['constructor in args', '{"value":"x","constructor":{"prototype":{"tags":["hot"]}}}'],
    ['prototype in args', '{"value":"x","prototype":{}}'],
  ]) {
    await writeRefused(label, e => { e.body = `{"operation":"contact.propertyNotes","targetId":"${contact.id}","requestId":"b1513-proto-${++sequence}","args":${raw}}`; });
  }
  await writeRefused('__proto__ in the envelope', e => { e.body = `{"operation":"contact.propertyNotes","targetId":"${contact.id}","requestId":"b1513-proto-${++sequence}","args":{"value":"x"},"__proto__":{"method":"PUT"}}`; });
  await writeRefused('constructor in the envelope', e => setBody(e, envelope('contact.propertyNotes', contact.id, {value: 'x'}, {constructor: 'x'})));
  await writeRefused('customFields in args', e => setBody(e, envelope('contact.propertyNotes', contact.id, {value: 'x', customFields: [{id: 'any', field_value: 'x'}]})));
  await writeRefused('a field id in the envelope', e => setBody(e, envelope('contact.propertyNotes', contact.id, {value: 'x'}, {fieldId: 'any'})));
  await b1513Check('prototype keys never pollute Object.prototype', () => {
    assert.equal(Object.prototype.pipelineStageId, undefined);
    assert.equal(Object.prototype.tags, undefined);
    assert.equal(Object.prototype.method, undefined);
  });
  // 5. Encoded paths and parameters. The path param arrives decoded once, so
  // each "%.." below is a second encoding layer on the wire.
  for (const raw of [
    contactPath + '%2Fnotes', '/contacts/%2E%2E/opportunities/' + opportunity.id, '/contacts/..%2Fopportunities%2F' + opportunity.id,
    '/contacts/%252E%252E', '/contacts/' + contact.id + '%00', '//contacts/' + contact.id, '/contacts//' + contact.id,
    contactPath + '/', '/contacts\\' + contact.id, contactPath + '#/notes', contactPath + '/../tags', '/contacts/./' + contact.id,
    ' ' + contactPath, '/Contacts/' + contact.id, 'contacts/' + contact.id, 'https://evil.example.invalid' + contactPath,
    '/contacts/' + contact.id + '@evil.example.invalid', '/contacts/' + contact.id + ',/contacts/other', '/contacts/' + 'a'.repeat(65),
  ]) {
    await proxyRefused('encoded/malformed path ' + JSON.stringify(raw), {httpMethod: 'GET', queryStringParameters: {path: raw}});
  }
  for (const query of ['location%49d=foreign', 'locationId=%66oreign', 'locationId=' + config.locationId + '&locationId=' + config.locationId, 'locationId=foreign&locationId=' + config.locationId]) {
    await proxyRefused('encoded/duplicated location query ' + query, {httpMethod: 'GET', queryStringParameters: {path: '/contacts?' + query}});
  }
  // Duplicate path inputs: Netlify joins a repeated query key with a comma.
  await proxyRefused('a comma-joined duplicate path', {httpMethod: 'GET', queryStringParameters: {path: contactPath + ',' + oppPath}});
  await proxyRefused('a duplicate path beside an extra key', {httpMethod: 'GET', queryStringParameters: {path: contactPath, Path: oppPath}});
  // Query parameters (in the path or as headers) never change the outbound method.
  await proxyReadsOnly('method-override query keys stay GET',
    {httpMethod: 'GET', queryStringParameters: {path: contactPath + '?method=PUT&_method=PATCH&X-HTTP-Method-Override=DELETE'}}, contactPath);
  await proxyReadsOnly('method-override headers stay GET',
    {httpMethod: 'GET', headers: {'x-http-method-override': 'PUT', 'x-method-override': 'DELETE'}, queryStringParameters: {path: contactPath}}, contactPath);
  await proxyReadsOnly('a multi-value duplicate path forwards only the single path value',
    {httpMethod: 'GET', multiValueQueryStringParameters: {path: [contactPath, oppPath]}, queryStringParameters: {path: contactPath}}, contactPath);
  // Named writes: encoding flag, query parameters, encoded identifiers.
  await writeRefused('isBase64Encoded true', e => { e.isBase64Encoded = true; });
  await writeRefused('isBase64Encoded true with a base64 body', e => { e.isBase64Encoded = true; e.body = Buffer.from(e.body).toString('base64'); });
  for (const query of [{x: '1'}, {path: contactPath}, {method: 'PUT'}, {operation: 'note.create'}]) {
    await writeRefused('query parameters ' + JSON.stringify(query), e => { e.queryStringParameters = query; });
  }
  for (const id of [contact.id + '%2F..', '%2E%2E', contact.id + '/notes', contact.id + '.x', '', ' ' + contact.id, 'a'.repeat(65), contact.id + '?x=1', contact.id + '#x']) {
    await writeRefused('targetId ' + JSON.stringify(id), e => setBody(e, {...JSON.parse(e.body), targetId: id}));
    await writeRefused('requestId ' + JSON.stringify(id), e => setBody(e, {...JSON.parse(e.body), requestId: id}));
  }
  for (const taskId of ['%2E%2E', task.id + '/completed', task.id + '%2Fcompleted', '../' + task.id]) {
    await writeRefused('task.complete taskId ' + JSON.stringify(taskId), e => setBody(e, envelope('task.complete', contact.id, {taskId})));
  }

  // 6. Partial payloads and mixed readback.
  for (const key of ['operation', 'targetId', 'requestId', 'args']) {
    await writeRefused('envelope missing ' + key, e => { const r = JSON.parse(e.body); delete r[key]; setBody(e, r); });
  }
  await writeRefused('empty args for contact.arv', e => setBody(e, envelope('contact.arv', contact.id, {})));
  await writeRefused('empty args for task.complete', e => setBody(e, envelope('task.complete', contact.id, {})));
  for (const missing of ['endBuyerMaxPrice', 'sellerMAO', 'assignmentMode']) {
    await writeRefused('opportunity.underwriting missing ' + missing, e => {
      const args = {endBuyerMaxPrice: 150000, sellerMAO: 130000, assignmentMode: mode}; delete args[missing];
      setBody(e, envelope('opportunity.underwriting', opportunity.id, args));
    });
  }
  await writeRefused('opportunity.underwriting with a null amount',
    e => setBody(e, envelope('opportunity.underwriting', opportunity.id, {endBuyerMaxPrice: null, sellerMAO: 130000, assignmentMode: mode})));
  await writeRefused('underContractStage missing version', e => setBody(e, envelope('opportunity.underContractStage', opportunity.id, {agreementAt: ucVersion.agreementAt})));
  await writeRefused('underContractStage version missing versionSeq',
    e => setBody(e, envelope('opportunity.underContractStage', opportunity.id, {agreementAt: ucVersion.agreementAt, version: {agreementAt: ucVersion.agreementAt}})));
  // Mixed readback through the real handler: one of three underwriting carriers does not land.
  const uw = config.opportunityFields;
  for (const [label, dropped] of [['sellerMAO', [uw.sellerMAO]], ['endBuyerMaxPrice and assignmentMode', [uw.endBuyerMaxPrice, uw.assignmentMode]]]) {
    await b1513Check('mixed readback (' + label + ' not landed) is confirmed:false with exact per-field results', async () => {
      const args = {endBuyerMaxPrice: 151500 + sequence, sellerMAO: 131300 + sequence, assignmentMode: require('../src/lib/underwriting/resolver-types.ts').ASSIGNMENT_MODE_OPTIONS.find(([l]) => l !== fieldOf(uw.assignmentMode))[0]};
      dropped.forEach(id => dropReadback.add(id));
      let result;
      try { result = await handler(event('opportunity.underwriting', opportunity.id, args)); }
      finally { dropReadback.clear(); }
      assert.equal(result.statusCode, 200, result.body);
      const body = JSON.parse(result.body);
      assert.equal(body.confirmed, false);
      assert.deepEqual(body.results, [uw.endBuyerMaxPrice, uw.sellerMAO, uw.assignmentMode].map(id => ({id, landed: !dropped.includes(id)})));
    });
  }
  function fieldOf(id) { return opportunity.customFields.find(f => f.id === id)?.fieldValue; }
  await b1513Check('full readback control: the same underwriting write lands every carrier and is confirmed', async () => {
    const result = await handler(event('opportunity.underwriting', opportunity.id, {endBuyerMaxPrice: 152000, sellerMAO: 132000, assignmentMode: mode}));
    assert.equal(result.statusCode, 200, result.body);
    const body = JSON.parse(result.body);
    assert.equal(body.confirmed, true);
    assert.deepEqual(body.results, [uw.endBuyerMaxPrice, uw.sellerMAO, uw.assignmentMode].map(id => ({id, landed: true})));
  });
  // Mixed readback in an isolated boundary fixture: the paired contact date fields.
  for (const [label, landOnly] of [['precise companion not landed', 0], ['date field not landed', 1]]) {
    await b1513Check('isolated boundary: lastCallAttempt pair with ' + label + ' is confirmed:false, per field', async () => {
      const isolated = {id: 'b1513-contact', locationId: config.locationId, customFields: []};
      const plan = contracts.planWrite('contact.lastCallAttempt', {value: '2026-10-29T15:00:00.000Z'}, config);
      const b = new boundaryLib.GhlBoundary('offline-token', config.locationId, async (url, init = {}) => {
        assert.equal(new URL(url).pathname, '/contacts/' + isolated.id);
        if (init.method === 'PUT') {
          const field = JSON.parse(init.body).customFields[landOnly];
          isolated.customFields.push({id: field.id, value: field.field_value});
        }
        return reply({contact: isolated});
      });
      const result = await b.fields('contact', isolated.id, plan.fields);
      assert.equal(result.confirmed, false);
      assert.deepEqual(result.results, plan.fields.map((f, i) => ({id: f.id, landed: i === landOnly})));
    });
  }
  // Decision 1 (Jess): extra keys inside underContractStage.version must be refused.
  await b1513Check('planWrite control: underContractStage accepts the clean four-key version', () => {
    assert.deepEqual(contracts.planWrite('opportunity.underContractStage', {agreementAt: ucVersion.agreementAt, version: ucVersion}, config), {kind: 'opportunity_stage', fields: [], agreementAt: ucVersion.agreementAt, version: ucVersion});
  });
  for (const [label, version] of [
    ['an extra key', {...ucVersion, pipelineStageId: 'injected'}],
    ['a status key', {...ucVersion, status: 'won'}],
    ['a tags key', {...ucVersion, tags: ['hot']}],
  ]) {
    await b1513Check('planWrite refuses underContractStage.version with ' + label, () => {
      assert.throws(() => contracts.planWrite('opportunity.underContractStage', {agreementAt: ucVersion.agreementAt, version}, config));
    });
    await writeRefused('underContractStage.version with ' + label,
      e => setBody(e, envelope('opportunity.underContractStage', opportunity.id, {agreementAt: ucVersion.agreementAt, version})));
  }

  // ============================================================
  // B15-03 / INV-103 slice C -- the structured seller conversation note through the REAL ghl-write handler.
  // Committed: DISABLED (refused before any Blob or GHL access). Enabled only inside this block (the shared
  // Test config object, restored after): exact v1 parse and size limit, then the ledger guard.
  // ============================================================
  {
    const conv = require('../src/lib/seller-conversation-note.ts');
    const sc = require('../src/lib/seller-conversation.ts');
    const cfgMod = require('../shared/ghl-config.ts');
    const convBody = (over = {}) => conv.formatSellerConversationNote({ opportunityId: opportunity.id, callId: 'slice-c-call-1', at: '2026-11-03T15:00:00.000Z', operator: null, opening: 'cold',
      rows: sc.noteFor(sc.withField(sc.EMPTY_CONVERSATION, 'opening', 'response', 'Open to talking')), ...over });
    await check('slice C: committed config is DISABLED -- a conversation note is refused 403 not_sent before any Blob, lock or GHL call', async () => {
      assert.equal(config.sellerConversationSave, cfgMod.SELLER_CONVERSATION_SAVE_DISABLED);
      const before = [calls.length, writes, blobCalls, blobConnections, notes.length];
      const res = await handler(event('note.create', contact.id, { body: convBody() }));
      assert.equal(res.statusCode, 403);
      assert.deepEqual(JSON.parse(res.body), { outcome: 'not_sent', error: 'Seller conversation note not enabled' });
      assert.deepEqual([calls.length, writes, blobCalls, blobConnections, notes.length], before);
    });
    await check('slice C: disabled also refuses a malformed body that merely claims the carrier prefix', async () => {
      const before = [calls.length, writes, blobCalls];
      const res = await handler(event('note.create', contact.id, { body: 'IAOS SELLER CONVERSATION — anything' }));
      assert.equal(res.statusCode, 403);
      assert.deepEqual([calls.length, writes, blobCalls], before);
    });
    const saved = config.sellerConversationSave;
    config.sellerConversationSave = cfgMod.SELLER_CONVERSATION_SAVE_ENABLED;
    try {
      await check('slice C (enabled in-test): a malformed or oversize conversation note is refused 400 not_sent before any Blob or GHL call', async () => {
        for (const bad of [convBody().replace('Street: ""', 'Street: x'), convBody().replace('iaos-seller-conversation-v1', 'iaos-seller-conversation-v9'), convBody() + 'x'.repeat(conv.SELLER_CONVERSATION_NOTE_MAX_LENGTH)]) {
          const before = [calls.length, writes, blobCalls];
          const res = await handler(event('note.create', contact.id, { body: bad }));
          assert.equal(res.statusCode, 400);
          assert.deepEqual(JSON.parse(res.body), { outcome: 'not_sent', error: 'Malformed seller conversation note' });
          assert.deepEqual([calls.length, writes, blobCalls], before);
        }
      });
      await check('slice C (enabled in-test): a well-formed note on the contact\'s own opportunity is validated and written once, verbatim', async () => {
        const before = writes;
        const b = convBody();
        const res = await handler(event('note.create', contact.id, { body: b }));
        assert.equal(res.statusCode, 200, res.body);
        assert.equal(writes, before + 1);
        assert.equal(notes[notes.length - 1].body, b);
      });
      await check('slice C (enabled in-test): a note naming an opportunity this contact does not own is refused by the ledger guard (no write)', async () => {
        const before = writes;
        const owner = opportunity.contactId;
        opportunity.contactId = 'someone-else'; // the opportunity, read fresh by the guard, now belongs to another contact
        let res;
        try { res = await handler(event('note.create', contact.id, { body: convBody({ callId: 'slice-c-call-2' }) })); } finally { opportunity.contactId = owner; }
        assert.equal(res.statusCode, 409);
        assert.equal(writes, before);
      });
      await check('slice C (enabled in-test): Production refuses the carrier through the real handler (proof write scope, 403 not_sent)', async () => {
        const prior = process.env.IAOS_ENV;
        const prod = cfgMod.getConfig('production');
        const prodSaved = prod.sellerConversationSave;
        prod.sellerConversationSave = cfgMod.SELLER_CONVERSATION_SAVE_ENABLED;
        process.env.IAOS_ENV = 'production';
        try {
          const before = [calls.length, writes, blobCalls];
          const res = await handler(event('note.create', prod.productionProofScope.contactId, { body: convBody({ opportunityId: prod.productionProofScope.opportunityId }) }));
          assert.equal(res.statusCode, 403);
          assert.equal(JSON.parse(res.body).outcome, 'not_sent');
          assert.deepEqual([calls.length, writes, blobCalls], before);
        } finally { process.env.IAOS_ENV = prior; prod.sellerConversationSave = prodSaved; }
      });
    } finally { config.sellerConversationSave = saved; }
  }

  console.log(`B15-13: ${b1513} new checks (reported separately from the existing floor)`);

  console.log(`${count} offline boundary checks passed`);
})().catch(error=>{console.error(error);process.exitCode=1;});
