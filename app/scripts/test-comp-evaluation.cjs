/**
 * Seller Workspace Part 2 correction (Captain GO 2026-11-28) -- whole-file comp evaluation (src/lib/comp-evaluation.ts)
 * over the UNCHANGED B7-05 classifier and B7-06 valuation engine. Offline, pure, fictional fixtures.
 *   node scripts/test-comp-evaluation.cjs
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
require('./harness/ts-loader.cjs');
const APP = path.resolve(__dirname, '..');
const E = require(path.join(APP, 'src/lib/comp-evaluation.ts'));
const P = require(path.join(APP, 'src/lib/propstream-comp-csv.ts'));
const W = require(path.join(APP, 'src/lib/arv-workspace-model.ts'));
const FLOOR = 25;
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d)}`}`); } };

const csv = (f) => fs.readFileSync(path.join(APP, 'scripts/fixtures', f), 'utf8');
const meta = (f) => ({ fileName: f, importedAt: '2026-11-28T15:00:00.000Z' });
const SUBJECT = { asOfDate: '2026-11-28', propertyType: 'Single Family Residential', squareFeet: 1800, subdivision: 'FIXTURE PARK', beds: 3, baths: 2, yearBuilt: 1995 };
const AUSTIN = { city: 'Austin', state: 'TX', postalCode: '78701' };
const evalFile = (f, investor = {}, subject = SUBJECT) => {
  const imported = P.importPropStreamCompCsv(csv(f), meta(f));
  const ev = E.evaluateCompFile({ subject, location: AUSTIN, candidates: imported.evidence, investor });
  const run = W.runArvWorkspace({ csv: csv(f), metadata: meta(f), subject, assessments: ev.assessments, level: ev.level });
  const by = (street) => ev.comps.find((c) => c.comp.address.street === street);
  return { imported, ev, run, by };
};

/* ---------- the full Austin file: positive path ---------- */
const full = evalFile('seller-workspace-comps-austin.csv');
check('the whole file is read (9 sales) with no import errors', full.imported.evidence.length === 9 && !full.imported.issues.some((i) => i.severity === 'error'));
check('Level 1 (6 months) accepts 2, so the SAME file is evaluated under Level 2 (12 months) automatically and accepts 3',
  full.ev.standard.acceptedCount === 2 && full.ev.expanded && full.ev.expanded.acceptedCount === 3 && full.ev.level === 'EXPANDED' && full.ev.needed === 0 && /Level 1 .* accepted 2; the same file under Level 2 .* accepted 3/.test(full.ev.message), full.ev.message);
check('a NEW ARV is calculated by the existing engine from the 3 accepted sales, distinguishable from the preloaded $650,000',
  full.run.reconciliation.outcome === 'RECOMMENDED' && full.run.reconciliation.recommendedArv > 500000 && full.run.reconciliation.recommendedArv < 560000 && full.run.reconciliation.acceptedEvidenceIds.length === 3 && full.run.search.level === 'EXPANDED',
  full.run.reconciliation);
check('the engine run and the evaluation agree on what is accepted', JSON.stringify([...full.run.reconciliation.acceptedEvidenceIds].sort()) === JSON.stringify(full.ev.comps.filter((c) => c.disposition === 'ACCEPTED').map((c) => c.comp.evidenceId).sort()));
check('accepted sales say why and that they count', ['140 Fixture Ln', '212 Fixture Ln', '98 Sample Ct'].every((s) => full.by(s).disposition === 'ACCEPTED' && full.by(s).nextAction === 'Counts toward the ARV.' && full.by(s).provenance.market === 'file' && full.by(s).provenance.transaction === 'file'));
check('Austin does not accept unrelated McKinney sales -- even one reporting the same subdivision name',
  full.by('2632 Valley Creek Trl').disposition === 'REJECTED' && /different market: the comp is in McKinney, TX; the subject is in Austin, TX/.test(full.by('2632 Valley Creek Trl').reasons.join(' ')));
check('an unusable zero price is a specific hard exclusion', full.by('77 Fixture Ln').disposition === 'REJECTED' && /price/i.test(full.by('77 Fixture Ln').reasons.join(' ')));
check('a reported sale situation (REO) needs judgment, says what to confirm, and would count if confirmed',
  full.by('31 Fixture Ln').disposition === 'NEEDS_REVIEW' && full.by('31 Fixture Ln').needs.join() === 'transaction' && full.by('31 Fixture Ln').ifConfirmed === 'ACCEPTED' && /REO/.test(full.by('31 Fixture Ln').reasons.join(' ')));
check('another subdivision in the same city needs a market judgment (the file cannot show it), not a rejection',
  full.by('1500 E 6th St').disposition === 'NEEDS_REVIEW' && full.by('1500 E 6th St').needs.join() === 'market' && /does not show whether this sale competes/.test(full.by('1500 E 6th St').reasons.join(' ')));
check('a size outside the window is Supporting (context only), with the reason', full.by('400 Fixture Ln').disposition === 'SUPPORTING' && /square footage/.test(full.by('400 Fixture Ln').reasons.join(' ')) && /Context only/.test(full.by('400 Fixture Ln').nextAction));
check('a different property type stays a hard exclusion', full.by('12 Fixture Ct Unit 4').disposition === 'REJECTED' && /property type/i.test(full.by('12 Fixture Ct Unit 4').reasons.join(' ')));
check('best matches first: Accepted (nearest first), then Supporting, then Needs Review, then Rejected',
  JSON.stringify(full.ev.comps.map((c) => c.comp.address.street)) === JSON.stringify(['140 Fixture Ln', '98 Sample Ct', '212 Fixture Ln', '400 Fixture Ln', '31 Fixture Ln', '1500 E 6th St', '2632 Valley Creek Trl', '77 Fixture Ln', '12 Fixture Ct Unit 4']),
  full.ev.comps.map((c) => c.comp.address.street));
check('minor differences stay warnings (no dollar adjustment)', full.by('212 Fixture Ln').warnings.some((w) => /Square-footage difference/.test(w) && /No dollar adjustment/.test(w)));

/* ---------- investor judgment ---------- */
const gid = full.by('1500 E 6th St').comp.evidenceId, aid = full.by('140 Fixture Ln').comp.evidenceId;
const confirmed = evalFile('seller-workspace-comps-austin.csv', { [gid]: { evidenceId: gid, marketRelationship: 'LOCAL_COMPETITIVE_MARKET', marketReason: 'Confirmed by the investor', transactionReliability: 'UNKNOWN', transactionReason: '' } });
check('confirming a Needs Review market judgment makes it Accepted (investor provenance), and the engine counts it',
  confirmed.by('1500 E 6th St').disposition === 'ACCEPTED' && confirmed.by('1500 E 6th St').provenance.market === 'investor' && confirmed.run.reconciliation.acceptedEvidenceIds.length >= 3);
const rejected = evalFile('seller-workspace-comps-austin.csv', { [aid]: { evidenceId: aid, marketRelationship: 'UNKNOWN', marketReason: '', transactionReliability: 'UNRELIABLE', transactionReason: 'Family sale' } });
check("the investor's judgment overrides the file's (an unreliable sale is rejected)", rejected.by('140 Fixture Ln').disposition === 'REJECTED' && /Family sale/.test(rejected.by('140 Fixture Ln').reasons.join(' ')));

/* ---------- insufficient evidence: honest ---------- */
const two = evalFile('seller-workspace-comps-austin-two.csv');
check('two qualifying sales: both shown as Accepted and "you need 1 more"', two.ev.acceptedCount === 2 && two.ev.needed === 1 && /2 usable sales .* you need 1 more/.test(two.ev.message) && two.ev.comps.filter((c) => c.disposition === 'ACCEPTED').length === 2, two.ev.message);
check('with fewer than three: no ARV is calculated (the existing 3-comp safeguard), and another export is requested',
  two.run.reconciliation.recommendedArv === null && two.run.reconciliation.outcome === 'INSUFFICIENT EVIDENCE' && typeof two.ev.nextInstruction === 'string' && /Level 2 EXPANDED/.test(two.ev.nextInstruction));
check('the message points at the sale that could count if confirmed', /1 sale below needs your judgment/.test(two.ev.message));
const mck = evalFile('propstream-comparable-export.csv');
check('the existing McKinney export against the Austin subject: nothing accepted, every McKinney sale rejected as a different market',
  mck.ev.acceptedCount === 0 && mck.ev.comps.every((c) => c.disposition === 'REJECTED') && mck.ev.comps.filter((c) => /different market/.test(c.reasons.join(' '))).length >= 3 && mck.run.reconciliation.recommendedArv === null);

/* ---------- incomplete subject / reviews ---------- */
const noSub = evalFile('seller-workspace-comps-austin.csv', {}, { ...SUBJECT, subdivision: '' });
check('without the subject subdivision the file cannot establish the market: nothing is silently accepted; the sales wait for judgment',
  noSub.ev.acceptedCount === 0 && noSub.ev.comps.filter((c) => c.disposition === 'NEEDS_REVIEW').length >= 3 && noSub.run.reconciliation.recommendedArv === null);
check('an MLS source alone never establishes the sale: a sale situation keeps it in review even when it is MLS Sold', full.by('31 Fixture Ln').comp.saleSource === 'MLS' && full.by('31 Fixture Ln').disposition === 'NEEDS_REVIEW');

/* ---------- Captain 2026-11-29: when the subdivision is the missing fact, confirm it first ---------- */
check('blank subdivision: the next step is to confirm it (FIXTURE PARK would make 3 qualify), NOT to get more comps',
  noSub.ev.subdivisionFirst && noSub.ev.subdivisionChoices[0].subdivision === 'FIXTURE PARK' && noSub.ev.subdivisionChoices[0].accepted === 3 && noSub.ev.nextInstruction === null
  && /Confirm the subject's subdivision first/.test(noSub.ev.message) && /If the subject is in FIXTURE PARK, 3 sales in this file qualify/.test(noSub.ev.message)
  && !noSub.ev.subdivisionChoices.some((c) => c.subdivision === 'EAST SIDE ADDN' && c.accepted >= 3), noSub.ev);
check('with the subdivision confirmed there is no prompt (and the comp rules and 3-sale minimum are unchanged)', !full.ev.subdivisionFirst && full.ev.subdivisionChoices.length === 0 && full.ev.acceptedCount === 3);
const twoNoSub = evalFile('seller-workspace-comps-austin-two.csv', {}, { ...SUBJECT, subdivision: '' });
check('blank subdivision with only two possible: confirm it first, and the request for another export stays (2 < 3)',
  twoNoSub.ev.subdivisionFirst && twoNoSub.ev.subdivisionChoices[0].accepted === 2 && typeof twoNoSub.ev.nextInstruction === 'string', twoNoSub.ev.subdivisionChoices);

/* ---------- the engines are unchanged ---------- */
const { execSync } = require('node:child_process');
const diff = execSync('git diff 55a07f851baf296449bea45d9e38c49c98b61426 -- src/lib/comp-classification.ts src/lib/arv-reconciliation.ts src/lib/arv-workspace-model.ts src/lib/propstream-comp-csv.ts src/lib/arv-persist.ts', { cwd: APP, encoding: 'utf8' });
check('the classifier, valuation engine, workspace model, CSV importer and ARV persist are byte-unchanged from 55a07f8', diff === '', diff.slice(0, 300));

if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(2); }
console.log(`\nchecksRun=${checks} failures=${failures} floor=${FLOOR} ${failures === 0 ? 'OK' : 'FAILED'}`);
process.exit(failures === 0 ? 0 : 1);
