/**
 * B15-22 / INV-131 -- "Is this file for this property?"
 *
 * A PropStream comparable-sales export does not say which property was searched (no subject column; "Distance" is
 * measured from whatever was searched). IAOS therefore cannot verify that an imported file belongs to the selected
 * deal: the rep confirms it. This module states only what IAOS CAN check in the file, worded once, as INFORMATION:
 * the ZIP comparison never blocks, because valid comps cross ZIP lines (Captain GO 2026-12-02).
 *
 * Pure: no React, no network, no storage.
 */
import type { PropStreamComparable } from "./propstream-comp-csv";

export type FileCheckLocation = { city: string; state: string; postalCode: string };
export type FileCheck = {
  /** Sales the file supplied (parsed rows). */
  sales: number;
  /** Sales whose ZIP equals the subject's (5-digit comparison); null when the subject has no ZIP. */
  sameZip: number | null;
  /** Sales in another city or state than the subject's address (the existing evaluation excludes them). */
  outside: number;
  /** One informational line about ZIPs, and whether it is the cautionary form (never a block). */
  zipLine: { text: string; caution: boolean } | null;
  outsideLine: string | null;
};

const norm = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();
const zip5 = (v: string | null | undefined) => (v ?? "").trim().slice(0, 5);
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const FILE_CHECK_NOT_VERIFIABLE =
  "PropStream exports don't say which property was searched, so IAOS can't check this. Confirm you searched this address before these sales are used.";
export const FILE_CHECK_DISTANCE_NOTE =
  "PropStream's \"Distance\" is measured from the property that was searched; IAOS can't check it.";
export const FILE_CONFIRM_FIRST = "Confirm the file first.";
export const SUBJECT_SUBDIVISION_SOURCE = "From this property's own PropStream record (Property Details), not from the sales below.";

export function fileLoadedText(fileName: string, sales: number): string {
  return `File loaded: ${fileName || "PropStream CSV"} · ${sales} ${plural(sales, "sale", "sales")}`;
}
export function confirmFileLabel(street: string): string {
  return `I searched ${street} in PropStream`;
}
export function fileRemovedText(street: string): string {
  return `File removed. Import the PropStream export for ${street}. Nothing was used or saved.`;
}
export function useSubdivisionQuestion(name: string): string {
  return `Use ${name} — it matches this property's own record?`;
}

export function checkCompFile(comps: readonly PropStreamComparable[], subject: FileCheckLocation): FileCheck {
  const sales = comps.length;
  const subjectZip = zip5(subject.postalCode);
  const sameZip = subjectZip ? comps.filter((c) => zip5(c.address.postalCode) === subjectZip).length : null;
  const outside = comps.filter((c) => norm(c.address.city) !== norm(subject.city) || norm(c.address.state) !== norm(subject.state)).length;
  let zipLine: FileCheck["zipLine"] = null;
  if (sameZip !== null && sales > 0) {
    const share = `${sameZip} of ${sales} ${plural(sales, "sale", "sales")} ${sameZip === 1 ? "is" : "are"} in ${subjectZip} (this deal's ZIP).`;
    if (sameZip === 0) zipLine = { caution: true, text: `${share} Check the file: comps usually include this ZIP, but a nearby ZIP line can explain it.` };
    else if (sameZip * 2 < sales) zipLine = { caution: false, text: `${share} Comps across a nearby ZIP line are normal.` };
    else zipLine = { caution: false, text: share };
  }
  const where = [subject.city.trim(), subject.state.trim()].filter(Boolean).join(", ");
  const outsideLine = outside > 0 ? `${outside} ${plural(outside, "sale is", "sales are")} outside ${where || "the subject's city"} and will not be used.` : null;
  return { sales, sameZip, outside, zipLine, outsideLine };
}

/** Subdivisions the file reports, with how many sales each has (NOT how many would qualify), most sales first. */
export function subdivisionsInFile(comps: readonly PropStreamComparable[]): { name: string; sales: number }[] {
  const counts = new Map<string, number>();
  for (const c of comps) { const s = c.subdivision.trim(); if (s) counts.set(s, (counts.get(s) ?? 0) + 1); }
  return [...counts.entries()].map(([name, sales]) => ({ name, sales })).sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name));
}
