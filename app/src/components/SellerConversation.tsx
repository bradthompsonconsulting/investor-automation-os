import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { contactDraftStore, useRecordDraft } from "../lib/contact-drafts";
import { parseConversationDraft, serializeConversationDraft } from "../lib/seller-conversation-draft";
import {
  OPENINGS, QUESTIONS, SOURCE_LABEL, STATUS_LABEL, EMPTY_CONVERSATION, PRICE_INDEX, SUMMARY_INDEX,
  fillLine, withField, withAnswer, withoutField, withKnown, withMark, moveTo, questionStatus, nextOpenQuestion, readBackFor, fieldValue, stepHasText,
  parseTiming, formatTiming, FLEXIBLE_WINDOWS, YES_NO,
  type AnswerStatus, type ConversationDraft, type KnownValues, type OnRecord, type QuestionId, type AnswerField,
} from "../lib/seller-conversation";
import { CATEGORY_LABEL, type ReadinessResult } from "../lib/underwriting/offer-readiness";
import { CATEGORY_PRIORITY } from "../lib/underwriting/next-best-question";
import {
  confirmNextDecision, confirmNextOutcome, singleItemPlan, leaveLosesWork,
  type DealResults, type ItemResult, type PlanItem, type SaveAction, type SaveClient, type SavePlan, type SaveItemId, type SentRecord, type SellerConversationSaveCoordinator,
} from "../lib/seller-conversation-save";
import { ACTIVITIES, type ActivityId } from "../lib/seller-workspace-activity";
import {
  suggestResearch, buildResumeBrief, composeSummaryBlock, parseSummaryBlock, centralLocalToIso, formatCallbackCT, SAVED_BUCKET_QUESTION,
  addsNothingToSavedCall, CALLBACK_TIMES, callbackTimeCT, callbackDateCT, oneLineReason,
  type ResumeBrief, type SavedCall, type SavedOutcome,
} from "../lib/seller-call-research-callback";
import { shortBrief, type ShortBrief } from "../lib/callback-brief";
import { LeaveGuard } from "../lib/leave-guard";
import "./SellerConversation.css";

/**
 * B15-03 slice C -- Save at Summary, wired by the page. `plan` builds this deal's save plan from the draft (the
 * page adds what is on record and, while Save is enabled, its own sections). With `enabled` false, Save only
 * shows the plan and says saving is not enabled: it makes no request.
 *
 * Seller Workspace Plan v3 Part 1 (C-D2): `step` returns the ONE existing save that Confirm & Next sends for a
 * question (Property verification: the property identity confirmation; Price expectations: the Seller price
 * position), or null when the question has none. It is sent through the same coordinator and client as Save, so a
 * refused or uncertain result is handled exactly as Save handles it (no new writer, no new state).
 */
export type ConversationSave = {
  enabled: boolean;
  contactId: string;
  plan: (draft: ConversationDraft, callId: string) => SavePlan;
  step: (q: QuestionId, draft: ConversationDraft, callId: string) => PlanItem | null;
  coordinator: SellerConversationSaveCoordinator;
  client: SaveClient;
  onConfirmed: (dealKey: string, item: { id: SaveItemId; signature: string }, sent: SentRecord) => void;
};
/**
 * B15-30 / INV-140 -- finish-and-resume, wired by the page. Facts the page already has for THIS deal; the latest saved
 * conversation and outcome (read back from its notes); and the EXISTING Follow-Up outcome, called only after the call
 * notes are confirmed saved. Null while no deal is loaded.
 */
export type FinishResume = {
  facts: { arvApproved: boolean; repairsApproved: boolean; addressConfirmed: boolean };
  saved: SavedCall | null;
  outcome: SavedOutcome;
  scheduleCallback: (iso: string, reason?: string) => Promise<void>;
  callbackStatus: { kind: "recording" } | { kind: "done"; text: string } | { kind: "error"; text: string } | null;
  /** Captain 2026-12-02: a confirmed Finish returns to the Dashboard with what was actually recorded. */
  onFinished: (result: FinishedCall) => void;
  /** B15-30 / INV-140 (build GO 2026-12-02): this property's ACTIVE callback (its latest Follow-Up), or null. */
  existing: { at: string; reason: string | null } | null;
  /** The contact's callback field is known and empty (cleared on the Dashboard). */
  contactCallbackCleared: boolean;
  /** This property's callback was cancelled on its own (Dashboard row). */
  callbackCancelled: boolean;
  /** The ONE scheduler (header Set Callback, Research & Callback Edit, Dashboard Reschedule). */
  scheduler: { open: boolean; setOpen: (v: boolean) => void };
  /** Header Finish Call: each increment moves the call to Save & Finish. */
  finishRequest: number;
  who: { seller: string; property: string };
};
export type BriefState = "none" | "folded" | "open";
/** Plan v3 Part 1 activity bar, wired by the page: the CURRENT activity (from the next-step model) and how to open each section. */
export type WorkspaceActivity = {
  current: ActivityId | null;
  /** The next step's own reason and label, shown on the current activity's card. */
  nextText: string | null;
  open: (id: ActivityId) => void;
};
/**
 * Captain 2026-11-25 (second walkthrough): every Previous -- both on the card and the header's -- returns to the screen
 * the operator actually came from, even after a sidebar, tab or header jump. The page reaches it through this API.
 */
/** Part 4: `openActivity` opens a section of the activity bar (as its tab does), remembering where the operator was. */
export type ConversationNav = { canBack: boolean; back: () => void; pushScroll: (source?: "deal-tools" | "suggested") => void; openActivity: (id: ActivityId) => void };
/** CAP-073: where the operator was before the header's suggested action jumped them (B15-30): the page's scroller and
 *  position, and the conversation field they were in. Header Previous returns there instead of to a heading. */
type ReturnFrame = { scroller: Element; top: number; focus: HTMLElement | null; focusId: string | null; selection: [number, number, "forward" | "backward" | "none"] | null };
/** One place the operator was: another conversation screen, or the current screen before an in-page jump. */
type Loc =
  | { kind: "conv"; current: number; view: ActivityId | null; ret?: ReturnFrame }
  | { kind: "jump" }
  | { kind: "suggested"; ret: ReturnFrame }
  | { kind: "deal-tools"; scroller: Element; top: number; focus: HTMLElement | null; selection: [number, number, "forward" | "backward" | "none"] | null };
/** The element that actually scrolls this page (the app scrolls an inner container, not always the window). */
function scrollerOf(el: Element | null): Element {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if ((o === "auto" || o === "scroll") && n.scrollHeight > n.clientHeight) return n;
  }
  return document.scrollingElement ?? document.documentElement;
}

/** The questions whose forward action is Confirm & Next, and the coordinator item each sends. */
const CONFIRM_ITEM: Partial<Record<QuestionId, SaveItemId>> = { address: "identity", price: "price" };
const CONFIRM_WHAT: Partial<Record<QuestionId, string>> = { address: "the property confirmation for this deal", price: "the seller price" };
const ACTIVITY_HELP: Record<Exclude<ActivityId, "talk" | "price">, { text: string; open: string }> = {
  condition: { text: "Review what the property needs with the existing repair estimate and repair approval.", open: "Open the repair estimate" },
  comps: { text: "Comparable Sales uses the existing PropStream import, Board 7 ARV and Approve ARV in Underwriting.", open: "Open Comparable Sales" },
  offer: { text: "Offer Strategy uses the existing negotiation panel: Target, Max and the Current Offer.", open: "Go to the negotiation panel" },
  contract: { text: "Contract uses the existing call outcome and Contract Ready checklist.", open: "Go to the outcome and contract checklist" },
};

const LEAVE_MESSAGE = "This call has unsaved work (the conversation, or answers not yet saved). Leave the Seller Call page anyway? Unsaved answers will be lost.";
/* B15-04: with the draft kept in this browser, leaving does not lose the answers; they are still not saved to GHL. */
const LEAVE_MESSAGE_KEPT = "This call has unsaved work (answers not yet saved to GHL). Leave the Seller Call page anyway? Your answers stay as a draft in this browser for this deal.";
const STATE_WORD: Record<SaveAction, [string, string]> = {
  write: ["Will save", "Would save"], done: ["Saved", "Saved"], none: ["No change", "No change"], not_saved: ["Not saved", "Not saved"], blocked: ["Uncertain", "Uncertain"],
};
const RESULT_WORD: Record<ItemResult["status"], string> = {
  saving: "Saving…", confirmed: "Confirmed", refused: "Refused", uncertain: "Uncertain", checking: "Checking…",
};

/**
 * B15-03 / INV-103 -- Revision 6 guided seller conversation, slices 1-2; Seller Workspace Plan v3 Part 1.
 *
 * DRAFT UNTIL SAVED. The answer controls have no blur, Enter or change handler other than updating this
 * component's own state; moving, typing and marking never write. Two writes exist:
 *   - Confirm & Next (Plan v3 C-D2) at Property verification and Price expectations: the one existing save for that
 *     answer, through the page's save coordinator. It advances only on a confirmed result; a refusal keeps the
 *     draft and shows why; an uncertain result keeps the draft, is never re-sent, and offers Check again.
 *   - Save at Summary (slice C), only while the server-projected capability is enabled.
 * The page passes in what is already on record (read-only projection) and the existing engines' results; this
 * component never computes readiness.
 *
 * ONE QUESTION AT A TIME. Previous and Next (or Confirm & Next) sit together; Previous always keeps what was typed.
 * From Price expectations, Previous returns to the last seller question. Skip, Seller doesn't know and Return to
 * unanswered never depend on an answer. Answers the seller volunteers early are captured in Call notes and appear,
 * already filled, when their question comes up.
 *
 * LEAVE WARNING (slice C): while the plan has unsaved work, leaving by an in-app
 * link asks first and reload/close gets the browser prompt (lib/leave-guard.ts,
 * including its documented limits: Back/Forward are not intercepted).
 *
 * Drafts are kept per deal (`dealKey` = contact + opportunity); another deal or
 * contact never sees them. `dealKey` is null while the page has no fully loaded
 * deal, and then no control renders.
 *
 * B15-04 (Captain GO 2026-11-19): the draft is also kept in this browser, per
 * environment, operator, contact and deal (the accepted B15-27b draft store,
 * scope "conversation"), so a reload, a closed tab or a visit to another seller
 * returns to the same answers and question. A stored value is used only if it is
 * exactly a valid draft (lib/seller-conversation-draft.ts). The draft is removed
 * once a Save confirms every item; a refused or uncertain save keeps it.
 */
const STATUS_CLASS: Record<AnswerStatus, string> = {
  draft: "sc-chip sc-chip-draft", seller_doesnt_know: "sc-chip sc-chip-dk", skipped: "sc-chip sc-chip-skip",
  on_record: "sc-chip sc-chip-record", unanswered: "sc-chip sc-chip-open",
};
const READINESS_TEXT = { NOT_READY: "Not ready", REVIEW_NEEDED: "Review needed", OFFER_READY: "Offer ready (evidence)" } as const;
type StepMsg = { q: QuestionId; kind: "refused" | "uncertain" | "ok"; text: string };
const NO_KNOWN: KnownValues = Object.freeze({});
const NO_PANELS: { condition?: ReactNode; comps?: ReactNode; offer?: ReactNode; contract?: ReactNode } = Object.freeze({});
/** Sections shown inline (Part 2); the others still open their existing tool on the page. */
const INLINE: Partial<Record<ActivityId, "condition" | "comps" | "offer" | "contract">> = { condition: "condition", comps: "comps", offer: "offer", contract: "contract" };

export function SellerConversation({ dealKey, env, record, firstName, street, onRecord, readiness, recommended, staleRead, repairsHref, save = null, activity = null, known = NO_KNOWN, onNav, panels = NO_PANELS, callNotesOpen = false, onCloseCallNotes, onShowNotesHistory, onNotesLayout, belowSlotRef, onBrief, lastDiscussed = "", priceSales = null, finish = null }: {
  dealKey: string | null;
  /** B15-04: the GHL location the draft belongs to, and the deal `dealKey` names (null while no deal is loaded). */
  env: string;
  record: { contactId: string; opportunityId: string } | null;
  firstName: string | null;
  street: string | null;
  onRecord: OnRecord;
  readiness: ReadinessResult | null;
  recommended: QuestionId | null;
  staleRead: boolean;
  /** The existing Underwriting page for this contact (repair estimator); opened in a NEW TAB so this page and its drafts stay. */
  repairsHref: string | null;
  /** Slice C: null while no deal is loaded (then nothing can be saved). */
  save?: ConversationSave | null;
  /** Plan v3 Part 1: the activity bar (null: not shown). */
  activity?: WorkspaceActivity | null;
  /** Captain 2026-11-25: values shown in UNTOUCHED fields ("bucket.field"): the contact's address, the current Seller price. */
  known?: KnownValues;
  /** The shared back history, for the page's header Previous (null while no deal is loaded). */
  onNav?: (nav: ConversationNav | null) => void;
  /**
   * Seller Workspace Part 2: the EXISTING tools shown inline for this deal -- Property Condition (the repair estimator
   * plus the private reserve) and Comparable Sales (the ARV & comps workspace). Each stays mounted while hidden, so
   * moving around the conversation never loses estimator answers or an imported CSV.
   */
  panels?: { condition?: ReactNode; comps?: ReactNode; offer?: ReactNode; contract?: ReactNode };
  /**
   * Captain 2026-11-30: where Call Notes sits. With room for three columns (1040 px of conversation) it is the right-hand
   * column on every tab. Narrower, it leaves the page and the existing Notes button opens it as a drawer
   * (`callNotesOpen`); the page is told which (`onNotesLayout`). Either way it edits the same draft.
   */
  callNotesOpen?: boolean;
  onCloseCallNotes?: () => void;
  onShowNotesHistory?: () => void;
  onNotesLayout?: (beside: boolean) => void;
  /** Captain 2026-11-30: the page's Deal tools go here -- directly below the work, spanning the list and the work. */
  belowSlotRef?: (el: HTMLDivElement | null) => void;
  /** B15-30 / INV-140: finish-and-resume (null: not shown). */
  finish?: FinishResume | null;
  /** INV-151: "open" -- its Continue conversation is the one prominent next action; "folded" -- still a resumed call. */
  onBrief?: (state: BriefState) => void;
  /** INV-151: the page's "last discussed" line, shown inside Previous conversation while there is a brief. */
  lastDiscussed?: string;
  /** INV-149: opens this deal's saved comparable sales over the Price expectations question. */
  priceSales?: ReactNode;
}) {
  const [drafts, setDrafts] = useState<Record<string, ConversationDraft>>({});
  /* Slice C: one call id per deal for this page visit; a re-save of the same call supersedes by it. */
  const [callIds] = useState(() => new Map<string, string>());
  /* B15-30 / INV-140 (Bones REVISE): a reopened call whose call note is still unresolved keeps that note's call id. */
  const callIdFor = (k: string) => { let id = callIds.get(k); if (!id) { id = save?.coordinator.restoredCallId(k) ?? crypto.randomUUID(); callIds.set(k, id); } return id; };
  const [notEnabledShown, setNotEnabledShown] = useState<string | null>(null);
  /* B15-30 / INV-140: this visit's Research & Callback answers, per deal, so leaving Summary (or a refused save) never
     loses the agreed time or the research list. */
  const [researchUi, setResearchUi] = useState<Record<string, ResearchUi>>({});
  /* Plan v3 Part 1: per deal -- the section card on screen instead of a question (null: the conversation), the last
     Confirm & Next message, and whether a Confirm & Next is being sent. Page state only; nothing persisted. */
  const [views, setViews] = useState<Record<string, ActivityId | null>>({});
  /* Part 2: an inline tool is mounted the FIRST time it is opened for a deal (never on page load: its own reads -- the
     repair-approval status, the comps subject seed -- happen only when the operator goes there), then stays mounted. */
  const [opened, setOpened] = useState<Record<string, true>>({});
  /* B15-30 / INV-140 (Captain walkthrough 2026-12-01): deals whose untouched draft was opened as a resumed call. */
  const [resumeSeeded, setResumeSeeded] = useState<Record<string, true>>({});
  /* INV-151: deals whose callback brief was folded by Continue conversation (page state only). */
  const [briefFolded, setBriefFolded] = useState<Record<string, boolean>>({});
  const [stepMsgs, setStepMsgs] = useState<Record<string, StepMsg | null>>({});
  const [confirming, setConfirming] = useState<string | null>(null);
  const dealKeyRef = useRef(dealKey);
  dealKeyRef.current = dealKey;
  /* Where the operator came from, per deal (page state only). Every Previous pops it. */
  const [hists, setHists] = useState<Record<string, Loc[]>>({});
  const pushLoc = (forKey: string, loc: Loc) => setHists((all) => ({ ...all, [forKey]: [...(all[forKey] ?? []), loc].slice(-50) }));
  /* CAP-073: set while a suggested action is in progress (same event), so a screen change it makes carries its return
     frame instead of adding a second history entry; one Previous then unwinds the whole jump. */
  const suggestedPending = useRef<string | null>(null);
  /* CAP-073: a frame to restore once the screen Previous returned to has rendered. */
  const [frameRestore, setFrameRestore] = useState<{ deal: string; ret: ReturnFrame } | null>(null);
  /* One Confirm & Next at a time, whichever of the two button pairs is pressed: a second press while one runs does nothing. */
  const forwarding = useRef(false);
  const navApi = useRef<ConversationNav | null>(null);
  const openActivityRef = useRef<(id: ActivityId) => void>(() => {});
  const sectionRef = useRef<HTMLElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const visibleQuestion = useRef<number | null>(null);
  const [destination, setDestination] = useState<{ deal: string } | null>(null);
  useLayoutEffect(() => {
    if (!destination || destination.deal !== dealKeyRef.current) return;
    const heading = headingRef.current;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start", inline: "nearest" });
  }, [destination]);
  /** CAP-073: put the operator back where they were before a suggested-action jump. Focus returns to the field they were
   *  in if it is still in this conversation, otherwise to the question heading (never the header Previous it disables). */
  const restoreFrame = (ret: ReturnFrame) => {
    const section = sectionRef.current;
    if (!ret.scroller.isConnected) { headingRef.current?.focus({ preventScroll: true }); return; }
    /* The field may have been re-rendered (its question's card left the screen and came back): find it again by its id. */
    const again = !ret.focus?.isConnected && ret.focusId && section
      ? section.querySelector<HTMLElement>(`[data-testid="${CSS.escape(ret.focusId)}"]`) : null;
    const field = ret.focus?.isConnected && section?.contains(ret.focus) ? ret.focus : again;
    const target = field ?? headingRef.current;
    target?.focus({ preventScroll: true });
    /* Jess F1 ruling (3520e61d): the initiating selection too, when it still fits the field's text; otherwise left as is. */
    if (field && ret.selection && (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
      && ret.selection[1] <= field.value.length) {
      try { field.setSelectionRange(...ret.selection); } catch { /* input types without a selection */ }
    }
    ret.scroller.scrollTop = ret.top;
  };
  useLayoutEffect(() => {
    if (!frameRestore || frameRestore.deal !== dealKeyRef.current) return;
    restoreFrame(frameRestore.ret);
  }, [frameRestore]);
  /* B15-30 / INV-140: the scheduler returns the rep to the exact question, draft, focus and scroll. The last field
     focused in the conversation, and the scroll position when the scheduler opened, are restored when it closes. */
  const lastFocus = useRef<HTMLElement | null>(null);
  const schedRestore = useRef<{ scroller: Element; top: number; focus: HTMLElement | null; focusTop: number | null } | null>(null);
  /* The resume card is for records from BEFORE this visit: saving a callback mid-call must not push the question down. */
  const [visitStart] = useState(() => Date.now());
  const [callbackSaved, setCallbackSaved] = useState<Record<string, { text: string; reason: string }>>({});
  const schedOpen = !!finish?.scheduler.open;
  useLayoutEffect(() => {
    if (!schedOpen) return;
    const scroller = scrollerOf(sectionRef.current);
    schedRestore.current = { scroller, top: scroller.scrollTop, focus: lastFocus.current, focusTop: lastFocus.current && lastFocus.current.isConnected ? lastFocus.current.getBoundingClientRect().top : null };
  }, [schedOpen]);
  /* Header Finish Call: go to Save & Finish (Summary) and put the Finish button in front of the rep. */
  const finishReq = finish?.finishRequest ?? 0;
  const lastFinishReq = useRef(finishReq);
  useEffect(() => {
    if (finishReq === lastFinishReq.current || !dealKey) return;
    lastFinishReq.current = finishReq;
    const k = dealKey;
    setViews((all) => ({ ...all, [k]: null }));
    setDrafts((all) => ({ ...all, [k]: moveTo(all[k] ?? EMPTY_CONVERSATION, SUMMARY_INDEX) }));
    setTimeout(() => { const el = document.querySelector<HTMLElement>('[data-testid="sc-research-finish"]'); el?.scrollIntoView({ block: "center" }); el?.focus({ preventScroll: true }); }, 80);
  }, [finishReq, dealKey]);
  /* Room for Call Notes beside the work? Measured on this section (the same width the 1040 px container query reads). */
  const [notesBeside, setNotesBeside] = useState(true);
  useLayoutEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const decide = (w: number) => setNotesBeside(w >= 1040);
    decide(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => { for (const e of entries) decide(e.contentRect.width); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [dealKey]);
  useEffect(() => { onNotesLayout?.(notesBeside); }, [notesBeside, onNotesLayout]);
  /* INV-151: set below once the brief is known for this render; false while no deal is loaded. */
  const briefNow = useRef<BriefState>("none");
  briefNow.current = "none";
  useLayoutEffect(() => { onBrief?.(briefNow.current); });
  useEffect(() => {
    if (!onNav) return;
    const api = navApi.current;
    onNav(dealKey && api ? { canBack: api.canBack, back: () => navApi.current?.back(), pushScroll: (source) => navApi.current?.pushScroll(source), openActivity: (id) => navApi.current?.openActivity(id) } : null);
  });
  const savePlan = dealKey && save ? save.plan(drafts[dealKey] ?? EMPTY_CONVERSATION, callIdFor(dealKey)) : null;
  /* B15-04 / INV-101: a Reason carried by the confirmed note is not unsaved work (lib/seller-conversation-save.ts leaveLosesWork). */
  const leaveGuarded = !!savePlan && (leaveLosesWork(savePlan) || !!save?.coordinator.busy());

  /* B15-04: this deal's draft, kept in this browser (loaded before paint when the deal or operator changes). */
  const draftValue = dealKey ? serializeConversationDraft(drafts[dealKey] ?? EMPTY_CONVERSATION) : "";
  const keptDraft = useRecordDraft({
    scope: "conversation", env, record: dealKey ? record : null, values: { v: draftValue },
    apply: (v) => {
      if (!dealKey) return;
      const k = dealKey;
      const restored = v ? parseConversationDraft(v.v) : null;   // anything not exactly a valid draft: refused whole
      setDrafts((all) => ({ ...all, [k]: restored ?? EMPTY_CONVERSATION }));
    },
  });
  const persistent = contactDraftStore().persistent;
  const keptWhere = persistent ? "in this browser for this deal" : "on this page while it is open";
  /* B15-04: a Save that confirmed EVERY item removes the kept draft (nothing left to write, nothing blocked, every
     result confirmed). A refused, uncertain or still-running save keeps it. r2 (Bones REVISE R1 on a5f10b8): only
     content the confirmed save COVERS is cleared -- the plan's conversation note must be "done" AND the draft's
     content (everything but the current-question position) must equal what it was when Save was pressed. */
  const [savedContent, setSavedContent] = useState<Record<string, string>>({});
  const contentOf = (cd: ConversationDraft) => serializeConversationDraft({ ...cd, current: 0 });
  const dealResults = dealKey && save ? save.coordinator.results(dealKey) : null;
  const resultStates = dealResults ? Object.values(dealResults).map((r) => r?.status) : [];
  const noteCovered = !!savePlan && savePlan.items.some((i) => i.id === "note" && i.action === "done");
  const contentAsSaved = !!dealKey && savedContent[dealKey] !== undefined && savedContent[dealKey] === contentOf(drafts[dealKey] ?? EMPTY_CONVERSATION);
  const savedEveryItem = !!save?.enabled && !!savePlan && !save.coordinator.busy() && resultStates.length > 0
    && resultStates.every((s) => s === "confirmed") && !savePlan.items.some((i) => i.action === "write" || i.action === "blocked")
    && noteCovered && contentAsSaved;
  useEffect(() => {
    if (savedEveryItem && keptDraft.owner) keptDraft.clearSent(keptDraft.owner, { v: draftValue });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedEveryItem, draftValue]);

  if (!dealKey) {
    return (
      <section className="sc-wrap" data-testid="seller-conversation" aria-label="Seller conversation">
        <div className="sc-placeholder" data-testid="seller-conversation-waiting">The conversation opens once this seller's deal is loaded.</div>
      </section>
    );
  }
  const key = dealKey;
  const d = drafts[key] ?? EMPTY_CONVERSATION;
  const update = (fn: (prev: ConversationDraft) => ConversationDraft) =>
    setDrafts((all) => ({ ...all, [key]: fn(all[key] ?? EMPTY_CONVERSATION) }));
  const view = views[key] ?? null;
  visibleQuestion.current = view === null ? d.current : null;
  if (view && INLINE[view] && !opened[`${key}|${view}`]) setOpened((o) => ({ ...o, [`${key}|${view}`]: true }));
  const setView = (v: ActivityId | null) => setViews((all) => ({ ...all, [key]: v }));
  const msgAll = stepMsgs[key] ?? null;
  const setMsg = (m: StepMsg | null) => setStepMsgs((all) => ({ ...all, [key]: m }));

  /* What the operator sees and what Confirm & Next decides on: typed values, else the known ones (the kept draft stays
     exactly what was typed). Statuses stay on the typed draft, so a prefilled field is not an answer by itself. */
  const shown = withKnown(d, known);
  const statuses = QUESTIONS.map((q) => questionStatus(q.id, d, onRecord));
  const q = QUESTIONS[d.current];
  /* B15-30 / INV-140: what is still open now, and the resume brief from this deal's saved records. */
  /* A "Seller doesn't know" mark counts here even when the seller's own words were typed too (the status shows Draft). */
  /* On a resumed call, an UNANSWERED question the seller did not know on the deal's last saved call is still "doesn't know"
     (this visit's draft is fresh), with that call's own words. */
  const savedDontKnow = new Set((finish?.saved?.questions ?? []).filter((x) => x.dontKnow).map((x) => SAVED_BUCKET_QUESTION[x.id]));
  const openStatuses = statuses.map((st, i) => (d.answers[QUESTIONS[i].id]?.mark === "seller_doesnt_know" || (st === "unanswered" && savedDontKnow.has(QUESTIONS[i].id)) ? "seller_doesnt_know" : st));
  const savedConditionWords = finish?.saved?.questions.find((x) => x.id === "condition")?.answers.overall ?? "";
  const research = finish ? suggestResearch({ statuses: openStatuses, conditionWords: d.answers.condition?.fields.overall || savedConditionWords, ...finish.facts }) : [];
  const brief: ResumeBrief | null = finish ? buildResumeBrief({ saved: finish.saved, outcome: finish.outcome, onRecord, statuses: openStatuses, stillOpen: research, addressConfirmed: finish.facts.addressConfirmed, contactCallbackCleared: finish.contactCallbackCleared, callbackCancelled: finish.callbackCancelled }) : null;
  /* Captain walkthrough 2026-12-01: a RESUMED call (this deal has saved call notes or a Follow-Up) whose draft is still
     untouched opens with the Follow-up opening selected, on the one next question. Browser draft only: nothing is sent
     and no call is placed. A first call (no brief) keeps the usual opening; a kept or typed draft is never replaced. */
  if (brief && drafts[key] === EMPTY_CONVERSATION && !resumeSeeded[key]) {
    const at = brief.next ? QUESTIONS.findIndex((x) => x.id === brief.next!.question) : 0;
    setResumeSeeded((m) => ({ ...m, [key]: true }));
    setDrafts((all) => (all[key] === EMPTY_CONVERSATION ? { ...all, [key]: { ...EMPTY_CONVERSATION, opening: "follow_up", current: at < 0 ? 0 : at } } : all));
  }
  const resumed = !!brief && !!((finish?.saved && Date.parse(finish.saved.at) < visitStart) || (finish?.outcome && Date.parse(finish.outcome.at) < visitStart));
  const briefShown = resumed && (view === null || view === "talk" || view === "price");
  const briefOpen = briefShown && !briefFolded[key];
  briefNow.current = !resumed ? "none" : briefOpen ? "open" : "folded";
  const followUpLine = fillLine((OPENINGS.find((o) => o.id === "follow_up") ?? OPENINGS[0]).say, { firstName, street });
  const opening = OPENINGS.find((o) => o.id === d.opening) ?? OPENINGS[0];
  const spoken = q.id === "opening" ? fillLine(opening.say, { firstName, street }) : q.say;
  const lineSource = q.id === "opening" ? opening.source : q.source;
  const nextOpen = nextOpenQuestion(d.current, statuses);
  const records = onRecord[q.id] ?? [];
  const readBack = readBackFor(shown);
  const shownActivity: ActivityId = view ?? q.activity;

  const here: Loc = { kind: "conv", current: d.current, view };
  const showDestination = () => setDestination({ deal: key });
  /** Every move (sidebar, tab, Call notes heading, Return to unanswered, Next) remembers where it came from. */
  const navigate = (to: { current?: number; view: ActivityId | null }) => {
    const target = { current: to.current ?? d.current, view: to.view };
    if (target.current !== d.current || target.view !== view) {
      if (suggestedPending.current === key) {
        /* CAP-073: this screen change is the suggested action's own jump; its return frame rides on this entry. */
        suggestedPending.current = null;
        setHists((all) => {
          const stack = all[key] ?? [];
          const top = stack[stack.length - 1];
          return top?.kind === "suggested" ? { ...all, [key]: [...stack.slice(0, -1), { ...here, ret: top.ret }] } : { ...all, [key]: [...stack, here].slice(-50) };
        });
      } else pushLoc(key, here);
      showDestination();
    }
    setMsg(null); setView(target.view);
    if (to.current !== undefined) update((p) => moveTo(p, target.current));
  };
  const go = (i: number) => navigate({ current: i, view: null });
  /** Previous: back to where the operator came from; with no history (e.g. after a reload), the screen before this one. */
  const back = () => {
    const stack = hists[key] ?? [];
    if (stack.length > 0) {
      const loc = stack[stack.length - 1];
      setHists((all) => ({ ...all, [key]: (all[key] ?? []).slice(0, -1) }));
      if (loc.kind === "deal-tools") {
        const target = loc.focus;
        if (target?.isConnected) {
          target.focus({ preventScroll: true });
          if (loc.selection && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
            target.setSelectionRange(...loc.selection);
          }
        }
        loc.scroller.scrollTop = loc.top;
        return;
      }
      if (loc.kind === "suggested") { restoreFrame(loc.ret); return; }
      if (loc.kind === "conv" && loc.ret) {
        /* CAP-073: back to the screen before the suggested action, at the position the operator was at (after render). */
        setMsg(null); setView(loc.view); update((p) => moveTo(p, loc.current));
        setFrameRestore({ deal: key, ret: loc.ret });
        return;
      }
      showDestination();
      if (loc.kind === "jump") return;
      setMsg(null); setView(loc.view); update((p) => moveTo(p, loc.current));
      return;
    }
    if (view !== null) {
      showDestination();
      setMsg(null);
      if (view === "condition") { setView(null); update((p) => moveTo(p, SUMMARY_INDEX)); return; }
      const prev = ACTIVITIES[ACTIVITIES.findIndex((a) => a.id === view) - 1];
      if (prev.id === "talk" || prev.id === "price") { setView(null); update((p) => moveTo(p, prev.id === "price" ? PRICE_INDEX : SUMMARY_INDEX)); } else setView(prev.id);
      return;
    }
    if (d.current > 0) { showDestination(); setMsg(null); update((p) => moveTo(p, p.current - 1)); }
  };
  const canBack = (hists[key] ?? []).length > 0 || view !== null || d.current > 0;
  navApi.current = {
    canBack, back, openActivity: (id) => openActivityRef.current(id),
    pushScroll: (source) => {
      const forKey = dealKeyRef.current;
      if (!forKey) return;
      if (source === "suggested") {
        /* CAP-073 (B15-30): the suggested action remembers the exact position and field, not just "a jump". */
        const section = sectionRef.current;
        const prior = lastFocus.current;
        const focus = prior?.isConnected && section?.contains(prior) ? prior : null;
        const scroller = scrollerOf(section);
        const selection = (focus instanceof HTMLInputElement || focus instanceof HTMLTextAreaElement)
          && focus.selectionStart !== null && focus.selectionEnd !== null
          ? [focus.selectionStart, focus.selectionEnd, focus.selectionDirection ?? "none"] as [number, number, "forward" | "backward" | "none"] : null;
        pushLoc(forKey, { kind: "suggested", ret: { scroller, top: scroller.scrollTop, focus, focusId: focus?.getAttribute("data-testid") ?? null, selection } });
        suggestedPending.current = forKey;
        setTimeout(() => { if (suggestedPending.current === forKey) suggestedPending.current = null; }, 0);
        return;
      }
      if (source !== "deal-tools") {
        pushLoc(forKey, { kind: "jump" });
        return;
      }
      const section = sectionRef.current;
      const scroller = scrollerOf(section);
      const active = document.activeElement;
      const prior = lastFocus.current;
      const focus = active instanceof HTMLElement && section?.contains(active) ? active
        : prior?.isConnected && prior.getClientRects().length > 0 ? prior
        : active instanceof HTMLElement ? active : null;
      const selection = (focus instanceof HTMLInputElement || focus instanceof HTMLTextAreaElement)
        && focus.selectionStart !== null && focus.selectionEnd !== null
        ? [focus.selectionStart, focus.selectionEnd, focus.selectionDirection ?? "none"] as const : null;
      pushLoc(forKey, { kind: "deal-tools", scroller, top: scroller.scrollTop, focus, selection: selection ? [...selection] : null });
    },
  };
  /** Forward from the question at `from` (only if it is still the one on screen for this deal): Summary -> Property
   *  Condition. A notice (e.g. "Property NOT confirmed") is shown on the question it lands on. */
  const advanceFrom = (forKey: string, from: number, notice?: string) => {
    if (dealKeyRef.current !== forKey) return;
    const to = from + 1;
    if (visibleQuestion.current === from && (from === SUMMARY_INDEX || to < QUESTIONS.length)) setDestination({ deal: forKey });
    pushLoc(forKey, { kind: "conv", current: from, view: null });
    setStepMsgs((all) => ({ ...all, [forKey]: notice && to < QUESTIONS.length ? { q: QUESTIONS[to].id, kind: "uncertain", text: notice } : null }));
    if (from === SUMMARY_INDEX) { setViews((all) => ({ ...all, [forKey]: "condition" })); return; }
    setDrafts((all) => { const p = all[forKey] ?? EMPTY_CONVERSATION; return p.current === from ? { ...all, [forKey]: moveTo(p, to) } : all; });
  };
  const mark = (m: "skipped" | "seller_doesnt_know") => {
    const from = d.current;
    update((p) => withMark(p, q.id, m));
    advanceFrom(key, from);
  };

  /* Confirm & Next: the question's one existing save item, decided before and after sending (C-D2). */
  const confirmItemId = CONFIRM_ITEM[q.id] ?? null;
  const hasConfirm = !!save && confirmItemId !== null;
  const confirmResult = hasConfirm && dealResults ? dealResults[confirmItemId!] : undefined;
  const hooks = save ? { onConfirmed: (item: { id: SaveItemId; signature: string }, sent: SentRecord) => save.onConfirmed(key, item, sent) } : {};
  const forward = async () => {
    if (forwarding.current) return;
    const from = d.current;
    if (!hasConfirm || !save) { advanceFrom(key, from); return; }
    const decision = confirmNextDecision(save.step(q.id, shown, callIdFor(key)));
    if (decision.kind === "advance") { advanceFrom(key, from, decision.notice); return; }
    if (decision.kind !== "send") { setMsg({ q: q.id, kind: decision.kind, text: decision.message }); return; }
    if (save.coordinator.busy()) { setMsg({ q: q.id, kind: "refused", text: "Another save is still running. Nothing was sent; try again in a moment." }); return; }
    setMsg(null);
    setConfirming(key);
    forwarding.current = true;
    try {
      await save.coordinator.save(key, save.contactId, singleItemPlan(decision.item), save.client, hooks);
    } finally {
      forwarding.current = false;
      setConfirming(null);
    }
    const outcome = confirmNextOutcome(decision.item, save.coordinator.results(key)[decision.item.id]);
    /* A confirmed Seller price is now the record: the typed copy is dropped so the field shows the Seller price as
       recorded (and any later counter), never a stale typed figure. */
    if (outcome.kind === "advance" && q.id === "price" && dealKeyRef.current === key) {
      setDrafts((all) => ({ ...all, [key]: withoutField(all[key] ?? EMPTY_CONVERSATION, "price", "amount") }));
    }
    if (outcome.kind === "advance") advanceFrom(key, from);
    else if (dealKeyRef.current === key && outcome.kind !== "send") setStepMsgs((all) => ({ ...all, [key]: { q: q.id, kind: outcome.kind as "refused" | "uncertain", text: outcome.message } }));
  };
  const busy = !!save?.coordinator.busy() || confirming === key;
  /* What the card says about this question's save: the coordinator's own result wins over an older message. */
  const msg = msgAll && msgAll.q === q.id ? msgAll : null;
  const resultMsg: StepMsg | null = confirmResult && (confirmResult.status === "uncertain" || confirmResult.status === "checking")
    ? { q: q.id, kind: "uncertain", text: confirmResult.status === "checking" ? "Checking the record…" : `Uncertain: ${confirmResult.message} It will not be sent again until Check again settles it. Your answer is kept.` }
    : confirmResult && confirmResult.status === "confirmed" && msg && msg.kind === "uncertain"
      ? { q: q.id, kind: "ok", text: `Saved: ${confirmResult.message} Confirm & Next continues.` }
      : null;
  const shownMsg = resultMsg ?? msg;
  const forwardLabel = confirming === key ? "Saving…" : hasConfirm ? "Confirm & Next" : "Next";

  const talkTarget = () => {
    if (q.activity === "talk") return d.current;
    const open = statuses.findIndex((s, i) => QUESTIONS[i].activity === "talk" && (s === "unanswered" || s === "skipped"));
    return open >= 0 ? open : SUMMARY_INDEX;
  };
  const openActivity = (id: ActivityId) => {
    if (id === "talk") { go(talkTarget()); return; }
    if (id === "price") { go(PRICE_INDEX); return; }
    navigate({ view: id });
  };
  openActivityRef.current = openActivity;
  const stepMsgBlock = (where: "top" | "bottom") => shownMsg ? (
    <div className={`sc-step-msg sc-step-msg-${shownMsg.kind}`} data-testid={where === "bottom" ? "sc-step-msg" : "sc-step-msg-top"} data-kind={shownMsg.kind}
      role={where === "bottom" ? (shownMsg.kind === "ok" ? "status" : "alert") : undefined}>
      {shownMsg.text}
      {confirmResult && confirmResult.status === "uncertain" && save && confirmItemId ? (
        <div><button type="button" className="sc-save-check" data-testid={where === "bottom" ? "sc-step-check" : "sc-step-check-top"} disabled={busy}
          onClick={() => { void save.coordinator.check(key, confirmItemId, save.client, hooks); }}>Check again</button></div>
      ) : null}
    </div>
  ) : null;
  /* Captain 2026-11-25: the SAME Previous / Next (or Confirm & Next) pair below Optional follow-ups and at the bottom. */
  const movePair = (where: "top" | "bottom") => (
    <div className="sc-move" data-testid={where === "bottom" ? "sc-move" : "sc-move-top"}>
      <button type="button" data-testid={where === "bottom" ? "sc-prev" : "sc-prev-top"} onClick={back} disabled={!canBack || busy}>◀ Previous</button>
      <button type="button" className="sc-forward" data-testid={where === "bottom" ? "sc-next" : "sc-next-top"} data-confirm={hasConfirm ? "true" : undefined}
        onClick={() => { void forward(); }} disabled={busy}>{forwardLabel} ▶</button>
    </div>
  );
  const actIndex = (id: ActivityId) => ACTIVITIES.findIndex((a) => a.id === id);

  return (
    <section ref={sectionRef} className="sc-wrap" data-testid="seller-conversation" data-deal={key} aria-label="Seller conversation"
      onFocusCapture={(e) => { const t = e.target as HTMLElement; if (!t.closest('[data-testid="sc-scheduler"]') && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) lastFocus.current = t; }}>
      {finish && finish.scheduler.open ? (
        <CallbackScheduler finish={finish}
          date={fieldValue(shown, QUESTIONS[SUMMARY_INDEX], QUESTIONS[SUMMARY_INDEX].fields.find((f) => f.id === "followup")!)}
          setDate={(v) => update((p) => withField(p, "summary", "followup", v))}
          notes={d.notes} setNotes={(v) => update((p) => ({ ...p, notes: v }))}
          suggestions={research}
          unticked={researchUi[key]?.unticked ?? {}}
          setUnticked={(u) => setResearchUi((all) => ({ ...all, [key]: { ...(all[key] ?? { unticked: {}, extra: "", permission: null, time: "", basis: null }), unticked: u } }))}
          onClose={(saved) => {
            finish.scheduler.setOpen(false);
            if (saved) setCallbackSaved((m) => ({ ...m, [key]: saved }));
            const r = schedRestore.current; schedRestore.current = null;
            /* After the page re-renders (a confirmation line may appear above), put the question back where it was on
               screen -- by the focused field's position when there is one -- and give it focus back. */
            requestAnimationFrame(() => requestAnimationFrame(() => {
              if (!r) return;
              if (r.focus && r.focus.isConnected && r.focusTop !== null) r.scroller.scrollTop += r.focus.getBoundingClientRect().top - r.focusTop;
              else r.scroller.scrollTop = r.top;
              if (r.focus && r.focus.isConnected) r.focus.focus({ preventScroll: true });
            }));
          }} />
      ) : null}
      {callbackSaved[key] ? (
        <div className="sc-callback-saved" role="status" data-testid="sc-callback-saved">
          Callback saved: <strong>{callbackSaved[key].text}</strong> · {callbackSaved[key].reason}
        </div>
      ) : null}
      <LeaveGuard active={leaveGuarded} message={persistent ? LEAVE_MESSAGE_KEPT : LEAVE_MESSAGE} />
      {activity ? (
        <ul className="sc-activities" aria-label="Seller workspace activities" data-testid="sc-activities">
          {ACTIVITIES.map((a) => (
            <li key={a.id}>
              <button type="button" className="sc-activity" data-testid={`sc-activity-${a.id}`} aria-pressed={shownActivity === a.id}
                aria-current={activity.current === a.id ? "step" : undefined} onClick={() => openActivity(a.id)}>
                {a.label}
                {activity.current === a.id ? <span className="sc-activity-next" data-testid="sc-activity-current">Next up</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="sc-grid">
        <nav className="sc-nav" aria-label="Conversation questions" data-testid="sc-nav">
          <div className="sc-heading">Conversation</div>
          <ol>
            {QUESTIONS.map((item, i) => (
              <li key={item.id}>
                {i === 0 || item.activity !== QUESTIONS[i - 1].activity
                  ? <span className="sc-nav-group">{item.activity === "price" ? "Price Expectations" : "Talk to Seller"}</span> : null}
                <button type="button" data-testid={`sc-nav-${item.id}`} aria-current={view === null && i === d.current ? "step" : undefined}
                  className={view === null && i === d.current ? "sc-nav-item sc-nav-current" : "sc-nav-item"} onClick={() => go(i)}>
                  <span className="sc-nav-title">{item.title}</span>
                  {recommended === item.id ? <span className="sc-star" data-testid={`sc-recommended-${item.id}`} title="Suggested next by Offer Readiness" aria-label="Suggested next">★</span> : null}
                  <span className={STATUS_CLASS[statuses[i]]} data-testid={`sc-status-${item.id}`}>{STATUS_LABEL[statuses[i]]}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <div className="sc-main" data-testid="sc-main">
        {view !== null && view !== "talk" && view !== "price" ? (
          INLINE[view] && panels[INLINE[view]!] ? (
            /* Part 2: one click (Summary -> Next, or the activity bar) lands on this deal's tool, inline. */
            <div className="sc-card" data-testid="sc-activity-card" data-activity={view} data-inline="true">
              <div className="sc-qhead"><h3 ref={headingRef} className="sc-qtitle" tabIndex={-1}>{ACTIVITIES[actIndex(view)].label}</h3></div>
              {activity && activity.current === view && activity.nextText ? <p className="sc-already" data-testid="sc-activity-next-text">{activity.nextText}</p> : null}
            </div>
          ) : (
          /* Plan v3 Part 1: a section that is not a seller question yet -- its existing tool, opened from here. Layout only. */
          <div className="sc-card" data-testid="sc-activity-card" data-activity={view}>
            <div className="sc-qhead"><h3 ref={headingRef} className="sc-qtitle" tabIndex={-1}>{ACTIVITIES[actIndex(view)].label}</h3></div>
            <p className="sc-then" data-testid="sc-activity-help">{ACTIVITY_HELP[view].text}</p>
            {activity && activity.current === view && activity.nextText ? <p className="sc-already" data-testid="sc-activity-next-text">{activity.nextText}</p> : null}
            {activity ? (
              <button type="button" className="sc-link" data-testid="sc-activity-open" onClick={() => { pushLoc(key, { kind: "jump" }); activity.open(view); }}>{ACTIVITY_HELP[view].open}</button>
            ) : null}
            <div className="sc-move" data-testid="sc-move">
              <button type="button" data-testid="sc-prev" onClick={back} disabled={!canBack}>◀ Previous</button>
              <button type="button" className="sc-forward" data-testid="sc-next" disabled={actIndex(view) === ACTIVITIES.length - 1}
                onClick={() => { const n = ACTIVITIES[actIndex(view) + 1]; if (n) openActivity(n.id); }}>Next ▶</button>
            </div>
          </div>
          )
        ) : (
        <div className="sc-card" data-testid="sc-card" data-question={q.id} data-brief-open={briefOpen ? "true" : undefined}>
          {brief && briefShown ? <ResumeCard key={key} brief={brief} short={shortBrief(brief, finish?.saved ?? null)} who={finish?.who ?? { seller: "", property: "" }}
            lastDiscussed={lastDiscussed} open={briefOpen} opening={d.opening} followUpLine={followUpLine}
            onFollowUpOpening={() => update((p) => ({ ...p, opening: "follow_up" }))}
            onShow={() => setBriefFolded((m) => ({ ...m, [key]: false }))}
            onContinue={(id) => {
              setBriefFolded((m) => ({ ...m, [key]: true }));
              go(QUESTIONS.findIndex((x) => x.id === id));
              showDestination();
            }} /> : null}
          {q.id === "opening" ? (
            <div className="sc-openings" role="group" aria-label="Conversation type" data-testid="sc-openings">
              {OPENINGS.map((o) => (
                <button key={o.id} type="button" data-testid={`sc-opening-${o.id}`} aria-pressed={d.opening === o.id}
                  className={d.opening === o.id ? "sc-opening sc-opening-on" : "sc-opening"}
                  onClick={() => update((p) => ({ ...p, opening: o.id }))}>{o.label}</button>
              ))}
            </div>
          ) : null}
          <div className="sc-qhead">
            <h3 ref={headingRef} id="sc-question-title" className="sc-qtitle" tabIndex={-1}>{d.current === 0 ? q.title : `${d.current}. ${q.title}`}</h3>
            <span className={STATUS_CLASS[statuses[d.current]]} data-testid="sc-card-status">{STATUS_LABEL[statuses[d.current]]}</span>
          </div>
          <p className="sc-say" data-testid="sc-say">“{spoken}”</p>
          {(q.alternates ?? []).map((alt, i) => (
            <p key={i} className="sc-then" data-testid="sc-alternate">Or: “{alt}”</p>
          ))}
          {q.then ? <p className="sc-then" data-testid="sc-then">After listening: “{q.then}”</p> : null}
          <div className="sc-source" data-testid="sc-source">Suggested — say it your way · {SOURCE_LABEL[lineSource]}</div>
          {q.id !== "opening" && stepHasText(d, q) ? (
            <div className="sc-already" data-testid="sc-already">The seller already gave some of this. Confirm what you heard, then move on.</div>
          ) : null}
          {q.followUps.length > 0 ? (
            <details className="sc-follow" data-testid="sc-followups">
              <summary>Optional follow-ups ({q.followUps.length})</summary>
              <ul>{q.followUps.map((f, i) => <li key={i}>{f}</li>)}</ul>
            </details>
          ) : null}

          <div className="sc-record" data-testid="sc-on-record">
            <div className="sc-label">On record</div>
            {records.length === 0 ? (
              <div className="sc-muted" data-testid="sc-on-record-none">Nothing on record for this question.</div>
            ) : (
              <ul>{records.map((r, i) => (
                <li key={i} data-testid="sc-on-record-item"><strong>{r.label}:</strong> {r.value} <span className="sc-muted">— {r.source}</span></li>
              ))}</ul>
            )}
            {staleRead ? <div className="sc-warn" data-testid="sc-stale">The latest refresh failed; this is what was last read.</div> : null}
          </div>

          {q.id === "price" ? priceSales : null}

          {q.id === "condition" && repairsHref ? (
            /* Bones P2-1: the existing repair estimator, unchanged, in a new tab -- this page and its drafts stay open. */
            <a className="sc-link" data-testid="sc-repairs-link" href={repairsHref} target="_blank" rel="noopener noreferrer"
              onMouseDown={(event) => {
                const field = document.activeElement;
                if (event.button === 0 && field instanceof HTMLTextAreaElement && event.currentTarget.closest(".sc-card")?.contains(field)) {
                  event.preventDefault();
                }
              }}>
              Estimate repairs in Underwriting (opens in a new tab)
            </a>
          ) : null}

          {q.id === "summary" ? (
            /* Summary read-back (kept by the Captain's D4 ruling): every question in the order asked, each answer under
               its label; blank stays blank; "Seller doesn't know" printed; local drafts flagged as never saved. */
            <div className="sc-summary-note" data-testid="sc-summary-note">
              <div className="sc-label">Read back to the seller (NOT SAVED; edit in the questions or Call notes)</div>
              <ol>
                {readBack.map((row) => (
                  <li key={row.id} data-testid={`sc-summary-note-${row.id}`}>
                    <strong>{row.heading}</strong>
                    {row.dontKnow ? <div className="sc-note-dk" data-testid={`sc-summary-dk-${row.id}`}>Seller doesn't know</div> : null}
                    {row.answers.map((x) => (
                      <div key={x.fieldId} className="sc-summary-answer" data-testid="sc-summary-answer" data-field={`${row.id}.${x.fieldId}`}>
                        <span className="sc-muted">{x.label}:</span> {x.value}
                        {x.local && x.value.trim() !== "" ? <span className="sc-local" data-testid="sc-summary-local">Local draft only</span> : null}
                      </div>
                    ))}
                  </li>
                ))}
                <li data-testid="sc-summary-note-general">
                  <strong>General notes</strong>
                  <div className="sc-summary-answer" data-testid="sc-summary-answer">{d.notes}</div>
                </li>
              </ol>
            </div>
          ) : null}

          <div className="sc-fields">
            {rowsOf(q.fields).map((group) => {
              const cells = group.map((f) => {
                const value = fieldValue(shown, q, f);
                const cell = (
                  <DraftField key={`${key}:${q.id}:${f.id}`} qid={q.id} field={f} value={value} shortTag={group.length > 1}
                    bound={hasConfirm && q.id === "price" && f.id === "amount"}
                    savedAs={q.id === "price" && f.id === "amount" ? (known["price.amount"] ?? "") : undefined}
                    onChange={(v) => update((p) => withAnswer(p, q, f, v))} />
                );
                return cell;
              });
              return group.length > 1 ? <div key={group[0].id} className="sc-row" data-testid={`sc-row-${group[0].row}`}>{cells}</div> : cells[0];
            })}
            <div className="sc-muted" data-testid="sc-draft-note">{hasConfirm
              ? `Confirm & Next saves ${CONFIRM_WHAT[q.id]} and moves on only once that save is confirmed. Everything else here stays a draft, kept ${keptWhere}.`
              : save?.enabled
                ? `Draft: kept ${keptWhere}, and saved only when you press Save at Summary & next step.`
                : `Draft only: kept ${keptWhere}. Nothing here is saved to GHL.`}</div>
          </div>
          {d.answers[q.id]?.mark ? (
            <div className="sc-marked" data-testid="sc-mark">
              Marked: {STATUS_LABEL[d.answers[q.id]!.mark!]}{" "}
              <button type="button" className="sc-link" data-testid="sc-clear-mark" onClick={() => update((p) => withMark(p, q.id, null))}>Clear</button>
            </div>
          ) : null}

          {q.id === "summary" && save && savePlan && finish ? (
            <ResearchCallback key={key} dealKey={key} save={save} suggestions={research} finish={finish}
              ui={researchUi[key] ?? null} setUi={(u) => setResearchUi((all) => ({ ...all, [key]: u }))}
              currentNext={fieldValue(shown, q, q.fields.find((f) => f.id === "next")!)}
              date={fieldValue(shown, q, q.fields.find((f) => f.id === "followup")!)}
              setDate={(v) => update((p) => withField(p, "summary", "followup", v))}
              compose={(text) => {
                const next = withField(d, "summary", "next", text);
                update(() => next);
                return next;
              }}
              planFor={(draft) => save.plan(draft, callIdFor(key))}
              clearDraft={() => update(() => EMPTY_CONVERSATION)}
              onSaving={(draft) => setSavedContent((m) => ({ ...m, [key]: contentOf(draft) }))} />
          ) : null}

          {q.id === "summary" && save && savePlan ? (
            <SavePanel dealKey={key} save={save} plan={savePlan} results={save.coordinator.results(key)}
              onSaving={() => setSavedContent((m) => ({ ...m, [key]: contentOf(d) }))}
              notEnabledShown={notEnabledShown === key} onNotEnabled={() => setNotEnabledShown(key)} />
          ) : null}

          {stepMsgBlock("bottom")}

          {/* Previous and Next (or Confirm & Next) together (Plan v3 Part 1). */}
          {movePair("bottom")}
          <div className="sc-controls" data-testid="sc-controls">
            <button type="button" data-testid="sc-skip" onClick={() => mark("skipped")} disabled={busy}>Skip</button>
            <button type="button" data-testid="sc-dont-know" onClick={() => mark("seller_doesnt_know")} disabled={busy}>Seller doesn't know</button>
          </div>
          <button type="button" className="sc-link" data-testid="sc-return-open" disabled={nextOpen === null}
            onClick={() => { if (nextOpen !== null) go(nextOpen); }}>
            {nextOpen === null ? "No unanswered or skipped questions left" : `Return to unanswered: ${QUESTIONS[nextOpen].title}`}
          </button>

          {/* Offer Readiness, compact (Captain 2026-11-03: no duplicate prominence). The existing engine's output only. */}
          <div className="sc-readiness" data-testid="sc-readiness">
            {readiness ? (
              <>
                <span className="sc-ready-status" data-testid="sc-readiness-status">{READINESS_TEXT[readiness.effectiveStatus]}</span>
                <ul>
                  {CATEGORY_PRIORITY.map((c) => (
                    <li key={c} data-testid={`sc-readiness-${c}`} data-level={readiness.categories[c]}>
                      <span>{CATEGORY_LABEL[c]}</span>{" "}
                      <span className={`sc-level sc-level-${readiness.categories[c].toLowerCase()}`}>{readiness.categories[c]}</span>
                    </li>
                  ))}
                </ul>
                <div className="sc-muted">Supported means the evidence is sufficient, not that an offer is approved. Brad makes any offer in Deal tools below.</div>
              </>
            ) : <div className="sc-muted" data-testid="sc-readiness-unavailable">Readiness is not available until this deal's figures load.</div>}
          </div>
        </div>
        )}
        {(["condition", "comps", "offer", "contract"] as const).map((id) => panels[id] && (opened[`${key}|${id}`] || view === id) ? (
          <div key={id} className="sc-inline" data-testid={`sc-inline-${id}`} hidden={view !== id}>{panels[id]}</div>
        ) : null)}
        {view !== null && INLINE[view] && panels[INLINE[view]!] ? (
          <div className="sc-move" data-testid="sc-move">
            <button type="button" data-testid="sc-prev" onClick={back} disabled={!canBack}>◀ Previous</button>
            <button type="button" className="sc-forward" data-testid="sc-next" disabled={actIndex(view) === ACTIVITIES.length - 1}
              onClick={() => { const n = ACTIVITIES[actIndex(view) + 1]; if (n) openActivity(n.id); }}>
              {view === "comps" ? "Continue to Offer Strategy ▶" : "Next ▶"}
            </button>
          </div>
        ) : null}
        </div>

        {/* Call notes: every question in order, its answers underneath, edited in the SAME draft as the card. Anything
            the seller volunteers early is captured here and is already filled when its question comes up. Beside the
            work when there is room; otherwise a drawer opened by the Notes button (Captain 2026-11-30). */}
        {notesBeside ? notesAside(false) : null}
        <div className="sc-below" data-testid="sc-below" ref={belowSlotRef} />
      </div>
      {!notesBeside && callNotesOpen && typeof document !== "undefined" ? createPortal(notesAside(true), document.body) : null}
    </section>
  );

  function notesAside(drawer: boolean) {
    return (
        <aside id="seller-call-draft-notes" className={drawer ? "sc-notes sc-notes-drawer" : "sc-side sc-notes"} aria-label="Call notes" data-testid="sc-notes-panel" data-placement={drawer ? "drawer" : "beside"}>
          {drawer ? (
            <div className="sc-drawer-head">
              <span className="sc-heading" style={{ margin: 0 }}>Call notes</span>
              <span style={{ display: "flex", gap: "6px" }}>
                {onShowNotesHistory ? <button type="button" data-testid="sc-notes-history" onClick={onShowNotesHistory}>Notes history</button> : null}
                <button type="button" data-testid="sc-notes-close" onClick={() => onCloseCallNotes?.()}>Close</button>
              </span>
            </div>
          ) : <div className="sc-heading">Call notes</div>}
          <div className="sc-muted" data-testid="sc-notes-volunteered">Capture anything the seller volunteers here; it fills that question.</div>
          <div className="sc-muted sc-notes-unsaved" data-testid="sc-notes-unsaved">NOT SAVED — kept {keptWhere}.</div>
          <ol className="sc-note-list">
            {QUESTIONS.map((step, i) => (
              <li key={step.id} data-testid={`sc-note-${step.id}`}>
                <button type="button" className="sc-note-heading" data-testid={`sc-note-heading-${step.id}`}
                  aria-current={view === null && i === d.current ? "step" : undefined} onClick={() => go(i)}>
                  {i === 0 ? step.title : `${i}. ${step.title}`}
                </button>
                {d.answers[step.id]?.mark === "seller_doesnt_know" ? <div className="sc-note-dk" data-testid={`sc-note-dk-${step.id}`}>Seller doesn't know</div> : null}
                {step.fields.map((f) => (
                  <DraftField key={`${key}:note:${step.id}:${f.id}`} prefix="scn" compact qid={step.id} field={f} value={fieldValue(shown, step, f)}
                    savedAs={step.id === "price" && f.id === "amount" ? (known["price.amount"] ?? "") : undefined}
                    onChange={(v) => update((p) => withAnswer(p, step, f, v))} />
                ))}
              </li>
            ))}
            <li data-testid="sc-note-general">
              <label className="sc-note-heading" htmlFor="sc-call-notes">General notes</label>
              <textarea id="sc-call-notes" className="sc-input" data-testid="sc-call-notes" rows={3} value={d.notes}
                onChange={(e) => { const v = e.target.value; update((p) => ({ ...p, notes: v })); }} />
            </li>
          </ol>
        </aside>
    );
  }
}

/** Consecutive fields sharing a `row` id, grouped (City / State / ZIP on one line). */
function rowsOf(fields: readonly AnswerField[]): AnswerField[][] {
  const out: AnswerField[][] = [];
  for (const f of fields) {
    const last = out[out.length - 1];
    if (f.row && last && last[0].row === f.row) last.push(f); else out.push([f]);
  }
  return out;
}

/** Two typed money figures are the same amount ("$425,000" and "425000"). */
function sameMoney(a: string, b: string): boolean {
  const n = (x: string) => { const t = x.replace(/[$,\s]/g, ""); return t === "" ? NaN : Number(t); };
  const x = n(a), y = n(b);
  return Number.isFinite(x) && Number.isFinite(y) && Math.round(x * 100) === Math.round(y * 100);
}

/**
 * One draft control. `prefix` keeps the card ("sc") and the Call notes panel ("scn") ids distinct while both
 * edit the same draft value. A GHL-backed field names its GHL record and says NOT SAVED (Captain 2026-11-03) --
 * or, when Confirm & Next saves it (`bound`), says so. A `local` field says it is a local draft only.
 */
function DraftField({ qid, field, value, onChange, prefix = "sc", compact = false, bound = false, shortTag = false, savedAs }: { qid: QuestionId; field: AnswerField; value: string; onChange: (v: string) => void; prefix?: string; compact?: boolean; savedAs?: string; bound?: boolean; shortTag?: boolean }) {
  /* Ids name the answer BUCKET (occupancy and timing keep their own while asked inside "goal"), so they stay stable. */
  const bucket = field.store ?? qid;
  const id = `${prefix}-${bucket}-${field.id}`;
  const common = { id, value, "data-testid": `${prefix === "sc" ? "sc-field" : "sc-note-field"}-${bucket}-${field.id}`, className: field.ghl ? "sc-input sc-input-ghl" : "sc-input" };
  return (
    <div className={compact ? "sc-field sc-field-compact" : "sc-field"} data-ghl={field.ghl ? "true" : undefined} data-local={field.local ? "true" : undefined}>
      <label htmlFor={id} id={`${id}-label`}>
        {field.label}
        {field.ghl ? (
          <span className="sc-ghl" data-testid={`${prefix}-ghl-${bucket}-${field.id}`}>
            <span className="sc-ghl-name" title={`GHL · ${field.ghl}`}>{compact || shortTag ? "GHL" : `GHL · ${field.ghl}`}</span>{" "}
            {/* Captain walkthrough 2026-11-30: the Seller price badge says what is TRUE of the value shown -- SAVED when it is
                the confirmed Seller price, NOT SAVED otherwise -- the same on the card and in Call notes. */}
            {savedAs !== undefined ? (
              savedAs !== "" && sameMoney(value, savedAs)
                ? <span className="sc-ghl-bound" data-state="saved">SAVED</span>
                : <span className="sc-ghl-unsaved" data-state="not-saved">{bound && !compact ? "NOT SAVED · CONFIRM & NEXT SAVES IT" : "NOT SAVED"}</span>
            ) : bound ? <span className="sc-ghl-bound">SAVED BY CONFIRM &amp; NEXT</span> : <span className="sc-ghl-unsaved">NOT SAVED</span>}
          </span>
        ) : null}
        {field.local ? <span className="sc-local" data-testid={`${prefix}-local-${bucket}-${field.id}`} title="No IAOS field: kept as a draft in this browser only, never saved">{compact || shortTag ? "Local" : "Local draft only"}</span> : null}
      </label>
      {field.ask ? <div className="sc-ask" data-testid={`${prefix}-ask-${field.store ?? qid}-${field.id}`}>“{field.ask}”</div> : null}
      {field.kind === "textarea" ? (
        <textarea {...common} placeholder={field.placeholder} rows={compact ? 1 : 2} onChange={(e) => onChange(e.target.value)} />
      ) : field.kind === "choice" ? (
        /* Captain 2026-11-25: a displayed default (Owner) is shown while unanswered by a hidden placeholder, so it appears
           ONCE in the list, records nothing (Next included), and choosing Owner itself records Owner. Any other choice
           starts blank (no "Not answered" entry). */
        <select {...common} data-unconfirmed={field.unconfirmedDefault && value === "" ? "true" : undefined} onChange={(e) => onChange(e.target.value)}>
          <option value="" disabled hidden>{field.unconfirmedDefault ?? ""}</option>
          {(field.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
          {value !== "" && !(field.options ?? []).includes(value) ? <option value={value}>{value}</option> : null}
        </select>
      ) : field.kind === "timing" ? (
        <TimingControl id={id} testid={common["data-testid"]} value={value} onChange={onChange} compact={compact} />
      ) : field.kind === "yesno" ? (
        <div className={compact ? "sc-radios sc-radios-compact" : "sc-radios"} role="radiogroup" aria-labelledby={`${id}-label`} data-testid={common["data-testid"]} data-value={value}>
          {/* Neither selected until the operator answers. */}
          {YES_NO.map((c) => (
            <label key={c} className="sc-radio">
              <input type="radio" name={`${id}-choice`} value={c} checked={value === c} data-testid={`${common["data-testid"]}-${c.toLowerCase()}`}
                onChange={() => onChange(c)} /> {c}
            </label>
          ))}
        </div>
      ) : field.kind === "combo" ? (
        /* An editable dropdown: pick a listed value or type any (3, 2.5). */
        <>
          <input {...common} type="text" inputMode="decimal" list={`${id}-options`} autoComplete="off" onChange={(e) => onChange(e.target.value)} />
          <datalist id={`${id}-options`}>{(field.options ?? []).map((o) => <option key={o} value={o} />)}</datalist>
        </>
      ) : (
        <input {...common} type={field.kind === "date" ? "date" : "text"} inputMode={field.kind === "money" ? "decimal" : undefined}
          onChange={(e) => onChange(e.target.value)} />
      )}
      {field.hint ? <div className="sc-muted">{field.hint}</div> : null}
    </div>
  );
}

/**
 * Preferred timing (Captain 2026-11-26): ASAP or Flexible. ASAP is shown selected for a new answer but records nothing
 * until clicked (clicking it records it even though it already shows) or its optional preferred closing date is given;
 * Flexible offers three windows. An earlier free-text answer is kept and shown until a choice is made.
 */
function TimingControl({ id, testid, value, onChange, compact }: { id: string; testid: string; value: string; onChange: (v: string) => void; compact: boolean }) {
  const t = parseTiming(value);
  const asapShown = t.kind === "none" || t.kind === "asap";
  const date = t.kind === "asap" ? t.date : "";
  return (
    <div className="sc-timing" data-testid={testid} data-value={value} data-unconfirmed={t.kind === "none" ? "true" : undefined} role="radiogroup" aria-labelledby={`${id}-label`}>
      {t.kind === "earlier" ? <div className="sc-muted" data-testid={`${testid}-earlier`}>Earlier answer, kept: “{t.text}”</div> : null}
      <label className="sc-radio">
        <input type="radio" name={`${id}-choice`} value="ASAP" checked={asapShown} data-testid={`${testid}-asap`}
          onChange={() => onChange(formatTiming({ kind: "asap", date }))} onClick={() => { if (t.kind === "none") onChange("ASAP"); }} /> ASAP
      </label>
      {asapShown ? (
        <div className={compact ? "sc-sub sc-sub-compact" : "sc-sub"}>
          <label className="sc-muted" htmlFor={`${id}-date`}>Preferred closing date (optional)</label>
          <input id={`${id}-date`} type="date" className="sc-input" data-testid={`${testid}-date`} value={date}
            onChange={(e) => onChange(formatTiming({ kind: "asap", date: e.target.value }))} />
        </div>
      ) : null}
      <label className="sc-radio">
        <input type="radio" name={`${id}-choice`} value="Flexible" checked={t.kind === "flexible"} data-testid={`${testid}-flexible`}
          onChange={() => onChange(formatTiming({ kind: "flexible", window: "" }))} /> Flexible
      </label>
      {t.kind === "flexible" ? (
        <div className={compact ? "sc-sub sc-sub-compact sc-radios" : "sc-sub sc-radios"} role="radiogroup" aria-label="How flexible">
          {FLEXIBLE_WINDOWS.map((w) => (
            <label key={w} className="sc-radio">
              <input type="radio" name={`${id}-window`} value={w} checked={t.window === w} data-testid={`${testid}-${w.replace(/\s+/g, "-").toLowerCase()}`}
                onChange={() => onChange(formatTiming({ kind: "flexible", window: w }))} /> {w}
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * B15-30 / INV-140 -- what the operator sees on reopening this deal, from records already read for it: what the seller
 * said (the latest saved call notes), what is on record, what is still open, the callback, and the next question.
 */
function ResumeCard({ brief, short, who, lastDiscussed, open, opening, followUpLine, onFollowUpOpening, onContinue, onShow }: {
  brief: ResumeBrief; short: ShortBrief; who: { seller: string; property: string }; lastDiscussed: string; open: boolean; opening: string; followUpLine: string;
  onFollowUpOpening: () => void; onContinue: (id: QuestionId) => void; onShow: () => void;
}) {
  const day = brief.savedAt ? new Date(brief.savedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null;
  const heading = [who.seller, who.property].filter((x) => x !== "").join(" · ") || "Picking up this deal";
  if (!open) {
    return (
      <div className="sc-resume sc-resume-folded" data-testid="sc-resume" data-open="false">
        <button type="button" className="sc-link" data-testid="sc-resume-show" aria-expanded={false} onClick={onShow}>Show callback brief</button>
      </div>
    );
  }
  return (
    <section className="sc-resume" data-testid="sc-resume" data-open="true" aria-label="Callback brief">
      <div className="sc-resume-head">
        <strong data-testid="sc-resume-heading">{heading}</strong>
        <span data-testid="sc-resume-callback">
          {brief.callback === null ? "No callback on record for this deal."
            : brief.callback.kind === "agreed" ? <>Callback agreed: <strong>{brief.callback.text}</strong>{brief.callback.reason ? <> · <span data-testid="sc-resume-callback-reason">{brief.callback.reason}</span></> : null}</>
            : brief.callback.kind === "cleared" ? "The contact's callback was cleared. No callback is active for this deal."
            : brief.callback.kind === "cancelled" ? `The callback for ${brief.callback.text} was cancelled. No callback is active for this property.`
            : "The seller declined a callback. Nothing is scheduled."}
        </span>
      </div>
      <dl className="sc-resume-facts">
        <dt>Selling because</dt><dd data-testid="sc-resume-reason">{short.reason ?? <span className="sc-muted">Not recorded yet</span>}</dd>
        {/* A price on record is already in the deal bar above; only an unconfirmed one is shown here. */}
        {short.price && !short.price.onRecord ? <><dt>Seller price</dt>
          <dd data-testid="sc-resume-price">{short.price.text}<span className="sc-muted"> (from the call notes, not confirmed)</span></dd></> : null}
        {short.open.length ? <><dt>Also open</dt><dd data-testid="sc-resume-topics">{short.open.map((t, i) => <span key={t}>{i ? " · " : ""}<span className="sc-resume-topic">{t}</span></span>)}</dd></> : null}
        <dt>Open with</dt>
        <dd>{opening === "follow_up" ? <span data-testid="sc-resume-say">“{followUpLine}”</span>
          : <button type="button" className="sc-link" data-testid="sc-resume-opening" onClick={onFollowUpOpening}>Use the Follow-up opening</button>}</dd>
      </dl>
      <div className="sc-resume-action">
        <button type="button" className="sc-save-button sc-resume-continue" data-testid="sc-resume-go" aria-describedby="sc-resume-why" onClick={() => onContinue(short.destination.question)}>
          Continue conversation: {short.destination.title}
        </button>
        <span id="sc-resume-why" data-testid="sc-resume-why">{short.destination.why}</span>
      </div>
      <details className="sc-resume-full" data-testid="sc-resume-full">
        <summary>Previous conversation{day ? ` · saved ${day}` : ""}</summary>
        <div className="sc-label">What the seller said</div>
        {brief.said.length === 0 ? <div className="sc-muted" data-testid="sc-resume-said-empty">No call notes saved for this deal yet.</div> : (
          <ul data-testid="sc-resume-said">{brief.said.map((r) => (
            <li key={r.question + r.text} data-testid={`sc-resume-said-${r.question}`} data-dont-know={r.dontKnow ? "true" : "false"}><strong>{r.title}:</strong> {r.text}</li>
          ))}</ul>
        )}
        <div className="sc-label">Confirmed on record</div>
        {brief.confirmed.length === 0 ? <div className="sc-muted" data-testid="sc-resume-confirmed-empty">Nothing confirmed on record yet.</div> : (
          <ul data-testid="sc-resume-confirmed">{brief.confirmed.map((c, i) => (
            <li key={i}><strong>{c.label}:</strong> {c.value} <span className="sc-muted">({c.source})</span></li>
          ))}</ul>
        )}
        <div className="sc-label">Still open now</div>
        {brief.stillOpen.length === 0 ? <div className="sc-muted" data-testid="sc-resume-open-empty">Nothing open.</div> : (
          <ul data-testid="sc-resume-open">{brief.stillOpen.map((r) => <li key={r}>{r}</li>)}</ul>
        )}
        {brief.researchNoted.some((r) => !brief.stillOpen.includes(r)) ? (
          <div className="sc-muted" data-testid="sc-resume-noted">Also noted on the call: {brief.researchNoted.filter((r) => !brief.stillOpen.includes(r)).join(" · ")}</div>
        ) : null}
        {lastDiscussed ? <div className="sc-muted" data-testid="sc-resume-last">{lastDiscussed}</div> : null}
      </details>
    </section>
  );
}

/**
 * B15-30 / INV-140 -- Research & Callback, the ONE primary action on Summary. It writes the research list and the
 * seller's callback answer into this call's Summary answer, sends the EXISTING Save at Summary, and only when the call
 * notes are confirmed saved (and the seller agreed) records the EXISTING Follow-Up outcome at the agreed time. A
 * refused or uncertain save schedules nothing and keeps every answer; a decline schedules nothing at all. No offer,
 * agreement, stage change or outreach.
 */
/** `basis`: the saved callback instant the operator's own choice was made against; a newer saved callback wins. */
type ResearchUi = { unticked: Record<string, boolean>; extra: string; permission: "yes" | "no" | null; time: string; basis: string | null };
/** What a confirmed Finish recorded, for the Dashboard (Captain walkthrough 2026-12-02). */
export type FinishedCall = { kind: "scheduled" | "already"; at: string } | { kind: "declined" };

/** One readable Central time field: every hour, minutes 00/15/30/45 (a select, so typing "8:15" jumps to it). */
function TimeField({ value, onChange, testid }: { value: string; onChange: (v: string) => void; testid: string }) {
  return (
    <select data-testid={testid} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Callback time (Central)">
      <option value="">Choose a time…</option>
      {CALLBACK_TIMES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
    </select>
  );
}

function ResearchCallback({ dealKey, save, suggestions, finish, currentNext, date, setDate, compose, planFor, onSaving, clearDraft, ui: kept, setUi }: {
  dealKey: string; save: ConversationSave; suggestions: string[]; finish: FinishResume; currentNext: string;
  /** Captain 2026-12-02: ONE shared date -- this call's Summary "Follow-up date" answer. */
  date: string; setDate: (v: string) => void;
  ui: ResearchUi | null; setUi: (u: ResearchUi) => void;
  compose: (text: string) => ConversationDraft;
  planFor: (draft: ConversationDraft) => SavePlan;
  onSaving: (draft: ConversationDraft) => void;
  /** Everything in this draft is already on record: the kept browser draft is cleared (nothing is lost). */
  clearDraft: () => void;
}) {
  const existing = finish.existing;
  /* Save & Finish shows the property's EXISTING callback (latest Follow-Up), preloaded as agreed at its time. */
  const base: ResearchUi = kept ?? { unticked: {}, extra: "", permission: (() => {
    const c = parseSummaryBlock(currentNext).callback; return c ? (c.kind === "agreed" ? "yes" : "no") : null;
  })(), time: "", basis: null };
  /* A callback saved since the operator's own choice (e.g. from the scheduler) is what Finish shows: agreed, at its time. */
  const fresh = !!existing && base.basis !== existing.at;
  const ui: ResearchUi = fresh ? { ...base, permission: "yes", time: callbackTimeCT(existing!.at), basis: existing!.at } : base;
  const { unticked, extra, permission, time } = ui;
  const setUnticked = (f: (u: Record<string, boolean>) => Record<string, boolean>) => setUi({ ...ui, unticked: f(unticked) });
  const setExtra = (v: string) => setUi({ ...ui, extra: v });
  const setPermission = (v: "yes" | "no") => setUi({ ...ui, permission: v });
  const setTime = (v: string) => setUi({ ...ui, time: v });
  const effDate = date || (existing ? callbackDateCT(existing.at) : "");
  const [msg, setMsg] = useState<{ tone: "info" | "warn" | "ok"; text: string } | null>(null);
  const [phase, setPhase] = useState<"idle" | "saving" | "scheduling">("idle");
  const [awaiting, setAwaiting] = useState<string | null>(null);
  const clearAfter = useRef(false);
  /* Leaves for the Dashboard on a timer, so the page first re-renders (its leave guard then sees the confirmed save, or the
     cleared draft) and so the return still happens if this Summary card closes meanwhile. */
  const leave = (result: FinishedCall) => {
    if (clearAfter.current) { clearAfter.current = false; clearDraft(); }
    setTimeout(() => finish.onFinished(result), 50);
  };
  const busy = phase !== "idle" || save.coordinator.busy() || finish.callbackStatus?.kind === "recording";
  const whenIso = effDate && time ? centralLocalToIso(`${effDate}T${time}`) : null;
  const primary = permission === "no" ? "Save & Finish Call (no callback)" : "Save & Finish Call";
  const cb = finish.callbackStatus;
  useEffect(() => {
    if (awaiting && cb && cb.kind === "done") { setAwaiting(null); leave({ kind: "scheduled", at: awaiting }); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awaiting, cb?.kind]);
  const run = async () => {
    setMsg(null);
    if (permission === null) { setMsg({ tone: "warn", text: "Choose whether the seller agreed to a callback. Nothing was sent." }); return; }
    if (permission === "yes" && !whenIso) { setMsg({ tone: "warn", text: "Choose the agreed date and time (Central). Nothing was sent." }); return; }
    const items = [...suggestions.filter((s) => !unticked[s]), ...extra.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "")];
    const text = composeSummaryBlock(currentNext, items, permission === "yes" ? { kind: "agreed", at: whenIso! } : { kind: "declined" });
    const draft = compose(text);
    if (!save.enabled) { setMsg({ tone: "warn", text: "Saving is not enabled here. The research list and callback answer are in your Summary draft; nothing was sent and nothing was scheduled." }); return; }
    const prior = save.coordinator.results(dealKey).note;
    const unresolved = prior && (prior.status === "uncertain" || prior.status === "checking" || prior.status === "saving");
    /* Captain 2026-12-02: a repeated Finish sends nothing extra (the draft adds nothing to the saved call notes). */
    const alreadySaved = !unresolved && finish.saved !== null && addsNothingToSavedCall(draft, finish.saved);
    if (!alreadySaved) {
      setPhase("saving");
      onSaving(draft);
      await save.coordinator.save(dealKey, save.contactId, planFor(draft), save.client, { onConfirmed: (item, sent) => save.onConfirmed(dealKey, item, sent) });
      const r = save.coordinator.results(dealKey).note;
      if (!r || r.status !== "confirmed") {
        setPhase("idle");
        setMsg({ tone: "warn", text: r && r.status === "uncertain"
          ? "We can't tell yet whether the call notes reached the deal. Nothing was scheduled. Use Check again under Save this call, then press Finish again. Your answers are kept."
          : `The call notes were not saved${r && "message" in r && r.message ? ` (${r.message})` : ""}. Nothing was scheduled. Your answers are kept here; press Finish again to retry.` });
        return;
      }
    }
    setPhase("idle");
    clearAfter.current = alreadySaved;
    if (permission === "no") { leave({ kind: "declined" }); return; }
    const o = finish.outcome;
    if (o && o.kind === "follow_up" && o.followUpAt !== null && Date.parse(o.followUpAt) === Date.parse(whenIso!) && !finish.contactCallbackCleared && !finish.callbackCancelled) {
      leave({ kind: "already", at: whenIso! });
      return;
    }
    setPhase("scheduling");
    setAwaiting(whenIso!);
    await finish.scheduleCallback(whenIso!, existing?.reason ?? "");
    setPhase("idle");
  };
  return (
    <div className="sc-research" data-testid="sc-research">
      <div className="sc-label">Research &amp; Callback</div>
      {existing ? (
        <div className="sc-research-existing" data-testid="sc-research-existing">
          Callback saved: <strong>{formatCallbackCT(existing.at)}</strong>{existing.reason ? <> · {existing.reason}</> : null}{" "}
          <button type="button" className="sc-link" data-testid="sc-research-edit-callback" onClick={() => finish.scheduler.setOpen(true)}>Edit</button>
        </div>
      ) : null}
      <div className="sc-muted">What still needs research before an offer, whether the seller agreed to a callback, and when. Saved with this call's notes; the deal stays open.</div>
      <fieldset className="sc-research-list" data-testid="sc-research-list">
        <legend className="sc-muted">Still to research (untick what does not apply)</legend>
        {suggestions.length === 0 ? <div className="sc-muted" data-testid="sc-research-none">Nothing open on this deal.</div> : suggestions.map((s, i) => (
          <label key={s} className="sc-research-item">
            <input type="checkbox" data-testid={`sc-research-item-${i}`} checked={!unticked[s]} onChange={(e) => setUnticked((u) => ({ ...u, [s]: !e.target.checked }))} /> {s}
          </label>
        ))}
        <label className="sc-field">Anything else to research (one per line)
          <textarea data-testid="sc-research-extra" value={extra} onChange={(e) => setExtra(e.target.value)} rows={2} />
        </label>
      </fieldset>
      <div role="radiogroup" aria-label="Did the seller agree to a callback?" className="sc-research-permission" data-testid="sc-research-permission">
        <span className="sc-muted">Did the seller agree to a callback?</span>
        <label><input type="radio" name={`perm-${dealKey}`} data-testid="sc-research-permission-yes" checked={permission === "yes"} onChange={() => setPermission("yes")} /> Yes</label>
        <label><input type="radio" name={`perm-${dealKey}`} data-testid="sc-research-permission-no" checked={permission === "no"} onChange={() => setPermission("no")} /> No, the seller declined</label>
      </div>
      {permission === "yes" ? (
        <div className="sc-research-when">
          <label className="sc-field">Callback date (the same Follow-up date as above)
            <input type="date" data-testid="sc-research-date" value={effDate} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="sc-field">Time (Central)
            <TimeField value={time} onChange={setTime} testid="sc-research-time" />
          </label>
          {whenIso ? <span className="sc-muted" data-testid="sc-research-when-text">{formatCallbackCT(whenIso)}</span> : null}
        </div>
      ) : null}
      <div className="sc-save-actions">
        <button type="button" className="sc-save-button sc-primary" data-testid="sc-research-finish" disabled={busy} onClick={() => void run()}>
          {phase === "saving" ? "Saving call notes…" : phase === "scheduling" || cb?.kind === "recording" ? "Scheduling callback…" : primary}
        </button>
      </div>
      <div className="sc-muted" data-testid="sc-research-effect">{permission === "no"
        ? "Saves this call's notes only. No callback, no outcome, no messages to the seller. Then returns you to the Dashboard."
        : "Saves this call's notes (new answers once). A callback already saved at this time is not sent again; a new time is recorded through the existing Follow-Up. Then returns you to the Dashboard. No offer, no stage change, no messages to the seller."}</div>
      {msg ? <div className={`sc-research-msg sc-research-msg-${msg.tone}`} role={msg.tone === "warn" ? "alert" : "status"} data-testid="sc-research-msg">{msg.text}</div> : null}
      {!msg && cb && cb.kind === "error" ? <div className="sc-research-msg sc-research-msg-warn" role="alert" data-testid="sc-research-msg">Call notes saved, but the callback was not scheduled: {cb.text} Press Finish again to retry; saved notes are not sent twice.</div> : null}
    </div>
  );
}

/**
 * B15-30 / INV-140 (Captain build GO 2026-12-02) -- the ONE callback scheduler, from any question (header Set Callback),
 * Research & Callback (Edit) and Dashboard Reschedule (?schedule=1). Preloads the property's existing callback. Opening it
 * writes nothing. Only an explicit "Seller agreed" plus a date and time is saved, immediately, through the EXISTING
 * reserved Follow-Up path, with its one-line reason on the Follow-Up note. Research is carried forward (the same list
 * Finish saves). Optional notes are this call's General notes: a draft until Finish. Cancel keeps everything as it was.
 */
function CallbackScheduler({ finish, date, setDate, notes, setNotes, suggestions, unticked, setUnticked, onClose }: {
  finish: FinishResume; date: string; setDate: (v: string) => void; notes: string; setNotes: (v: string) => void;
  suggestions: string[]; unticked: Record<string, boolean>; setUnticked: (u: Record<string, boolean>) => void;
  onClose: (saved: { text: string; reason: string } | null) => void;
}) {
  const existing = finish.existing;
  const [agreement, setAgreement] = useState<"agreed" | "not_yet" | "declined" | null>(existing ? "agreed" : null);
  const [time, setTime] = useState(existing ? callbackTimeCT(existing.at) : "");
  const [day, setDay] = useState(existing ? callbackDateCT(existing.at) : date);
  const firstOpen = suggestions.find((s) => !unticked[s]) ?? "";
  const [reason, setReason] = useState(existing?.reason ?? (firstOpen ? oneLineReason(firstOpen).slice(0, 120) : ""));
  const [msg, setMsg] = useState<string | null>(null);
  const [awaiting, setAwaiting] = useState<string | null>(null);
  const [prepOpen, setPrepOpen] = useState(false);
  const cb = finish.callbackStatus;
  const whenIso = day && time ? centralLocalToIso(`${day}T${time}`) : null;
  const busy = awaiting !== null || cb?.kind === "recording";
  const firstRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => { firstRef.current?.focus(); }, []);
  useEffect(() => {
    if (awaiting && cb && cb.kind === "done") { const at = awaiting; setAwaiting(null); onClose({ text: formatCallbackCT(at), reason: oneLineReason(reason) }); }
    else if (awaiting && cb && cb.kind === "error") { setAwaiting(null); setMsg(`Callback not fully saved. ${cb.text} Your call and its draft are unchanged. Anything that may already have reached GHL is not sent again until it is checked.`); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [awaiting, cb?.kind]);
  const saveIt = async () => {
    setMsg(null);
    if (agreement !== "agreed") { setMsg(agreement === null ? "Choose whether the seller agreed to a callback. Nothing was saved." : "Only a callback the seller agreed to is saved. Nothing was saved."); return; }
    if (!whenIso) { setMsg("Choose the agreed date and time (Central). Nothing was saved."); return; }
    if (oneLineReason(reason) === "") { setMsg("Add a short reason for the callback. Nothing was saved."); return; }
    if (existing && Date.parse(existing.at) === Date.parse(whenIso) && (existing.reason ?? "") === oneLineReason(reason) && !finish.contactCallbackCleared) {
      setDate(day);
      onClose({ text: formatCallbackCT(whenIso), reason: oneLineReason(reason) });   // already saved exactly so: nothing sent
      return;
    }
    setDate(day);   // ONE shared date: the call's Follow-up date is the agreed callback's date (a draft field; no write)
    setAwaiting(whenIso);
    await finish.scheduleCallback(whenIso, oneLineReason(reason));
  };
  return (
    <div className="sc-sched-backdrop" data-testid="sc-scheduler" role="dialog" aria-modal="true" aria-labelledby="sc-sched-title"
      onKeyDown={(e) => { if (e.key === "Escape" && !busy) onClose(null); }}>
      <div className="sc-sched">
        <div id="sc-sched-title" className="sc-label">Callback · {finish.who.seller}{finish.who.property ? ` · ${finish.who.property}` : ""}</div>
        {existing ? <div className="sc-muted" data-testid="sc-sched-existing">Current callback: {formatCallbackCT(existing.at)}{existing.reason ? ` · ${existing.reason}` : ""}</div>
          : <div className="sc-muted" data-testid="sc-sched-existing">No callback saved for this property.</div>}
        <div role="radiogroup" aria-label="Did the seller agree to a callback?" className="sc-research-permission" data-testid="sc-sched-agreement">
          <label><input ref={firstRef} type="radio" name="sc-sched-agree" data-testid="sc-sched-agreed" checked={agreement === "agreed"} onChange={() => setAgreement("agreed")} /> Seller agreed</label>
          <label><input type="radio" name="sc-sched-agree" data-testid="sc-sched-not-yet" checked={agreement === "not_yet"} onChange={() => setAgreement("not_yet")} /> Not agreed yet</label>
          <label><input type="radio" name="sc-sched-agree" data-testid="sc-sched-declined" checked={agreement === "declined"} onChange={() => setAgreement("declined")} /> Declined</label>
        </div>
        <div className="sc-research-when">
          <label className="sc-field">Date
            <input type="date" data-testid="sc-sched-date" value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
          <label className="sc-field">Time (Central)
            <TimeField value={time} onChange={setTime} testid="sc-sched-time" />
          </label>
          {whenIso ? <span className="sc-muted" data-testid="sc-sched-when-text">{formatCallbackCT(whenIso)}</span> : null}
        </div>
        <label className="sc-field">Reason (one line, saved with the callback)
          <input type="text" data-testid="sc-sched-reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <button type="button" className="sc-link" data-testid="sc-sched-prep-toggle" aria-expanded={prepOpen} onClick={() => setPrepOpen((v) => !v)}>
          {prepOpen ? "Hide" : "Show"} prep for the callback ({suggestions.filter((s) => !unticked[s]).length} open items, carried to Finish)
        </button>
        {prepOpen ? (
          <div className="sc-research-list" data-testid="sc-sched-prep">
            {suggestions.map((s, i) => (
              <label key={s} className="sc-research-item"><input type="checkbox" data-testid={`sc-sched-prep-${i}`} checked={!unticked[s]} onChange={(e) => setUnticked({ ...unticked, [s]: !e.target.checked })} /> {s}</label>
            ))}
          </div>
        ) : null}
        <label className="sc-field">Notes (optional) <span className="sc-sched-draft" data-testid="sc-sched-notes-draft">Draft until Finish</span>
          <textarea data-testid="sc-sched-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        {msg ? <div className="sc-research-msg sc-research-msg-warn" role="alert" data-testid="sc-sched-msg">{msg}</div> : null}
        <div className="sc-save-actions">
          <button type="button" className="sc-save-button sc-primary" data-testid="sc-sched-save" disabled={busy} onClick={() => void saveIt()}>
            {busy ? "Saving callback…" : "Save Callback & Return to Call"}
          </button>
          <button type="button" className="sc-link" data-testid="sc-sched-cancel" disabled={busy} onClick={() => onClose(null)}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/**
 * Slice C -- Save at Summary. The whole plan, item by item, with what each would write or why it is not saved,
 * and after a Save each item's own result: confirmed / refused (the server's reason) / uncertain. An uncertain
 * item offers Check again (a read) and is never re-sent by Save: only finding it on the record, or the original
 * request's own answer, settles it (an empty read proves nothing; Bones C1).
 */
function SavePanel({ dealKey, save, plan, results, onSaving, notEnabledShown, onNotEnabled }: {
  dealKey: string; save: ConversationSave; plan: SavePlan; results: DealResults;
  /** B15-04 r2: records what the draft held when this Save started (what a confirmed save covers). */
  onSaving: () => void;
  notEnabledShown: boolean; onNotEnabled: () => void;
}) {
  const busy = save.coordinator.busy();
  const offNoteId = useId();
  const hooks = { onConfirmed: (item: { id: SaveItemId; signature: string }, sent: SentRecord) => save.onConfirmed(dealKey, item, sent) };
  const onSave = () => {
    if (!save.enabled) { onNotEnabled(); return; }
    onSaving();
    void save.coordinator.save(dealKey, save.contactId, plan, save.client, hooks);
  };
  const shown: PlanItem[] = plan.items;
  const note = shown.find((item) => item.id === "note");
  const noteResult = results.note;
  const currentNoteResult = note?.signature != null && note.signature === noteResult?.signature;
  const noteConfirmed = note?.action === "done" && currentNoteResult && noteResult?.status === "confirmed";
  return (
    <div className="sc-save" data-testid="sc-save-panel" data-enabled={save.enabled ? "true" : "false"}>
      <div className="sc-label">Save this call</div>
      {shown.length === 0 ? <div className="sc-muted" data-testid="sc-save-empty">Nothing to save yet.</div> : (
        <ol className="sc-save-plan" data-testid="sc-save-plan">
          {shown.map((i) => {
            const r = results[i.id];
            const noteOnly = i.id === "address" || i.id === "reason";
            const noteState = noteConfirmed ? "Saved in call note"
              : currentNoteResult && noteResult?.status === "saving" ? "Saving in call note…"
              : currentNoteResult && (noteResult?.status === "uncertain" || noteResult?.status === "checking") ? "Call note unconfirmed"
              : "Draft for call note";
            const state = noteOnly && save.enabled ? noteState
              : i.id === "note" && noteConfirmed ? "Call note saved"
              : i.id === "note" && r?.status === "saving" ? "Saving…"
              : STATE_WORD[i.action][save.enabled ? 0 : 1];
            const detail = noteOnly && save.enabled
              ? i.id === "address" ? "Call note only. If the property address is wrong, it still needs updating." : "Call note only."
              : i.id === "note" && r?.status === "saving"
                ? currentNoteResult ? "Saving the call note…" : "An earlier call note is saving. Current edits are draft."
                : i.id === "note" && noteConfirmed ? "" : i.text;
            const showResult = r && r.status !== "saving" && (i.id !== "note" || r.status !== "confirmed" || (noteConfirmed && r.message));
            return (
              <li key={i.id} data-testid={`sc-save-item-${i.id}`} data-action={i.action} data-result={i.id === "note" && r?.status === "confirmed" && !noteConfirmed ? "" : r?.status ?? ""}>
                <strong>{i.id === "address" && save.enabled ? "Typed address" : i.label}</strong>
                <span className={`sc-save-state sc-save-state-${noteOnly && noteConfirmed ? "done" : i.action}`} data-testid={`sc-save-state-${i.id}`}>{state}</span>
                {detail ? <div className="sc-save-text" data-testid={`sc-save-text-${i.id}`}>{detail}</div> : null}
                {showResult ? (
                  <div className={`sc-save-result sc-save-result-${r.status}`} data-testid={`sc-save-result-${i.id}`} role={r.status === "refused" || r.status === "uncertain" ? "alert" : undefined}>
                    {i.id === "note" && !currentNoteResult ? "Earlier call note · " : ""}{RESULT_WORD[r.status]}{"message" in r && r.message ? `: ${r.message}` : ""}
                  </div>
                ) : null}
                {r && r.status === "uncertain" ? (
                  <button type="button" className="sc-save-check" data-testid={`sc-save-check-${i.id}`} disabled={busy}
                    onClick={() => { void save.coordinator.check(dealKey, i.id, save.client, hooks); }}>Check again</button>
                ) : null}
                {i.preview ? (
                  <details data-testid={`sc-save-preview-${i.id}`}>
                    <summary className="sc-muted">Show the note text</summary>
                    <pre data-testid="sc-save-note-preview">{i.preview}</pre>
                  </details>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
      <div className="sc-save-actions">
        {/* F2 (Spock 15-B walkthrough): switched off, Save is a disabled control that says so -- not a blue, working-looking
            button whose only effect was a "not enabled" notice. onSave keeps its own flag check as a second barrier. */}
        <button type="button" className="sc-save-button" data-testid="sc-save" disabled={busy || !save.enabled}
          aria-describedby={save.enabled ? undefined : offNoteId} onClick={onSave}>{busy ? "Saving…" : save.enabled ? "Save" : "Saving not enabled"}</button>
        {save.enabled && !busy && plan.writes.length === 0 ? <span className="sc-muted" data-testid="sc-save-nothing">Nothing new to send.</span> : null}
      </div>
      {!save.enabled ? (
        notEnabledShown
          ? <div id={offNoteId} className="sc-save-notice" role="status" data-testid="sc-save-not-enabled">Saving is not enabled yet. Nothing was sent. The list above is what Save would write.</div>
          : <div id={offNoteId} className="sc-muted" data-testid="sc-save-disabled-note">Saving is not enabled yet. Nothing is sent. The list above is what Save would write.</div>
      ) : null}
      <div className="sc-muted" data-testid="sc-save-separate">Current Offer, readiness approve/override, Accept / Follow-Up / Pass, contract steps and the call log keep their own buttons; Save never records them.</div>
    </div>
  );
}
