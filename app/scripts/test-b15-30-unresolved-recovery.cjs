/**
 * B15-30 / INV-140 (Bones REVISE on f83e5c1) -- an unresolved conversation save survives leaving the page: the
 * coordinator's optional store (lib/seller-conversation-save.ts) and the browser store
 * (lib/conversation-unresolved-store.ts). Offline, no browser; a "new page" is a new coordinator on the same store.
 */
'use strict';
const path = require('node:path');
require('./harness/ts-loader.cjs');
const APP = path.resolve(__dirname, '..');
const S = require(path.join(APP, 'src/lib/seller-conversation-save.ts'));
const U = require(path.join(APP, 'src/lib/conversation-unresolved-store.ts'));

let checks = 0, failures = 0;
function check(name, ok, detail) { checks++; if (!ok) failures++; console[ok ? 'log' : 'error'](`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`); }

function memStore() { const m = new Map(); return { m, load: (k) => JSON.parse(JSON.stringify(m.get(k) || [])), save: (k, ops) => { if (ops.length) m.set(k, JSON.parse(JSON.stringify(ops))); else m.delete(k); } }; }
function client(answer, notes = []) {
  let n = 0; const sent = [];
  return { sent, notes, now: () => '2026-12-01T20:00:00.000Z', requestId: () => `req-${++n}`,
    send: async (op, contactId, args, requestId) => { sent.push({ op, requestId, args }); const a = typeof answer === 'function' ? answer() : answer; if (a.landed) notes.push({ body: args.body }); return a.outcome; },
    readNotes: async () => notes.slice(), readOccupancy: async () => null };
}
const BODY = 'IAOS SELLER CONVERSATION — iaos-seller-conversation-v1\nRecorded at: 2026-12-01T20:00:00.000Z\nOperator: UNAVAILABLE\nOpportunity: oppA\nCall: call-abc_1\nOpening type: Cold Outreach';
const plan = (sig = 'sig-1') => { const item = { id: 'note', label: 'Conversation note', action: 'write', text: '', signature: sig, write: { kind: 'note', body: () => BODY } }; return { items: [item], writes: [item], unsaved: true }; };
const IND = { kind: 'indeterminate', message: 'timed out' };
const K = 'contact|oppA';

(async () => {
  // Without a store: unchanged behaviour (nothing kept beyond the page).
  {
    const c = new S.SellerConversationSaveCoordinator(() => {});
    await c.save(K, 'contact', plan(), client({ outcome: IND }));
    const again = new S.SellerConversationSaveCoordinator(() => {});
    check('no store: an uncertain save is not carried to a new page (as before)', c.results(K).note.status === 'uncertain' && again.results(K).note === undefined);
  }
  // Landed: uncertain kept, restored, not resent, Check again finds it, entry cleared.
  {
    const store = memStore(); const cl = client({ outcome: IND, landed: true });
    const c1 = new S.SellerConversationSaveCoordinator(() => {}, store);
    await c1.save(K, 'contact', plan(), cl);
    check('uncertain: kept with its request id and exact body', store.m.get(K)?.length === 1 && store.m.get(K)[0].requestId === 'req-1' && store.m.get(K)[0].sent.body === BODY, store.m.get(K));
    const c2 = new S.SellerConversationSaveCoordinator(() => {}, store);
    const r = c2.results(K).note;
    check('new page: restored as UNCERTAIN with the same operation identity', r && r.status === 'uncertain' && r.requestId === 'req-1' && r.message === S.RESTORED_UNRESOLVED_MESSAGE, r);
    check('new page: the restored note keeps its call id', c2.restoredCallId(K) === 'call-abc_1');
    await c2.save(K, 'contact', plan(), cl);
    await c2.save(K, 'contact', plan('sig-other'), cl);
    check('new page: Save never resends the unresolved item (same or changed content)', cl.sent.length === 1, cl.sent.length);
    await c2.check(K, 'note', cl);
    check('Check again (a read) finds it: confirmed, and the kept entry is cleared', c2.results(K).note.status === 'confirmed' && !store.m.has(K) && cl.sent.length === 1);
    await c2.save(K, 'contact', plan(), cl);
    check('after confirmation the same content is not sent again', cl.sent.length === 1);
  }
  // Lost: restored, Check again cannot find it -> still uncertain, still kept, nothing sent.
  {
    const store = memStore(); const cl = client({ outcome: IND, landed: false });
    await new S.SellerConversationSaveCoordinator(() => {}, store).save(K, 'contact', plan(), cl);
    const c2 = new S.SellerConversationSaveCoordinator(() => {}, store);
    await c2.check(K, 'note', cl);
    check('lost: not found proves nothing -- still uncertain, still kept', c2.results(K).note.status === 'uncertain' && store.m.get(K)?.length === 1);
    await c2.save(K, 'contact', plan(), cl);
    check('lost: Save still sends nothing', cl.sent.length === 1);
  }
  // Leaving while the request is still out: kept as pending, restored as uncertain.
  {
    const store = memStore(); let release; const cl = { now: () => 'x', requestId: () => 'req-p', send: () => new Promise((ok) => { release = ok; }), readNotes: async () => [], readOccupancy: async () => null };
    const c1 = new S.SellerConversationSaveCoordinator(() => {}, store);
    const p = c1.save(K, 'contact', plan(), cl);
    await new Promise((r) => setImmediate(r));
    check('request out, no answer yet: kept', store.m.get(K)?.[0]?.requestId === 'req-p');
    const c2 = new S.SellerConversationSaveCoordinator(() => {}, store);
    check('a page opened meanwhile sees it as uncertain', c2.results(K).note?.status === 'uncertain');
    release({ kind: 'confirmed' }); await p;
    check('its own page then confirms it and clears the kept entry', c1.results(K).note.status === 'confirmed' && !store.m.has(K));
  }
  // Refused and confirmed answers keep nothing.
  {
    const store = memStore();
    await new S.SellerConversationSaveCoordinator(() => {}, store).save(K, 'contact', plan(), client({ outcome: { kind: 'refused', message: 'no' } }));
    await new S.SellerConversationSaveCoordinator(() => {}, store).save('c|oppB', 'c', plan(), client({ outcome: { kind: 'confirmed' } }));
    check('refused or confirmed: nothing kept', store.m.size === 0);
  }
  // Deals are separate.
  {
    const store = memStore();
    await new S.SellerConversationSaveCoordinator(() => {}, store).save(K, 'contact', plan(), client({ outcome: IND }));
    const c2 = new S.SellerConversationSaveCoordinator(() => {}, store);
    check('another deal of the same contact restores nothing', c2.results('contact|oppB').note === undefined && c2.restoredCallId('contact|oppB') === null);
  }
  // The browser store's parser.
  check('malformed stored data is dropped whole', U.parseUnresolved('not json').length === 0 && U.parseUnresolved('[{"id":"note"}]').length === 0 && U.parseUnresolved('[{"id":"bogus","signature":"s","requestId":"r","sent":{"kind":"note","contactId":"c","at":"t","body":"b"}}]').length === 0);
  check('a well-formed entry parses', U.parseUnresolved(JSON.stringify([{ id: 'note', signature: 's', requestId: 'r', sent: { kind: 'note', contactId: 'c', at: 't', body: 'b' } }])).length === 1);
  check('no browser storage: the store is a no-op', U.createLocalUnresolvedStore('env').load('k').length === 0);

  console.log(`\nB15-30 unresolved save recovery: ${checks - failures}/${checks} checks passed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
