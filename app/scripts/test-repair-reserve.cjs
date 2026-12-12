/**
 * Seller Workspace Part 2 -- the private reserve for unresolved repairs (src/lib/repair-reserve.ts). Pure, offline.
 *   node scripts/test-repair-reserve.cjs
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs');
require('./harness/ts-loader.cjs');
const APP = path.resolve(__dirname, '..');
const R = require(path.join(APP, 'src/lib/repair-reserve.ts'));
const FLOOR = 7;
let checks = 0, failures = 0;
const check = (n, ok, d) => { checks++; if (ok) console.log(`PASS  ${n}`); else { failures++; console.log(`FAIL  ${n}${d === undefined ? '' : ` -- ${JSON.stringify(d)}`}`); } };

const s = R.reserveScenario({ total: 18600, unresolved: 2 }, '$5,000');
check('applies while items are unresolved; added AFTER the engine total (no FMTM on it)', s.applies && s.engineTotal === 18600 && s.reserve === 5000 && s.scenarioTotal === 23600, s);
check('drops out once every item is resolved, whatever was typed', JSON.stringify(R.reserveScenario({ total: 18600, unresolved: 0 }, '5000')) === JSON.stringify({ applies: false, reason: 'resolved', engineTotal: 18600 }));
check('blank or zero is no reserve', R.reserveScenario({ total: 1, unresolved: 1 }, '').applies === false && R.reserveScenario({ total: 1, unresolved: 1 }, '0').reason === 'no_reserve');
check('an invalid amount is refused, never guessed', R.reserveScenario({ total: 1, unresolved: 1 }, 'about 5k').reason === 'invalid' && R.parseReserve('-5') === 'invalid' && R.parseReserve('12.345') === 'invalid');
check('the engine total is never changed by the reserve', R.reserveScenario({ total: 18600, unresolved: 3 }, '9999').engineTotal === 18600);
const lib = fs.readFileSync(path.join(APP, 'src/lib/repair-reserve.ts'), 'utf8').split('*/').slice(1).join('');
check('pure: no I/O, no GHL, no storage, no readiness or approval import', !/import|fetch\(|localStorage|ghl|readiness|approval/i.test(lib));
const panel = fs.readFileSync(path.join(APP, 'src/components/PropertyConditionPanel.tsx'), 'utf8');
check('the panel never hands the reserve to the estimator, approval or any write (only onEstimate flows in)',
  /<RepairEstimator key=\{opportunityId\} opportunityId=\{opportunityId\} onPersisted=\{onPersisted\} onEstimate=\{setEngine\} \/>/.test(panel) && !/reserveRaw[^\n]*(RepairEstimator|fetch|ghl|save)/.test(panel) && !/localStorage|sessionStorage/.test(panel));

if (checks !== FLOOR) { console.error(`FAILED: expected exactly ${FLOOR} checks, ran ${checks}.`); process.exit(2); }
console.log(`\nchecksRun=${checks} failures=${failures} floor=${FLOOR} ${failures === 0 ? 'OK' : 'FAILED'}`);
process.exit(failures === 0 ? 0 : 1);
