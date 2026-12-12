/**
 * B15-30 / INV-140 -- open the exact field a guided step names.
 *
 * `focusTestId(id)` scrolls the element with that data-testid into view and focuses its first usable control (an
 * enabled input, select, textarea or button inside it, else the element itself made focusable for this once). It
 * returns whether the element was found. `useFocusParam(map)` is the deep-link side: on a page opened with
 * `?focus=<step>`, it waits (bounded) for that step's target to render, then focuses it ONCE per page visit and marks
 * it `data-focus-applied="true"` so a test can see which target was opened. No request, no write.
 */
import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";

const FOCUSABLE = "input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])";

/** Review (Previous / Next onto a step already done): a text field, never a button or a toggle -- a stray Enter on a
 *  focused "Withdraw confirmation" or Assignment Mode option, or Space on a checklist box, would be a write. */
/*  Checkboxes and radios are excluded too: a single Space would toggle -- and save -- them. */
const FIELD = "input:not([disabled]):not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]), select:not([disabled]), textarea:not([disabled])";

/** `prefer`: a selector for the exact control to open inside the target (its first enabled match), when the first
 *  focusable control is not the field (the repair estimator's first control is the "Not asked" default answer).
 *  `review`: the step is being revisited -- focus a field inside it, else the panel itself; never a button. */
export function focusTestId(testId: string, prefer?: string, opts?: { review?: boolean }): boolean {
  if (!testId) return false;
  const el = document.querySelector<HTMLElement>(`[data-testid="${CSS.escape(testId)}"]`);
  if (!el) return false;
  el.scrollIntoView({ block: "center" });
  const preferred = prefer ? el.querySelector<HTMLElement>(`${prefer}:not([disabled])`) : null;
  const control = opts?.review
    ? (preferred && preferred.matches(FIELD) ? preferred : el.querySelector<HTMLElement>(FIELD))
    : preferred ?? (el.matches(FOCUSABLE) ? el : el.querySelector<HTMLElement>(FOCUSABLE));
  if (control) control.focus({ preventScroll: true });
  else { if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1"); el.focus({ preventScroll: true }); }
  el.setAttribute("data-focus-applied", "true");
  return true;
}

/** Deep link: `?focus=<key>` focuses `targets[key]` once it renders (up to `timeoutMs`). Unknown keys do nothing. */
export function useFocusParam(targets: Readonly<Record<string, string | { testId: string; prefer?: string }>>, timeoutMs = 15000): void {
  const [params] = useSearchParams();
  const key = params.get("focus");
  const t = key && Object.prototype.hasOwnProperty.call(targets, key) ? targets[key] : null;
  const testId = t === null ? null : typeof t === "string" ? t : t.testId;
  const prefer = t !== null && typeof t !== "string" ? t.prefer : undefined;
  /* Opened by Previous / Next onto a step already done (`?step=` is the review position): review focus. */
  const review = params.get("step") !== null;
  useEffect(() => {
    if (!testId) return;
    let done = false;
    const tryFocus = () => { if (!done && focusTestId(testId, prefer, { review })) { done = true; observer.disconnect(); clearTimeout(timer); } };
    const observer = new MutationObserver(tryFocus);
    observer.observe(document.body, { childList: true, subtree: true });
    const timer = setTimeout(() => { done = true; observer.disconnect(); }, timeoutMs);
    tryFocus();
    return () => { done = true; observer.disconnect(); clearTimeout(timer); };
  }, [testId, prefer, review, timeoutMs]);
}

/**
 * Captain walkthrough 2026-11-30: focus the conversation's Seller price field (the one place the initial price is entered).
 * Scrolls only when the field is not already on screen, so Previous returns the operator exactly where they were.
 */
export function focusPriceField(): boolean {
  const el = document.querySelector<HTMLElement>('[data-testid="sc-field-price-amount"]');
  if (!el) return false;
  const r = el.getBoundingClientRect();
  if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: "center" });
  el.focus({ preventScroll: true });
  return true;
}
