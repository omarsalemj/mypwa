// Route policy for the storefront

export const PROTECTED_PREFIXES = ["/profile", "/checkout", "/orders", "/addresses", "/loyalty"] as const;

export const DEFAULT_AUTH_REDIRECT = "/profile";

/** True when the path belongs to the account/checkout area. */
export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

// Builds a login URL that remembers where the customer was going
export function loginHref(next: string = DEFAULT_AUTH_REDIRECT): string {
  return `/login?next=${encodeURIComponent(next)}`;
}

/**
 * Where a brand-new registration lands once its address is saved.
 * A checkout that asked for the customer keeps its own next step; anything else
 * (signing up from the storefront) finishes on the home page instead of an empty
 * checkout, which is what a fresh customer with no cart would otherwise reach.
 */
export function postRegistrationDestination(next: string | null | undefined): string {
  const target = sanitizeNextPath(next, "/");
  return target.startsWith("/checkout") ? target : "/";
}

// Characters that browsers silently strip (or that cannot appear literally in a URL)
const UNSAFE_PATH_CHARS = /[\u0000-\u0020\u007f\\]/;
const PARSE_BASE = "https://nawy.invalid";

// Only in-app absolute paths are accepted as a post-login destination
export function sanitizeNextPath(
  requested: string | null | undefined,
  fallback: string = DEFAULT_AUTH_REDIRECT,
): string {
  if (!requested) return fallback;
  if (!requested.startsWith("/") || requested.startsWith("//")) return fallback;
  if (UNSAFE_PATH_CHARS.test(requested)) return fallback;

  let url: URL;
  try {
    url = new URL(requested, PARSE_BASE);
  } catch {
    return fallback;
  }

  // Normalisation must keep us on the same origin and inside a real path.
  if (url.origin !== PARSE_BASE) return fallback;
  if (url.pathname.startsWith("//")) return fallback;
  if (url.pathname === "/login" || url.pathname.startsWith("/login/")) return fallback;

  return requested;
}
