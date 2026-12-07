// ─── URL scheme guards used across sync boundaries ─────────────────────────

/**
 * A URL is safe to open/import as synced *content* (a restored tab, a history
 * entry) only if it is plain web navigation. A tampered or peer-supplied packet
 * could otherwise carry a `javascript:` / `data:` / `file:` URL that a session
 * restore would execute or expose — the checksum only proves the file matches
 * what its author wrote, not that the author is trustworthy. So we hard-whitelist
 * http(s) on import.
 */
export function isSafeContentUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  try {
    const scheme = new URL(url).protocol;
    return scheme === "http:" || scheme === "https:";
  } catch {
    return false;
  }
}

// Query/fragment param names that carry an authentication secret. A URL exposing
// any of these must be kept out of synced history — even E2EE'd, uploading a live
// OAuth token (or a reset/one-time token) to third-party storage is more data than
// necessary. `token` also covers `access_token` / `refresh_token` / `csrf_token`
// as a substring, but the explicit names document intent.
const SENSITIVE_URL_PARAMS = [
  "access_token", "id_token", "refresh_token", "client_secret",
  "token", "password", "otp", "api_key", "apikey",
  // Google's cross-domain sign-in handoff, `/accounts/SetSID?ssdc=1&sidt=…`: the endpoint
  // turns the value into the account's session cookies for that domain. Named here as well
  // as caught by GOOGLE_SIGN_IN_HOST, because SetSID is served on more than one domain.
  "sidt",
];

/**
 * Google's own sign-in hosts: accounts.google.com, its country twins (accounts.google.hu,
 * accounts.google.co.uk, accounts.google.com.br) and accounts.youtube.com. A sign-in leaves
 * a string of redirects on them in the browser's history (seen on Orion, 2026-12-07:
 * SetSID, CheckCookie, the OAuth consent page, a `/v3/signin/challenge/dp` page), and their
 * URLs carry one-time sign-in material: `sidt` above, and `TL`, the state of a sign-in in
 * progress, which a 2026 report showed another browser could pick up and continue. `TL` is
 * too generic a name to match on its own (`tl=` is Translate's target language), and Google
 * keeps adding names, so the whole host is excluded instead. Every page here is a step of
 * signing in, out or granting access, none of it worth syncing. myaccount.google.com and
 * the other Google services are separate hosts and stay in.
 */
const GOOGLE_SIGN_IN_HOST = /^accounts\.(?:google\.[a-z]{2,3}(?:\.[a-z]{2})?|youtube\.com)\.?$/;

/**
 * True if a URL carries an auth secret in its query OR fragment (many OAuth
 * providers return the token in the `#fragment`, e.g.
 * `.../callback#access_token=…`), or is a page of Google's own sign-in
 * (GOOGLE_SIGN_IN_HOST). Used to exclude such URLs from history and open-tab sync.
 * Matches a sensitive name as a param KEY (`name=`), so a value that merely
 * contains the word doesn't trip it. Unparseable URLs are treated as not sensitive
 * (they're rejected elsewhere by isSafeContentUrl).
 */
export function isSensitiveUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (GOOGLE_SIGN_IN_HOST.test(u.hostname)) return true;
    const haystacks = [u.search.toLowerCase(), u.hash.toLowerCase()];
    return SENSITIVE_URL_PARAMS.some((p) => haystacks.some((h) => h.includes(`${p}=`)));
  } catch {
    return false;
  }
}

/**
 * A stable identity key for a bookmark URL, used ONLY for cross-device dedup /
 * merge matching — never for what we store or open (we keep the original string).
 *
 * Different browser engines canonicalize a bare origin differently: Chromium and
 * Firefox store `https://telex.hu/` (trailing slash on the empty path), while
 * WebKit (Safari / Orion) stores `https://telex.hu` (no slash). A merge that keys
 * on the raw string then treats the two as distinct bookmarks and re-adds the
 * peer's form every sync — an unbounded duplication of bare-origin bookmarks.
 * `new URL(url).href` normalizes both to the same value (and only the empty path
 * gets the slash — `/a` and `/a/` stay distinct, so real paths aren't merged).
 * Falls back to the raw string for anything unparseable.
 */
export function canonicalUrlKey(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

/**
 * A WebDAV backend URL is secure enough to send Basic-auth credentials to only
 * over HTTPS — or over HTTP to a loopback host (localhost / 127.0.0.1 / ::1),
 * where there is no network path to sniff (self-hosted local testing). Any other
 * `http://` is rejected: Basic auth is reversible base64 sent on every request.
 */
export function isSecureBackendUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    if (u.protocol === "https:") return true;
    if (u.protocol === "http:") {
      const h = u.hostname;
      return h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h === "::1";
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * A plain http:// address that `isSecureBackendUrl` refuses: what the WebDAV screens
 * explain instead of asking the browser for a permission it can never grant (#83).
 * Anything else that fails the test (empty, unparseable) has its own message.
 */
export function isRefusedHttpUrl(url: string | undefined | null): boolean {
  return !!url && /^\s*http:\/\//i.test(url) && !isSecureBackendUrl(url);
}
