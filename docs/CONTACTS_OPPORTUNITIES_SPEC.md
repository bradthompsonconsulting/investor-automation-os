# IAOS — CONTACTS / OPPORTUNITIES SPEC

Status: **DRAFT — §0–3 (narrative: why / boundary / scope / navigation) + §4-v3 (write invariant) + §5 (surface design & build: layout / build order / verification) + recon log.** §5.1–5.3 drafted 2026-07-22. This is roadmap surface #4 (master ref §2a, locked sequence: Dashboard → Conversations → Calendars → **Contacts/Opportunities**). §0–3 and the write-class model are Brad-decided (2026-07-21/22) and recon-backed; the §5.3 Phase A verification floor integer is **119**.

**This phase covers Contacts only. Opportunities are deliberately out of scope and will be specified separately** (§2.4).

Sits alongside `IAOS_Master_Architecture_Reference_V10_2.txt`, `DASHBOARD_SPEC_v2.txt`, `CONTACT_WORKSPACE_SPEC_v2.md`, `CONVERSATIONS_SPEC.md`, `CALENDARS_SPEC.md`.

---

## 0. WHY THIS SURFACE EXISTS

Contacts is the record-**management** surface. Where Conversations is where the investor *works the lead* — texting, calling, emailing, taking notes, setting callbacks — Contacts is where they *manage the record*.

Outlook model: **Inbox = daily work; Contacts = address book.** Conversations is the inbox (where you go to do today's work); Contacts is the address book (where you go to correct a record, look someone up, or add a new person). Two different jobs, two different surfaces.

**Contact Workspace is TRANSITIONAL.** Its working-the-lead features — notes, callback, conversation history, the Call action — belong to Conversations and migrate there over time. Do NOT build any part of this surface assuming Workspace is permanent or that its feature set is the target shape. (See §3 for the shared-route consequence during the transition.)

---

## 1. SCOPE BOUNDARY (LOCKED)

- **Conversations = working the lead.**
- **Contacts = managing the record.**

This boundary is locked. This surface does **NOT** extend Contact Workspace conceptually — it is not "Workspace v2." Contacts and Workspace share a route during the transition only (§3); that shared route is a migration artifact, not a merge of the two surfaces. A reader must not conclude the surfaces combined.

---

## 2. SCOPE

### 2.1 In scope

- **Contact detail record editing** at `/contacts/:id` — native fields, custom fields, property info. Editing happens ONLY on the detail view.
- **Contacts grid** — list / search / filter / sort; choose which contact to open. **NO inline editing in the grid** — the grid selects a record; editing is on the detail view only.
- **Create New Contact** — Class 3 (§4.5), gated on its own inert-proof.

### 2.2 Display-only (NOT editable)

- **Score and Tier** are computed **system outputs, not contact data.** They are never editable — a manual edit would weaken the scoring model and be overwritten on the next rescore. The detail view MAY surface the contributing factors behind a Score/Tier; the values themselves stay read-only display.

### 2.3 Read-only in edit (per §4.3, unchanged)

- **Primary email, primary phone, and the address block (`address1` / `city` / `state` / `postalCode`)** are read-only in edit. This restates the §4.3 rule for the read view — it is not re-decided here.
- **Correction path is THREE-WAY (amended 2026-07-22 — supersedes the earlier flat rule "any identity error → create a new contact"):**
  - **(a) NEW property / address** → **create a new contact.** One contact = one property; a genuinely different property is a genuinely different record (Class 3 create, §4.5).
  - **(b) ALTERNATE phone / email** — an additional way to reach the SAME person, not a fix to the primary → **write to the `Phone 2–5` / `Email 2–4` custom fields** (the canonical reachability home — see the field-inventory recon log below), **NOT a new contact.**
  - **(c) TYPO in the PRIMARY phone / email** → **do NOT create a new contact** — that manufactures the exact duplicate the dedup model exists to prevent. The primary stays **READ-ONLY in IAOS**; the repair happens **OUTSIDE the IAOS edit surface (currently GHL).**
  - **Rationale: IAOS handles normal daily work; identity anchors are repaired elsewhere.** IAOS never edits an identity anchor; a mistyped primary is repaired **outside the IAOS edit surface (currently GHL)**, not by spawning a second record from the app.
- **No cleanup of a superseded record is needed — and only case (a) creates one.** A bad number fails to connect and washes out via call disposition; a good number that reaches the wrong person resolves through normal lead work. **Scope note:** this "washes out" path covers a **BAD LEAD** — it does **NOT** cover a **typo on a LIVE record**, which is case (c) above (repaired outside the IAOS edit surface, not washed out).

### 2.4 Out of scope

- **Opportunities** — deliberately out of scope; **this phase covers Contacts only. Opportunities will be specified separately.** The **RECON FINDINGS — Opportunities read path** log at the bottom of this file is retained as **FUTURE REFERENCE ONLY** — it is not an in-scope feature of this phase.
- **Tags, pipeline stage, `offer_` fields** — HARD NO, unchanged (§4.1).

### 2.5 Recorded, not scoped (GHL-side config, not IAOS code)

- **Bad-number call disposition → route the opportunity to Lost / Not Interested via a GHL WORKFLOW.** When a call disposition marks a number bad, the opportunity should route to Lost/Not Interested. This is **GHL-side workflow config, not IAOS code** — it extends the already-proven disposition webhook path (`CONTACT_WORKSPACE_SPEC` §5.6). Recorded here so it is not lost; it is NOT a build item for this surface.

---

## 3. NAVIGATION

- **Contacts owns `/contacts/:id`** as the record-management (detail) view.
- **During the transition, that same route ALSO hosts the existing Contact Workspace working-the-lead features** (notes, callback, conversation history, Call) until they migrate to Conversations (§0). Stated explicitly so a reader does NOT conclude the two surfaces merged — they cohabit one route temporarily; that is all.
- **Do NOT create a temporary second detail route.** The transition is handled on the one `/contacts/:id` route, not by standing up a parallel Workspace URL.
- The **grid → detail link already shipped** (Contact Workspace §8 step 2b) — Contacts reuses it; no new grid→detail navigation is built here.

---

## 4. WRITE INVARIANT (v3 — field-edit write classes)

This surface is the first that EDITS contact fields. That is a materially larger write surface than every prior phase, all of which wrote only the three sanctioned actions (notes, `last_call_attempt`, callback). v3 does NOT loosen those three — it carries them forward unchanged and layers a classified field-edit model on top, gated per class.

### 4.0 Carried forward UNCHANGED — the three-write invariant (Workspace §4)

The Dashboard/Workspace three sanctioned write actions are untouched by this surface:

1. `ghl.notes.create()` → POST `/contacts/{id}/notes`
2. `ghl.contacts.setLastCallAttempt()` → PUT `last_call_attempt` (+`_precise`) in ONE call
3. `ghl.contacts.setCallbackDatetime()` → PUT `callback_datetime` (+`_precise`) in ONE call

**No-drift invariant holds:** GHL is sole system of record. No app-side shadow copy. Every value displayed is read from GHL.

**Class 1 writes are enumerated in 4.4 and are NOT part of this carried-forward set.** The three writes above remain exactly three. A Class 1 field-edit write does not join this list and does not alter the Workspace provenance of these three.

### 4.1 HARD NO — Workspace §4 set, extended 2026-07-27

**Tags, pipeline stage, `offer_` fields, workflow triggers.** This is unchanged from `CONTACT_WORKSPACE_SPEC_v2.md` §4 and is NOT relaxed by any write class below. Editing a contact field is not a licence to touch a tag, move a stage, or set an offer field. IAOS writes reach GHL workflows only through reviewed, intentional inputs: Board #4's reviewed disposition and routing fields, the separately governed scoring tags (hot/warm/low; `INV95_WRITE_BOUNDARIES.md`, root motivation-score), and the single guarded stage exception in §4.1a, whose only permitted entry workflow is the named, reviewed `Seller - Under Contract Exit`. The §4.1a exception permits no other workflow enrollment.

**Do Not Mail** (`contact.do_not_mail` / `BDu234KJVQAP5MiXTQx3` / TEXT / Reachability). Added 2026-07-27, not from Workspace §4. It gates real physical mail to real sellers. Never editable in IAOS under any write class.

### 4.1a The one guarded exception — Board #9 Under Contract stage (ruled 2026-09-24, INV-98)

The §4.1 pipeline-stage prohibition has exactly one exception. It is not a write class, not a precedent, and extends to no other stage, pipeline, tag or field. IAOS may move one Seller Leads Pipeline opportunity into the configured Under Contract stage (`stages.underContract`), only through the named operation `opportunity.underContractStage`, and only when every condition below holds at the moment of the write:

1. **Target only.** A fresh read shows the opportunity in this location's configured Seller Leads Pipeline. The only permitted target is `stages.underContract`. Every other stage, including Seller Closed-Won, is refused, and an unprovisioned (sentinel) stage id is refused before any GHL call.
2. **Fresh verified execution.** A durable Under Contract record exists for the exact agreement and contract version, and the server independently rebuilds it from fresh GHL evidence before the write. Any mismatch refuses.
3. **Preserved artifact.** The preserved executed-artifact record for that agreement and version independently re-verifies.
4. **Exact readback.** Success is reported only when this attempt's fresh readback shows exactly the expected pipeline and stage. An opportunity already in that stage is not written again.
5. **No blind retry (durable).** Immediately before the stage write, the server atomically records an unresolved-transition marker for that opportunity, independent of browser, operator and request. It is cleared only by that same attempt's exact confirmed readback. An uncertain result, exception or interrupted function leaves it in place, and while it exists every later Under Contract request for that opportunity is refused before any GHL call. A later read showing either stage does not clear it. Clearing a stuck marker requires a separately reviewed procedure, which does not yet exist.
6. **Authorization.** An authenticated, allowlisted Brad application-write session. Production additionally requires explicit Production enablement and a provisioned Under Contract stage.

The transition permits no workflow enrollment other than the one named, reviewed entry workflow in P1 (`Seller - Under Contract Exit`).

**Production prerequisites — both required before the first Production transition:**

- **P1 — Entry audit and the one permitted entry workflow (amended 2026-09-24).** Only the named, reviewed `Seller - Under Contract Exit` may fire on entry into Under Contract. Any other published workflow that fires on entry — a pipeline-stage-changed trigger filtered to Under Contract or unfiltered, an opportunity-changed or status trigger, or any other trigger the move satisfies — blocks activation.
  - **Reviewed design (Test).** Trigger: pipeline stage changed, scoped to Seller Leads Pipeline / Under Contract / status Open. Action: one Remove action targeting Seller 6, Seller 7 and Seller 8. It moves no stage and sets no tag or field. Any change to its trigger or action requires a new review.
  - **Production reconfirmation.** Spock has performed a read-only audit of the Production location's GHL workflow builder (triggers are not API-derivable, §4.6); it is not stored in this repository. After the Production Under Contract stage is provisioned, and before the first Production transition, a read-only builder reconfirmation must find that `Seller - Under Contract Exit` exists in Production with exactly this reviewed design and that no other published workflow fires on entry. The reconfirmation is recorded in the Board #9 activation evidence.
  - **Test evidence (Test location only).** Directly observed: on 2026-09-24 at 12:18 AM CDT, a synthetic move into Under Contract fired the Test `Seller - Under Contract Exit` (workflow `0be799c6-1c0a-40be-a0eb-38b6f8f5247d`), which removed a Seller 6 run that was mid-Wait; the Seller 6 log reads "Removed by - External workflow action" and that enrollment Finished. Inferred, not directly proven: removal from Seller 7 and Seller 8, from the shared Remove action. This is an execution proof of the Remove action, not a Test entry-trigger audit, and Test evidence does not establish Production behavior.
  - **Production proof.** A separately authorized, supervised Production proof is required before the first real Production Under Contract transition. Its procedure, acceptance criteria and safety boundaries require approval before it is executed. This section prescribes no enrollment method, and it does not treat failed or skipped messages as harmless. The no-outbound-attempt rule is the current Test proof constraint; this section does not define it as a Production rule, and this documentation authorizes no outbound attempt.
- **P2 — Exit protection for every Seller Leads stage writer (partially configured in Test; Production protection unproven; amended 2026-09-24; expanded 2026-09-28).** The 2026-09-24 text named five exit-risk workflows. Spock's verified Test inventory (2026-09-28) found twelve Published workflows that write a Seller Leads opportunity's stage, and four that add a contact directly to `Seller 8`. P2 now covers all of them.
  - **Production parity (read-only, Spock, 2026-09-28).** Spock read 13 seller workflows plus `Seller - Under Contract Exit` in the Production builder. Production matches the Test inventory on every inspected protection, with one exception: `Seller - Follow Up`, `Seller - Not Interested` and `Seller - Route to Long-Term Nurture` lack the Test mover filters saved on 2026-09-28 (below).
  - **Limits of that read.**
    - **Card-level only**, read from the builder's action cards and not from opened action panels: the Update field values of `Seller 0`, `Seller 2`, `Seller 3`, `Seller 5` and `Seller 10`, and the guard value of `Seller 7`. A card-level value is not a full read of the action's configuration.
    - **Later confirmed in opened panels:** the trigger condition Status Is Open, for both `Seller 8` and `Seller - Under Contract Exit`.
  - **P1 is not completed by this read.** P1's separate Production reconfirmation — that no other Published workflow fires on entry to Under Contract — is **still pending**. This P2 parity read covered the listed workflows' protections. It was not an entry-trigger audit of every Published workflow, and it does not satisfy that P1 gate.
  - **Applicable opportunity (the Open / Under Contract boundary).** A Seller Leads Pipeline opportunity with status **Open** in the configured stage `stages.underContract` — the same scope as the P1 trigger. Multiple opportunities per contact in the same pipeline are disabled in both Test and Production (reported 2026-09-28), so a contact holds at most one Seller Leads opportunity. P2 depends on that setting: enabling it in either location requires P2 to be re-reviewed before any further transition.
  - **Required outcome 1 — no stage change.** No workflow listed below may change the stage of an Open / Under Contract Seller Leads opportunity — by Create opportunity, by Update opportunity, or by any other action — unless that transition is separately authorized. This includes a GHL workflow move to Seller Closed-Won. The IAOS Closed-Won prohibition in item 1 above is a separate rule and is unchanged.
  - **Required outcome 2 — no Seller 8 send.** No direct Add to Workflow → `Seller 8` may send a seller message to a contact whose sole Seller Leads opportunity is Open / Under Contract. `Seller 8` must check this as its first action, before its first send, and end without sending. This check defends against re-enrollment after P1's entry removal, which removes `Seller 8` enrollments only at the moment of entry. It is a contact-level check: under the one-opportunity setting above, it reads the contact's sole Seller Leads opportunity. **Contact-level suppression at `Seller 8` is approved for messaging** (Jess, via Brad, 2026-09-28). It supplements, and does not replace, outcome 1's guards in the workflows that add to `Seller 8`.
  - **Same-opportunity rule (stage writes).** A guard counts only if it tests the same opportunity that the write will target.
    - **What can establish identity:** faithful execution evidence for each entry path. That means a run that enters the workflow through the entry path it uses in operation, with that path's opportunity context intact.
    - **What cannot:** a builder assumption, or a copy with an altered trigger. That includes the reasoning that a Find whose filter excludes Under Contract selects the same record the Update writes.
    - The Find → Found → Update shape was observed writing the Found record for one entry path: `Seller - Follow Up`, disposition entry, non-Under-Contract opportunity (`PHASE_B_SPEC.md`, 2026-08-11). That run did not involve an Under Contract opportunity.
    - Where a workflow already has opportunity context — a triggering opportunity, or one it created — adding a Find is **not** sufficient. Which record the If/Else evaluates and which record the Update writes stay UNKNOWN until faithful execution evidence shows it, for each entry path.
    - What Create opportunity does when the contact already holds a Seller Leads opportunity is UNKNOWN. It must be proven not to change the existing opportunity's stage, or it must be preceded by a guard that ends the workflow.
    - A guard branch must **end** the workflow, not merely skip the write. Otherwise a later Add to `Seller 8` still runs.

  **Inventory (Test and Production, read by Spock 2026-09-28).** Protections are the same in both locations except where a row says otherwise.

  | Workflow | Trigger / entry | Stage write or Add | Present guard | Missing protection | Opportunity targeting |
  |---|---|---|---|---|---|
  | `Seller - Route to Long-Term Nurture` | Contact Changed · `iaos_call_routing` | Update → Long-Term Nurture | Guard Find ends on Under Contract. Mover Find "Stage Is Not Under Contract": **Test only** (saved 2026-09-28); absent in Production | Faithful runtime proof of the mover Find; the Production filter | **UNKNOWN**: mover Find runtime unproven |
  | `Seller - Follow Up` | Call details, custom disposition Follow Up | Update → Seller Follow-Up | Mover Find "Stage Is Not Under Contract": **Test only** (saved 2026-09-28); absent in Production | Faithful runtime proof of the mover Find; the Production filter | **UNKNOWN** for an Under Contract opportunity; mover Find runtime unproven |
  | `Seller - Not Interested` | Call details, custom disposition Not Interested | Update → Lost / Not Interested; Remove from `Seller 6` | Top guard ends on Under Contract. Mover Find "Stage Is Not Under Contract": **Test only** (saved 2026-09-28); absent in Production | Faithful runtime proof of the mover Find; the Production filter | Top guard: proven in Test, one run (below). Mover: **UNKNOWN**, runtime unproven |
  | `Seller 6` | Pipeline stage changed (Seller Leads / Seller Follow-Up), or Add to Workflow (e.g. from `Seller 2`) | Waits → If/Else Under Contract → Update → Long-Term Nurture → Add to `Seller 8` | If/Else Under Contract before the Update | Proof of which opportunity the If/Else and Update act on, per entry path | Stage-change entry: triggering opportunity for the Update; If/Else binding not shown. Add-to-Workflow entry: **UNKNOWN** |
  | `Seller 7` | Pipeline stage changed (Seller Leads / Seller Offer Sent) | Seller messages → If/Else Under Contract → final Update → Long-Term Nurture → Add to `Seller 8` | If/Else Under Contract before the final Update | Proof of the If/Else binding | Triggering opportunity for the Update; If/Else binding **UNKNOWN** |
  | `Seller 0` | Add to Workflow | Create opportunity; later Update → Long-Term Nurture | None | Guard before the Update; proof of Create behavior against an existing opportunity | **UNKNOWN** (created-opportunity context) |
  | `Seller 1` | Form: Seller Property Lead | Create opportunity; later Update → Long-Term Nurture → Add to `Seller 8` | None | Guard before the Update; proof of Create behavior against an existing opportunity | **UNKNOWN** (created-opportunity context) |
  | `Seller 4` | Appointment no-show | Immediate Update → No Show; later Update → Long-Term Nurture → Add to `Seller 8` | None | Guard before each Update | **UNKNOWN** |
  | `Seller 2` | Engagement detected; also Add to Workflow (re-entry off) | Stage move; Add to Workflow → `Seller 6` | None | Guard before the move and before the Add to `Seller 6` | **UNKNOWN** |
  | `Seller 3` | Appointment status confirmed (Seller Calendar Consultation) | Stage move | None | Guard before the move | **UNKNOWN** |
  | `Seller 5` | UNKNOWN | Stage move | None | Guard before the move | **UNKNOWN** |
  | `Seller 10` | UNKNOWN | Stage move | None | Guard before the move | **UNKNOWN** |
  | `Seller 8` (sender, not a stage writer) | Stage-triggered, and direct Add from `Seller 1`, `Seller 4`, `Seller 6` and `Seller 7` | Sends seller email and SMS immediately on enrollment | None | Outcome 2 check as its first action | Contact-level check (outcome 2) |

  **Test evidence recorded 2026-09-28 (Test location only).**
  - **Mover filters:** Jess authorized, through Brad on 2026-09-28, three Test edits: the mover Finds of `Seller - Route to Long-Term Nurture`, `Seller - Follow Up` and `Seller - Not Interested` now carry "Stage Is Not Under Contract". Each was saved and confirmed on reload. **Their runtime behavior is unproven.** No run has exercised a mover Find with an Under Contract opportunity.
  - **Not Interested guard:** one synthetic Test run proved only that `Seller - Not Interested`'s top guard found the exact Under Contract opportunity and ended. It did not exercise the mover Find.
  - **Test/Production divergence:** Production lacks these three filters (parity read above). Test evidence does not establish Production behavior.

  **Required Test evidence before any Production edit, for each workflow above.**
  1. Builder reads of the edited steps, before and after the edit.
  2. **A separately reviewed Test proof plan for each workflow and entry path.** The plan must preserve the entry context under examination: the real entry path, and the opportunity context that path supplies. It must also prevent outbound attempts. Replacing a trigger, shortening a wait or removing actions changes that context, so a copy altered in those ways is not faithful evidence. Manual enrollment into a Published original is not a proof vehicle merely because the fixture has no contact details. **A workflow or entry path with no approved plan of this kind remains unresolved.**
     - **Unresolved now:** `Seller 0`, `Seller 1`, `Seller 6` (each entry path) and `Seller 7`.
     - Each of these has its own opportunity context, and no approved plan yet both preserves that context and prevents outbound attempts. `Seller 7` sends seller messages before its guard, and `Seller 1` is entered by form submission.
     - This section prescribes no proof method for them and does not relax the no-outbound-attempt constraint.
  3. What each approved plan must show:
     - **Outcome 1:** with an Open / Under Contract fixture, the workflow ends before the write, and the opportunity's stage and `lastStageChangeAt` are unchanged.
     - **Opportunity context:** for every workflow with opportunity context, for each entry path, a non-Under-Contract control showing the Update wrote the expected record.
     - **Create opportunity (`Seller 0`, `Seller 1`):** run against an existing Open / Under Contract Seller Leads opportunity, it neither changes that opportunity's stage nor creates a second one. Otherwise, a guard must end the workflow before Create.
     - **Outcome 2 (`Seller 8`):** the check runs before the first send, and nothing is sent for an Open / Under Contract contact.
  4. The receiving workflow's Enrollment history for any enrollment claim. A sending workflow's Add to Workflow log is not proof of enrollment.

  Evidence is retained outside GHL (API reads, execution-log captures and Enrollment history, with SHA-256 recorded) and referenced from the Board #9 activation evidence. After Test proof, each Production edit requires a read-only Production builder reconfirmation, recorded the same way. The first Production transition waits for both outcomes to be proven for every workflow in the inventory.

  P2 is separate from P1: `Seller - Under Contract Exit` removes `Seller 6`, `Seller 7` and `Seller 8` enrollments on entry only. It does not remove `Seller 0`, `Seller 1` or `Seller 4`, and it does not guard any workflow against a later exit move or a later Add to `Seller 8`. P1's reviewed design, including its Remove list, is unchanged by this amendment. The IAOS Seller Closed-Won prohibition in item 1 above is separate from P2 and is also unchanged.

- **P2-X — One-time exception for the INV-98 Board #9 synthetic walkthrough (proposed 2026-09-30; not in effect until approved and merged).** P2 is unchanged for every ordinary Production transition: each still waits for all five guards to be built and proven. This exception builds no guard and proves none. It accepts, in writing, the risk that the five unguarded workflows pose to one synthetic record.
  - **Scope, and nothing else.**
    - **The record:** Production location `jmHG4B8RdzwpfqruNf68`, pinned contact `T3t5AZ3Z5lak0BmZawvP`, pinned opportunity `44hLQ4PD4a4HBVLPr4nl`. These are the synthetic fixture pinned in `productionProofScope`.
    - **The action:** one Under Contract transition through `opportunity.underContractStage`, for the Board #9 walkthrough only.
    - **Expiry:** after that single attempt, whatever its outcome. It covers no retry, no other opportunity, no later transition and no real seller. It is not a precedent.
  - **Before the click, all required:**
    - this amendment approved by Jess and merged;
    - P1 recorded as PASS in `docs/evidence/inv98/BOARD9_ACTIVATION_EVIDENCE.md` (done 2026-09-30);
    - Brad's written acceptance of "Risk Brad accepts" below, recorded in that file. He may write the statement out, or write a short acceptance that directly refers to it. The record gives his exact words, their date and time, and the exact risk text they refer to, with the PR head it was read at. A reference acceptance is not presented as Brad having typed the risk text.
  - **Preflight, read-only, within 30 minutes before the click.** Any mismatch stops the walkthrough.
    1. **Deploy:** the live deploy ID, commit and lock match the approved build, and both IAOS Production flags are ON at that commit.
    2. **Fixture:** a fresh GHL GET shows the pinned opportunity as the contact's only opportunity, in Seller Leads Pipeline / New Lead - Seller / Open, with `lastStageChangeAt` unchanged and no tags on the contact. The note count and latest note match the last recorded readback.
    3. **Enrollments (Spock):** a pre-transition snapshot shows the pinned contact enrolled in none of the five P2 workflows and none of `Seller 6`, `Seller 7` or `Seller 8`. Any other active enrollment is recorded and stops this attempt. P2-X can't be used while it exists. Proceeding would need a separately reviewed amendment.
    4. **IAOS (clarified 2026-09-30):** after a fresh reload, Contract Workspace shows all of the following:
       - the executed PDF verified against the expected hash and 13 pages;
       - all six material terms MATCH;
       - the executed-terms attestation current;
       - the Under Contract record present;
       - the executed artifact preserved;
       - the transition button enabled.

       The five-item Contract Ready checklist, and its "Not Contract Ready" banner, are **excluded from this one P2-X preflight** for two reasons. The Production proof scope refuses checklist notes, so the checklist can't be completed in Production. And the send, execution and transition paths don't depend on it. This exclusion changes no other preflight item, scope, stop condition or monitoring requirement.
  - **During the monitoring window,** from the click until the last post-transition snapshot below:
    - no action on the pinned contact or opportunity in GHL or IAOS: no disposition, routing, tag, note, call, message, form or manual stage change;
    - no reply from the fixture's seller mailbox;
    - Start Disposition waits until the window closes.
  - **Monitoring:** a GHL GET of the pinned opportunity, contact, tags and notes, plus a Spock snapshot of the contact's enrollments and message attempts, at each of three times:
    - immediately after the click;
    - 15 minutes after;
    - 24 hours after.

    Closing the window at 24 hours proves only what was observed during it. It does not establish that the unguarded workflows are safe for this record afterward, or for any other record. P2's guards remain required.
  - **Stop immediately, no retry, no manual correction, report to Jess** on any of these:
    - The transition result is anything but a confirmed success. The §4.1a item 5 marker rules apply.
    - Any enrollment other than `Seller - Under Contract Exit`.
    - Any stage or status change after entry to Under Contract.
    - Any message attempt, tag, task or appointment on the contact.
    - Any drift in deploy, lock or flags.

    If a legacy workflow moves the opportunity out of Under Contract, it is **not** moved back by hand. The state is recorded, and any correction needs its own reviewed plan.
  - **Post-transition evidence,** recorded in the activation evidence file:
    - IAOS's confirmed transition result;
    - the GHL readbacks;
    - `Seller - Under Contract Exit`'s execution entry for this contact, as seen by Spock;
    - the three snapshots;
    - a closing statement that nothing in the stop list occurred.
  - **Risk Brad accepts** (the exact text his written acceptance covers, whether written out or directly referred to): "For the one INV-98 Board #9 synthetic Under Contract transition of Production opportunity `44hLQ4PD4a4HBVLPr4nl` (contact `T3t5AZ3Z5lak0BmZawvP`) only, I accept these risks:
    - `Seller - Follow Up`, `Seller - Not Interested`, `Seller - Route to Long-Term Nurture`, `Seller 6` and `Seller 7` have no built or proven Under Contract guard in Production. If any of them, or any other Seller Leads stage writer, is triggered for this contact while the opportunity is Under Contract, it may move the opportunity out of Under Contract and may enroll the contact or send messages to the fixture's contact details.
    - External listeners on stage-change events (Make.com, Netlify, Marketplace apps) are not visible in the workflow builder, and are not audited.
    - P1's 'no change since Sep 29' rests on the builder list's Last-updated column.

    This acceptance covers no other contact, opportunity or transition, and it is not a finding that the guards exist."

This section records no Test-location entry-trigger audit. The Test evidence under P1 is an execution proof of `Seller - Under Contract Exit`'s Remove action, not an audit of which workflows fire on entry in Test.

### 4.2 Why classification, not a blanket field-edit toggle

Editing a native/custom contact field can have side effects IAOS does not control:

- **Identity fields anchor dedup/merge.** The location deduplicates on them (§4.3, OBSERVED).
- **A field change can fire a GHL workflow.** Whether it does is **NOT API-derivable** (see the verbatim finding in §4.6). We cannot enumerate which field changes trigger a workflow, so we cannot pre-classify a field as inert from the API alone.

Consequence: **no field is writable on assumption.** Each writable field earns write access by a per-field **inert-proof** on the fixture (edit the field on `bradt75@gmail.com` / `214-914-6151`, the clean no-DnD fixture per `SESSION_HANDOFF.md`, and confirm no tag/stage/offer/workflow side effect resulted). Recon is the input to classification; the inert-proof is what unlocks a write.

### 4.3 CLASS 2 — IDENTITY fields

**`contact.email` (primary) and `contact.phone` (primary) are READ-ONLY in edit.**

- **OBSERVED** (`GET /locations/jmHG4B8RdzwpfqruNf68`, 2026-07-21): `settings.contactUniqueIdentifiers = ["email", "phone"]` and `allowDuplicateContact: false` — dedup is ON and keyed on the primary email + primary phone. These are the identity/dedup anchors; editing them risks a merge/collision. Read-only in edit is the safe floor.
- Object paths (OBSERVED, `GET /contacts/{id}`): primary = scalar `contact.email` / `contact.phone`.

**The address block is READ-ONLY in edit — but on a DISTINCT justification (business-identity, NOT dedup).**

- Scope: the address-identity set = `address1`, `city`, `state`, `postalCode` ONLY. **`country` is EXCLUDED** — US is implied and is not part of the address-identity set.
- **Justification is a BUSINESS RULE, not a technical dedup constraint.** One contact = one property = one address; editing the address on an existing contact corrupts the one-contact-one-property keying. That is the reason it is read-only in edit — and it is DIFFERENT from the email/phone reason.
- **Address is NOT a GHL dedup key** — it is NOT in `contactUniqueIdentifiers` (`["email","phone"]`, OBSERVED above), so editing it would NOT trigger a GHL merge/collision. The read-only rule here is OURS (business), not GHL's (dedup). Do not conflate the two justifications.
- Treatment mirrors email/phone: **READ-ONLY in edit, READ/WRITE only at create** (a new property = a new contact; the address-identity set is set at creation — §4.5).

Custom field contact.property_address (id tG4gGFI8JB2VjWeuqYMx) is
READ-ONLY in edit under the same business rule. It is a custom field,
not part of the native address-identity set, but it carries the same
one-contact-one-property identity concept and is treated identically:
read/display only in edit, read/write at create. Recorded 2026-07-27.

**`contact.additionalEmails` and `contact.additionalPhones` are READ/WRITE — but flagged PROVISIONAL.**

- Rationale: additional emails/phones are reachability data, not identity.
- **PROVISIONAL, pending a fixture collision-test.** Whether the additional-value arrays sit INSIDE or OUTSIDE the dedup set is **UNKNOWN via API** — `contactUniqueIdentifiers` names only `email`/`phone` (primary field names) and does not enumerate additional-field participation; no duplicate-settings endpoint exists (`/locations/{id}/settings`, `/duplicate-settings`, `/duplicates/settings`, `/settings/duplicates` all 404). Read/write on additionals ships ONLY after a fixture collision-test PROVES additionals are outside the dedup set. Until then, treat as read-only.
- **Element shape UNKNOWN, resolve at build.** OBSERVED that `additionalEmails` / `additionalPhones` exist as top-level array fields, but ALL 41 contacts in the location have them empty (`[]`) — so whether each element is a bare string or an object (value + label/type) is not observable from location data. Resolve against the wire at build time before writing them.

### 4.4 CLASS 1 — FIELD-EDIT (non-identity native + custom fields)

**Writable ONLY after a per-field inert-proof on the `bradt75` fixture.**

- Covers non-identity native contact fields and custom fields.
- No field is writable on assumption (§4.2). Because workflow triggers are not API-enumerable (§4.6), each field must be individually proven inert on the fixture — edit it, confirm no tag/stage/offer/workflow side effect — before it is exposed as editable.
- HARD NO (§4.1) still bounds this class: even a "field edit" must never touch a tag, stage, or `offer_` field.

**PB-D1 — `setPropertyNotes` (DECIDED 2026-07-27).** First authorized Class 1 app write; fourth named GHL write overall. Authorized by the `property_notes` inert-proof Part 1, `docs/PHASE_B_INERT_PROOFS.md`, run on `bradt75` per this section.

- Public surface is `ghl.contacts.setPropertyNotes(contactId, value)` and nothing else. A PRIVATE one-field custom-field PUT helper is permitted. A PUBLIC generic `setContactCustomField(fieldId, value)` is NOT — a setter parameterized over field ID dissolves the named-write discipline. Each newly unlocked field earns its own named public method by its own decision.
- Transport, OBSERVED: `PUT /contacts/{id}` via `ghl-proxy`, `Content-Type: application/json`, body `{ "customFields": [ { "id": "k7O0TYVMpqCpnMHRLPol", "field_value": <string> } ] }`.
- Reads return `value`. Writes take `field_value`. NOT interchangeable (OBSERVED).
- One field per PUT. This write never carries a second `customFields` entry.
- Empty string is a real write, not a skip. `field_value: ""` removes the key from `customFields` entirely (KEY_ABSENT, OBSERVED). Clearing is a write.
- HARD NO (§4.1) bounds this write unchanged. `offer_` fields never receive an input regardless of class.

### 4.5 CLASS 3 — CREATE NEW CONTACT

**A new `ghl.contacts.create()` POST. Ships only after its own inert-proof.**

- On create, identity fields (`email`, `phone`, and the address-identity set `address1`/`city`/`state`/`postalCode`) ARE read/write — they are being set for the first time (a new property = a new contact), not edited on an existing dedup/business-identity anchor, so the Class 2 read-only rule does not apply at creation.
- Create is a distinct write action from the three in §4.0 and from Class 1 edits. It ships only after its own inert-proof (create the fixture contact, confirm no unexpected workflow/tag/stage side effect on creation — note the Phone Type Validation workflow already fires on Contact Created, `CONTACT_WORKSPACE_SPEC §5.6`, so "inert" here means no side effect BEYOND the known, accepted ones).

**Opportunity creation model (design note, Brad 2026-07-21):** opportunities are created **only via GHL workflow** — IAOS does not create opportunities (consistent with the workflow HARD NO, §4.1). **One opportunity per contact is the intended state.** This is a design intent, not a GHL-enforced limit; it is also why the multi-opportunity-per-contact pagination case is off the happy path (flagged INFERRED-not-exercised in the recon-findings log below).

### 4.6 Workflow-trigger classification is NOT API-derivable (carried verbatim, OBSERVED 2026-07-21)

> GHL v2 API exposes workflow inventory (GET /workflows/?locationId) but NOT trigger config; /workflows/{id} and /workflows/{id}/triggers both 404. SAFE/DANGEROUS classification is not API-derivable.

Consequence for this surface: we cannot build a trigger table that says "editing field X fires workflow Y." The per-field inert-proof (§4.2/§4.4) is the substitute — it observes the effect of an edit directly on the fixture rather than predicting it from an un-enumerable trigger config. Do NOT infer triggers from workflow names.

---

## 5. SURFACE DESIGN AND BUILD

### 5.1 Layout rules

Layout rules for the Contacts surface — the **`/contacts/:id` detail view** (bullets immediately below) and the **`/contacts` grid** (Grid layout subsection at the end of §5.1). **RULES ONLY — no field is assigned to a group here.** The field→group mapping (and how `Additional Info` is subdivided) lives in `docs/CONTACT_FIELD_REFERENCE.md` (Part 2 — IAOS DECISIONS), not in this spec.

- **Single long scrolling form.** The edit view is one long scrolling form on `/contacts/:id` — no tabs, no wizard, no pagination.
- **Primary sections are GHL's six custom-field folders**, rendered in the order given in `docs/CONTACT_FIELD_REFERENCE.md` (the folder table, Part 1). **Section headings use GHL's folder names verbatim.**
- **Within each folder, fields render in GHL `position` order** (the order the reference file's field table is already sorted within a `parentId`).
- **`Additional Info` (`qYS1wakeOTmfgjyeSJ8M`) is the SOLE exception to native grouping.** It holds **73 of 96** fields, so it is internally subdivided into IAOS subgroups. This is the ONLY folder where IAOS departs from GHL's native grouping, and the reason is exactly the observed **73/96** concentration. Every OTHER folder renders **flat** (no subgroups).
- **Precise companion fields are never independently editable.** `last_call_attempt_precise` and `callback_datetime_precise` have no standalone control; each is written ONLY in the same operation that writes its paired field (`last_call_attempt` / `callback_datetime`, per §4.0).
- **Each `Phone N DNC` field renders adjacent to its `Phone N` field** — the DNC flag sits with the number it qualifies. This governs **`Phone 2 DNC`–`Phone 5 DNC`**, which sit beside `Phone 2`–`Phone 5` in the **Reachability** subgroup. **`Phone 1 DNC` is the exception:** there is no `Phone 1` custom field (the primary phone is a native identity field, not among the 96), and — because **line 156 governs the primary phone's placement** (§4-v3 Class 2 / §4.3 governs its treatment, not its render position) — `Phone 1 DNC` renders **in the `Additional Info` → Reachability subgroup** — it IS an `Additional Info` custom field (`contact.phone_1_dnc`), and the render buckets it there by its config subgroup mapping. **SUPERSEDED (2026-07-24, D1):** the earlier "identity block, adjacent to the native primary phone" placement is void — D1 (`CONTACTS_DETAIL_SPEC.md`) reuses the ContactWorkspace header (name / formatted primary phone / combined address), which has no `Phone 1 DNC` slot. The "no phone number renders without its DNC status" intent holds for `Phone 2`–`Phone 5`; `Phone 1 DNC` sits first-by-position (900) in Reachability.
- **Identity header renders FIRST (D1) — the reused ContactWorkspace header is the top section of the `/contacts/:id` form, above all six folder sections.** **SUPERSEDED (2026-07-24, D1 — `CONTACTS_DETAIL_SPEC.md`):** the earlier "native identity block of six separate fields (primary phone, primary email, `address1`/`city`/`state`/`postalCode`) with `Phone 1 DNC` inside it" is void. D1 reuses the existing header, which renders exactly **contact-name `<h1>`, formatted primary phone (`formatPhone`), and combined address (`formatAddress` = `address1` + `city`/`state`/`postalCode` joined)** — **no primary email, no field-by-field address, no `Phone 1 DNC`** (that field renders in the Reachability subgroup, per the line above). Their **treatment** — read-only in edit, dedup anchors — remains governed by §4-v3 Class 2 (§4.3).

#### Grid layout (V1) — the `/contacts` list view

**Philosophy (record first):** the Contacts grid answers **"Who is this contact?"**; the Dashboard answers **"Who should I work next?"** The Dashboard Lead Queue is an operational **calling** workspace; the Contacts grid is a **contact-management** workspace, and it **intentionally uses different columns, search, and sorting** — it is NOT the Lead Queue re-skinned.

- **Columns (V1):** Name · Phone · Email · Property Address · Date Added.
- **Sort (V1 — client-side, clickable headers on Name and Date Added ONLY).** Applied to the already-loaded dataset entirely client-side; **`gridRows()` and the netlify function are unchanged** (parallel to Search).
  - **Order of operations:** the active sort produces the ordered spine (`ordered`); Search filters over that spine (`filtered`) and **preserves its order — search narrows, never reorders.** Changing the sort reorders the full list and the current query re-narrows the newly-sorted result. (OBSERVED-consistent with `4c0db07`, where `filtered` already filters over `ordered` order-preservingly.)
  - **Sortable columns: Name and Date Added ONLY.** Phone / Email / Property Address headers are not clickable and carry no sort affordance.
  - **Toggle — TWO-state (asc ⇄ desc) per active column.** Clicking the active header flips its direction; clicking a different sortable header makes THAT column active at its initial direction. **No third "return-to-default" state** — default is recoverable by clicking Date Added → descending, and a hidden third click that jumps columns is unintuitive.
  - **Initial direction when a column becomes active:** Name → **ascending** (A→Z first); Date Added → **descending** (newest first). The first click on each header does the conventionally-expected thing.
  - **Initial grid state:** Date Added, descending — **unchanged from `4c0db07`**; the default before any header click.
  - **Name comparison:** `localeCompare` (default locale). Names are OBSERVED lowercased, so case is moot; localeCompare sorts accented characters adjacent to their base letter (`josé` near `jose`, not after `z`) and orders punctuation per default collation — chosen over raw code-unit `<`/`>`, which pushes accents past `z`.
  - **Date Added comparison:** lexicographic compare of the ISO strings = chronological (OBSERVED, existing `ordered` comment). A **null/absent `dateAdded` sorts LAST in BOTH directions** — a missing date never floats to the top of an ascending sort.
  - **Active-sort indicator:** a chevron in the active column's header — up = ascending, down = descending (`ChevronUp`/`ChevronDown`); inactive sortable headers show a muted `ChevronsUpDown`; non-sortable headers show nothing.
  - **Single active column** — no multi-column sort, no persistence across navigation; resets to Date-Added-desc on remount.
- **Search (V1 — client-side):** a **single input** over **Name / Phone / Email**. V1 performs client-side substring filtering over the already-loaded `ContactRow` dataset. Search is case-insensitive substring matching across Name, Phone, and Email only; Property Address is excluded, matching GHL's own query behavior. Results preserve the active sort order (default: Date Added, newest first) — search narrows the list, never reorders it. No fuzzy matching, no relevance ranking. This is a V1 implementation decision and does not preclude server-side search in a later version; the trigger for revisiting it is an OBSERVED load-time or memory problem at scale, not an assumed one. A future move to server-side search would carry GHL's list-endpoint reindex lag and transient-drop behavior into the search path and must be specified separately.
  - **Phone normalization (V1 — specified behavior, TWO-BRANCH):** if the trimmed query contains ONLY digits, it is matched as a SUBSTRING against the row's phone after removing all non-digit characters (so a digits-only query like `2149146151` matches the stored E.164 `+12149146151`) — Name and Email are NOT included in this digits-only path. Any query containing a non-digit character uses raw case-insensitive substring matching across Name, Phone, and Email. No country-code normalization, no partial-format matching, no fuzzy matching.
  - **Address exclusion is OBSERVED, not assumed** (2026-07-22): four `query` legs via `ghl-proxy` against bradt75 — `Thompson` / `bradt75@gmail.com` / `2149146151` each returned **HTTP 200, count 1, target present**; `Greenway` (a real token of its `property_address` "2623 Greenway Dr") returned **HTTP 200, count 0, target absent**. GHL's contact-search `query` matches name/email/phone but NOT the property-address custom field; V1's client-side filter mirrors that exclusion.
  - **Amendment (2026-10-08, Jess): property-address search brought into scope for Board 15 B15-11 (INV-111).** The Property Address exclusion above is superseded for this narrow change: Contacts search also matches a row whose displayed Property Address (the grid column's value, `contact.property_address`) contains the trimmed query, case-insensitive substring, on BOTH branches — so `Greenway` and the house number `2623` both find "2623 Greenway Dr". A blank Property Address never matches a nonempty query. Name, Email and phone matching (including the F15 formatted-phone branch) are unchanged. No native-address fallback, no new read, no field mapping and no save; the address keeps its existing meaning and label. The 2026-07-22 observation stands — GHL's own `query` still excludes the address; the IAOS grid now deliberately goes further. Original text above preserved (PB-D43).
  - **Amendment (2026-10-31, Jess ruling R-C1): the Property Address column and the address search use the native address first.** The 2026-10-08 amendment's restriction "No native-address fallback" is superseded for the Contacts grid; the rest of that amendment stands. The column shows, and search matches, ONE displayed address: the contact's native address block (`address1` / `city` / `state` / `postalCode`, on one line as "street, city, ST zip"; it counts only when the street is set), else the `contact.property_address` custom field, else nothing ("—", which never matches). The PropStream importer writes the property address to the native block and leaves the custom field empty, so imported contacts are now shown and found by their address. **Qualified wording:** a native value's provenance is not established for every contact (records not created by the importer may hold another address there), so a native-derived value carries the note "From the contact's address fields; not confirmed as the property address" and is never presented as a confirmed property address; a value from the Property Address field keeps its existing display. Search matches the displayed address only — never the note and never a mailing-address field (`mailing_*` custom fields are not read by the grid). Name, Email and phone matching, sort, row links, the Stage and Last call attempt columns and the single contacts read are unchanged. No new read, no field mapping and no save. The B15-09a Pipeline rule is the same source order (native street first, Property Address field second). Original text above preserved (PB-D43).
- **Filters: NONE in V1.**
- **No inline editing** (§2.1); a row **selects → opens `/contacts/:id`** via the already-shipped grid→detail link (§3 / Contact Workspace §8 step 2b) — no new navigation.
- **Display casing (V1) — names render AS RETURNED, not title-cased.** `listAll()` returns first/last names **lowercased** (OBSERVED — the existing lowercase-names finding). Phase A **preserves the returned casing** rather than mechanically title-casing, because naive title-case **mangles real names** (`McCormack` → "Mccormack"; `de la Cruz` → "De La Cruz"). Logged as a **known cosmetic limitation** until a trustworthy casing source is chosen (an un-lowercased name field on the wire, or a proper casing library).
- **Phone display formatting (V1) — DISPLAY ONLY, Phone column `render` only.** `ContactGridRow.phone` retains its **raw stored E.164 value**; formatting happens **only** inside the Phone column's `render`, nowhere else — not in `parseContact`, `cfString`, `gridRows()`, the `ghl-contacts` function, or the `filtered` memo. **Format rule:** a raw value matching `+1` followed by **exactly 10 digits** renders as `214-914-6151` (area-prefix-line, hyphen-separated, country code dropped). **Anything else — different length, non-US, malformed, or empty — renders AS-IS, unchanged; never blanked, truncated, or guessed** (an empty value falls through to the existing `—` placeholder, as today). **Search is unaffected — this is the invariant:** the `filtered` memo matches the **raw stored value** on BOTH branches (digits-only → `r.phone.replace(/\D/g,"")` against the raw value; any non-digit → case-insensitive substring against the raw value), exactly as verified at `4c0db07`. Display formatting is a pure render-time transform that never mutates the value search reads. Same class as the casing decision — a render concern, not a data change. **Consequence (ACCEPTED for V1):** a query typed in the DISPLAYED form (e.g. `214-914-6151`) will **NOT** match — the filter compares against the raw stored value, and the query's non-digit characters route it to the substring branch against `+12149146151`. Digits-only queries (`2149146151`, `6151`) match as verified. This divergence between what is shown and what is searchable is accepted for V1 and recorded here so it is not rediscovered as a bug.
  - **Amendment (2026-10-04, Jess): formatted-phone search brought into scope for Board 15 Pass 1 F15.** The "ACCEPTED for V1" consequence above is superseded: a query that, after removing spaces, hyphens, dots, parentheses and a leading `+`, is all digits (at least 3) now takes the digits-only branch, so `757-5598`, `(817) 757-5598` and `817.757.5598` match. Digits-only queries behave as before at any length; Name/Email search is unchanged; search still reads the raw stored value. Original text above preserved (PB-D43).
  - **OBSERVED (2026-07-23, 42 rows via `ghl-contacts`):** **41** match `+1`+10 digits (format path); **1** empty (fallback → existing `—`); **0** non-empty non-US/malformed — so the **non-empty fallback branch ships untested**, logged alongside the null-`dateAdded` sort gap.

**Explicitly EXCLUDED from V1 (with reason, per this decision):**
- **Lead Source** — **0 of 41 populated** (OBSERVED: list count = 0, corroborated by a single-record truncation check on 3 contacts, incl. **two with 39 populated fields each** — genuinely empty, not a list-truncation artifact). Becomes a column **when the data exists**.
- **Tier** — **NOT a field.** Derived from the `hot`/`warm`/`low` bucket tags via `getBucketTag`, **defaulting to `"low"`** when absent — so *every* contact has one. A "Tier filter" would just be a **tag filter relabeled**; out for V1.
- **Combined Score, Last Call Attempt, callback fields** — **prioritization / calling behavior**, which lives on the **Dashboard**. Available as **later sorts, not V1 columns**.

**Implementation — `app/src/pages/Contacts.tsx` BECOMES the §5.1 V1 grid (DECIDED 2026-07-23).** The existing routed `/contacts` page is **rebuilt into this grid** — NOT a new unreferenced component, and NOT an accidental regression. It is the deliberate expression of the **three-surface model** (**Dashboard = prioritization · Conversations = working the lead · Contacts = record management**): the old Contacts page carried Dashboard-style scoring/analysis that belongs on the Dashboard, so it is removed here on purpose.

- **Planned removals (intentional):**
  - the **Combined / Motivation / Deal score columns** — removed.
  - **score sorting** — removed (V1 sorts only **Name** + **Date Added**, per the Sort rule above).
  - the **Analyze → `/mao-calculator` link** — removed from Contacts (analysis is a Dashboard/calculator concern, not the record-management grid).
- **Preserved:**
  - **Name → `/contacts/:id`** (the Contact Workspace) — the row's navigation target is unchanged.
  - **all five inbound `/contacts` entry points** continue to land on this page: `Sidebar.tsx:18`, `Header.tsx:5`, `ContactWorkspace.tsx` 293/304/314, `Dashboard.tsx:813` (line numbers OBSERVED 2026-07-23 — re-verify before edit, code moves).

**Verification (floor 119):** §5.3 allots the grid **5** assertions — grid renders, search behaves, filter behaves, sort behaves, and phone display formats (the Phone column renders a known `+1`+10-digit fixture as `214-914-6151`). V1 has no filters, so the **"filter" assertion asserts that NO filter control renders** (an absence check, parallel to the no-input-element assertion) — it flips to a positive filter-behaves check when filters land; the filter decision itself does not move the floor. The phone-format check is the single increment that raised the floor from 122 to 123 (added 2026-07-23, after phone formatting shipped at `419ab12`/`c502f90`); the floor was then re-derived 123 → 119 on 2026-07-24, reconciling the identity category to D1 (§5.3).

### 5.2 Build order

Two **separate build phases with separate verification** — NOT one phase with conditional gates (reason at the end of this section).

**Phase A — read-only.**

- Ships: the grid (list / search / filter / sort) and the `/contacts/:id` detail **display** of all custom fields the live definitions fetch returns (96 at present) plus the native identity fields — sourced per §5.4 (LIVE field set; runtime asserts no count, only the harness pins 96).
- **No writes; no fixture proofs required.** Ships on its own bundle gate (§9.2).
- **Edit affordances are ABSENT in Phase A, not disabled** — render read-only text, no input elements. A greyed-out input the reader cannot distinguish from a wired one that failed is not an acceptable intermediate state. **SCOPED (2026-07-24, D1):** "no input elements" scopes to the **Phase A field display** — the six-folder record-section container plus the D1 identity header — NOT the whole `/contacts/:id` route. Under D1 the route also hosts the cohabiting Workspace features (§3): the always-present notes `<input>` and the callback `datetime-local` inside `CallbackPopover`. Those are out of scope for the Phase A field display; `<button>` disclosures do not count as inputs.

**Phase B — edit affordances, unlocked per field.**

- Each **Class 1** field (§4.4) becomes writable ONLY after its own inert-proof passes on the `bradt75` fixture.
- **Class 2** identity fields (§4.3) stay **read-only in the edit view regardless of proof**.
- **Class 3** create (§4.5) is its own sub-phase with its own proof.
- The **§4.1 HARD NO** fields — the seven `offer_` fields (GHL folder "Offer") — **never become editable**.

**Why two build phases, not one phase with conditional gates:** Phase A's harness contains **no GHL write**, so its assertion floor is a **fixed count of read assertions**. Mixing write proofs into Phase A would make that floor **shift as proofs land** — so Phase A and Phase B are separate build phases with separate verification, each with a stable floor.

### 5.3 Verification

- **Each phase has its own harness with its own self-check floor.** The floor is the **exact count of `check()` calls on the happy path**, and it is **written into this spec BEFORE the harness exists** — never derived from a run. A floor set after observing a run passes partial runs as clean.
- **Phase A floor — read assertions only.** It covers: the grid renders; search / filter / sort behave (**V1 has no filters, so the "filter" assertion asserts ABSENCE of any filter control** — a positive filter-behaves check when filters land; §5.1 Grid layout); the Phone column formats a known `+1`+10-digit fixture as `214-914-6151` (DISPLAY-only, raw value unaffected — §5.1 phone display); the detail view renders all **96** custom fields in **folder-then-subgroup-then-`position`** order for `Additional Info` (its four subgroups in the order Reachability, Property, Investor, System, each internally by GHL `position` — NOT raw `position` across all 73) and **folder-then-`position`** order for every other folder; the **D1 identity header renders — contact-name `<h1>`, formatted primary phone, and combined address — as THREE assertions** (address is one combined render per D1, NOT field-by-field; primary email is NOT rendered; the contact-name check is **NEW COVERAGE** added at the 2026-07-24 D1 amend — strict D1 reconciliation of the original six was **2**, name is a deliberate **+1**); the **four `Additional Info` subgroups** render; **`Phone 2 DNC`–`Phone 5 DNC` render adjacent to their `Phone N` in the Reachability subgroup**; and **no input/textarea/select/contenteditable exists within the Phase A field display** — the six-folder record-section container plus the D1 identity header (**SCOPED 2026-07-24, D1:** NOT the whole `/contacts/:id` route, which also hosts the cohabiting Workspace notes `<input>` and the `CallbackPopover` `datetime-local` per §3; `<button>` disclosures do not violate it). **Each of the 96 field assertions checks three things in ONE `check()`: (1) PRESENCE; (2) CORRECT SECTION — its folder, and for `Additional Info` its subgroup; and (3) RELATIVE ORDER within that section — NOT an absolute index. `Phone 1 DNC` asserts as: present in the `Additional Info` → Reachability subgroup (its field-check among the 96).** Cross-section ordering is NOT a per-field absolute ordinal — it moves into checks already counted in the floor: **the 6 folder-section checks and the 4 `Additional Info` subgroup checks now assert each section's RENDERED POSITION IN SEQUENCE, not merely its presence.** **RATIONALE (this reverses the a4208a2 "GLOBAL index 1..96" definition):** absolute ordinals carry no business meaning, and they make a harmless section reorder look like ~95 regressions; relative-within-section order plus section-sequence checks localize a real defect to its section without that false-positive blast radius. That relative-order change did not move the floor — same check counts, richer assertions. The floor moved 122 → 123 separately, on 2026-07-23, when the phone-format display check was added.
- **Phase A verification runs against the LIVE deploy** at `app.investorautomationos.com`, **never localhost**, and passes the **§9.2 bundle gate**: the parent hash must **discriminate** from the current commit hash to confirm a new deploy is actually live.
- **Layout is verified at Brad's WIDE viewport, not only at 1280px.** DOM checks at 1280 have passed when the rendered result was wrong at ~2560px.
- **Phase B adds one write assertion per field** as its inert-proof passes; the Phase B floor **increments with each unlocked field and is restated at each increment**.

**Phase A floor integer — 119.** Enumerated as `check()` calls on the happy path: grid + search + filter + sort + phone-format (5) + six folder sections (6) + the 96 custom fields (96) + four `Additional Info` subgroups (4) + three D1 identity-header renders — contact-name, formatted primary phone, combined address (3; strict D1 reconciliation was 2, contact-name is a deliberate +1 NEW COVERAGE) + four `Phone N DNC` adjacencies — `Phone 2 DNC`–`Phone 5 DNC` beside their `Phone N` in Reachability (4) + no-input-element — **SCOPED (2026-07-24, D1)** to the Phase A field display (record section + D1 identity header, NOT the whole route; the cohabiting Workspace notes/callback inputs are out of scope per §3) (1) = **119**. The **phone-format** check asserts a known `+1`+10-digit fixture row renders in the Phone column as `214-914-6151` (DISPLAY-only; raw value unaffected — §5.1 phone display); it is the single increment over the original 122, added 2026-07-23 after phone formatting shipped (`419ab12`/`c502f90`) but still BEFORE the harness is coded — never back-filled from a passing run.

**Unexercised branches (not defects, not pending work):** the null-`dateAdded` sort branch and the non-empty malformed-phone display fallback are NOT live-coverable under the current Phase A production-only harness constraints. OBSERVED 2026-07-23 against 42 live rows: 42/42 have `dateAdded` (GHL stamps it at creation) and 0 rows are non-empty non-US/malformed. A passing 119/119 run therefore does NOT mean these branches were exercised. Synthetic fixtures, a test location, or a later local/mock harness could cover them; none exists today.

### 5.4 Render-config data source & runtime failure contract (DECIDED 2026-07-23)

The detail view's field set, folder assignment, and ordering are sourced **LIVE from GHL at runtime**; the ONLY checked-in IAOS artifact is the `Additional Info` subgroup mapping. **GHL-FIRST as applied:** GHL owns schema and ordering; IAOS owns only the one organizational layer GHL does not provide.

- **LIVE from GHL at runtime:** field set, folder assignment (`parentId`), `position`, field definitions, and types. OBSERVED via the deployed `ghl-proxy` `GET /locations/jmHG4B8RdzwpfqruNf68/customFields` — HTTP 200, 96 fields, `parentId` 96/96, `position` 96/96. Runtime renders exactly what this returns.
- **CHECKED-IN IAOS config — the `Additional Info` subgroup mapping ONLY**, keyed by field id / `fieldKey`, applied ONLY within the `Additional Info` folder (`qYS1wakeOTmfgjyeSJ8M`). OBSERVED: no key on any field encodes subgroup membership; all 73 share that one `parentId`. Partition counted from the `CONTACT_FIELD_REFERENCE.md` Part 2 table rows (not the summary line): Reachability 22 · Property 30 · Investor 14 · System 7 = 73; 73 distinct `fieldKey`s; 0 in two subgroups; 0 unassigned.
- **Folder and field metadata are NOT duplicated in code** — duplication creates drift for no benefit. The subgroup map is the sole exception, and only because GHL has no wire representation of it.
- **The harness's static canonical 96-ID list is VERIFICATION-ONLY** — never imported by runtime. The harness pins 96; runtime does not.
- **RUNTIME FAILURE MODE:** if the live field-definition response is unavailable or malformed, the detail view surfaces an **explicit error state**. It MUST NOT render partially, and it MUST NOT fall back to the static 96-ID list — a fallback would silently convert a fetch failure into a passing-looking render.
- **"Malformed" is a SHAPE condition, not a count:** non-200, unparseable body, or returned fields missing `parentId`/`position`. **Runtime MUST NOT assert a field count** — GHL owns the schema; if the location gains or loses a field, runtime renders what GHL returns. **Only the harness pins 96.**

---

_Narrative §0–3 (per Brad) and §5 (surface design & build: layout / build order / verification / render-config data source) drafted 2026-07-22 (§5.4 render-config source & runtime failure contract added 2026-07-23); the §5.3 Phase A verification floor integer is 119 (122 → 123 on 2026-07-23 by the phone-format check, then 123 → 119 on 2026-07-24 reconciling the identity category to D1)._

---

## RECON FINDINGS — Opportunities read path (OBSERVED on the wire 2026-07-21)

Append-only recon log. Separate from the section outline above (§0–3 drafted; §5+ undrafted); this records wire facts as they are established. Fixture: bradt75 (`bradt75@gmail.com`, contact id `9fbH2VCcZvzVNhsR9zjc`).

- **Contact→opportunities read — RESOLVED.** `GET /opportunities/search?location_id={loc}&contact_id={id}` → **HTTP 200**, returns exactly that contact's opportunities, **server-side filtered** (`meta.total: 1` for bradt75, opp `4zCenJMlSlrwPF5UUQRv`). This is the path to use. No client-side filtering needed.
  - **BOTH params are snake_case: `location_id` and `contact_id`.** camelCase `contactId` / `locationId` → **HTTP 422**. **This is the root cause of the prior recorded 422 — wrong param CASE, NOT a missing endpoint.** `/opportunities/search` was always the right endpoint.
- **`GET /contacts/{id}/opportunities` → HTTP 404 (dead).** No such nested endpoint (`Cannot GET ...` / Not Found). Do not use.
- **Opportunity object carries a contact back-reference three ways** (from `GET /opportunities/search?location_id={loc}` with no contact filter, 41 opps, HTTP 200): top-level **`contactId`** (string), nested **`contact`** object (`id`/`name`/`email`/`phone`/`tags`/`score`), and **`relations[]`** (`OPPORTUNITIES_CONTACTS_ASSOCIATION`, `recordId` = contact id). Client-side filter on `contactId` is a **viable fallback**, but the server-side `contact_id` filter (above) is **preferred** — no over-fetch, paginated.
- **INFERRED, NOT OBSERVED — single-contact multi-opportunity PAGINATION is untested.** bradt75 has exactly **1** opportunity, so `meta.nextPageUrl` / `startAfter` + `startAfterId` were *seen in the response shape* but never *exercised* across a page boundary for one contact. Confirm pagination against a multi-opp contact before relying on it.
- **GENERAL GOTCHA — `/opportunities/search` params are snake_case** (`location_id`, `contact_id`), unlike the contacts endpoints which take `locationId` (camelCase). Mixing the convention → 422. Watch this when reusing query-building code across the two endpoints.

### Field inventory — Contacts edit surface (OBSERVED on the wire 2026-07-22)

Two reads: `GET /locations/jmHG4B8RdzwpfqruNf68/customFields` (HTTP 200) and a full single-record `GET /contacts/9fbH2VCcZvzVNhsR9zjc` (bradt75, HTTP 200). **No field is classified safe/dangerous here — that is the per-field inert-proof's job (§4.2/§4.4), not inferable from names.**

**Canonical enumerated inventory:** the full 96-row field list (name/id/fieldKey/dataType/position/parentId/standard) lives in `docs/CONTACT_FIELD_REFERENCE.md` (Part 1 — OBSERVED, regenerable from the wire). The breakdown below is a summary; that file is the source of truth for the enumeration.

- **CUSTOM fields — 96 CONTACT-scoped definitions at the time of this survey.** The full enumerated list is in `docs/CONTACT_FIELD_REFERENCE.md`; dataType breakdown by count:

  > **⚠ AMENDED 2026-08-29 — THE ORIGINAL PREMISE AND ITS CONCLUSION ARE BOTH OBSOLETE.**
  > This line read "ZERO opportunity-scoped custom fields in this location → no §2.4
  > opportunities/custom-field overlap to police." **Both halves are now false.**
  > Measured live via `GET /locations/{id}/customFields?model=opportunity`:
  > **16 OPPORTUNITY-scoped custom fields exist in Production** (15 NUMERICAL, 1 DATE,
  > 1 SINGLE_OPTIONS), created since this survey by PB-D56 §VI. The contact-scoped
  > count has also moved 96 → 101 (Board #4 S0 added three carriers; two others
  > predate this note).
  >
  > **THE OVERLAP IS THEREFORE LIVE AND MUST BE POLICED.** `asking_price` exists on
  > BOTH models with DIFFERENT dataTypes — `contact.asking_price` is MONETORY,
  > `opportunity.asking_price` is NUMERICAL — so the same business fact is held in
  > two carriers whose write contracts are not the same document. `resolver.ts:329`
  > already encodes a precedence between them. No policy is decided here; this
  > amendment only withdraws a conclusion that a measured zero no longer supports.
  - **TEXT 45** — Phone Type, Mailing Address/City/State/Zip/County/Care-of-Name, Phone 2–5 + Phone 1–5 DNC, Email 2–4, Property Address/Type/Status/Notes, APN, County, Owner Occupied, condition fields (Interior/Exterior/Bathroom/Kitchen/Total), Owner 2 First/Last, Business Website, MLS Status, Litigator, Foreclosure Factor, Wholesaling Market, SMS Sender Name, Do Not Mail, Sending Domain, Booking Calendar Link, `last_call_attempt_precise`, `callback_datetime_precise`, Marketing Lists
  - **NUMERICAL 25** — the `offer_*` set (Offer ARV/MAO/Margin/Price/Repair Total/Wholesale Fee), scores (Motivation/Combined/Deal/Data Completeness), Est. Value/Equity/LTV/Remaining Loan Balance, Bedrooms, Total Bathrooms, Building/Lot Sqft, Total Assessed Value, MLS Amount, Last Sale Amount, Hold Months, Effective Year Built, Total Open Loans, Lien Amount
  - **MONETORY 5** — Loan Amount, Asking Price, Carrying Cost, Estimated Repairs, ARV
  - **DATE 7** — Last Sale Date, MLS Date, Callback Datetime, Last Call Attempt, Follow Up Date, Offer Date, Date Added to List
  - **SINGLE_OPTIONS 5** — Has Sending Domain, Has Booking Calendar, Existing GHL Account, Has Existing Leads, MAO Viability Flag
  - **MULTIPLE_OPTIONS 4** — Lead Source, Timeline to Sell, Occupancy Status, Motivation Level
  - **LARGE_TEXT 2** — Onboarding Notes, Repair Line Items
  - **FLOAT 1** — Interest Rate · **PHONE 1** — Business Phone · **FILE_UPLOAD 1** — Upload Your Lead CSV
- **NATIVE fields — 26 top-level keys present on the bradt75 record**, with types:
  - `id` (string, immutable), `dateAdded`/`dateUpdated` (ISO string, system), `locationId` (string, system), `type` (string `lead`)
  - `firstName`/`lastName` (string); `firstNameLowerCase`/`lastNameLowerCase`/`fullNameLowerCase` (string, **derived/system** — the lowercase-names finding); `email`+`emailLowerCase` (string); `phone` (string `+12149146151`); `phoneLabel` (string `Mobile`); `country` (string `US`)
  - `timezone` (string), `source` (string), `assignedTo` (string, user id)
  - `tags` (array of string — **HARD NO §4.1**), `followers` (array, empty)
  - `additionalEmails` (array, empty), `additionalPhones` (array, empty)
  - `attributionSource` / `lastAttributionSource` / `createdBy` (object, system-populated tracking)
  - `customFields` (array of `{id, value}` — nested carrier for the custom values above; 3 populated on bradt75)
- **CAVEAT 1 — the contact GET returns only POPULATED native keys.** bradt75 has no address set, so `address1` / `city` / `state` / `postalCode` (the §4.3 address-identity block) are **ABSENT from this record**. Absence = **empty-on-this-record, NOT absent-from-schema.** The full native address set must be confirmed against a contact that HAS an address, or against the create-contact schema, before the read/edit view relies on those keys.
- **CAVEAT 2 — `contact.customFields` is a nested `{id, value}` array** carrying only that contact's populated custom values (3 on bradt75). The 96 `customFields` definitions are the **superset**; a contact surfaces only the ones it has values for.
- **CAVEAT 3 — `additionalEmails`/`additionalPhones` element shape STILL unobservable** (both `[]` on bradt75, consistent with the §4.3 record). AND reachability data ALSO lives in separate custom TEXT fields (`Phone 2–5`, `Email 2–4`) distinct from these native arrays — **two different homes for the same kind of data; an unresolved design question for §5** (which home the edit surface writes, and how the two reconcile).
- **CAVEAT 4 — recon used Jeff's `pit-b2e9…` token, NOT prod's `…d0f7`.** Both reads returned HTTP 200; scopes (Custom Fields, Contacts) sufficient for READ. This is a read-recon, **not a prod-credential test.** **RESOLVED (OBSERVED 2026-07-22 via `ghl-proxy` under prod `…d0f7`):** the prod token and pit-b2e9 return an **identical 96-field set with identical dataType distribution** — the token-divergence caveat is resolved.
- **PROVISIONAL DIRECTION (2026-07-22) — reachability home decided (provisionally).** The two-homes question from CAVEAT 3 gets a working answer: **the custom fields `Phone 2–5` / `Email 2–4` are the CANONICAL home for alternate reachability data**, because the **PropStream import already populates them** — the data already lives there. The native `additionalPhones` / `additionalEmails` arrays stay **READ-ONLY and unused** until collision behavior, element shape, and workflow usage are verified on the wire. **DO NOT mirror values into both homes** (one source of truth, no drift). **UNVERIFIED:** whether GHL workflows read the custom fields or the native arrays is **NOT confirmable from the repo** — workflow config lives in GHL (per §4.6, trigger/read config is not API-derivable). Resolve on the wire before relying on either as the workflow-visible home.
