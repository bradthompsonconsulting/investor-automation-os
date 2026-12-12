/**
 * Board 15 / Pass 1 — B3 Seller Call content (INV-103, INV-104, INV-105).
 *
 * Offline, source-text checks, following this repository's convention for UI
 * wiring (see test-seller-call-workspace-wiring.cjs). The question engine's
 * behaviour is tested in test-next-best-question.cjs (F34 section) and
 * test-seller-call-conversation-first.cjs; this file checks the page.
 */
const fs = require('fs');
const path = require('path');

const APP = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(APP, p), 'utf8');

let checks = 0;
let failures = 0;
function check(label, actual, expected) {
  checks++;
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `\n      expected ${JSON.stringify(expected)}\n      actual   ${JSON.stringify(actual)}`}`);
}

const page = read('src/pages/SellerCallWorkspace.tsx');
const nbq = read('src/lib/underwriting/next-best-question.ts');

// ── F34: internal underwriting items never read to the seller ──────────────
check('F34 ARV and deal economics are the operator categories',
  /export const OPERATOR_CATEGORIES: readonly MaterialCategory\[\] = \["arv", "deal_economics"\];/.test(nbq), true);
check('F34 the page reads the operator checklist from the same engine',
  /computeOperatorChecklist\(newOfferReadiness, known, board8\)/.test(page), true);
{
  const cardStart = page.indexOf('data-testid="next-best-question-panel"');
  const checklistAt = page.indexOf('data-testid="operator-underwriting-checklist"');
  const cardEnd = page.indexOf('{/* Board 15 / Pass 1 F34 (INV-103) — the operator\'s underwriting');
  check('F34 the operator checklist renders after (outside) the Suggested Next Question card',
    cardStart !== -1 && cardEnd > cardStart && checklistAt > cardEnd, true);
}
check('F34 the checklist is labelled as not for the seller',
  page.includes('Your underwriting checklist — not for the seller'), true);
check('F34 the card handles "no seller question left"',
  /nextBestQuestion\.kind === "operator_only" \? \(\s*<div data-testid="next-best-question-operator-only"/.test(page), true);
// B15-03 slice A (Captain hosted Test 2026-11-03): the separate Next objective line was removed as redundant;
// the "no seller question left" case stays handled by the card above.
check('F34 the redundant Next objective line is gone (Captain 2026-11-03); the card above still handles it',
  !/data-testid="seller-call-next-objective"/.test(page) && /data-testid="next-best-question-operator-only"/.test(page), true);

// ── F31 / F36: recorded Current Offer, same carrier on both screens ──────────
const rail = read('src/lib/rail.ts');
const contactPage = read('src/pages/ContactWorkspace.tsx');
check('F31 the rail reads Current Offer through the shared carrier reader',
  /import \{ readCurrentOfferFromOpportunity \} from "\.\/current-offer-carrier";/.test(rail)
    && /const currentOffer = readCurrentOfferFromOpportunity\(opp\.customFields, ids\.currentOffer\);/.test(rail), true);
check('F31 the contact page binds the same carrier id Seller Call uses',
  /currentOffer: RAIL_CONFIG\.opportunityFacts\.currentOffer,/.test(contactPage)
    && /readCurrentOfferFromOpportunity\(opp\.customFields, CONFIG\.opportunityFacts\.currentOffer\)/.test(page), true);
check('F31 the Seller Call deal bar renders the recorded-offer note',
  /\{cell\.value\.note \? \(\s*<span data-testid=\{`deal-bar-note-\$\{cell\.key\}`\}/.test(page), true);
check('F36 no "negotiation carrier" jargon is rendered by the rail or the deal bar',
  /WAITING on negotiation/.test(rail.replace(/\/\*[\s\S]*?\*\//g, '')) || /WAITING on negotiation/.test(read('src/lib/seller-call-deal-bar.ts').replace(/\/\*[\s\S]*?\*\//g, '')), false);

// ── F29 / F30 / F32 / F33 / F35 / F37 / F43 / F55 / F41 ──────────────────────
const copy = read('src/lib/call-outcome-copy.ts');
const callLog = read('src/components/CallLogControl.tsx');
const uw = read('src/pages/UnderwritingWorkspace.tsx');
check('F29 the contact page calls the GHL action by the Seller Call name',
  /<PhoneCall size=\{14\} \/> Call with GHL Phone/.test(contactPage) && !/Open GHL to Call/.test(contactPage), true);
check('F30 both outcome sets say what they are for and where the other lives',
  /export const CALL_LOG_PURPOSE =/.test(copy) && /\{CALL_LOG_PURPOSE\}/.test(callLog)
    && /export const CONVERSATION_OUTCOME_PURPOSE =/.test(copy) && /\{CONVERSATION_OUTCOME_PURPOSE\}/.test(page), true);
// Seller Workspace Part 4 (plan v3 Finish Call, Captain GO 2026-11-30) supersedes "Seller Call does not mount the call
// log": the SAME CallLogControl now sits on Seller Call, in one Finish Call section, BEFORE the conversation outcome. The
// two sets stay separate controls with separate writers (the call log never records an outcome).
check('F30 the two sets stay separate controls: Seller Call mounts the call log once, inside Finish Call, before the separate conversation outcome panel',
  (page.match(/<CallLogControl/g) || []).length === 1
    && page.indexOf('data-testid="finish-call"') !== -1
    && page.indexOf('data-testid="finish-call"') < page.indexOf('<CallLogControl')
    && page.indexOf('<CallLogControl') < page.indexOf('data-testid="call-outcome-panel"'), true);
check('F32 the readiness badge collapses its reasons to a count',
  /<details data-testid="readiness-reasons"/.test(page) && /open \{readiness\.reasons\.length === 1 \? "item" : "items"\}/.test(page), true);
check('F33 the decision panel opens only from the per-deal state, set once inputs belong to the contact on screen',
  /<details\s+data-testid="readiness-human-action-panel"\s+open=\{decisionPanelOpen\}/.test(page)
    && page.includes('const decisionInputsReady = decisionPanelKey !== null && loadCompleteFor === contactId && contact?.id === contactId && notes !== null;')
    && /setNotes\(notesResult\.notes \?\? \[\]\);\r?\n\s+setLoadCompleteFor\(contactId\);/.test(page), true);
check('F33 the default is set once per deal: open only for a current decision; stale or none starts closed',
  page.includes('if (decisionInputsReady && decisionPanelKey !== null && !decisionPanelOpenByDeal.has(decisionPanelKey)) {')
    && page.includes('decisionPanelOpenByDeal.set(decisionPanelKey, readinessHumanActionRecord !== null && !decisionIsStale);'), true);
check('F33 until inputs are ready the panel is a plain loading line, not a control',
  /\{readiness && !decisionInputsReady \? \([\s\S]{0,400}<div\r?\n\s+data-testid="readiness-human-action-panel-loading"[\s\S]{0,400}Offer Readiness decision — loading this deal…\r?\n\s+<\/div>\r?\n\s+\) : readiness \? \(\r?\n\s+<details\r?\n\s+data-testid="readiness-human-action-panel"/.test(page), true);
check('F33 a stale decision says so in the panel summary',
  page.includes('"Offer Readiness decision — last decision is stale; a fresh one is needed to authorize (optional)"'), true);
{
  const known = page.slice(page.indexOf('>Known facts</div>'), page.indexOf('What We Still Need / Offer Readiness -- item 3'));
  check('F32 Known facts no longer repeats ARV or Repairs; Seller Ask stays',
    known.length > 0 && !/<div>ARV:|<div>Repairs:/.test(known) && known.includes('<div>Seller Ask:'), true);
}
check('F32 the sticky deal bar still states ARV and Repairs (unchanged)',
  /* B15-22: the two cells may carry their approval note (withNote); label, value and wait text unchanged. */
  /(?:withNote\()?factCell\("arv", "ARV", input\.arv, "Not yet established"\)(?:, arvNote\))?,\r?\n\s+(?:withNote\()?factCell\("repairs", "Repairs", input\.repairs, "Not yet established"\)(?:, repairsNote\))?,/.test(read('src/lib/seller-call-deal-bar.ts'))
    /* B15-26 (INV-134): DealBar may also take the spread status (colors the Spread figure only). */
    && /<DealBar cells=\{dealBarCells\}(?: compact)?(?: spreadStatus=\{spreadStatus\})? \/>/.test(page), true);
check('F32 the operator checklist is unchanged',
  page.includes('data-testid="operator-underwriting-checklist"'), true);
check('F32 with no ARV the ARV & Comps line names the next action (Jess, option B)',
  page.includes('? "No ARV yet — start with Get Comps."') && !page.includes('? "Not yet established."'), true);
check('F35 each transaction-assumption input has a visible label and "None known"',
  ['How the deal is structured', 'Closing and move-out (possession) expectations', 'Known title problems'].every((l) => page.includes(l))
    && (page.match(/\/> None known\r?\n/g) || []).length === 3, true);
check('F37 the contact page renders Notes before the record folders',
  contactPage.indexOf('>Notes</h2>') !== -1 && contactPage.indexOf('>Notes</h2>') < contactPage.indexOf('data-testid="record-section"'), true);
check('F43 each assignment mode is explained',
  /data-testid="assignment-mode-explanations"/.test(uw) && ['Standard Minimum</strong>', '25% of Buyer Profit</strong>', 'Manual</strong>'].every((t) => uw.includes(t)), true);
check('F55 Seller Call renders no internal "Board #9" name',
  /Board #9 completes/.test(page), false);
check('F41 the Seller Call repairs link says where the estimate is made',
  page.includes('"Estimate repairs in Underwriting"'), true);

console.log(`\nBoard 15 B3 Seller Call: ${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
