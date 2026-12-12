import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isLifecycleBlur } from "../lib/lifecycle-blur";
import { useReadRecovered } from "../components/access-status";
import { Link, useLocation } from "react-router-dom";
import { formatCallbackCT } from "../lib/seller-call-research-callback";
import { dealCallbackRows, contactsToRead, contactFieldAfterCancel, type DealCallbackRow } from "../lib/deal-callbacks";
import { formatCallbackCancelNote } from "../lib/callback-cancel-note";
import { loadPending, savePending, pendingKey, pendingLanded, cancelProvenNotSent, type PendingCancel } from "../lib/callback-cancel-pending";
import {
  AlertCircle, Clock, FileCheck, Mail as MailIcon, Inbox, CalendarClock,
  ChevronDown, Flame, Sun, Snowflake, CircleDashed, PhoneCall, StickyNote, ExternalLink, PartyPopper, Headphones,
} from "lucide-react";
import { explicitCallbackClient,
  ghl, getBucketTag, ghlContactDetailUrl,
  type ContactRow, type MailerDigest, type PipelineData, type BucketTag,
  type UnansweredInboundRow,
} from "../lib/ghl";
import { displayTier, type DisplayTier } from "../lib/display-tier";   // B15-16
import { getRuntimeConfig } from "../../shared/ghl-config";
import { captureAppWriteSession, whileSessionLive } from "../lib/app-write-session";   // B15-29 D2 r6, Bones I1
import { CallbackPopover } from "../components/CallbackPopover";
import { AnchoredPopover } from "../components/AnchoredPopover";
import { readOverrides, effectiveDisposition, type StorageLike } from "../lib/dispositionOverride";
import { callLogPlacement, type CallLogPlacement } from "../lib/call-log-queue";
import { isCallSuppressed } from "../lib/dnc";
import { scheduleCallbackGated, formatCallbackTime } from "../lib/callbackWrite";
import { formatPhone } from "../lib/format";
import { displayContactName, NO_MESSAGE_TEXT, UNNAMED_CONTACT } from "../lib/operator-display";
import { InboundPreview } from "../components/InboundPreview";
import { readCurrentOfferFromOpportunity } from "../lib/current-offer-carrier";
import { startCurrentRead } from "../lib/current-read";
import {
  coldCallAccounting, coldCallAccountingText, dealCoverage, dealCoverageText, stageAccounting, untaggedTemperatureCount,
} from "../lib/count-accounting";

/**
 * Dashboard — Build 2A + 2B + Phase 3 per docs/DASHBOARD_SPEC_v2.txt.
 * Writes allowed, and ONLY these three:
 *   1. ghl.notes.create()               -> POST /contacts/{id}/notes
 *   2. ghl.contacts.setLastCallAttempt() -> PUT /contacts/{id} (last_call_attempt +
 *      last_call_attempt_precise, same single call — the latter is an exact-ISO TEXT
 *      companion field since GHL's DATE type truncates time-of-day; fires together
 *      with #1 the instant a note saves)
 *   3. ghl.contacts.setCallbackDatetime() -> PUT /contacts/{id} (callback_datetime +
 *      callback_datetime_precise, same single call — the latter is an exact-ISO TEXT
 *      companion field since GHL's DATE type truncates time-of-day; fires only from
 *      the schedule-callback popover — independent of #1/#2)
 * Everything else on this page is read-only. GHL's public API cannot trigger
 * an outbound call (only log one after the fact), so the Call button opens
 * the contact's GHL page in a new tab (window.open — no GHL API call at all)
 * where GHL's native dialer applies the Number's own softphone/forward
 * config. Opening that tab is independent of the attempt system: it never
 * sets last_call_attempt, so it never greys a row. (Grey keys off a fresh
 * last_call_attempt — written by the note→setLastCallAttempt pairing — not by
 * a note on its own; see DASHBOARD_SPEC_v2.txt §GREY-OUT MECHANISM.)
 * Scheduling a callback IS a disposition, so this handler runs the same gated
 * setCallbackDatetime → notes.create → setLastCallAttempt pairing the Workspace
 * uses (shared scheduleCallbackGated, ../lib/callbackWrite) — the fresh
 * last_call_attempt greys the row on BOTH surfaces (CONTACT_WORKSPACE_SPEC_v2.md
 * §6/§10). Clearing a callback is not a disposition: it writes only
 * setCallbackDatetime(null), no note, no attempt.
 * call_mode/call_forward_number custom values exist in GHL but are
 * intentionally unused here — GHL's own dialer reads its own Number config,
 * not our custom values, so there's nothing for this app to branch on.
 */

// ── Tunables (single source of truth, per spec) ───────────────────────────────

const RESURFACE_HOURS = 12;         // flat auto-reset window for a fresh attempt

/* OQ-6(iii) — the partial-write flag's tolerance.
   NOT a magic number and NOT tied to R5's 60-second prompt. last_call_attempt is
   written IMMEDIATELY BEFORE the bell in the disposition sequence, so on every
   SUCCESSFUL disposition the bell is newer than the attempt by one network round
   trip. A strict comparison would therefore fire on all seven paths, every time.
   30s is two orders of magnitude above a round trip and ~1,400x below the 12h
   window that marks a PREVIOUS event, so it blinds nothing. */
const PARTIAL_WRITE_TOLERANCE_MS = 30_000;

/** sessionStorage, or null where it is unavailable (private mode, SSR). */
function sessionStore(): StorageLike | null {
  try { return typeof sessionStorage === "undefined" ? null : sessionStorage; } catch { return null; }
}
const RESURFACE_VISIBLE_ROWS = 15;  // Lead Queue visible-row cap before scroll

// Presentation cap so Waiting on Me / Lead Queue stop short of the far edge
// of a wide monitor instead of stretching full-width. NOT applied to
// Pipeline Health, which needs more room to stay on one row (see below).
const CONTENT_MAX_WIDTH = "1600px";

// PB-D49 — terminal pipeline stages. A contact whose opportunities are ALL in
// one of these drops out of Lead Queue and Unanswered Inbound. Matched by ID,
// never by name. Long-Term Nurture is deliberately NOT terminal.
const STAGES_CFG = getRuntimeConfig().stages;

// INV-70 / B9-07A Phase 3 correction -- opportunity.current_offer is the
// authoritative carrier "Offers to review" now reads (see below); the
// runtime projection already exposes it (opportunityFacts.currentOffer).
const OPPORTUNITY_FACTS_CFG = getRuntimeConfig().opportunityFacts;

const TERMINAL_STAGE_IDS = new Set([
  STAGES_CFG.sellerClosedWon,
  STAGES_CFG.lostNotInterested,
]);

// PB-D53 -- Seller Follow-Up. Pinned by ID per PB-D49's match-on-ID rule.
// Gate 4B-2 moved this id into shared config, reversing PB-D51's original
// stage-UUID exclusion; the match-on-ID rule itself is unchanged.
const SELLER_FOLLOW_UP_STAGE_ID = STAGES_CFG.sellerFollowUp;

// PB-D50 — text channels whose STOP_KEYWORD entry hides a contact from
// Unanswered Inbound. Email is deliberately out of scope; its unsubscribe
// carries a different message and needs its own decision.
const OPT_OUT_CHANNELS = ["SMS", "RCS"];

// ── Central-time date helpers, same convention as mailer-shared.ts ───────────

const CT_DATE_FMT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit",
});
function ctDateString(d: Date): string {
  return CT_DATE_FMT.format(d);
}
function todayCT(): string {
  return ctDateString(new Date());
}

// Browser-local only — never sent to GHL. Marks "since I was last on this
// page" for the New-since-login badge (§1). Phase A has no server-side auth
// session to read a real last-login from, so this is the honest proxy.
const LAST_VISIT_KEY = "iaos_dashboard_last_visit";

// ── Shared bits ────────────────────────────────────────────────────────────

const TIER_ORDER: BucketTag[] = ["hot", "warm", "low"];
const TIER_COLOR: Record<DisplayTier, string> = { hot: "#EF4444", warm: "#F59E0B", low: "#64748B", unscored: "#475569" };
const TIER_ICON: Record<DisplayTier, typeof Flame> = { hot: Flame, warm: Sun, low: Snowflake, unscored: CircleDashed };
/* B15-16: the label each displayed tier carries. */
const TIER_LABEL: Record<DisplayTier, string> = { hot: "Hot", warm: "Warm", low: "Low", unscored: "Not scored" };

const STAGE_COLOR: Record<string, string> = {
  "New Lead - Seller":     "#475569",
  "Contact Initiated":     "#475569",
  "Seller Call Booked":    "#1EC8FF",
  "No Show":               "#F59E0B",
  "Seller Call Completed": "#1EC8FF",
  "Seller Follow-Up":      "#1EC8FF",
  "Seller Offer Sent":     "#8B5CF6",
  "Under Contract":        "#22C55E",
  "Seller Closed-Won":     "#22C55E",
  "Long-Term Nurture":     "#A78BFA",
  "Lost / Not Interested": "#EF4444",
};

function contactName(c: ContactRow): string {
  return [c.firstName, c.lastName].filter(Boolean).join(" ") || UNNAMED_CONTACT;
}

function formatAddress(c: ContactRow): string {
  const cityStateZip = [c.city, [c.state, c.postalCode].filter(Boolean).join(", ")]
    .filter(Boolean).join(", ");
  return [c.address1, cityStateZip].filter(Boolean).join(", ") || "—";
}

function relativeTime(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 1) return "under 1h ago";
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

// formatCallbackTime is the shared formatter, imported from ../lib/callbackWrite.

/* R1 (Captain walkthrough): in every Dashboard list an IDENTIFIABLE contact's name opens that contact's
   workspace -- the same pure navigation as the Lead Queue name link (writes nothing; stopPropagation so a row's
   own control never fires). A row with no contact id keeps the plain name: nothing is guessed. */
function ContactLink({ id, children }: { id: string | null | undefined; children: React.ReactNode }) {
  if (!id) return <>{children}</>;
  return (
    <Link to={`/contacts/${encodeURIComponent(id)}`} onClick={(e) => e.stopPropagation()} title="Open workspace"
      data-testid="dashboard-contact-link" data-contact-id={id} style={{ color: "inherit", textDecoration: "none" }}>
      {children}
    </Link>
  );
}

function TierBadge({ tier }: { tier: DisplayTier }) {
  const color = TIER_COLOR[tier];
  const Icon = TIER_ICON[tier];
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "11px", fontWeight: 600,
      padding: "3px 8px", borderRadius: "999px", whiteSpace: "nowrap",
      background: `${color}1A`, border: `1px solid ${color}44`, color,
    }}>
      <Icon size={11} /> {TIER_LABEL[tier]}
    </span>
  );
}

function ScoreChip({ score }: { score: number | null }) {
  let color = "#475569";
  if (score !== null) {
    if (score > 0 && score < 25)   color = "#EF4444";
    if (score >= 25 && score < 50) color = "#F59E0B";
    if (score >= 50 && score < 75) color = "#22C55E";
    if (score >= 75)               color = "#1EC8FF";
  }
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", justifyContent: "center",
      minWidth: "32px", padding: "2px 6px", borderRadius: "6px",
      background: score === null ? "transparent" : `${color}1A`,
      border: `1px solid ${score === null ? "#334155" : `${color}44`}`,
      color: score === null ? "#475569" : color,
      fontSize: "12px", fontWeight: 600, fontFamily: "Space Grotesk, monospace",
    }}>
      {score ?? "—"}
    </span>
  );
}

function Card({ children, tone, style }: { children: React.ReactNode; tone?: "warn" | "muted"; style?: React.CSSProperties }) {
  const border = tone === "warn" ? "rgba(245,158,11,0.3)" : "rgba(255,255,255,0.08)";
  return (
    <div style={{
      background: "#0D1B3E", borderRadius: "10px", border: `1px solid ${border}`,
      padding: "14px 16px", ...style,
    }}>
      {children}
    </div>
  );
}

function SectionHeading({
  children, count, href,
}: {
  children: React.ReactNode;
  count?: number;
  href?: string;
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "10px" }}>
      <h2 style={{ fontSize: "15px", fontWeight: 600, color: "#F1F5F9", margin: 0, fontFamily: "Space Grotesk, sans-serif" }}>
        {children}
      </h2>
      {count !== undefined && (
        <span style={{ fontSize: "11px", fontWeight: 500, padding: "1px 7px", borderRadius: "999px", background: "#1B2433", color: "#64748B" }}>
          {count}
        </span>
      )}
      {href && (
        <Link to={href} style={{ display: "inline-flex", alignItems: "center" }} title={`Open ${href}`}>
          <ExternalLink size={13} style={{ color: "#475569" }} />
        </Link>
      )}
    </div>
  );
}

// ── Action tiles ───────────────────────────────────────────────────────────

function Tile({
  icon: Icon, label, count, loading, expanded, onClick, href,
}: {
  icon: typeof Clock;
  label: string;
  count: number;
  loading: boolean;
  expanded?: boolean;
  onClick?: () => void;
  href?: string;
}) {
  const body = (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Icon size={14} style={{ color: "#1EC8FF" }} />
        {href ? (
          <ExternalLink size={11} style={{ color: "#475569" }} />
        ) : onClick ? (
          <ChevronDown size={12} style={{ color: "#475569", transform: expanded ? "rotate(180deg)" : "none", transition: "transform 0.15s" }} />
        ) : null}
      </div>
      <div style={{ fontSize: "19px", fontWeight: 700, color: "#F1F5F9", fontFamily: "Space Grotesk, sans-serif", margin: "5px 0 1px" }}>
        {loading ? "…" : count}
      </div>
      <div style={{ fontSize: "11px", color: "#64748B" }}>{label}</div>
    </>
  );

  // Compact card, not a full-width block — fixed intrinsic width so it sits
  // side-by-side with the others instead of stretching to fill the row.
  const style: React.CSSProperties = {
    background: "#0D1B3E", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.08)",
    padding: "9px 11px", textAlign: "left", cursor: onClick || href ? "pointer" : "default",
    display: "block", width: "140px", flex: "0 0 auto",
  };

  if (href) return <Link to={href} style={style}>{body}</Link>;
  return <button onClick={onClick} style={style}>{body}</button>;
}

// Closed-sellers celebration shell. Hardcoded 0/0 on purpose — no live
// Closed-Won-by-date read wired yet (the existing Pipeline Health stage
// count is an all-time total, not month/YTD-scoped, so it can't be reused
// here without misrepresenting the number).
// TODO: wire to a live Closed-Won-by-date read once that data source exists.
function CongratsStat({ label, value }: { label: string; value: number }) {
  return (
    <div style={{
      background: "#0D1B3E", borderRadius: "10px", border: "1px solid rgba(34,197,94,0.25)",
      padding: "9px 11px", width: "140px", flex: "0 0 auto",
    }}>
      <div style={{ fontSize: "19px", fontWeight: 700, color: "#22C55E", fontFamily: "Space Grotesk, sans-serif", margin: "0 0 1px" }}>
        {value}
      </div>
      <div style={{ fontSize: "11px", color: "#64748B" }}>{label}</div>
    </div>
  );
}

// ── Lead Queue row shape ─────────────────────────────────────────────────────

type Band = 1 | 2 | 3;

interface LeadRow {
  contact: ContactRow;
  tier: BucketTag;
  overdueMailer: boolean;
  attempt: string | null; // effective last_call_attempt (override-merged)
  band: Band;
}

function getBand(attempt: string | null): Band {
  if (!attempt) return 2;
  const ageMs = Date.now() - new Date(attempt).getTime();
  return ageMs >= RESURFACE_HOURS * 3_600_000 ? 1 : 3;
}

// ── Main ─────────────────────────────────────────────────────────────────────

export default function Dashboard() {
  /* B15-30 / INV-140: a call just finished on Seller Call (navigation state; nothing is read or written for it). */
  const finishedCall = (useLocation().state as { finishedCall?: { seller: string; property: string; href: string; result: { kind: "scheduled" | "already"; at: string } | { kind: "declined" } } } | null)?.finishedCall ?? null;
  const [contacts, setContacts]     = useState<ContactRow[] | null>(null);
  const [digest, setDigest]         = useState<MailerDigest | null>(null);
  const [pipeline, setPipeline]     = useState<PipelineData | null>(null);
  const [unanswered, setUnanswered] = useState<UnansweredInboundRow[] | null>(null);
  const [error, setError]           = useState<string | null>(null);
  const [newSince, setNewSince]     = useState<number | null>(null);
  const [expanded, setExpanded]     = useState<"tasks" | "offers" | null>(null);

  // Lead Queue attempt/note state — see spec §5 "notes = attempt-of-record".
  const [draftNotes, setDraftNotes]         = useState<Record<string, string>>({});
  const [attemptOverride, setAttemptOverride] = useState<Record<string, string>>({});
  const [savingIds, setSavingIds]           = useState<Set<string>>(new Set());
  const [saveError, setSaveError]           = useState<Record<string, string>>({});
  const [openContactId, setOpenContactId]   = useState<string | null>(null);
  const noteInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // Prefer the in-session override (always exact, set right after a save),
  // then the exact TEXT companion field, and only fall back to the DATE
  // field (which GHL truncates to date-only) if the precise field is ever
  // missing — e.g. an attempt set before this fix shipped.
  function effectiveLastAttempt(c: ContactRow): string | null {
    if (c.id in attemptOverride) return attemptOverride[c.id];
    return c.lastCallAttemptPrecise ?? c.lastCallAttempt;
  }

  // Phase 3 — schedule-callback popover state. Only one popover open at a
  // time, keyed by contactId regardless of which section (Lead Queue or
  // Waiting on Me) triggered it.
  const [callbackOverride, setCallbackOverride] = useState<Record<string, string | null>>({});
  const [callbackPopoverId, setCallbackPopoverId] = useState<string | null>(null);
  // The control that opened the callback popover: AnchoredPopover places it there, outside any clipping cell.
  const [callbackAnchor, setCallbackAnchor] = useState<HTMLElement | null>(null);
  const [callbackSaving, setCallbackSaving]     = useState(false);
  const [callbackError, setCallbackError]       = useState<string | null>(null);

  // Prefer the in-session override (always exact), then the exact TEXT
  // companion field, and only fall back to the DATE field (which GHL
  // truncates to date-only) if the precise field is ever missing — e.g. a
  // callback set before this fix shipped, or a manual edit in GHL's own UI.
  function effectiveCallback(c: ContactRow): string | null {
    if (c.id in callbackOverride) return callbackOverride[c.id];
    return c.callbackDatetimePrecise ?? c.callbackDatetime;
  }

  async function handleSaveCallback(contactId: string, iso: string | null) {
    // B15-29 D2 r6, Bones I1: a save dispatched under a session that then ends or is replaced (Sign out, a deliberate
    // sign-in, a server-confirmed different session) only releases its own in-progress marker; it changes no draft or
    // result on the page and issues no follow-on write (the guarded client refuses later stages before sending).
    const live = captureAppWriteSession();
    setCallbackSaving(true);
    setCallbackError(null);

    // Clearing is not a disposition — just clear the field, no note, no attempt.
    if (iso === null) {
      try {
        await ghl.contacts.setExplicitCallback(contactId, null);
        if (!live()) return;
        setCallbackOverride((prev) => ({ ...prev, [contactId]: null }));
        setCallbackPopoverId(null);
      } catch (e) {
        if (!live()) return;
        setCallbackError((e as Error).message);
      } finally {
        setCallbackSaving(false);
      }
      return;
    }

    // Scheduling IS a disposition (§10): gated callback → note → attempt via the
    // shared helper, so the fresh last_call_attempt greys this row just like the
    // Workspace. Still exactly the three sanctioned writes.
    const guarded = {
      contacts: {
        setCallbackDatetime: whileSessionLive(live, explicitCallbackClient.contacts.setCallbackDatetime),
        setLastCallAttempt: whileSessionLive(live, explicitCallbackClient.contacts.setLastCallAttempt),
      },
      notes: { create: whileSessionLive(live, explicitCallbackClient.notes.create) },
    };
    const result = await scheduleCallbackGated(guarded, contactId, iso);
    setCallbackSaving(false);
    if (!live()) return;

    if (result.ok) {
      setCallbackOverride((prev) => ({ ...prev, [contactId]: iso }));
      setAttemptOverride((prev) => ({ ...prev, [contactId]: result.attemptIso }));
      setCallbackPopoverId(null);
      return;
    }

    // Failure mapping mirrors the Workspace stage-for-stage (shared helper, one
    // behavior). A persisted callback (note/attempt stage) still shows as
    // scheduled; a callback-stage failure never wrote it. The popover stays open
    // only where a retry is clean (callback stage: nothing saved; note stage:
    // retry re-writes the same callback iso) and CLOSES on attempt-stage failure
    // — callback+note are already saved, so a retry would duplicate the note.
    if (result.callbackPersisted) {
      setCallbackOverride((prev) => ({ ...prev, [contactId]: iso }));
    }
    setCallbackError(result.error);
    if (result.stage === "attempt") setCallbackPopoverId(null);
  }

  // Periodic re-render only — lets the 12h auto-reset move a row out of BAND 3
  // without requiring a reload while the page is left open.
  const [nowTick, setNowTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setNowTick((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (openContactId) noteInputRefs.current[openContactId]?.focus();
  }, [openContactId]);

  /* Board 15 cleanup: re-read (never remount) when read sign-in returns after a lapse. */
  const readRecovered = useReadRecovered();
  const visitRecorded = useRef(false);
  useEffect(() => {
    setError(null);
    /* B15-19: only the current read may set the counts, as on Pipeline
       (B15-09) -- a superseded read that settles late cannot overwrite a
       newer one. */
    return startCurrentRead(() => Promise.all([
      ghl.contacts.listAll(),
      ghl.mailers.list(),
      ghl.opportunities.listPipeline(),
      ghl.conversations.unansweredInbound(),
    ]), {
      data: ([c, d, p, u]) => {
        setContacts(c);
        setDigest(d);
        setPipeline(p);
        setUnanswered(u);

        if (visitRecorded.current) return;
        visitRecorded.current = true;
        const prevVisit = localStorage.getItem(LAST_VISIT_KEY);
        setNewSince(prevVisit ? c.filter((row) => row.dateAdded && row.dateAdded > prevVisit).length : 0);
        localStorage.setItem(LAST_VISIT_KEY, new Date().toISOString());
      },
      error: (e) => setError(e.message),
      settled: () => {},
    });
  }, [readRecovered]);

  const loading = !contacts || !digest || !pipeline || !unanswered;
  const today = useMemo(() => todayCT(), []);

  // Tile 1 — Tasks due today: every mailer-cadence task (the only task type
  // this system generates, §14b) due today, across all four digest buckets.
  const tasksDueToday = useMemo(() => {
    if (!digest) return [];
    const all = [
      ...digest.thisWeekReady.flatMap((g) => g.rows),
      ...digest.thisWeekBusiness.flatMap((g) => g.rows),
      ...digest.overdue.flatMap((g) => g.rows),
      ...digest.noAddress,
    ];
    return all.filter((r) => r.dueDateCT === today);
  }, [digest, today]);

  /* Tile 2 — Offers to review, INV-70 / B9-07A Phase 3 correction. Used to
     read the retired contact.offer_price (the MAO calculator's Contact-side
     snapshot) as "has an offer been saved" -- that field's WRITER
     (MaoCalculator.tsx) was retired in Phase 2, but this tile kept reading
     it, which is exactly the kind of stale-but-live dependency Phase 3's
     dependency audit was built to catch (docs/BOARD9_GHL_IAOS_FIELD_
     CANONICALIZATION_V1.md, Phase 3 §Objective 4). "Has an offer" now
     means opportunity.current_offer is populated -- Family 5's approved,
     Opportunity-owned authoritative carrier (current-offer-carrier.ts's
     readCurrentOfferFromOpportunity, the SAME reader SellerCallWorkspace.tsx
     hydrates from) -- read from pipeline.opportunities, which this page
     already fetches unfiltered (ghl-opportunities.ts passes customFields
     through raw). Still gated on the SAME "not yet offer-made" tag
     exclusion as before (§14d) -- only the SOURCE of "has an offer" moved.
     Read-only: this tile writes nothing, to Contact or Opportunity, and
     introduces no new write path -- it is strictly a read correlating two
     already-fetched datasets by contactId. Count + names only — no offer
     values, no calc link. */
  const offersToReview = useMemo(() => {
    if (!pipeline) return [];
    const contactIdsWithCurrentOffer = new Set(
      pipeline.opportunities
        .filter((o) => readCurrentOfferFromOpportunity(o.customFields, OPPORTUNITY_FACTS_CFG.currentOffer) != null)
        .map((o) => o.contactId),
    );
    return (contacts ?? []).filter((c) => contactIdsWithCurrentOffer.has(c.id) && !c.tags.includes("offer-made"));
  }, [contacts, pipeline]);

  // Waiting-on-me 3.3 — a clean read-only "sent, awaiting response" signal:
  // opportunity currently sitting in the Seller Offer Sent stage (the exact
  // stage Seller 7 fires from) AND the contact carries offer-made.
  const sellerOfferSentStageId = useMemo(
    () => pipeline?.stages.find((s) => s.name === "Seller Offer Sent")?.id ?? null,
    [pipeline],
  );
  const offersAwaiting = useMemo(() => {
    if (!pipeline || !contacts || !sellerOfferSentStageId) return [];
    const byId = new Map(contacts.map((c) => [c.id, c]));
    return pipeline.opportunities
      .filter((o) => o.stageId === sellerOfferSentStageId)
      .map((o) => ({ opportunity: o, contact: byId.get(o.contactId) }))
      .filter((row): row is { opportunity: typeof row.opportunity; contact: ContactRow } =>
        !!row.contact?.tags.includes("offer-made"));
  }, [pipeline, contacts, sellerOfferSentStageId]);

  /* B14-12 Do Not Call (R8): a contact whose GHL Call channel is suppressed —
     IAOS Do Not Call or any other Do Not Disturb on calls — is in NO IAOS
     calling list: Lead Queue, Callbacks, Needs Next Step or Follow Up.
     READ-ONLY; nothing here writes. */
  const doNotCallIds = useMemo(
    () => new Set((contacts ?? []).filter((c) => isCallSuppressed(c.dndSettings)).map((c) => c.id)),
    [contacts],
  );

  // Waiting-on-me 3.2 — callbacks. Overdue = scheduled before today's CT
  // calendar date; Today = scheduled on today's CT date. Future-dated
  // callbacks aren't due yet, so they're excluded from both lists. Scheduling
  // (Phase 3) writes callback_datetime via the popover below.
  /* B15-30 / INV-140 (Jess ruling; Captain build GO 2026-12-02): ONE callback per PROPERTY. Each IAOS deal's callback is
     its latest Follow-Up (read back from that contact's notes: ONE read-only notes GET per contact with a callback set);
     the contact's callback field is kept for compatibility (a contact-only callback is still listed, once) and a
     cleared contact field hides that contact's callbacks (lib/deal-callbacks.ts). Due rules and do-not-call are the
     existing ones. Until the notes are read, the contact field alone is listed (the previous behaviour). */
  const [dealNotes, setDealNotes] = useState<Map<string, { body: string }[]> | null>(null);
  const [dealNotesFailed, setDealNotesFailed] = useState<string[]>([]);
  useEffect(() => {
    if (!contacts) return;
    let live = true;
    const ids = contactsToRead(contacts.map((c) => ({ id: c.id, callbackIso: effectiveCallback(c) })), doNotCallIds);
    void Promise.allSettled(ids.map((id) => ghl.notes.list(id))).then((res) => {
      if (!live) return;
      const m = new Map<string, { body: string }[]>();
      const failed: string[] = [];
      res.forEach((r, i) => { if (r.status === "fulfilled") m.set(ids[i], r.value.notes ?? []); else failed.push(ids[i]); });
      setDealNotes(m);
      setDealNotesFailed(failed);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contacts, doNotCallIds]);
  const callbacks = useMemo(() => {
    const byId = new Map((contacts ?? []).map((c) => [c.id, c] as const));
    const rows = dealCallbackRows({
      contacts: (contacts ?? []).map((c) => ({ id: c.id, callbackIso: effectiveCallback(c) })),
      opportunities: (pipeline?.opportunities ?? []).map((o) => ({ id: o.id, contactId: o.contactId, name: o.opportunityName })),
      notesByContact: dealNotes ?? new Map(),
      doNotCall: doNotCallIds,
    });
    const withCb = rows.flatMap((row) => { const contact = byId.get(row.contactId); return contact ? [{ contact, cb: row.at, row }] : []; });
    const byTime = (a: typeof withCb[number], b: typeof withCb[number]) =>
      new Date(a.cb).getTime() - new Date(b.cb).getTime();
    const overdue = withCb.filter((x) => ctDateString(new Date(x.cb)) < today).sort(byTime);
    const dueToday = withCb.filter((x) => ctDateString(new Date(x.cb)) === today).sort(byTime);
    return { overdue, dueToday, rows };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contacts, today, callbackOverride, dealNotes, pipeline, doNotCallIds]);

  /* B15-30 / INV-140 (Captain GO 2026-12-02): cancel ONE property's callback from its row. Asking writes nothing; Keep
     writes nothing. Confirm writes the durable cancellation note for that deal and callback (declared to the server's
     ledger-note guard); only when the contact's single callback field still holds that very time is it moved to the
     soonest other active property callback (or emptied) through the existing Dashboard Set Callback write. */
  const [cancelAsk, setCancelAsk] = useState<string | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState<{ key: string; text: string } | null>(null);
  /* Bones REVISE on 68ec21e: a cancellation whose write was not CONFIRMED stays unresolved (kept in this browser with its
     exact note) until the record settles it; nothing more is sent for that property's callback meanwhile. Notices about
     cancellations -- unresolved, confirmed later, or a contact field that could not be updated -- live ABOVE the list,
     so they stay visible after the property's row disappears. */
  const pendingEnv = String((getRuntimeConfig() as { locationId?: unknown }).locationId ?? "iaos");
  const [pending, setPendingState] = useState<PendingCancel[]>(() => loadPending(pendingEnv));
  /* Written to the browser NOW (not at the next render), from what it holds now (another tab may have changed it). */
  const setPending = (f: (l: PendingCancel[]) => PendingCancel[]): boolean => { const n = f(loadPending(pendingEnv)); const kept = savePending(pendingEnv, n); setPendingState(n); return kept; };
  const [cancelNotices, setCancelNotices] = useState<{ id: string; tone: "warn" | "ok"; text: string }[]>([]);
  const notice = (id: string, tone: "warn" | "ok", text: string) => setCancelNotices((l) => [...l.filter((n) => n.id !== id), { id, tone, text }]);
  const [checking, setChecking] = useState<string | null>(null);
  const fieldStillHolds = (p: PendingCancel) => { const c = contacts?.find((x) => x.id === p.contactId); const v = c ? effectiveCallback(c) : null; return !!v && Date.parse(v) === Date.parse(p.cancelledCallback); };
  /* Read-only reconciliation: whenever this contact's notes are read, an unresolved cancellation found on the record is
     settled as cancelled. One NOT found stays unresolved (an empty read proves nothing). */
  useEffect(() => {
    if (!dealNotes || pending.length === 0) return;
    const landed = pending.filter((p) => dealNotes.has(p.contactId) && pendingLanded(p, dealNotes.get(p.contactId)!));
    if (!landed.length) return;
    setPending((l) => l.filter((p) => !landed.some((x) => pendingKey(x) === pendingKey(p))));
    for (const p of landed) notice(`pending:${pendingKey(p)}`, "ok", `Confirmed: the earlier cancellation of the ${p.property} callback (${formatCallbackTime(p.cancelledCallback)}) is on the record.${fieldStillHolds(p) ? " The contact's callback field in GHL still holds that time; it was not changed." : ""}`);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dealNotes]);
  async function checkPendingCancel(p: PendingCancel) {
    const k = pendingKey(p);
    setChecking(k);
    try {
      const notes = (await ghl.notes.list(p.contactId)).notes ?? [];
      setDealNotes((m) => { const n = new Map(m ?? []); n.set(p.contactId, notes); return n; });
      if (!pendingLanded(p, notes)) notice(`pending:${k}`, "warn", `Still unresolved: the cancellation of the ${p.property} callback (${formatCallbackTime(p.cancelledCallback)}) is not on the record yet. That does not show it was not saved, so nothing is sent again; check again later.`);
    } catch (e) {
      notice(`pending:${k}`, "warn", `Still unresolved: the record could not be read (${(e as Error).message}). Nothing was sent.`);
    } finally { setChecking(null); }
  }
  async function handleCancelDealCallback(c: ContactRow, row: DealCallbackRow, key: string) {
    if (!row.opportunityId) return;
    const cancelledCallback = new Date(row.at).toISOString();
    const entry: PendingCancel = { contactId: c.id, opportunityId: row.opportunityId, property: row.property ?? "this property", cancelledCallback,
      body: formatCallbackCancelNote({ opportunityId: row.opportunityId, at: new Date().toISOString(), cancelledCallback }) };
    const k = pendingKey(entry);
    const held = loadPending(pendingEnv);
    if (held.some((p) => pendingKey(p) === k)) { setPendingState(held); setCancelAsk(null); return; }   // unresolved (here or in another tab): never a second write
    const live = captureAppWriteSession();
    setCancelError(null);
    if (!setPending((l) => [...l, entry])) {                 // kept BEFORE the request leaves, or it does not leave
      setPendingState([]);
      setCancelError({ key, text: "Not cancelled: this browser could not keep a record of the cancellation, so nothing was sent." });
      return;
    }
    setCancelBusy(true);
    try {
      await whileSessionLive(live, explicitCallbackClient.notes.create)(c.id, entry.body);
    } catch (e) {
      setCancelBusy(false);
      setCancelAsk(null);
      if (cancelProvenNotSent(e)) {
        setPending((l) => l.filter((p) => pendingKey(p) !== k));
        setCancelError({ key, text: `Not cancelled: ${(e as Error).message} Nothing was sent.` });
      } else {
        notice(`pending:${k}`, "warn", `Unresolved: the cancellation of the ${entry.property} callback (${formatCallbackTime(cancelledCallback)}) may have been saved (${(e as Error).message}). Nothing will be sent again for it until Check again finds it on the record.`);
      }
      return;
    }
    setPending((l) => l.filter((p) => pendingKey(p) !== k));
    setDealNotes((m) => { const n = new Map(m ?? []); n.set(c.id, [...(n.get(c.id) ?? []), { body: entry.body }]); return n; });
    const plan = contactFieldAfterCancel(callbacks.rows, c.id, effectiveCallback(c), row);
    if (plan.change) {
      try {
        await whileSessionLive(live, explicitCallbackClient.contacts.setCallbackDatetime)(c.id, plan.value);
        setCallbackOverride((p) => ({ ...p, [c.id]: plan.value }));
      } catch (e) {
        notice(`field:${k}`, "warn", `Cancelled for ${entry.property}, but the contact's callback field could not be ${cancelProvenNotSent(e) ? "updated" : "confirmed as updated"} (${(e as Error).message}). Check the contact's callback in GHL before changing it.`);
      }
    }
    setCancelBusy(false);
    setCancelAsk(null);
  }

  /* One callback row: a PROPERTY callback opens that deal and reschedules it in Seller Call's shared scheduler; a
     contact-only callback keeps the existing Dashboard Set Callback popover. */
  function renderCallbackRow({ contact: c, cb, row }: { contact: ContactRow; cb: string; row: DealCallbackRow }, when: "overdue" | "today") {
    const key = `${c.id}|${row.opportunityId ?? "contact"}`;
    const deal = row.opportunityId;
    const dealHref = deal ? `/contacts/${c.id}/seller-call?deal=${encodeURIComponent(deal)}` : null;
    const linkStyle = { display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "11px", fontWeight: 600, padding: "5px 9px", borderRadius: "7px",
      border: "1px solid rgba(30,200,255,0.25)", background: "rgba(30,200,255,0.06)", color: "#1EC8FF", textDecoration: "none" } as const;
    return (
      <Card key={key} tone={when === "overdue" ? "warn" : undefined} style={{ display: "flex", alignItems: "center", gap: "12px", padding: "10px 16px", flexWrap: "wrap" }}>
        <div data-testid={`callback-row-${c.id}-${deal ?? "contact"}`} data-when={when} style={{ display: "contents" }}>
          <CalendarClock size={15} style={{ color: when === "overdue" ? "#F87171" : "#1EC8FF", flexShrink: 0 }} />
          <span style={{ fontSize: "13px", fontWeight: 500, color: "#F1F5F9", minWidth: "150px" }}><ContactLink id={c.id}>{contactName(c)}</ContactLink></span>
          <span data-testid={`callback-property-${c.id}-${deal ?? "contact"}`} style={{ fontSize: "12px", color: "#CBD5E1" }}>{row.property ?? "Contact callback"}</span>
          <span style={{ fontSize: "12px", color: "#64748B" }}>{formatPhone(c.phone) || "—"}</span>
          <span style={when === "overdue"
            ? { fontSize: "11px", fontWeight: 600, padding: "3px 9px", borderRadius: "999px", background: "rgba(239,68,68,0.12)", border: "1px solid rgba(239,68,68,0.35)", color: "#F87171" }
            : { fontSize: "11px", fontWeight: 600, padding: "3px 9px", borderRadius: "999px", background: "rgba(30,200,255,0.12)", border: "1px solid rgba(30,200,255,0.35)", color: "#1EC8FF" }}>
            {when === "overdue" ? "Overdue" : "Today"} — {formatCallbackTime(cb)}
          </span>
          {row.reason ? <span data-testid={`callback-reason-${c.id}-${deal ?? "contact"}`} style={{ fontSize: "11px", color: "#94A3B8" }}>{row.reason}</span> : null}
          {dealHref ? (
            <div style={{ marginLeft: "auto", display: "flex", gap: "8px", alignItems: "center" }}>
              <Link to={dealHref} data-testid={`callback-open-${c.id}-${deal}`} style={linkStyle}><Headphones size={12} /> Open deal</Link>
              <Link to={`${dealHref}&schedule=1`} data-testid={`callback-reschedule-${c.id}-${deal}`} title="Reschedule this property's callback in Seller Call" style={linkStyle}>Reschedule</Link>
              {(() => { const p = pending.find((x) => x.contactId === c.id && x.opportunityId === deal && Date.parse(x.cancelledCallback) === Date.parse(row.at)); return p ? (
                <button type="button" data-testid={`callback-cancel-check-${c.id}-${deal}`} disabled={checking !== null} onClick={() => void checkPendingCancel(p)}
                  title="The cancellation may have been saved; this only reads the record"
                  style={{ fontSize: "11px", fontWeight: 600, padding: "5px 9px", borderRadius: "7px", border: "1px solid rgba(251,191,36,0.5)", background: "transparent", color: "#FCD34D", cursor: "pointer" }}>
                  {checking === pendingKey(p) ? "Checking…" : "Cancellation unresolved — Check again"}
                </button>
              ) : null; })()}
              {pending.some((x) => x.contactId === c.id && x.opportunityId === deal && Date.parse(x.cancelledCallback) === Date.parse(row.at)) ? null : cancelAsk === key ? (
                <span data-testid={`callback-cancel-ask-${c.id}-${deal}`} style={{ display: "inline-flex", gap: "6px", alignItems: "center", fontSize: "11px", color: "#E2E8F0" }}>
                  Cancel the {row.property} callback ({formatCallbackTime(cb)})?
                  <button type="button" data-testid={`callback-cancel-confirm-${c.id}-${deal}`} disabled={cancelBusy} onClick={() => void handleCancelDealCallback(c, row, key)}
                    style={{ fontSize: "11px", fontWeight: 700, padding: "5px 9px", borderRadius: "7px", border: "1px solid rgba(239,68,68,0.5)", background: "rgba(239,68,68,0.12)", color: "#FCA5A5", cursor: "pointer" }}>
                    {cancelBusy ? "Cancelling…" : "Cancel callback"}
                  </button>
                  <button type="button" data-testid={`callback-cancel-keep-${c.id}-${deal}`} disabled={cancelBusy} onClick={() => setCancelAsk(null)}
                    style={{ fontSize: "11px", fontWeight: 600, padding: "5px 9px", borderRadius: "7px", border: "1px solid rgba(148,163,184,0.3)", background: "transparent", color: "#94A3B8", cursor: "pointer" }}>
                    Keep
                  </button>
                </span>
              ) : (
                <button type="button" data-testid={`callback-cancel-${c.id}-${deal}`} onClick={() => { setCancelError(null); setCancelAsk(key); }}
                  title="Cancel this property's callback only; other properties keep theirs"
                  style={{ fontSize: "11px", fontWeight: 600, padding: "5px 9px", borderRadius: "7px", border: "1px solid rgba(148,163,184,0.3)", background: "transparent", color: "#94A3B8", cursor: "pointer" }}>
                  Cancel callback
                </button>
              )}
              {cancelError && cancelError.key === key ? <span role="alert" data-testid={`callback-cancel-error-${c.id}-${deal}`} style={{ fontSize: "11px", color: "#FCD34D" }}>{cancelError.text}</span> : null}
            </div>
          ) : (
            <>
              <Link to={`/contacts/${c.id}/seller-call?resume=callback`} data-testid={`callback-resume-${c.id}`} title="Resume the seller call for this callback" style={{ ...linkStyle, marginLeft: "auto" }}>
                <Headphones size={12} /> Resume call
              </Link>
              <div style={{ position: "relative" }}>
                <button
                  data-testid={`callback-popover-${c.id}`}
                  onClick={(e) => { setCallbackAnchor(e.currentTarget); setCallbackPopoverId((v) => (v === key ? null : key)); setCallbackError(null); }}
                  style={{ fontSize: "12px", fontWeight: 700, padding: "7px 12px", borderRadius: "7px", border: "1px solid rgba(30,200,255,0.35)", background: "rgba(30,200,255,0.12)", color: "#1EC8FF", cursor: "pointer" }}
                >
                  Reschedule
                </button>
                {callbackPopoverId === key && (
                  <AnchoredPopover anchor={callbackAnchor}><CallbackPopover
                    current={cb} saving={callbackSaving} error={callbackError}
                    onSave={(iso) => handleSaveCallback(c.id, iso)}
                    onClear={() => handleSaveCallback(c.id, null)}
                    onClose={() => setCallbackPopoverId(null)}
                  /></AnchoredPopover>
                )}
              </div>
            </>
          )}
        </div>
      </Card>
    );
  }

  // Escalation out (§3 / §4 "Escalation out") — anyone with a live unanswered
  // inbound signal leaves the Lead Queue entirely; they already surface under
  // Waiting on Me §3.1. Seller-form/appointment signals join this set as those
  // reads come online.
  const escalatedContactIds = useMemo(
    () => new Set((unanswered ?? []).map((r) => r.contactId)),
    [unanswered],
  );

  // Lead Queue overdue-in-tier bubble: reuse the mailer digest's own "Overdue"
  // bucket as the "falling behind cadence" signal for BAND 2 ranking.
  const overdueContactIds = useMemo(
    () => new Set((digest?.overdue ?? []).flatMap((g) => g.rows.map((r) => r.contactId))),
    [digest],
  );

  // PB-D49 — a contact is terminal only when EVERY one of its opportunities is
  // in a terminal stage. One non-terminal opportunity keeps it visible. A
  // contact with no opportunity never lands in this Set, so it is never hidden.
  const terminalContactIds = useMemo(() => {
    const byContact = new Map<string, boolean>();
    for (const o of pipeline?.opportunities ?? []) {
      if (!o.contactId) continue; // no contact to hide
      const terminal = TERMINAL_STAGE_IDS.has(o.stageId);
      byContact.set(o.contactId, (byContact.get(o.contactId) ?? true) && terminal);
    }
    return new Set([...byContact].filter(([, allTerminal]) => allTerminal).map(([id]) => id));
  }, [pipeline]);

  // PB-D53 — contacts with at least one Seller Leads opportunity in Seller
  // Follow-Up. ANY such opportunity qualifies — deliberately NOT the
  // all-opportunities rule TERMINAL_STAGE_IDS uses above. One engaged
  // follow-up ends cold outreach; the other opportunities do not undo it.
  const followUpContactIds = useMemo(
    () => new Set(
      (pipeline?.opportunities ?? [])
        .filter((o) => o.contactId && o.stageId === SELLER_FOLLOW_UP_STAGE_ID)
        .map((o) => o.contactId),
    ),
    [pipeline],
  );

  // PB-D53 — the Waiting on Me / Follow Up rows. Derived from
  // followUpContactIds, the SAME Set that excludes these contacts from the
  // Lead Queue, so the section and the exclusion can never disagree about who
  // is in Seller Follow-Up. An id with no matching contact is skipped, not
  // rendered as a blank row.
  const followUpRows = useMemo(() => {
    const byId = new Map((contacts ?? []).map((c) => [c.id, c]));
    const rows = [...followUpContactIds]
      .map((id) => byId.get(id))
      .filter((c): c is ContactRow => !!c && !doNotCallIds.has(c.id))
      .map((c) => ({ contact: c, attempt: effectiveLastAttempt(c) }));
    // Oldest attempt first, never-attempted at the very top — the same
    // ordering principle the Lead Queue's BAND 1 uses.
    return rows.sort((a, b) => {
      if (a.attempt === null && b.attempt === null) return 0;
      if (a.attempt === null) return -1;
      if (b.attempt === null) return 1;
      return new Date(a.attempt).getTime() - new Date(b.attempt).getTime();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contacts, followUpContactIds, attemptOverride]);

  // PB-D54 — ANY scheduled callback, future-dated included. Deliberately NOT
  // the `callbacks` memo above, which splits into overdue/dueToday and DISCARDS
  // future ones: a promised call-back ends cold outreach the moment it is
  // scheduled, not when it falls due.
  /* ── OQ-6 (iii) — the partial-write flag ──────────────────────────────────
     WHAT IT DETECTS. The bell rang — GHL was told a call outcome happened — but
     last_call_attempt did not land, so the row is not greyed and re-surfaces as
     though the call never happened. The disposition sequence writes the attempt
     BEFORE the bell and does not gate the bell on it (OQ-6(a): withholding for a
     failed attempt turns one failure into two), so this is the only thing that
     surfaces that state.

     PRECISE-FIRST, via effectiveLastAttempt — the same convention every other
     attempt read on this page uses. Inventing a second one here would be how the
     two drift.

     O1 IS LOAD-BEARING, NOT DECORATIVE. The event time is the NEWER of the
     session override and the fetched dispositionAt. Without the override this
     flag is silent inside the ~11-105s listAll convergence window — which is
     exactly the interval a just-failed attempt lives in. The override is written
     only AFTER a confirmed bell, so a withheld bell records nothing and this
     stays correctly silent.

     `void` on the two closure-reached dependencies rather than a lint
     suppression. This file already carries three exhaustive-deps suppressions —
     on the digest memo, the follow-up-rows memo and callbackScheduledContactIds
     — because callbackOverride and attemptOverride are reached through closures
     the linter cannot follow, so it reads those dependencies as spurious.
     Exclusion #3's session-currency silently rests on one of them: delete that
     suppression while tidying and the exclusion stops updating in-session, with
     nothing failing loudly. The `void nowTick` idiom in leadQueue is the
     convention that avoids all of it, and it is what this uses.
     (Named by what they annotate, not by line number — line numbers in comments
     rot, and this file's own history has an instance of exactly that.) */
  const dispositionOverrides = useMemo(() => {
    void nowTick;                       // re-read and prune on the existing 60s tick
    return readOverrides(sessionStore(), Date.now());
  }, [nowTick]);

  /* B14-12 recording-only (Jess, 2026-10-02): where each contact's LATEST
     call result places it (call-log-queue.ts). READ-ONLY. Results no longer
     move stages or phone status, so the queue reads the result itself.
     `void callbackOverride`: reached through effectiveCallback. */
  const callLogPlacementById = useMemo(() => {
    void nowTick;
    void callbackOverride;
    const out = new Map<string, CallLogPlacement>();
    const now = Date.now();
    for (const c of contacts ?? []) {
      const result = effectiveDisposition(c.callDisposition, c.dispositionAt, dispositionOverrides[c.id], now);
      out.set(c.id, callLogPlacement(result, !!effectiveCallback(c)));
    }
    return out;
  }, [contacts, dispositionOverrides, callbackOverride, nowTick]);

  /** Answered or Follow Up, no callback set: kept visible so the next step isn't lost. */
  const needsNextStepRows = useMemo(() => {
    void attemptOverride;               // reached through effectiveLastAttempt
    const rows = (contacts ?? [])
      .filter((c) => callLogPlacementById.get(c.id) === "needs_next_step"
        && !terminalContactIds.has(c.id) && !followUpContactIds.has(c.id) && !doNotCallIds.has(c.id))
      .map((c) => ({
        contact: c,
        result: effectiveDisposition(c.callDisposition, c.dispositionAt, dispositionOverrides[c.id], Date.now()) ?? "",
        attempt: effectiveLastAttempt(c),
      }));
    return rows.sort((a, b) => (a.attempt ? new Date(a.attempt).getTime() : 0) - (b.attempt ? new Date(b.attempt).getTime() : 0));
  }, [contacts, callLogPlacementById, terminalContactIds, followUpContactIds, dispositionOverrides, attemptOverride, doNotCallIds]);

  /** contactId -> the disposition label to name in the badge. */
  const partialWriteContactIds = useMemo(() => {
    void nowTick;                       // recency is clock-dependent
    void attemptOverride;               // reached through effectiveLastAttempt
    const out = new Map<string, string>();
    const now = Date.now();
    for (const c of contacts ?? []) {
      const ov = dispositionOverrides[c.id];
      const label = effectiveDisposition(c.callDisposition, c.dispositionAt, ov, now);
      if (!label) continue;             // no disposition recorded from either source

      const fetchedMs = c.dispositionAt ? Date.parse(c.dispositionAt) : NaN;
      const overrideMs = ov ? Date.parse(ov.at) : NaN;
      const eventMs = Math.max(
        Number.isNaN(fetchedMs) ? -Infinity : fetchedMs,
        Number.isNaN(overrideMs) ? -Infinity : overrideMs,
      );
      if (!Number.isFinite(eventMs)) continue;

      // Recency reuses RESURFACE_HOURS rather than inventing a constant: past
      // that window a failed attempt has no queue consequence distinguishable
      // from a successful one, because the row bands as stale either way.
      // ⚠ That justification does NOT hold for Do Not Call, whose condition
      // waits rather than decaying. DNC ships in Tranche B and must settle its
      // own recency bound instead of inheriting this one.
      if (now - eventMs >= RESURFACE_HOURS * 3_600_000) continue;

      const attempt = effectiveLastAttempt(c);
      const attemptMs = attempt ? Date.parse(attempt) : NaN;
      if (Number.isNaN(attemptMs) || eventMs - attemptMs > PARTIAL_WRITE_TOLERANCE_MS) {
        out.set(c.id, label);
      }
    }
    return out;
  }, [contacts, dispositionOverrides, attemptOverride, nowTick]);

  const callbackScheduledContactIds = useMemo(
    () => new Set((contacts ?? []).filter((c) => effectiveCallback(c)).map((c) => c.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [contacts, callbackOverride],
  );

  // PB-D54 — an offer is out and the next move is theirs. Derived from the
  // existing offersAwaiting collection so the two can never disagree.
  const offersAwaitingContactIds = useMemo(
    () => new Set(offersAwaiting.map((row) => row.contact.id)),
    [offersAwaiting],
  );

  // PB-D54 — the six cold-outreach exclusion predicates, unioned once. Lead
  // Queue is conceptually the Cold Call Queue: contacts not yet successfully
  // spoken with, whose primary phone is not known invalid. Leaving it means
  // cold prospecting stops, NOT that calling stops.
  //   1. escalated        — live unanswered inbound (Waiting on Me §3.1)
  //   2. terminal         — ALL opportunities terminal (PB-D49)
  //   3. callback         — any scheduled callback, future included
  //   4. offer awaiting   — offer sent, response pending
  //   5. Seller Follow-Up — engaged, worked by hand (PB-D53)
  //   6. Incorrect Number — phoneStatus EXACTLY that. "" and "Callable" do NOT
  //      exclude; "" is the normal state for almost every contact.
  const coldOutreachExcludedIds = useMemo(() => {
    const out = new Set<string>([
      ...escalatedContactIds,
      ...terminalContactIds,
      ...callbackScheduledContactIds,
      ...offersAwaitingContactIds,
      ...followUpContactIds,
    ]);
    for (const c of contacts ?? []) {
      if (c.phoneStatus === "Incorrect Number") out.add(c.id);
      // 7. B14-12 call log — the latest result leaves the cold-call queue.
      if (callLogPlacementById.get(c.id) && callLogPlacementById.get(c.id) !== "cold") out.add(c.id);
      // 8. B14-12 Do Not Call — GHL Call channel suppressed.
      if (doNotCallIds.has(c.id)) out.add(c.id);
    }
    return out;
  }, [contacts, escalatedContactIds, terminalContactIds, callbackScheduledContactIds, offersAwaitingContactIds, followUpContactIds, callLogPlacementById, doNotCallIds]);

  const leadQueue = useMemo<LeadRow[]>(() => {
    void nowTick; // re-derive bands as clock advances past RESURFACE_HOURS
    const rows: LeadRow[] = (contacts ?? [])
      .filter((c) => c.phone?.trim() && !coldOutreachExcludedIds.has(c.id))
      .map((c) => {
        const attempt = effectiveLastAttempt(c);
        return {
          contact: c,
          tier: getBucketTag(c),
          overdueMailer: overdueContactIds.has(c.id),
          attempt,
          band: getBand(attempt),
        };
      });

    return rows.sort((a, b) => {
      if (a.band !== b.band) return a.band - b.band;
      if (a.band !== 2) {
        // BAND 1 (attempted, no response) and BAND 3 (freshly attempted):
        // oldest attempt first — in BAND 3 this also means "closest to un-greying" on top.
        return new Date(a.attempt!).getTime() - new Date(b.attempt!).getTime();
      }
      // BAND 2 — never-attempted: tier + score, mailer-cadence-overdue bubbles to tier top.
      const tierDiff = TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier);
      if (tierDiff !== 0) return tierDiff;
      if (a.overdueMailer !== b.overdueMailer) return a.overdueMailer ? -1 : 1;
      return (b.contact.combinedScore ?? -1) - (a.contact.combinedScore ?? -1);
    });
  }, [contacts, coldOutreachExcludedIds, overdueContactIds, attemptOverride, nowTick]);

  /* B15-19 (INV-128; Spock hosted finding "Showing 1 of 1 — scroll for the rest."): the scroll instruction is shown
     only when the Lead Queue list really overflows its box -- measured on the element, again whenever the queue or
     the box size changes. Not a count rule: the box also holds the header, so its last rows can already be hidden
     at fewer than RESURFACE_VISIBLE_ROWS. Display only; the queue itself is unchanged. */
  const leadListRef = useRef<HTMLDivElement | null>(null);
  const [leadListOverflows, setLeadListOverflows] = useState(false);
  useLayoutEffect(() => {
    const el = leadListRef.current;
    if (!el) { setLeadListOverflows(false); return; }
    const measure = () => setLeadListOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [leadQueue]);

  // PB-D50 — a contact who texted STOP. Matched on message, never on status
  // and never on the top-level dnd boolean, which reads false even for a
  // permanent STOP_KEYWORD entry.
  const optedOutContactIds = useMemo(
    () =>
      new Set(
        (contacts ?? [])
          .filter((c) =>
            OPT_OUT_CHANNELS.some((ch) => c.dndSettings?.[ch]?.message === "STOP_KEYWORD"),
          )
          .map((c) => c.id),
      ),
    [contacts],
  );

  // PB-D49/PB-D50 — render source for §3.1. escalatedContactIds above
  // deliberately keeps deriving from the UNFILTERED unanswered array, so
  // hiding a contact here never returns it to the Lead Queue.
  const visibleUnanswered = useMemo(
    () =>
      (unanswered ?? []).filter(
        (r) => !terminalContactIds.has(r.contactId) && !optedOutContactIds.has(r.contactId),
      ),
    [unanswered, terminalContactIds, optedOutContactIds],
  );

  const bucketCounts = useMemo(() => {
    /* B15-16: every contact is still counted; one without a temperature tag is counted as Not scored, not Low. */
    const counts: Record<DisplayTier, number> = { hot: 0, warm: 0, low: 0, unscored: 0 };
    (contacts ?? []).forEach((c) => counts[displayTier(c)]++);
    return counts;
  }, [contacts]);

  /* B15-19 (F6/F26): the stage pills, plus the deals no configured stage
     holds (Pipeline lists them as "Unknown"), so the pills account for
     every deal this Dashboard read loaded instead of silently dropping
     some. Pipeline's own read is a separate snapshot and may differ. */
  const stageAcct = useMemo(
    () => (pipeline ? stageAccounting(pipeline.stages, pipeline.opportunities) : null),
    [pipeline],
  );
  const stageCounts = stageAcct?.stages ?? [];

  /* B15-19 (F7/F26): what the tier pills and the Lead Queue leave out, from
     the same data and the same Lead Queue conditions. Display only. */
  const untaggedLow = useMemo(() => untaggedTemperatureCount(contacts ?? [], TIER_ORDER), [contacts]);
  const coverage = useMemo(
    () => (contacts && pipeline ? dealCoverage(contacts, pipeline.opportunities) : null),
    [contacts, pipeline],
  );
  const coldCall = useMemo(
    () => coldCallAccounting(contacts ?? [], coldOutreachExcludedIds),
    [contacts, coldOutreachExcludedIds],
  );

  // The note IS the attempt (spec §5). Empty/whitespace-only notes are not an
  // attempt and do nothing on blur. Note-save and attempt-marker are two
  // separate GHL calls — if the second fails, the note (already saved) is not
  // rolled back; the row just doesn't grey until the marker write succeeds.
  async function handleNoteBlur(contactId: string) {
    const text = (draftNotes[contactId] ?? "").trim();
    if (!text || savingIds.has(contactId)) return;

    // B15-29 D2 r6, Bones I1: see handleSaveCallback. A stale completion keeps the draft, shows nothing and never
    // marks the attempt; only this save's own "Saving…" marker is released (finally).
    const live = captureAppWriteSession();
    setSavingIds((s) => new Set(s).add(contactId));
    setSaveError((prev) => { const next = { ...prev }; delete next[contactId]; return next; });

    try {
      await ghl.notes.create(contactId, text);
      if (!live()) return;
      setDraftNotes((prev) => ({ ...prev, [contactId]: "" }));

      const nowIso = new Date().toISOString();
      try {
        await whileSessionLive(live, (id: string, at: string) => ghl.contacts.setLastCallAttempt(id, at))(contactId, nowIso);
        if (!live()) return;
        setAttemptOverride((prev) => ({ ...prev, [contactId]: nowIso }));
      } catch (e) {
        if (!live()) return;
        setSaveError((prev) => ({
          ...prev, [contactId]: `Note saved, but couldn't mark attempted: ${(e as Error).message}`,
        }));
      }
    } catch (e) {
      if (!live()) return;
      setSaveError((prev) => ({ ...prev, [contactId]: (e as Error).message }));
    } finally {
      setSavingIds((s) => { const next = new Set(s); next.delete(contactId); return next; });
    }
  }

  if (error) {
    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "300px", gap: "12px" }}>
        <AlertCircle size={32} style={{ color: "#EF4444" }} />
        <p style={{ color: "#F87171", fontWeight: 500 }}>Failed to load dashboard</p>
        <p style={{ color: "#64748B", fontSize: "13px", maxWidth: "400px", textAlign: "center" }}>{error}</p>
      </div>
    );
  }

  return (
    <div>
      {/* Page header */}
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "4px", flexWrap: "wrap" }}>
        <h1 style={{ fontSize: "22px", fontWeight: 600, color: "#F1F5F9", fontFamily: "Space Grotesk, sans-serif", margin: 0 }}>
          Dashboard
        </h1>
        {newSince !== null && newSince > 0 && (
          <span style={{
            fontSize: "11px", fontWeight: 600, padding: "2px 9px", borderRadius: "999px",
            background: "rgba(30,200,255,0.12)", border: "1px solid rgba(30,200,255,0.35)", color: "#1EC8FF",
          }}>
            +{newSince} new since last visit
          </span>
        )}
      </div>
      <p style={{ fontSize: "11px", color: "#334155", margin: "0 0 18px" }}>
        What needs your attention today.
      </p>

      {/* Pipeline Health strip — moved to the very top: glanceable status nobody would scroll for.
          Deliberately NOT capped by CONTENT_MAX_WIDTH — needs more room than the other sections to
          stay on one row. At normal-or-wider windows the full pill set (~1800px) fits with room to
          spare; on a narrowed window it wraps to a second line (no horizontal scrollbar anywhere). */}
      <div style={{ marginBottom: "28px" }}>
        <SectionHeading>Pipeline Health</SectionHeading>
        <div style={{
          display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center",
          background: "#0D1B3E", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "10px", padding: "10px 14px",
        }}>
          <span style={{ fontSize: "11px", color: "#64748B" }}>Contacts by temperature</span>
          {(Object.keys(bucketCounts) as DisplayTier[]).filter((tier) => tier !== "unscored" || bucketCounts.unscored > 0).map((tier) => (
            <span key={tier} data-testid={`dashboard-tier-count-${tier}`} style={{
              display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "11px", fontWeight: 600,
              padding: "4px 10px", borderRadius: "999px",
              background: `${TIER_COLOR[tier]}1A`, border: `1px solid ${TIER_COLOR[tier]}44`, color: TIER_COLOR[tier],
            }}>
              {TIER_LABEL[tier]} {loading ? "…" : bucketCounts[tier]}
            </span>
          ))}
          <span style={{ width: "1px", height: "16px", background: "rgba(255,255,255,0.1)", margin: "0 4px" }} />
          <span style={{ fontSize: "11px", color: "#64748B" }}>Deals by stage</span>
          {stageCounts.map(({ stage, count }) => (
            <span key={stage.id} style={{
              display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "11px", fontWeight: 500,
              padding: "4px 10px", borderRadius: "999px",
              background: `${STAGE_COLOR[stage.name] ?? "#475569"}14`,
              border: `1px solid ${STAGE_COLOR[stage.name] ?? "#475569"}33`,
              color: STAGE_COLOR[stage.name] ?? "#94A3B8",
            }}>
              {stage.name} {count}
            </span>
          ))}
          {stageAcct && stageAcct.otherStage > 0 && (
            <span data-testid="dashboard-other-stage" style={{
              display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "11px", fontWeight: 500,
              padding: "4px 10px", borderRadius: "999px",
              background: "#47556914", border: "1px solid #47556933", color: "#94A3B8",
            }}>
              Other stage {stageAcct.otherStage}
            </span>
          )}
        </div>
        {/* B15-19: what the two halves of the strip count, and how they relate. */}
        {!loading && coverage && (
          <p data-testid="dashboard-count-notes" style={{ fontSize: "11px", color: "#475569", margin: "6px 0 0" }}>
            Temperature counts every loaded contact{untaggedLow > 0 ? `; Not scored is ${untaggedLow.toLocaleString()} with no temperature tag yet` : ""}.
            {" "}Stages count the loaded Seller Leads deals: {dealCoverageText(coverage)}
          </p>
        )}
      </div>

      {/* 1. To Do Items (left) + Congrats (right) */}
      <div style={{ display: "flex", gap: "24px", alignItems: "flex-start", flexWrap: "wrap", marginBottom: "20px" }}>
        <div>
          <SectionHeading>To Do Items</SectionHeading>
          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
            <Tile
              icon={Clock} label="Tasks due today" count={tasksDueToday.length} loading={loading}
              expanded={expanded === "tasks"} onClick={() => setExpanded((v) => (v === "tasks" ? null : "tasks"))}
            />
            <Tile
              icon={FileCheck} label="Offers to review" count={offersToReview.length} loading={loading}
              expanded={expanded === "offers"} onClick={() => setExpanded((v) => (v === "offers" ? null : "offers"))}
            />
            <Tile icon={MailIcon} label="Mailers ready this week" count={digest?.totals.ready ?? 0} loading={loading} href="/mailers" />
          </div>
        </div>

        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "10px" }}>
            <PartyPopper size={15} style={{ color: "#22C55E" }} />
            <h2 style={{ fontSize: "15px", fontWeight: 600, color: "#F1F5F9", margin: 0, fontFamily: "Space Grotesk, sans-serif" }}>
              Sales
            </h2>
          </div>
          <div style={{ display: "flex", gap: "10px" }}>
            <CongratsStat label="This Month" value={0} />
            <CongratsStat label="YTD" value={0} />
          </div>
        </div>
      </div>

      {expanded === "tasks" && (
        <Card style={{ marginBottom: "20px" }}>
          {tasksDueToday.length === 0 ? (
            <p style={{ fontSize: "12px", color: "#334155", margin: 0 }}>Nothing due today.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              {tasksDueToday.map((r) => (
                <div key={r.taskId} style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "12px" }}>
                  <span style={{ color: "#F1F5F9", fontWeight: 500, minWidth: "140px" }}><ContactLink id={r.contactId}>{r.contactName || UNNAMED_CONTACT}</ContactLink></span>
                  <span style={{ color: "#64748B" }}>{r.address || "—"}</span>
                  <span style={{ marginLeft: "auto", color: "#475569" }}>{r.tier[0].toUpperCase()}{r.tier.slice(1)} · {r.mailerType} · Touch {r.touchNumber}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {expanded === "offers" && (
        <Card style={{ marginBottom: "20px" }}>
          {/* B15-19 (F8): counted per contact, not per deal. */}
          <p data-testid="dashboard-offers-to-review-definition" style={{ fontSize: "11px", color: "#475569", margin: "0 0 8px" }}>
            Contacts with an offer amount saved on a deal and not yet tagged offer-made. Sent offers are under Offers Awaiting Response.
          </p>
          {offersToReview.length === 0 ? (
            <p style={{ fontSize: "12px", color: "#334155", margin: 0 }}>No saved offers awaiting send.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              {offersToReview.map((c) => (
                <div key={c.id} style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "12px" }}>
                  <span style={{ color: "#F1F5F9", fontWeight: 500, minWidth: "140px" }}><ContactLink id={c.id}>{contactName(c)}</ContactLink></span>
                  <span style={{ color: "#64748B" }}>{formatAddress(c)}</span>
                  <TierBadge tier={displayTier(c)} />
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* 3. Waiting on Me — anyone who has engaged, above the Lead Queue */}
      <SectionHeading>Waiting on Me</SectionHeading>
      <div style={{ marginBottom: "28px", maxWidth: CONTENT_MAX_WIDTH }}>
        {/* 3.1 Unanswered inbound — HIGHEST priority, top of the entire queue */}
        <SectionHeading count={visibleUnanswered.length}>Unanswered Inbound</SectionHeading>
        <p style={{ fontSize: "11px", color: "#334155", margin: "-4px 0 10px" }}>
          Oldest unanswered reply first — the seller ignored longest is closest to giving up.
        </p>
        {loading ? (
          <Card tone="muted" style={{ marginBottom: "10px" }}>
            <p style={{ fontSize: "12px", color: "#334155", margin: 0 }}>Loading…</p>
          </Card>
        ) : visibleUnanswered.length === 0 ? (
          <Card tone="muted" style={{ marginBottom: "10px", display: "flex", gap: "10px", alignItems: "flex-start" }}>
            <Inbox size={16} style={{ color: "#475569", marginTop: "1px", flexShrink: 0 }} />
            <p style={{ fontSize: "12px", color: "#64748B", margin: 0 }}>No unanswered inbound replies right now.</p>
          </Card>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "10px" }}>
            {visibleUnanswered.map((r) => {
              const days = Math.floor((Date.now() - r.lastMessageDate) / 86_400_000);
              return (
                <Card key={r.conversationId} style={{ display: "flex", alignItems: "center", gap: "12px", padding: "10px 16px" }}>
                  <Inbox size={15} style={{ color: "#F59E0B", flexShrink: 0 }} />
                  <span style={{ fontSize: "13px", fontWeight: 500, color: "#F1F5F9", minWidth: "150px" }}>
                    <ContactLink id={r.contactId}>{displayContactName(r.contactName)}</ContactLink>
                  </span>
                  <span style={{ fontSize: "12px", color: "#64748B", whiteSpace: "nowrap" }}>
                    {formatPhone(r.phone) || r.email || "—"}
                  </span>
                  <span style={{ fontSize: "12px", color: "#94A3B8", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                    {/* B15-08: the latest inbound message from the thread's own source; an older response falls back to F51. */}
                    {r.latestInbound ? <InboundPreview li={r.latestInbound} testId={`unanswered-preview-${r.conversationId}`} /> : <>{r.preview || <em style={{ color: "#334155" }}>{NO_MESSAGE_TEXT}</em>}</>}
                  </span>
                  {/* B15-08 (Spock G5 finding 2): the row says "open the conversation" -- this opens THAT conversation, through
                      the existing Conversations route, by the row's own GHL conversation id (the same id the thread list carries). */}
                  <Link to={`/conversations?conversation=${encodeURIComponent(r.conversationId)}`} data-testid={`unanswered-open-${r.conversationId}`}
                    title="Open this conversation"
                    style={{ flexShrink: 0, fontSize: "11px", fontWeight: 600, padding: "3px 9px", borderRadius: "7px", border: "1px solid rgba(30,200,255,0.25)", background: "rgba(30,200,255,0.06)", color: "#1EC8FF", textDecoration: "none", whiteSpace: "nowrap" }}>
                    Open conversation
                  </Link>
                  <span style={{
                    marginLeft: "auto", fontSize: "11px", fontWeight: 600, padding: "3px 9px", borderRadius: "999px",
                    background: "rgba(245,158,11,0.12)", border: "1px solid rgba(245,158,11,0.35)", color: "#F59E0B",
                    whiteSpace: "nowrap",
                  }}>
                    waiting {days}d
                  </span>
                </Card>
              );
            })}
          </div>
        )}

        {/* 3.2 Callbacks — scheduling (writing callback_datetime) is Phase 3 */}
        {finishedCall ? (
          /* B15-30 / INV-140 (Captain 2026-12-02): the call just finished on Seller Call -- seller, property, what was
             actually recorded, and the way back into that deal. Read-only; carried in navigation state. */
          <Card style={{ marginBottom: "12px", border: "1px solid rgba(30,200,255,0.45)", padding: "12px 16px" }}>
            <div data-testid="finished-call" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "12px" }}>
              <span style={{ fontSize: "12px", fontWeight: 700, color: "#1EC8FF" }}>Call finished</span>
              <span data-testid="finished-call-seller" style={{ fontSize: "13px", color: "#F1F5F9", fontWeight: 600 }}>{finishedCall.seller}</span>
              <span data-testid="finished-call-property" style={{ fontSize: "12px", color: "#94A3B8" }}>{finishedCall.property}</span>
              <span data-testid="finished-call-outcome" style={{ fontSize: "12px", color: "#E2E8F0" }}>{
                finishedCall.result.kind === "declined" ? "Call notes saved. No callback: the seller declined."
                : finishedCall.result.kind === "already" ? `Call notes saved. Callback already scheduled: ${formatCallbackCT(finishedCall.result.at)}.`
                : `Call notes saved. Callback scheduled: ${formatCallbackCT(finishedCall.result.at)}.`}</span>
              <Link to={finishedCall.href} data-testid="finished-call-open" style={{ marginLeft: "auto", fontSize: "11px", fontWeight: 600, padding: "5px 9px", borderRadius: "7px", border: "1px solid rgba(30,200,255,0.25)", background: "rgba(30,200,255,0.06)", color: "#1EC8FF", textDecoration: "none" }}>
                Open deal
              </Link>
            </div>
          </Card>
        ) : null}
        <SectionHeading count={callbacks.overdue.length + callbacks.dueToday.length}>Callbacks</SectionHeading>
        {/* Cancellation notices sit OUTSIDE the list: they stay visible when the property's row is gone (Bones REVISE on 68ec21e). */}
        {pending.length || cancelNotices.length ? (
          <div data-testid="callback-cancel-notices" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            {pending.map((p) => (
              <div key={pendingKey(p)} role="alert" data-testid={`callback-cancel-pending-${p.contactId}-${p.opportunityId}`}
                style={{ fontSize: "12px", color: "#FCD34D", background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.35)", borderRadius: "8px", padding: "6px 10px", display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
                <span>{(cancelNotices.find((n) => n.id === `pending:${pendingKey(p)}`)?.text) ?? `Unresolved: the cancellation of the ${p.property} callback (${formatCallbackTime(p.cancelledCallback)}) may have been saved. Nothing is sent again until Check again finds it on the record.`}</span>
                <button type="button" data-testid={`callback-cancel-pending-check-${p.contactId}-${p.opportunityId}`} disabled={checking !== null} onClick={() => void checkPendingCancel(p)}
                  style={{ fontSize: "11px", fontWeight: 600, padding: "4px 8px", borderRadius: "6px", border: "1px solid rgba(251,191,36,0.5)", background: "transparent", color: "#FCD34D", cursor: "pointer" }}>
                  {checking === pendingKey(p) ? "Checking…" : "Check again"}
                </button>
              </div>
            ))}
            {cancelNotices.filter((n) => !pending.some((p) => n.id === `pending:${pendingKey(p)}`)).map((n) => (
              <div key={n.id} role={n.tone === "warn" ? "alert" : "status"} data-testid={`callback-cancel-notice-${n.id.split(":")[0]}`}
                style={{ fontSize: "12px", color: n.tone === "warn" ? "#FCD34D" : "#6EE7B7", background: n.tone === "warn" ? "rgba(251,191,36,0.08)" : "rgba(16,185,129,0.08)", borderRadius: "8px", padding: "6px 10px", display: "flex", gap: "10px", alignItems: "center" }}>
                <span>{n.text}</span>
                <button type="button" onClick={() => setCancelNotices((l) => l.filter((x) => x.id !== n.id))} style={{ fontSize: "11px", background: "transparent", border: "none", color: "#94A3B8", cursor: "pointer" }}>Dismiss</button>
              </div>
            ))}
          </div>
        ) : null}

        {callbacks.overdue.length === 0 && callbacks.dueToday.length === 0 ? (
          <Card tone="muted" style={{ marginBottom: "10px", display: "flex", gap: "10px", alignItems: "flex-start" }}>
            <CalendarClock size={16} style={{ color: "#475569", marginTop: "1px", flexShrink: 0 }} />
            <p style={{ fontSize: "12px", color: "#64748B", margin: 0 }}>No callbacks scheduled.</p>
          </Card>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "10px" }}>
            {dealNotesFailed.length ? (
              <div data-testid="callback-notes-unread" style={{ fontSize: "11px", color: "#FBBF24" }}>
                Could not read property callbacks for {dealNotesFailed.length} contact{dealNotesFailed.length === 1 ? "" : "s"}; their contact callback is shown instead.
              </div>
            ) : null}
            {callbacks.overdue.map((item) => renderCallbackRow(item, "overdue"))}
            {callbacks.dueToday.map((item) => renderCallbackRow(item, "today"))}
          </div>
        )}

        {/* 3.2a Needs Next Step — B14-12 recording-only. The latest call result is
            Spoke with Seller or Follow Up and no callback is set, so the contact
            is out of the Lead Queue but not lost. READ-ONLY: no write path; the
            next step (Set Callback or the next call) happens on the contact page.
            Leaves this list once a callback exists or a newer result is logged. */}
        <SectionHeading count={needsNextStepRows.length}>Needs Next Step</SectionHeading>
        {needsNextStepRows.length === 0 ? (
          <Card tone="muted" style={{ marginBottom: "10px", display: "flex", gap: "10px", alignItems: "flex-start" }}>
            <PhoneCall size={16} style={{ color: "#475569", marginTop: "1px", flexShrink: 0 }} />
            <p style={{ fontSize: "12px", color: "#64748B", margin: 0 }}>No answered calls waiting on a next step.</p>
          </Card>
        ) : (
          <div data-testid="needs-next-step" style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "10px" }}>
            {needsNextStepRows.map(({ contact: c, result, attempt }) => (
              <Card key={c.id} style={{ display: "flex", alignItems: "center", gap: "12px", padding: "10px 16px" }}>
                <PhoneCall size={15} style={{ color: "#FBBF24", flexShrink: 0 }} />
                <span style={{ fontSize: "13px", fontWeight: 500, color: "#F1F5F9", minWidth: "150px" }}><ContactLink id={c.id}>{contactName(c)}</ContactLink></span>
                <span style={{ fontSize: "11px", fontWeight: 600, padding: "3px 9px", borderRadius: "999px", background: "rgba(251,191,36,0.10)", border: "1px solid rgba(251,191,36,0.35)", color: "#FBBF24" }}>{result}</span>
                <span style={{ fontSize: "12px", color: "#64748B" }}>{attempt ? `Last touch ${relativeTime(attempt)}` : "No touch recorded"}</span>
                <Link to={`/contacts/${c.id}`} title="Set a callback or log the next call"
                  style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "11px", fontWeight: 600, padding: "5px 9px", borderRadius: "7px", border: "1px solid rgba(30,200,255,0.25)", background: "rgba(30,200,255,0.06)", color: "#1EC8FF", textDecoration: "none" }}>
                  <ExternalLink size={12} /> Set next step
                </Link>
              </Card>
            ))}
          </div>
        )}

        {/* 3.2b Follow Up — PB-D53. Contacts whose Seller Leads opportunity sits in
            Seller Follow-Up: engaged, worked by hand, and deliberately OUT of the
            Lead Queue (PB-D54). READ-ONLY — this section adds NO write path of any
            kind: no note, no last_call_attempt, no callback. The Call button is a
            tab hop to GHL's dialer, same as the Lead Queue's; it places no call
            from this app and greys nothing. No due date, no reminder state, no
            reschedule or removal control — a contact stays here while GHL holds
            the opportunity in that stage, and leaves when GHL moves it. */}
        <SectionHeading count={followUpRows.length}>Follow Up</SectionHeading>
        {followUpRows.length === 0 ? (
          <Card tone="muted" style={{ marginBottom: "10px", display: "flex", gap: "10px", alignItems: "flex-start" }}>
            <PhoneCall size={16} style={{ color: "#475569", marginTop: "1px", flexShrink: 0 }} />
            <p style={{ fontSize: "12px", color: "#64748B", margin: 0 }}>No contacts in follow-up right now.</p>
          </Card>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginBottom: "10px" }}>
            {followUpRows.map(({ contact: c, attempt }) => (
              <Card key={c.id} style={{ display: "flex", alignItems: "center", gap: "12px", padding: "10px 16px" }}>
                <PhoneCall size={15} style={{ color: "#1EC8FF", flexShrink: 0 }} />
                <span style={{ fontSize: "13px", fontWeight: 500, color: "#F1F5F9", minWidth: "150px" }}><ContactLink id={c.id}>{contactName(c)}</ContactLink></span>
                <span style={{ fontSize: "12px", color: "#64748B" }}>{formatPhone(c.phone) || "—"}</span>
                <span style={{ fontSize: "12px", color: attempt ? "#F59E0B" : "#334155" }}>
                  {attempt ? `Attempted ${relativeTime(attempt)}` : "Not yet contacted"}
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", marginLeft: "auto" }}>
                  <button
                    onClick={() => window.open(ghlContactDetailUrl(c.id), "_blank", "noopener,noreferrer")}
                    title="Open in GHL to call"
                    style={{
                      display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "11px", fontWeight: 600,
                      padding: "5px 9px", borderRadius: "7px", border: "1px solid rgba(30,200,255,0.25)",
                      background: "rgba(30,200,255,0.06)", color: "#1EC8FF", cursor: "pointer",
                    }}
                  >
                    <PhoneCall size={12} /> Call
                  </button>
                  {/* B8-05 / INV-48 — Follow Up is the dashboard's own
                      call-oriented queue, so it is the appropriate existing
                      entry point for the Seller Call Workspace. Read-only
                      Link, same pattern as Open workspace beside it. */}
                  <Link
                    to={`/contacts/${c.id}/seller-call`}
                    title="Start or resume the seller call"
                    style={{
                      display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "11px", fontWeight: 600,
                      padding: "5px 9px", borderRadius: "7px", border: "1px solid rgba(30,200,255,0.25)",
                      background: "rgba(30,200,255,0.06)", color: "#1EC8FF", textDecoration: "none",
                    }}
                  >
                    <Headphones size={12} /> Seller Call
                  </Link>
                  <Link
                    to={`/contacts/${c.id}`}
                    title="Open workspace"
                    style={{
                      display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "11px", fontWeight: 600,
                      padding: "5px 9px", borderRadius: "7px", border: "1px solid rgba(30,200,255,0.25)",
                      background: "rgba(30,200,255,0.06)", color: "#1EC8FF", textDecoration: "none",
                    }}
                  >
                    <ExternalLink size={12} /> Open workspace
                  </Link>
                </div>
              </Card>
            ))}
          </div>
        )}

        {/* 3.3 Offers awaiting seller response — read signal, implemented */}
        <SectionHeading count={offersAwaiting.length}>Offers Awaiting Response</SectionHeading>
        {/* B15-19 (F8): this and "Offers to review" count different things. */}
        <p data-testid="dashboard-offers-awaiting-definition" style={{ fontSize: "11px", color: "#475569", margin: "-4px 0 8px" }}>
          Deals in Seller Offer Sent whose contact is tagged offer-made. A saved offer not yet sent is under Offers to review.
        </p>
        {offersAwaiting.length === 0 ? (
          <Card tone="muted">
            <p style={{ fontSize: "12px", color: "#334155", margin: 0 }}>No offers currently sitting in Seller Offer Sent.</p>
          </Card>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {offersAwaiting.map(({ opportunity, contact }) => (
              <Card key={opportunity.id} style={{ display: "flex", alignItems: "center", gap: "12px", padding: "10px 16px" }}>
                <span style={{ fontSize: "13px", fontWeight: 500, color: "#F1F5F9", minWidth: "160px" }}><ContactLink id={contact.id}>{contactName(contact)}</ContactLink></span>
                <span style={{ fontSize: "12px", color: "#64748B" }}>{formatAddress(contact)}</span>
                <span style={{
                  marginLeft: "auto", fontSize: "11px", fontWeight: 600, padding: "3px 9px", borderRadius: "999px",
                  background: "rgba(139,92,246,0.12)", border: "1px solid rgba(139,92,246,0.35)", color: "#A78BFA",
                }}>
                  Offer Sent — awaiting response
                </span>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* 4. Lead Queue (renamed from Call Queue) — cold outreach, the long list at the bottom */}
      <SectionHeading count={leadQueue.length} href="/contacts">Lead Queue</SectionHeading>
      <p data-testid="dashboard-lead-queue-showing" style={{ fontSize: "12px", color: "#64748B", margin: "0 0 6px", maxWidth: CONTENT_MAX_WIDTH }}>
        Sellers to cold-call next, top of the list first. Save a note after each call to mark the attempt.
        {/* B15-19 Option B (Captain, 2026-11-14): no "Showing X of Y" -- X was the box-height constant, not a count;
            the heading carries the count. "Scroll for the rest." only while the list below really has more than fits. */}
        {leadListOverflows ? " Scroll for the rest." : ""}
      </p>
      {!loading && (
        <p data-testid="dashboard-lead-queue-accounting" style={{ fontSize: "11px", color: "#475569", margin: "0 0 6px", maxWidth: CONTENT_MAX_WIDTH }}>
          {coldCallAccountingText(coldCall)}
        </p>
      )}
      <p style={{ fontSize: "11px", color: "#475569", margin: "0 0 6px", maxWidth: CONTENT_MAX_WIDTH }}>
        Not every contact is here. Contacts with an unanswered reply, a callback, an offer out or a Follow-Up stage
        are in the lists above; a contact with a recent call result is placed by that result; contacts with no
        phone, a wrong number, Do Not Call or a closed deal are left out.
      </p>
      <details style={{ fontSize: "11px", color: "#334155", margin: "0 0 12px", maxWidth: CONTENT_MAX_WIDTH }}>
        <summary style={{ cursor: "pointer", color: "#475569" }}>How this list is ordered</summary>
        <p style={{ margin: "6px 0 0" }}>
          Attempted-but-no-response (oldest attempt first) → never-attempted (tier + score, mailer-overdue bubbles to
          tier top) → freshly-attempted (greyed, bottom). A note is the only thing that marks an attempt — Call opens
          GHL to dial and the callback icon schedules a follow-up, but neither one greys a row on its own. Contacts stay
          here while cold outreach is still the right move — they drop out when another state takes over: an unanswered
          inbound reply, a scheduled callback, an offer awaiting response, Seller Follow-Up, a terminal stage, or a phone
          marked incorrect.
        </p>
      </details>
      <div style={{ background: "#0D1B3E", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.08)", overflow: "hidden", maxWidth: CONTENT_MAX_WIDTH }}>
        <div ref={leadListRef} data-testid="dashboard-lead-queue-list" style={{ overflow: "auto", maxHeight: `${RESURFACE_VISIBLE_ROWS * 44}px` }}>
          <table style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed" }}>
            <colgroup>
              <col style={{ width: "19%" }} /> {/* Name — full names */}
              <col style={{ width: "10%" }} /> {/* Phone — formatted "214-914-6151" (§5.1) */}
              <col style={{ width: "7%" }} />  {/* Tier — full badge text (e.g. "Warm") */}
              <col style={{ width: "5%" }} />  {/* Score */}
              <col style={{ width: "23%" }} /> {/* Address — full one-line street address */}
              <col style={{ width: "10%" }} /> {/* Last Contact — full "Attempted Xh ago" */}
              <col style={{ width: "10%" }} /> {/* Call/callback actions */}
              <col style={{ width: "16%" }} /> {/* Notes — comfortably typeable */}
            </colgroup>
            <thead>
              <tr style={{ background: "#07142E", position: "sticky", top: 0, zIndex: 1 }}>
                {["Name", "Phone", "Tier", "Score", "Address", "Last Contact", "", "Notes"].map((h) => (
                  <th key={h} style={{ padding: "9px 10px", textAlign: "left", fontSize: "11px", fontWeight: 600, color: "#64748B", textTransform: "uppercase", letterSpacing: "0.04em", borderBottom: "1px solid rgba(255,255,255,0.08)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} style={{ padding: "20px 16px", textAlign: "center", color: "#334155", fontSize: "13px" }}>Loading…</td></tr>
              ) : leadQueue.length === 0 ? (
                <tr><td colSpan={8} style={{ padding: "20px 16px", textAlign: "center", color: "#334155", fontSize: "13px" }}>No contacts currently need cold outreach.</td></tr>
              ) : (
                leadQueue.map(({ contact: c, tier, overdueMailer, attempt, band }) => {
                  const greyed = band === 3;
                  const isOpen = openContactId === c.id;
                  const err = saveError[c.id];
                  const cb = effectiveCallback(c);
                  return (
                    <tr
                      key={c.id}
                      onClick={() => setOpenContactId(c.id)}
                      style={{
                        borderBottom: "1px solid rgba(255,255,255,0.04)", cursor: "pointer",
                        opacity: greyed ? 0.55 : 1,
                        background: isOpen ? "rgba(30,200,255,0.05)" : "transparent",
                      }}
                    >
                      <td style={{ padding: "9px 10px", fontWeight: 500, color: "#F1F5F9", overflow: "hidden" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "5px", overflow: "hidden" }}>
                          {/* §8 step 7 / §3 — name-click deep-links to the contact's IAOS workspace
                              (Dashboard-only, Lead Queue only). stopPropagation so the row's onClick
                              (open inline note editor) does NOT also fire. PURE NAVIGATION — writes
                              NOTHING: no note, no last_call_attempt. Opening a contact is not an
                              attempt, the same rule as the step-4 Call button (§6): it greys nothing. */}
                          <Link
                            to={`/contacts/${c.id}`}
                            onClick={(e) => e.stopPropagation()}
                            title="Open workspace"
                            style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "inherit", textDecoration: "none" }}
                          >
                            {contactName(c)}
                          </Link>
                          {/* OQ-6 (iii) — GHL was told a call outcome happened and the
                              attempt did not land, so this row is not greyed and will
                              re-surface as though the call never happened. Names the
                              disposition so the operator knows what to re-record. */}
                          {partialWriteContactIds.has(c.id) && (
                            <span
                              data-testid="partial-write-flag"
                              style={{ flexShrink: 0, fontSize: "10px", fontWeight: 600, color: "#FBBF24" }}
                              title={`Disposition "${partialWriteContactIds.get(c.id)}" reached GHL but the call attempt was not recorded — this row is not greyed`}
                            >
                              ATTEMPT NOT RECORDED
                            </span>
                          )}
                          {overdueMailer && (
                            <span style={{ flexShrink: 0, fontSize: "10px", fontWeight: 600, color: "#F87171" }} title="Overdue in the mailer cadence">
                              OVERDUE
                            </span>
                          )}
                          {cb && (
                            <span style={{ flexShrink: 0, fontSize: "10px", fontWeight: 600, color: "#1EC8FF" }} title={`Callback scheduled: ${formatCallbackTime(cb)}`}>
                              CALLBACK
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: "9px 10px", color: "#94A3B8", fontSize: "13px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{formatPhone(c.phone) || "—"}</td>
                      <td style={{ padding: "9px 10px", overflow: "hidden" }}><TierBadge tier={displayTier(c)} /></td>
                      <td style={{ padding: "9px 10px", overflow: "hidden" }}><ScoreChip score={c.combinedScore} /></td>
                      <td style={{ padding: "9px 10px", color: "#94A3B8", fontSize: "13px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{formatAddress(c)}</td>
                      <td style={{ padding: "9px 10px", color: attempt ? (greyed ? "#475569" : "#F59E0B") : "#334155", fontSize: "12px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {attempt ? `Attempted ${relativeTime(attempt)}` : "Not yet contacted"}
                      </td>
                      <td style={{ padding: "9px 8px", overflow: "hidden" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <button
                            tabIndex={-1}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={(e) => {
                              e.stopPropagation();
                              window.open(ghlContactDetailUrl(c.id), "_blank", "noopener,noreferrer");
                            }}
                            title="Open in GHL to call"
                            style={{
                              display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "11px", fontWeight: 600,
                              padding: "5px 9px", borderRadius: "7px", border: "1px solid rgba(30,200,255,0.25)",
                              background: "rgba(30,200,255,0.06)", color: "#1EC8FF", cursor: "pointer",
                            }}
                          >
                            <PhoneCall size={12} /> Call
                          </button>
                          <div style={{ position: "relative" }}>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setCallbackAnchor(e.currentTarget);
                                setCallbackPopoverId((v) => (v === c.id ? null : c.id));
                                setCallbackError(null);
                              }}
                              title={cb ? `Callback scheduled: ${formatCallbackTime(cb)} — click to reschedule` : "Schedule a callback"}
                              style={{
                                display: "inline-flex", alignItems: "center", padding: "6px 9px", borderRadius: "7px",
                                border: "1px solid rgba(30,200,255,0.35)",
                                background: cb ? "rgba(30,200,255,0.18)" : "rgba(30,200,255,0.08)",
                                color: "#1EC8FF", cursor: "pointer",
                              }}
                            >
                              <CalendarClock size={15} />
                            </button>
                            {callbackPopoverId === c.id && (
                              <AnchoredPopover anchor={callbackAnchor}><CallbackPopover
                                current={cb} saving={callbackSaving} error={callbackError}
                                onSave={(iso) => handleSaveCallback(c.id, iso)}
                                onClear={() => handleSaveCallback(c.id, null)}
                                onClose={() => setCallbackPopoverId(null)}
                              /></AnchoredPopover>
                            )}
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: "9px 8px", overflow: "hidden" }} onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: "flex", alignItems: "center", gap: "5px" }}>
                          <StickyNote size={12} style={{ color: "#475569", flexShrink: 0 }} />
                          <input
                            ref={(el) => { noteInputRefs.current[c.id] = el; }}
                            value={draftNotes[c.id] ?? ""}
                            disabled={savingIds.has(c.id)}
                            onChange={(e) => setDraftNotes((prev) => ({ ...prev, [c.id]: e.target.value }))}
                            onFocus={() => setOpenContactId(c.id)}
                            onBlur={(e) => { if (isLifecycleBlur(e.currentTarget)) return; void handleNoteBlur(c.id); }}
                            placeholder={savingIds.has(c.id) ? "Saving…" : "Note (any text = attempted)…"}
                            style={{
                              width: "100%", fontSize: "11px", padding: "5px 8px", borderRadius: "6px",
                              border: "1px solid rgba(255,255,255,0.1)", background: "rgba(255,255,255,0.03)",
                              color: "#F1F5F9",
                            }}
                          />
                        </div>
                        {err && <div style={{ fontSize: "10px", color: "#F87171", marginTop: "3px" }}>{err}</div>}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
