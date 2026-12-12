/**
 * Repairs approval -- the SERVER note guard (Jess D4, 2026-11-20): netlify/functions/lib/write-note-guard.ts
 * validateLedgerNote, loaded for real through a TypeScript require hook, with a fake GHL boundary. Offline; nothing
 * leaves the process.
 *
 *   G1  a Confirm (confirmed_existing) for the deal's CURRENT amount is accepted; $0 too
 *   G2  a stale amount, a blank deal total, or a deal owned by another contact is refused (nothing sent)
 *   G3  Underwriting's underwriting_approve note obeys the same deal-and-amount check
 *   G4  the Test-only evidence note cannot be posted as a plain note (it is written only by repair-approval-save);
 *       a malformed repairs approval is refused too
 *   G5  a named foreign operator is refused, as for every carrier; a plain note is unchanged
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

process.env.IAOS_ENV = 'test';
const APP = path.resolve(__dirname, '..');
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (name, parent, ...rest) {
  if (name.startsWith('.') && parent) {
    const candidate = path.resolve(path.dirname(parent.filename), name + '.ts');
    if (fs.existsSync(candidate)) return candidate;
  }
  return originalResolve.call(this, name, parent, ...rest);
};
Module._extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText, filename);

const { validateLedgerNote } = require(path.join(APP, 'netlify/functions/lib/write-note-guard.ts'));
const L = require(path.join(APP, 'src/lib/repair-approval-ledger.ts'));
const SERVER_EVIDENCE = require(path.join(APP, 'netlify/functions/lib/repair-evidence.ts'));
const { getConfig } = require(path.join(APP, 'shared/ghl-config.ts'));
const REPAIRS = getConfig('test').opportunityFacts.repairs;

let checks = 0, failures = 0;
async function check(name, fn) { checks += 1; try { await fn(); console.log(`PASS  ${name}`); } catch (e) { failures += 1; console.error(`FAIL  ${name}\n      ${e && e.message}`); } }
const accepts = async (p) => { await p; };
const refuses = async (p, re) => { let err = null; try { await p; } catch (e) { err = e; } if (!err) throw new Error('was accepted'); if (re && !re.test(err.message)) throw new Error(`refused for another reason: ${err.message}`); };

const CONTACT = 'fixture-contact', OPP = 'fixture-opportunity';
const boundary = (repairs, owner = CONTACT) => ({
  opportunity: async (id) => ({ id, contactId: owner, customFields: repairs === undefined ? [] : [{ id: REPAIRS, fieldValue: repairs }] }),
  notes: async () => [],
});
const note = (amount, kind = 'confirmed_existing', operator = null) => L.formatRepairApprovalNote({ opportunityId: OPP, amount, kind, at: '2026-11-20T15:00:00.000Z', operator });
const OP = 'brad@example.invalid';

(async () => {
  await check('G1 a Confirm for the deal\'s current amount ($40,000) is accepted', () => accepts(validateLedgerNote(boundary(40000), CONTACT, note(40000), OP)));
  await check('G1 an explicit $0 Confirm for a $0 deal total is accepted', () => accepts(validateLedgerNote(boundary(0), CONTACT, note(0), OP)));
  await check('G2 a stale amount (note $40,000, deal now $45,000) is refused', () => refuses(validateLedgerNote(boundary(45000), CONTACT, note(40000), OP), /current repair total/));
  await check('G2 a blank deal total is refused (an approval needs an amount on the deal)', () => refuses(validateLedgerNote(boundary(undefined), CONTACT, note(40000), OP), /current repair total/));
  await check('G2 $0 does not approve a blank total, and a blank does not approve $0', async () => {
    await refuses(validateLedgerNote(boundary(undefined), CONTACT, note(0), OP), /current repair total/);
    await refuses(validateLedgerNote(boundary(0), CONTACT, note(1), OP), /current repair total/);
  });
  await check('G2 a deal owned by another contact is refused', () => refuses(validateLedgerNote(boundary(40000, 'other-contact'), CONTACT, note(40000), OP), /another contact/));
  await check('G3 Underwriting\'s underwriting_approve note: accepted for the current amount, refused for a stale one', async () => {
    await accepts(validateLedgerNote(boundary(41000), CONTACT, note(41000, 'underwriting_approve'), OP));
    await refuses(validateLedgerNote(boundary(41500), CONTACT, note(41000, 'underwriting_approve'), OP), /current repair total/);
  });
  await check('G4 the Test-only evidence note cannot be posted as a plain note (even a well-formed one)', () => {
    const p = SERVER_EVIDENCE.validatePayload({ opportunityId: OPP, contactId: CONTACT, operator: 'brad', total: 40000, complete: true, lineCount: 3, basisDigest: 'a'.repeat(64) });
    const e = SERVER_EVIDENCE.renderEvidence({ opId: 'op-1', admittedAt: '2026-11-20T15:00:00.000Z' }, p);
    return refuses(validateLedgerNote(boundary(40000), CONTACT, e, OP), /undeclared ledger note/);
  });
  await check('G4 a malformed repairs approval is refused', () => refuses(validateLedgerNote(boundary(40000), CONTACT, note(40000).replace('Approved repairs: 40000', 'Approved repairs: 40000.00'), OP)));
  await check('G5 a named foreign operator is refused, as for every carrier', () => refuses(validateLedgerNote(boundary(40000), CONTACT, note(40000, 'confirmed_existing', 'someone-else'), OP), /operator/i));
  await check('G5 a plain note is unchanged (accepted)', () => accepts(validateLedgerNote(boundary(40000), CONTACT, 'Called the seller, will call back Friday.', OP)));

  const FLOOR = 11;
  console.log(`\nRepairs approval server guard: ${checks - failures}/${checks} checks passed`);
  if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(2); }
  process.exit(failures === 0 ? 0 : 1);
})();
