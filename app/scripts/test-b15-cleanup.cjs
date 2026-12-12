/**
 * Board 15 cleanup (Brad's Test checks, 2026-10-06) -- offline checks, in CI.
 *
 *   1. No internal Board / issue / commit / repository / PB-D references in
 *      operator-visible text: the Contract Workspace (template name, the
 *      Agreement Reached meaning, the send-evidence message), the no-deal
 *      reasons (PB-D55) and the Seller Call question text (PB-D56). Stored
 *      values (the template source in authorization records, the disposition
 *      evidence summary) are unchanged -- only their display.
 *   2. "Unnamed contact" wherever a contact's name is shown; the Seller Call
 *      header phone is formatted.
 *   3. An expired read session shows a sign-in recovery screen (never the
 *      page's raw failed reads); the page stays mounted behind it, is never
 *      remounted (drafts and pending saves survive) and re-reads its data
 *      when sign-in returns (Bones, PR #131).
 */
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const APP = path.resolve(__dirname, '..');
Module._extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText, filename);

let checks = 0;
let failures = 0;
function check(name, ok, detail) {
  checks += 1;
  if (!ok) failures += 1;
  console[ok ? 'log' : 'error'](`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || detail === undefined ? '' : `  ${JSON.stringify(detail)}`}`);
}
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');
/** Source with comments removed, so only code and rendered strings remain. */
const code = (rel) => read(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/.*$/gm, '$1');
const INTERNAL = /\bBoard ?#?\d|\bINV-\d|\bPB-D\d|\bcommitted\b|\brepositor|\bgithub\b|docs\//;

const display = require(path.join(APP, 'src/lib/operator-display.ts'));
const docModel = require(path.join(APP, 'src/lib/contract-document-model.ts'));

// 1 -- internal references
check('the contract template is displayed by its document name only', display.contractTemplateDisplayName(docModel.CONTRACT_DOCUMENT_TEMPLATE_SOURCE) === 'TREC Resale Home Contract', display.contractTemplateDisplayName(docModel.CONTRACT_DOCUMENT_TEMPLATE_SOURCE));
check('the stored template source is unchanged (it is part of persisted authorization records)', /committed d7a2b18/.test(docModel.CONTRACT_DOCUMENT_TEMPLATE_SOURCE));
const contract = code('src/pages/ContractWorkspace.tsx');
check('Contract Workspace renders the template through contractTemplateDisplayName', /\{contractTemplateDisplayName\(contractDocumentPreview\.templateSource\)\}/.test(contract) && !/\{contractDocumentPreview\.templateSource\}/.test(contract));
check('Contract Workspace renders the operator Agreement Reached meaning (no board name)', /\{AGREEMENT_REACHED_OPERATOR_MEANING\}/.test(contract) && !INTERNAL.test(display.AGREEMENT_REACHED_OPERATOR_MEANING));
check('the contract send-evidence message names no issue key', !/INV-\d/.test(code('src/lib/contract-lifecycle-model.ts').match(/message: "The supplied send evidence[^"]*"/)?.[0] ?? 'missing'));
check('no-deal reasons on Seller Call and Underwriting carry no PB-D55', !/reason="[^"]*PB-D55/.test(code('src/pages/SellerCallWorkspace.tsx')) && !/reason="[^"]*PB-D55/.test(code('src/pages/UnderwritingWorkspace.tsx')));
check('the Seller Call question text carries no PB-D56', !/"PB-D56/.test(code('src/lib/underwriting/next-best-question.ts')));
{
  // Every rendered string literal in the operator pages and the components they use.
  const files = ['src/pages/ContractWorkspace.tsx', 'src/pages/SellerCallWorkspace.tsx', 'src/pages/UnderwritingWorkspace.tsx', 'src/pages/ContactWorkspace.tsx', 'src/pages/Dashboard.tsx', 'src/components/NoDealYet.tsx', 'src/lib/board9-contract-model.ts', 'src/lib/contract-lifecycle-model.ts', 'src/lib/underwriting/next-best-question.ts'];
  const offenders = [];
  for (const f of files) {
    const lines = code(f).split('\n');
    lines.forEach((l, i) => {
      for (const m of l.matchAll(/"[^"\n]{3,}"|`[^`\n]{3,}`/g)) {
        const s = m[0];
        if (INTERNAL.test(s) && !/^["`](\.\/|\.\.\/)/.test(s) && !/evidenceSummary/.test(l) && !/CONTRACT_STATE_MEANING|agreement_reached:/.test(l) && !/CONTRACT_DOCUMENT_TEMPLATE_SOURCE/.test(l)) offenders.push(`${f}:${i + 1} ${s.slice(0, 80)}`);
      }
    });
  }
  // board9-contract-model's CONTRACT_STATE_MEANING restates the governing doc verbatim; it is displayed through the operator wording above.
  check('no other internal references in rendered strings of these screens', offenders.filter((o) => !/board9-contract-model/.test(o)).length === 0, offenders);
}

// 2 -- "Unnamed contact"
for (const f of ['src/pages/ContactWorkspace.tsx', 'src/pages/ContractWorkspace.tsx', 'src/pages/Dashboard.tsx', 'src/pages/SellerCallWorkspace.tsx', 'src/pages/UnderwritingWorkspace.tsx', 'src/pages/Segmentation.tsx', 'src/pages/Mailers.tsx', 'src/pages/Pipeline.tsx']) {
  const c = code(f);
  check(`${path.basename(f)}: a nameless contact is "Unnamed contact", never "Unknown"`, !/\|\|\s*"Unknown"|>Unknown</.test(c.replace(/stageName\.get\([^)]*\) \?\? "Unknown"/g, '')) && /UNNAMED_CONTACT/.test(c));
}
check('Seller Call header formats the phone', /\{contact\?\.phone \? ` · \$\{formatPhone\(contact\.phone\)\}` : ""\}/.test(code('src/pages/SellerCallWorkspace.tsx')));

// 3 -- expired session
const ra = code('src/components/ReadAccess.tsx');
check('a lapsed session shows the sign-in recovery screen with a Sign in again action', /data-testid="read-access-recovery"/.test(ra) && /Your sign-in has ended/.test(ra) && /Sign in again/.test(ra));
check('the page stays mounted behind it (one wrapper with a FIXED key, hidden while signed out)', /const page = <div key="page" hidden=\{status\.kind !== "signed_in"\}/.test(ra) && /return <>\{null\}\{page\}<\/>;/.test(ra) && /\{page\}\s*<\/>;/.test(ra));
check('Bones PR #131: the page is never remounted on recovery (no key derived from the recovery count)', !/key=\{[^}]*epoch/.test(ra));
check('recovery is signalled to the page, not forced by a remount', /if \(lapsed\.current\) \{ lapsed\.current = false; setEpoch\(\(e\) => e \+ 1\); \}/.test(ra) && /<ReadRecovered\.Provider value=\{epoch\}>\{children\}<\/ReadRecovered\.Provider>/.test(ra));
{
  // Every page that reads re-runs its READS on recovery (and only its reads).
  const pages = { Dashboard: /\}, \[readRecovered\]\);/, Calendars: /\}, \[readRecovered\]\);/, Contacts: /\}, \[readRecovered\]\);/, Conversations: /\}, \[selected, readRecovered\]\);/,
    Pipeline: /\}, \[readRecovered\]\);/, Segmentation: /\}, \[readRecovered\]\);/, Mailers: /load\(!firstLoad\.current\); firstLoad\.current = false; \}, \[readRecovered\]\);/,
    DealCalculator: /\}, \[readRecovered\]\);/, SellerCallWorkspace: /\}, \[contactId, readRecovered(?:, rereadTick)?\]\);/ /* repairs approval 2026-11-20: Confirm re-reads after a stale amount */, ContractWorkspace: /\}, \[contactId, readRecovered\]\);/,
    UnderwritingWorkspace: /\}, \[contactId, reloadTick, readRecovered\]\);/, ContactWorkspace: /if \(readRecovered === seenRecovery\.current\) return;/ };
  const missing = Object.entries(pages).filter(([f, re]) => { const c = code(`src/pages/${f}.tsx`); return !/const readRecovered = useReadRecovered\(\);/.test(c) || !re.test(c); }).map(([f]) => f);
  check('every reading page re-reads on recovery', missing.length === 0, missing);
}
{
  const cw = code('src/pages/ContactWorkspace.tsx');
  check('Contact page recovery: screen-keeping refresh once loaded, guarded first-load readers only for what never loaded (no navigation reset); waits while an editor is open',
    /function recoverReads\(\) \{\s*if \(!defs\) loadDefs\(\);[\s\S]*?if \(contact && detail && opps\) \{ void refreshAll\(\); return; \}\s*if \(!contact\) loadContact\(\);\s*if \(!detail\) loadDetail\(\);\s*if \(!opps\) loadOpportunities\(\);\s*loadNotes\(\);\s*loadConversations\(\);\s*\}/.test(cw)
    && /if \(anyEditorOpenRef\.current\) \{ recoveryPending\.current = true; setRefreshDeferred\(true\); return; \}/.test(cw)
    && /if \(recoveryPending\.current\) \{ recoveryPending\.current = false; recoverReads\(\); return; \}/.test(cw));
  check('ARV comps: a re-read of the same contact never re-seeds (overwrites) the subject draft',
    /if \(seededFor\.current === contact\.id\) return;/.test(code('src/components/ArvCompsWorkspace.tsx')));
  check('Mailers: a recovery re-read keeps ticked tasks that still exist', /setChecked\(\(prev\) => new Set\(\[\.\.\.prev\]\.filter\(\(t\) => present\.has\(t\)\)\)\);/.test(code('src/pages/Mailers.tsx')));
  check('Dashboard: "new since last visit" is recorded on the first load only', /if \(visitRecorded\.current\) return;\s*visitRecorded\.current = true;/.test(code('src/pages/Dashboard.tsx')));
}
check('before any sign-in, the single sign-in landing is unchanged (no page rendered)', /if \(!wasSignedIn\) \{[\s\S]{0,600}>Sign in to IAOS<\/h1>[\s\S]{0,400}<\/div>;\s*\}/.test(ra));

// 4 -- Bones, PR #131 re-review at b34c6d5 (behaviour proven in test-read-session-recovery.cjs P1CL / P1BLUR / P2UW).
{
  const cl = code('src/components/CallLogControl.tsx');
  /* Board 15 / PR #131 (Bones, re-review of 808e105): ownership is DURABLE and
     server-side (call-log-barrier); behaviour in test-call-log-barrier.cjs and
     test-call-log-ownership.cjs. */
  check('call log: a NEW operation (new id) is begun before the first write; nothing is sent unless it succeeds',
    /const op = crypto\.randomUUID\(\);/.test(cl)
    && /try \{ reserved = await beginOperation\(cid, op, chosen, body\); \}\s*catch \{\s*if \(!forThis\(cid\)\) return;\s*setSubmit\(\{ status: "not_saved", message: RESERVATION_FAILED_MESSAGE \}\);[\s\S]{0,140}return;\s*\}/.test(cl)
    && cl.indexOf('await beginOperation(cid, op, chosen, body)') < cl.indexOf('await sendCallLogStep(cid, "result"'));
  check('call log: Save refuses unless the server reports the contact clear (any session\'s unfinished save blocks it)',
    /if \(!result \|\| inFlight\.current\.has\(cid\)\) return;[^\n]*\n\s*if \(owner\.kind !== "clear"\) return;/.test(cl)
    && /data-testid="call-log-save" onClick=\{\(\) => void save\(\)\} disabled=\{busy \|\| locked \|\| !result\}/.test(cl) && /const locked = owner\.kind !== "clear";/.test(cl));
  check('call log: ownership is read from the server on load and on every contact change (reload, navigation, another session)',
    /useEffect\(\(\) => \{\s*const cid = contactId;\s*setOwner\(\{ kind: "checking" \}\);[\s\S]*?readCallLogStatus\(cid\)[\s\S]*?\}, \[contactId\]\);/.test(cl));
  check('call log: Check again resumes THIS operation (never creates an attempt) and continues only through the server-given existing attempts',
    /async function checkAgain\(\)[\s\S]*?first = await resumeOperation\(cid, known\);[\s\S]*?await runOperation\(cid, known, first\);/.test(cl) && /data-testid="call-log-check-again"/.test(cl)
    && /if \(view\.state !== "open" \|\| view\.next\.action !== "send"\) \{ apply\(cid, view\); return; \}/.test(cl));
  check('call log: Retry notes / Retry last-touch time name the attempt they retry (after) and continue the SAME operation',
    /view = await retryAttempt\(cid, op, slot, after\);/.test(cl) && /data-testid="call-log-retry-note"/.test(cl) && /data-testid="call-log-retry-touch"/.test(cl));
  check('call log: after any answer that is not a confirmation, the operation is read by its ORIGINAL id (never contact-level guessing)',
    (cl.match(/await readOperation\(cid, op\)/g) || []).length >= 5);
  check('call log: an attempt runs to its end for ITS contact; only the screen follows the contact shown (no screen update for another contact)',
    /const forThis = \(cid: string\) => current\.current === cid;/.test(cl) && (cl.match(/forThis\(cid\)/g) || []).length >= 10
    && /if \(outcome\.kind === "confirmed"\) \{\s*\/\/[^\n]*\n\s*if \(forThis\(cid\)\) \{ if \(slot === "note"\) onNoteWritten\(\); else onAttempt\(at\); \}/.test(read('src/components/CallLogControl.tsx').replace(/\r\n/g, '\n')));

  // Board 14-13 autosave: Seller Call adds five save-on-leave fields (Seller Position, three transaction assumptions, the price).
  const blurSites = { 'src/pages/SellerCallWorkspace.tsx': 4, 'src/pages/ContactWorkspace.tsx': 3, 'src/pages/Dashboard.tsx': 1 };
  for (const [f, n] of Object.entries(blurSites)) {
    const c = code(f);
    check(`P1 lifecycle blur: ${path.basename(f)} -- every blur-to-save handler ignores the blur from hiding the page (${n})`,
      (c.match(/onBlur=\{\(e\) => \{ if \(isLifecycleBlur\(e\.currentTarget\)\) return;/g) || []).length === n && (c.match(/onBlur=/g) || []).length === n);
  }
  check('P1 lifecycle blur: the rule is "inside the hidden page wrapper"', /target\.closest\("\[hidden\]"\) !== null/.test(code('src/lib/lifecycle-blur.ts')));

  for (const f of ['UnderwritingWorkspace', 'SellerCallWorkspace', 'ContractWorkspace']) {
    const c = code(`src/pages/${f}.tsx`);
    check(`P2 ${f}: a failed RE-read is reported on its own line and never replaces the loaded workspace`,
      /if \(loadedFor\.current === contactId\) setRefreshReadError\(e\.message\);\s*else setFetchError\(e\.message\);/.test(c)
      && /loadedFor\.current = contactId;\s*setRefreshReadError\(null\);/.test(c) && /<RefreshReadError message=\{refreshReadError\} \/>/.test(c));
  }
  check('P2 Contact page: once loaded, recovery uses the screen-keeping refresh (failure = refresh error, never the full-page error)',
    /if \(contact && detail && opps\) \{ void refreshAll\(\); return; \}/.test(code('src/pages/ContactWorkspace.tsx')));
}

console.log(`\nBoard 15 cleanup: ${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
