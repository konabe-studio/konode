/**
 * AWS Signature Version 4, header form, on Web Crypto (HMAC-SHA256 and SHA-256).
 *
 * Written out here rather than taken from the AWS SDK: the SDK's signer pulls in a few
 * hundred kilobytes for what is four hashes and a string, and Konode adds no dependency for
 * a backend. Checked against the SigV4 test suite AWS publishes (aws-c-auth,
 * `tests/aws-signing-test-suite/v4`) in `s3-sigv4.test.ts`.
 *
 * What is S3's own here, as the S3 API reference describes it ("Signature Calculations for
 * the Authorization Header", "Authenticating Requests: Using the Authorization Header"):
 * - The canonical URI is the path with each segment URI-encoded ONCE, `/` kept, and no
 *   dot-segment removal. Other AWS services encode twice and normalize; S3 does neither,
 *   and every S3-compatible server (MinIO, RustFS, R2, B2, Wasabi) follows S3.
 * - `x-amz-content-sha256` is required and signed: the hex SHA-256 of the body.
 *
 * Every request signs `host`, `x-amz-content-sha256`, `x-amz-date`, and
 * `x-amz-security-token` when there is a session token. Nothing else: a header the browser
 * may rewrite on the way out (Content-Type gains a charset in some engines) would break the
 * signature, and S3 does not require any other header to be signed.
 */

const enc = new TextEncoder();

/** SHA-256 of an empty body, the payload hash of every GET, HEAD and DELETE. */
export const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function bytes(data: string | Uint8Array): Uint8Array<ArrayBuffer> {
  if (typeof data === "string") return enc.encode(data) as Uint8Array<ArrayBuffer>;
  return new Uint8Array(data) as Uint8Array<ArrayBuffer>;
}

/** Hex SHA-256 of a string (as UTF-8) or of bytes. */
export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", bytes(data)));
}

async function hmac(key: ArrayBuffer | Uint8Array, data: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey(
    "raw", key instanceof Uint8Array ? bytes(key) : key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}

/**
 * URI-encode the way SigV4 wants it (RFC 3986): the unreserved characters
 * `A-Z a-z 0-9 - . _ ~` stay, every other byte of the UTF-8 form becomes `%XX` in upper
 * case. `encodeURIComponent` leaves `! ' ( ) *` alone, which SigV4 does not, so those are
 * done by hand. `/` stays only when `keepSlash` (a path; never a query value).
 */
export function uriEncode(s: string, keepSlash = false): string {
  const out = encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return keepSlash ? out.replace(/%2F/g, "/") : out;
}

/** A percent-encoded string decoded, or as it is when it is not valid percent-encoding. */
function decodeLoose(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; }
}

/** S3's canonical URI: each segment decoded once and encoded once, `/` kept, nothing normalized. */
export function canonicalPath(pathname: string): string {
  if (!pathname) return "/";
  return pathname.split("/").map((seg) => uriEncode(decodeLoose(seg))).join("/");
}

/**
 * The canonical query string: every parameter encoded, sorted by name and then by value
 * (byte order, which for the encoded ASCII form is code-unit order), and a parameter with
 * no value kept as `name=`.
 */
export function canonicalQuery(search: string): string {
  const q = search.startsWith("?") ? search.slice(1) : search;
  if (!q) return "";
  const pairs = q.split("&").filter(Boolean).map((part) => {
    const i = part.indexOf("=");
    const k = i < 0 ? part : part.slice(0, i);
    const v = i < 0 ? "" : part.slice(i + 1);
    // `+` in a query is a space only in form encoding; S3 keys never use it that way, and
    // Konode builds every query with uriEncode, so it is read literally.
    return [uriEncode(decodeLoose(k)), uriEncode(decodeLoose(v))] as const;
  });
  pairs.sort(([ak, av], [bk, bv]) => (ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  return pairs.map(([k, v]) => `${k}=${v}`).join("&");
}

/** A header value as SigV4 reads it: trimmed, and every run of spaces inside it one space. */
function canonicalHeaderValue(v: string): string {
  return v.trim().replace(/\s+/g, " ");
}

/** `20150830T123600Z`, the form `x-amz-date` takes. */
export function amzDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export interface SigV4Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  /** Temporary credentials (STS) come with one. Konode's settings never hold one today. */
  sessionToken?: string;
}

export interface SigV4Request {
  method: string;
  /** The absolute URL the request goes to, exactly as it will be sent. */
  url: string;
  /** Headers to sign besides `host` and `x-amz-date`, which are added here. */
  headers?: Record<string, string>;
  /** Hex SHA-256 of the body (`EMPTY_SHA256` for none), or `UNSIGNED-PAYLOAD`. */
  payloadHash: string;
  region: string;
  service: string;
  /** The signing time. Pass it in tests; a request takes the clock (plus any known skew). */
  date?: Date;
}

export interface SignedRequest {
  /** What to send: the given headers plus `x-amz-date` and `Authorization`. No `host`,
   *  which fetch sets itself from the URL and may not be set by a page. */
  headers: Record<string, string>;
  canonicalRequest: string;
  stringToSign: string;
  signature: string;
}

/** Signs a request. Header names are matched case-insensitively and signed lower-cased. */
export async function signV4(req: SigV4Request, creds: SigV4Credentials): Promise<SignedRequest> {
  const url = new URL(req.url);
  const when = amzDate(req.date ?? new Date());
  const day = when.slice(0, 8);

  const toSign: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers ?? {})) toSign[k.toLowerCase()] = canonicalHeaderValue(v);
  toSign.host = url.host;
  toSign["x-amz-date"] = when;
  if (creds.sessionToken) toSign["x-amz-security-token"] = creds.sessionToken;
  const names = Object.keys(toSign).sort();
  const signedHeaders = names.join(";");

  const canonicalRequest = [
    req.method.toUpperCase(),
    canonicalPath(url.pathname),
    canonicalQuery(url.search),
    names.map((n) => `${n}:${toSign[n]}\n`).join(""),
    signedHeaders,
    req.payloadHash,
  ].join("\n");

  const scope = `${day}/${req.region}/${req.service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", when, scope, await sha256Hex(canonicalRequest)].join("\n");

  const kDate = await hmac(enc.encode(`AWS4${creds.secretAccessKey}`), day);
  const kRegion = await hmac(kDate, req.region);
  const kService = await hmac(kRegion, req.service);
  const kSigning = await hmac(kService, "aws4_request");
  const signature = hex(await hmac(kSigning, stringToSign));

  const headers: Record<string, string> = { ...(req.headers ?? {}) };
  headers["x-amz-date"] = when;
  if (creds.sessionToken) headers["x-amz-security-token"] = creds.sessionToken;
  headers.Authorization =
    `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { headers, canonicalRequest, stringToSign, signature };
}
