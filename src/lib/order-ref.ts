/**
 * One order reference for the whole app.
 *
 * The tenant prints its orders as "#ORD-20261221-0024" and that display form is
 * what a customer reads, but a "#" cannot travel in a URL path: it arrives as
 * %23, and every lookup and API path built from it then misses the order. So the
 * canonical form drops the marker (and any percent-encoding) and the display
 * form puts it back for the screen only.
 */

/** The reference as the app stores it, compares it and puts it in a URL. */
export function canonicalOrderRef(value: string | null | undefined): string {
  if (!value) return "";
  let raw = value;
  try {
    raw = decodeURIComponent(raw);
  } catch {
    // A malformed escape is not worth throwing over: keep what we were given
  }
  return raw.trim().replace(/^#+/, "").trim();
}

/** The reference as the customer reads it. */
export function displayOrderRef(value: string | null | undefined): string {
  const ref = canonicalOrderRef(value);
  return ref ? `#${ref}` : "";
}

/** True when two references name the same order, in either form. */
export function sameOrderRef(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  const a = canonicalOrderRef(left);
  return a !== "" && a === canonicalOrderRef(right);
}
