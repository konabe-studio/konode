import { peerDeviceId } from "@/lib/types";
import type { IBackend, BackendConfig, DataType, ListedFile, PeerFile, PeerPull, SyncPacket } from "@/lib/types";
import { withRetry, HttpError, rateLimitMessage, retryAfterMs, timedFetch } from "@/lib/utils/retry";
import { logger } from "@/lib/utils/logger";
import { isSecureBackendUrl } from "@/lib/utils/url";
import { signV4, sha256Hex, uriEncode, EMPTY_SHA256 } from "./s3-sigv4";

/**
 * Amazon S3 and S3-compatible storage (#52): MinIO, RustFS, Cloudflare R2, Backblaze B2's S3
 * API, Wasabi, and anything else that speaks the S3 REST API with Signature Version 4.
 *
 * Every Konode file is one object, `<prefix>/<name>`, in a bucket the user created. Konode
 * does not create the bucket: that needs a permission a sync key should not have, and every
 * provider makes one in a couple of clicks. Five calls are used, each signed by hand
 * (`s3-sigv4.ts`): ListObjectsV2 (paginated, with `/` as the delimiter so only the prefix's
 * own level is listed), GetObject, PutObject, DeleteObject, and nothing else.
 *
 * Addressing. A bucket is reached either as `https://host/bucket/key` (path style) or as
 * `https://bucket.host/key` (virtual-hosted style). Self-hosted servers (MinIO, RustFS)
 * answer only the first unless their admin set up wildcard DNS; Amazon S3 prefers the second
 * and refuses path style for some buckets. So path style is on by default for a custom
 * endpoint and off for Amazon S3, and the user can flip it.
 *
 * The #96 change marker is the ETag. The S3 API reference ("Common Response Headers", ETag)
 * says an object written in one PUT, unencrypted or with SSE-S3, has its MD5 digest as the
 * ETag, and that with SSE-C or SSE-KMS the ETag is not the MD5 but still "reflects changes
 * only to the contents of an object". So a single-part ETag moves with the content and only
 * with it, which is what `exact` means: an equal ETag is equal content, and it is trusted at
 * once. A multipart upload's ETag (`<hex>-<parts>`) is not a digest of the bytes, and
 * Konode never writes one, so a file that carries one was written by something else and
 * goes through the engine's settle rule like a WebDAV ETag. So does any ETag that is not the
 * 32 hex digits of a single-part one, which covers a server that builds them its own way.
 *
 * The marker remembered for a downloaded file is the ETag its GET returned when that is a
 * valid S3 ETag, not the one the listing showed: if the file changed between the two
 * requests, the bytes in hand are the GET's, and remembering the listing's ETag for them
 * would be remembering the wrong version.
 */

const DEFAULT_PREFIX = "konode";

/** A peer's ETag is trusted at once only in the single-part MD5 form. */
const EXACT_ETAG = /^[0-9a-f]{32}$/i;
/** What S3 servers put in an ETag: a hex digest, maybe with a multipart part count. */
const S3_ETAG = /^[0-9a-f]{16,64}(?:-\d+)?$/i;

export type S3Settings = NonNullable<BackendConfig["s3"]>;

/** An ETag as a comparable marker: no quotes, no `W/` (a proxy that compresses a response
 *  marks the ETag weak; the value is still the object's), entities already decoded. */
export function normalizeEtag(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim().replace(/^W\//i, "").replace(/^"(.*)"$/, "$1").trim();
  return v || null;
}

/** Is this ETag the single-part kind, an MD5 digest of the bytes (see the header comment)? */
export function isExactEtag(etag: string | null): boolean {
  return !!etag && EXACT_ETAG.test(etag);
}

/** The folder in the bucket, without slashes at either end. Unset is "konode", "" the root. */
export function s3Prefix(s: S3Settings | undefined): string {
  return (s?.prefix ?? DEFAULT_PREFIX).trim().replace(/^\/+|\/+$/g, "");
}

/** The bucket name as typed, minus an `s3://` a user may paste with it. */
export function s3Bucket(s: S3Settings | undefined): string {
  return (s?.bucket ?? "").trim().replace(/^s3:\/\//i, "").replace(/\/+$/, "");
}

/**
 * The region an endpoint names, for the providers whose host says it, else `us-east-1`,
 * which is what MinIO and RustFS sign with unless their admin set another one. Only known
 * hosts are read: a guess from an arbitrary host name (`s3.my-company.com`) would be wrong
 * more often than the default.
 */
export function inferS3Region(endpoint: string | undefined): string {
  let host = "";
  try { host = new URL(normalizeS3Endpoint(endpoint) || "https://s3.amazonaws.com").hostname.toLowerCase(); } catch { /* default */ }
  if (/\.r2\.cloudflarestorage\.com$/.test(host)) return "auto";
  const m = /(?:^|\.)s3[.-](?:dualstack\.)?([a-z]{2}(?:-[a-z0-9]+)+)\.(?:amazonaws\.com(?:\.cn)?|backblazeb2\.com|wasabisys\.com|scw\.cloud)$/.exec(host);
  return m?.[1] ?? "us-east-1";
}

/**
 * The endpoint as typed, as an address: `s3.example.com` → `https://s3.example.com`, a
 * trailing slash, query or fragment dropped, any path kept (a server behind a proxy under
 * `/s3`). "" when blank or unreadable; `s3SettingsProblem` tells the two apart.
 */
export function normalizeS3Endpoint(input: string | undefined): string {
  let s = (input ?? "").trim();
  if (!s) return "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    if (!u.hostname) return "";
    return `${u.protocol}//${u.host}${u.pathname}`.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

export interface S3Target {
  /** The bucket's own address, every object URL is `<bucketUrl>/<key>`. */
  bucketUrl: string;
  /** Where ListObjectsV2 goes, before its query string. */
  listUrl: string;
  /** The origin the browser has to let Konode reach, `https://host[:port]`. */
  origin: string;
  host: string;
  region: string;
  pathStyle: boolean;
  /** Amazon S3 itself: no endpoint given, or one on amazonaws.com. */
  aws: boolean;
}

/**
 * Where a bucket is, from the settings. Null when there is no bucket or the endpoint can't be
 * read as an address.
 *
 * Two paste mistakes are undone here, because the consoles that cause them are common:
 * Cloudflare shows a bucket's S3 API address WITH the bucket on the end
 * (`https://<account>.r2.cloudflarestorage.com/<bucket>`), and an Amazon S3 user may paste the
 * virtual-hosted address (`<bucket>.s3.<region>.amazonaws.com`). Kept as typed, both would
 * name the bucket twice.
 */
export function s3Target(s: S3Settings | undefined): S3Target | null {
  const bucket = s3Bucket(s);
  if (!bucket || bucket.includes("/")) return null;
  const typed = (s?.endpoint ?? "").trim();
  const region = s?.region?.trim() || inferS3Region(typed);
  const endpoint = typed ? normalizeS3Endpoint(typed) : `https://s3.${region}.amazonaws.com`;
  if (!endpoint) return null;
  const u = new URL(endpoint);
  let host = u.host;
  let path = u.pathname.replace(/\/+$/, "");
  const segments = path.split("/");
  if (segments[segments.length - 1] === bucket) path = segments.slice(0, -1).join("/");
  if (host.toLowerCase().startsWith(`${bucket.toLowerCase()}.`) && /amazonaws\.com(\.cn)?(:\d+)?$/i.test(host)) {
    host = host.slice(bucket.length + 1);
  }
  const aws = /(^|\.)amazonaws\.com(\.cn)?(:\d+)?$/i.test(host);
  // A bucket name with a dot cannot be a host label under a wildcard certificate
  // (`my.bucket.s3.amazonaws.com` does not match `*.s3.amazonaws.com`), so it goes in the path.
  const pathStyle = s?.pathStyle ?? (!aws || bucket.includes("."));
  if (pathStyle) {
    const bucketUrl = `${u.protocol}//${host}${path}/${uriEncode(bucket)}`;
    return { bucketUrl, listUrl: bucketUrl, origin: `${u.protocol}//${host}`, host, region, pathStyle, aws };
  }
  const vhost = `${bucket}.${host}`;
  const bucketUrl = `${u.protocol}//${vhost}${path}`;
  return { bucketUrl, listUrl: `${bucketUrl}/`, origin: `${u.protocol}//${vhost}`, host: vhost, region, pathStyle, aws };
}

/** Path-style addressing as the settings resolve it: the switch when it was set, else the
 *  default for the endpoint (on for a custom one, off for Amazon S3). What the switch shows. */
export function s3PathStyle(s: S3Settings | undefined): boolean {
  if (s?.pathStyle !== undefined) return s.pathStyle;
  return s3Target({ ...s, bucket: s3Bucket(s) || "bucket" })?.pathStyle ?? true;
}

/**
 * What is wrong with the settings before anything is sent, in words a user can act on, or
 * null. The keys go in every request's signature, so a plain http:// server is refused the
 * way a WebDAV or Gitea server is, loopback aside. (The secret itself never travels, but the
 * data, the signed requests and the access key id would, readable and replayable.)
 */
export function s3SettingsProblem(s: S3Settings | undefined): string | null {
  const typed = (s?.endpoint ?? "").trim();
  if (typed && !normalizeS3Endpoint(typed)) return "The endpoint isn't an address. Enter your server's S3 address, such as https://s3.example.com, or leave it empty for Amazon S3.";
  if (typed && !isSecureBackendUrl(normalizeS3Endpoint(typed))) {
    return "S3 over plain http:// is not allowed. Your synced data and your signed requests would travel unencrypted. Use an https:// address (http is permitted only for localhost).";
  }
  const bucket = s3Bucket(s);
  if (!bucket) return "No bucket. Enter the name of the bucket Konode should sync into.";
  if (bucket.includes("/")) return "The bucket name can't contain a slash. Put the folder in Path prefix instead.";
  if (!s?.accessKeyId?.trim() || !s?.secretAccessKey) return "Enter the access key ID and the secret access key.";
  return null;
}

/** XML text with the five predefined entities and numeric references decoded. */
function xmlText(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function tag(xml: string, name: string): string | null {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? xmlText(m[1]) : null;
}

export interface S3ListedObject {
  key: string;
  /** The key without the prefix: the file name Konode gave it. */
  name: string;
  etag: string | null;
  modified: number | null;
}

/**
 * A ListObjectsV2 page. A regex reader rather than DOMParser, which a service worker does
 * not have; the shape is fixed by the API and nothing in it nests.
 */
export function parseListObjectsV2(xml: string, prefix: string): { objects: S3ListedObject[]; truncated: boolean; next: string | null } {
  const objects: S3ListedObject[] = [];
  const lead = prefix ? `${prefix}/` : "";
  for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const key = tag(m[1], "Key");
    if (key === null || !key.startsWith(lead)) continue;
    const name = key.slice(lead.length);
    if (!name || name.includes("/")) continue;
    const t = Date.parse(tag(m[1], "LastModified") ?? "");
    objects.push({ key, name, etag: normalizeEtag(tag(m[1], "ETag")), modified: Number.isNaN(t) ? null : t });
  }
  return {
    objects,
    truncated: /^\s*true\s*$/i.test(tag(xml, "IsTruncated") ?? ""),
    next: tag(xml, "NextContinuationToken"),
  };
}

export interface S3ErrorBody {
  code: string;
  message: string;
  region: string | null;
  endpoint: string | null;
  serverTime: string | null;
}

/** The `<Error>` document an S3 server answers a failed request with, or null. */
export function parseS3Error(text: string): S3ErrorBody | null {
  if (!/<Error>/.test(text)) return null;
  return {
    code: tag(text, "Code") ?? "",
    message: tag(text, "Message") ?? "",
    region: tag(text, "Region"),
    endpoint: tag(text, "Endpoint"),
    serverTime: tag(text, "ServerTime"),
  };
}

/**
 * A body that is a web page and not the S3 API: an HTML document, or anything sent as
 * text/html. A bot check (Anubis, Cloudflare's challenge), a login page in front of the
 * server, or a proxy's own error page. The Forgejo test instance answered every API call this
 * way in 1.7.0's testing, which is why this one gets a sentence of its own.
 */
export function looksLikeWebPage(contentType: string | null, body: string): boolean {
  if (/text\/html/i.test(contentType ?? "")) return true;
  return /^\s*(<!doctype html|<html[\s>])/i.test(body);
}

/**
 * The server answered with a web page, not the S3 API. Not an HttpError on purpose: whatever
 * stands in front of the server (a bot check, a login page) does not go away in the second
 * `withRetry` would wait, so it is not retried, and the next sync asks again.
 */
export class S3PageError extends Error {
  constructor(host: string, status: number) {
    super(`${host} answered with a web page, not the S3 API. Something in front of the server, such as a bot check, a login page or a proxy, is catching Konode's requests. Point the endpoint at the S3 API itself, or let requests to it through. (HTTP ${status})`);
    this.name = "S3PageError";
  }
}

/** How far this device's clock is behind the server's, learned from a RequestTimeTooSkewed. */
let clockSkewMs = 0;

/** For tests. */
export function resetS3ClockSkew(): void { clockSkewMs = 0; }

interface SendOptions {
  body?: string;
  /** Statuses that are an answer, not a failure: 404 for a GET or a DELETE. */
  accept?: number[];
}

export class S3Backend implements IBackend {
  readonly type = "s3" as const;

  constructor(private config: BackendConfig) {}

  private get s(): S3Settings | undefined { return this.config.s3; }

  isConfigured(): boolean {
    return !s3SettingsProblem(this.s) && !!s3Target(this.s);
  }

  /** The bucket's address, or a thrown error that says what to fix. */
  private target(): S3Target {
    const problem = s3SettingsProblem(this.s);
    if (problem) throw new Error(problem);
    const t = s3Target(this.s);
    if (!t) throw new Error("The S3 settings are incomplete. Open Konode's Settings, Storage.");
    return t;
  }

  private get prefix(): string { return s3Prefix(this.s); }

  /** The object URL of a Konode file. */
  private objectUrl(t: S3Target, name: string): string {
    const key = this.prefix ? `${this.prefix}/${name}` : name;
    return `${t.bucketUrl}/${key.split("/").map((seg) => uriEncode(seg)).join("/")}`;
  }

  /**
   * One signed request. Answers an ok response or one of `accept`; throws for everything
   * else, with a message that says what to do (see `explain`): an HttpError, so `withRetry`
   * around it can judge the status, or an S3PageError, which it leaves alone.
   *
   * No cookies (a browser session with the same host must not stand in for the signature, as
   * on WebDAV, #90) and no HTTP cache (a cached listing would hide a peer's change). A clock
   * more than 15 minutes off is answered with RequestTimeTooSkewed; the server's time is in
   * the response, so the request is signed again once with this device's offset from it.
   */
  private async send(method: string, url: string, opts: SendOptions = {}): Promise<Response> {
    const t = this.target();
    const s = this.s!;
    const body = opts.body;
    const payloadHash = body === undefined ? EMPTY_SHA256 : await sha256Hex(body);
    const go = async () => {
      const signed = await signV4({
        method, url, region: t.region, service: "s3", payloadHash,
        headers: { "x-amz-content-sha256": payloadHash },
        date: new Date(Date.now() + clockSkewMs),
      }, { accessKeyId: s.accessKeyId!.trim(), secretAccessKey: s.secretAccessKey! });
      const headers: Record<string, string> = { ...signed.headers };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      return timedFetch(url, {
        method, headers, body, cache: "no-store", credentials: "omit",
      });
    };
    let res = await go();
    if (res.status === 403 || res.status === 400) {
      const text = await res.clone().text().catch(() => "");
      const err = parseS3Error(text);
      if (err?.code === "RequestTimeTooSkewed") {
        const server = Date.parse(err.serverTime ?? res.headers.get("Date") ?? "");
        if (!Number.isNaN(server)) {
          clockSkewMs = server - Date.now();
          logger.warn("S3", `This device's clock is ${Math.round(clockSkewMs / 1000)} s off the server's; requests are signed with the server's time`);
          res = await go();
        }
      }
    }
    // No S3 call answers with a web page, whatever its status: a bot check or a login page
    // answering 200 to a PUT would otherwise read as a write that went through.
    if (/text\/html/i.test(res.headers.get("Content-Type") ?? "")) throw new S3PageError(t.host, res.status);
    if (res.ok || opts.accept?.includes(res.status)) return res;
    throw await this.explain(res, t);
  }

  /**
   * The error for a failed response, in plain words. The cure first, the code last, as
   * everywhere in Konode: the popup shows two lines of it.
   */
  private async explain(res: Response, t: S3Target): Promise<Error> {
    const text = await res.text().catch(() => "");
    const s = this.s;
    if (res.status === 429) return new HttpError(429, rateLimitMessage(t.host), retryAfterMs(res));
    if (looksLikeWebPage(res.headers.get("Content-Type"), text)) {
      return new S3PageError(t.host, res.status);
    }
    const err = parseS3Error(text);
    const code = err?.code ?? "";
    const tail = ` (HTTP ${res.status}${code ? ` ${code}` : ""})`;
    // A wrong region: AWS says which is right in the error body, or in a header on a 301.
    const right = err?.region || res.headers.get("x-amz-bucket-region");
    if (right && right !== t.region) {
      return new HttpError(res.status, `The bucket is in region ${right}, not ${t.region}. Enter ${right} under Region in Konode's Settings.${tail}`);
    }
    switch (code) {
      case "InvalidAccessKeyId":
        return new HttpError(res.status, `${t.host} doesn't know this access key ID. Check the Access key ID field.${tail}`);
      case "SignatureDoesNotMatch":
        return new HttpError(res.status, `The secret access key doesn't match the access key ID. Check the Secret access key field. Behind a reverse proxy, the proxy must pass the Host header through unchanged.${tail}`);
      case "NoSuchBucket":
        return new HttpError(res.status, `There is no bucket named "${s3Bucket(s)}" on ${t.host}. Create it first: Konode doesn't create buckets.${tail}`);
      case "AccessDenied":
      case "AllAccessDisabled":
        return new HttpError(res.status, `The access key may not do this in the bucket "${s3Bucket(s)}". Give it permission to list, read, write and delete objects there.${tail}`);
      case "RequestTimeTooSkewed":
        return new HttpError(res.status, `This device's clock is more than 15 minutes off, and ${t.host} refuses requests signed with it. Set the clock right.${tail}`);
      case "PermanentRedirect":
      case "TemporaryRedirect":
        return new HttpError(res.status, `${t.host} sends Konode to ${err?.endpoint ?? "another address"} for this bucket. ${t.aws ? "Check the Region." : "Use that address as the endpoint, or switch Path-style addressing."}${tail}`);
      case "SlowDown":
        return new HttpError(503, rateLimitMessage(t.host), retryAfterMs(res));
    }
    if (res.status === 404 && !code) {
      return new HttpError(404, `Nothing answers for the bucket "${s3Bucket(s)}" at ${t.host}. Check the endpoint, the bucket name and Path-style addressing.${tail}`);
    }
    if (res.status === 401 || res.status === 403) {
      return new HttpError(res.status, `${t.host} refused the request${err?.message ? `: ${err.message}` : ""}. Check the access key and its permissions on the bucket.${tail}`);
    }
    return new HttpError(res.status, `S3 request failed: ${err?.message || res.statusText || "no reason given"}${tail}`);
  }

  /** Every object at the prefix's own level, all pages of it. */
  private async listAll(max?: number): Promise<S3ListedObject[]> {
    const t = this.target();
    const out: S3ListedObject[] = [];
    let token: string | null = null;
    for (;;) {
      const q = ["list-type=2", `delimiter=${uriEncode("/")}`];
      if (this.prefix) q.push(`prefix=${uriEncode(`${this.prefix}/`)}`);
      if (max) q.push(`max-keys=${max}`);
      if (token) q.push(`continuation-token=${uriEncode(token)}`);
      const res = await this.send("GET", `${t.listUrl}?${q.join("&")}`);
      const xml = await res.text();
      if (!/<ListBucketResult[\s>]/.test(xml)) {
        if (looksLikeWebPage(res.headers.get("Content-Type"), xml)) throw new S3PageError(t.host, res.status);
        throw new HttpError(502, `${t.host} answered the bucket listing with something that is not an S3 listing. Check that the endpoint is the S3 API's address.`);
      }
      const page = parseListObjectsV2(xml, this.prefix);
      out.push(...page.objects);
      if (max || !page.truncated || !page.next) return out;
      token = page.next;
    }
  }

  /** A file's text and the ETag it came with, or null when there is no such object. */
  private async getObject(name: string): Promise<{ text: string; etag: string | null } | null> {
    const t = this.target();
    const res = await this.send("GET", this.objectUrl(t, name), { accept: [404] });
    if (res.status === 404) return null;
    const text = await res.text();
    // Konode's files are JSON, which never opens with "<": a page standing in for the object.
    if (looksLikeWebPage(res.headers.get("Content-Type"), text)) throw new S3PageError(t.host, res.status);
    return { text, etag: normalizeEtag(res.headers.get("ETag")) };
  }

  async connect(): Promise<void> {
    const t = this.target();
    // The host only: the bucket and the prefix are in the settings, the log is for diagnosis.
    logger.info("S3 connected", t.host);
  }

  async disconnect(): Promise<void> {}

  async upload(packet: SyncPacket): Promise<void> {
    const name = `konode_${packet.data_type}_${packet.device_id}.json`;
    await this.putFile(name, JSON.stringify(packet, null, 2));
    logger.info("S3.upload", `${packet.data_type} → ${name}`);
  }

  async downloadAll(data_type: DataType, excludeDeviceId?: string): Promise<SyncPacket[]> {
    return (await this.downloadChanged(data_type, excludeDeviceId ?? "", {})).fetched.map((f) => f.packet);
  }

  /** Every peer file, minus those whose ETag still equals the one in `known` (#96). */
  async downloadChanged(data_type: DataType, excludeDeviceId: string, known: Record<string, string>): Promise<PeerPull> {
    return withRetry(async () => {
      const fetched: PeerPull["fetched"] = [];
      const unchanged: PeerFile[] = [];
      for (const o of await this.listAll()) {
        const deviceId = peerDeviceId(o.name, data_type);
        if (!deviceId || deviceId === excludeDeviceId) continue;
        if (o.etag && known[deviceId] === o.etag) {
          unchanged.push({ device_id: deviceId, marker: o.etag, exact: isExactEtag(o.etag) });
          continue;
        }
        const got = await this.getObject(o.name);
        if (!got) {
          // Listed a moment ago and gone now: that device removed it (Forget device).
          logger.warn("S3.downloadAll", `${o.name} vanished before it could be read; that device is left out of this sync`);
          continue;
        }
        const marker = got.etag && S3_ETAG.test(got.etag) ? got.etag : o.etag;
        try {
          fetched.push({ packet: JSON.parse(got.text) as SyncPacket, file: { device_id: deviceId, marker, exact: isExactEtag(marker) } });
        } catch {
          logger.warn("S3.downloadAll", `Skipping unreadable sync file: ${o.name}`);
        }
      }
      return { fetched, unchanged };
    });
  }

  async putFile(name: string, content: string): Promise<void> {
    await withRetry(async () => {
      const t = this.target();
      await this.send("PUT", this.objectUrl(t, name), { body: content });
    });
  }

  async getFile(name: string): Promise<string | null> {
    return withRetry(async () => (await this.getObject(name))?.text ?? null);
  }

  async listFiles(prefix: string): Promise<string[]> {
    return withRetry(async () => (await this.listAll()).map((o) => o.name).filter((n) => n.startsWith(prefix)));
  }

  async listFilesWithTimes(prefix: string): Promise<ListedFile[]> {
    return withRetry(async () =>
      (await this.listAll()).filter((o) => o.name.startsWith(prefix)).map((o) => ({ name: o.name, modified: o.modified }))
    );
  }

  async deleteFile(name: string): Promise<void> {
    await withRetry(async () => {
      const t = this.target();
      await this.send("DELETE", this.objectUrl(t, name), { accept: [404] });
    });
  }

  /**
   * List, then write, read back and delete a small object of its own, so the answer covers
   * every permission a sync uses. One request each: a test is a question, and the next sync
   * is the retry.
   */
  async testConnection(): Promise<{ ok: boolean; message: string }> {
    const problem = s3SettingsProblem(this.s);
    if (problem) return { ok: false, message: problem };
    const t = s3Target(this.s);
    if (!t) return { ok: false, message: "The S3 settings are incomplete." };
    const bucket = s3Bucket(this.s);
    const where = `the bucket "${bucket}" on ${t.host}`;
    try {
      await this.listAll(1);
    } catch (err) {
      return { ok: false, message: failure(err, `Konode can't list ${where}`) };
    }
    const probe = `konode_connection_test_${Date.now().toString(36)}.json`;
    try {
      await this.send("PUT", this.objectUrl(t, probe), { body: "{}" });
    } catch (err) {
      return { ok: false, message: failure(err, `Konode can list ${where}, but can't write to it`) };
    }
    try {
      const got = await this.getObject(probe);
      if (!got) return { ok: false, message: `Konode wrote a test file to ${where}, but couldn't read it back.` };
    } catch (err) {
      return { ok: false, message: failure(err, `Konode can write to ${where}, but can't read from it`) };
    }
    try {
      await this.send("DELETE", this.objectUrl(t, probe), { accept: [404] });
    } catch {
      return {
        ok: true,
        message: `Connected to ${where}. Konode can list, read and write there, but may not delete files, so Forget device can't remove a device's files and old restore points stay. Give the key delete permission to fix that.`,
      };
    }
    return { ok: true, message: `Connected to ${where}. Konode can list, read, write and delete there.` };
  }
}


/** A test step's failure: what could not be done, then why. */
function failure(err: unknown, what: string): string {
  const why = err instanceof Error ? err.message : String(err);
  return `${what}. ${why}`;
}
