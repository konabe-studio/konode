import { describe, it, expect, afterEach, vi } from "vitest";
import {
  S3Backend, s3Target, s3SettingsProblem, inferS3Region, normalizeS3Endpoint, parseListObjectsV2,
  normalizeEtag, isExactEtag, looksLikeWebPage, resetS3ClockSkew,
} from "./s3-backend";
import type { BackendConfig, SyncPacket } from "@/lib/types";

// The S3 backend against a fake of the five calls it makes: ListObjectsV2, GetObject,
// PutObject, DeleteObject. The signature itself is checked against AWS's vectors in
// s3-sigv4.test.ts; here it only has to be present and shaped right.

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); resetS3ClockSkew(); });

const s3 = (over: Partial<NonNullable<BackendConfig["s3"]>> = {}): BackendConfig => ({
  type: "s3", label: "S3", enabled: true,
  s3: { endpoint: "https://s3.example.com", bucket: "sync", accessKeyId: "AKID", secretAccessKey: "secret", ...over },
});

const packet = (device_id: string, data_type = "history"): SyncPacket => ({
  version: "1.0", device_id, timestamp: "2026-11-27T10:00:00.000Z",
  data_type: data_type as SyncPacket["data_type"], checksum: "a".repeat(64), encrypted: false, payload: "[]",
});

type Call = { method: string; url: URL; headers: Record<string, string>; body?: string; init: RequestInit };
const xml = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { "Content-Type": "application/xml", ...headers } });
const s3Error = (status: number, code: string, extra = "") =>
  xml(`<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>m</Message>${extra}</Error>`, status);

function serve(answer: (c: Call) => Response | undefined): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
    const c: Call = { method: init.method ?? "GET", url: new URL(url), headers: (init.headers ?? {}) as Record<string, string>, body: init.body as string | undefined, init };
    calls.push(c);
    const r = answer(c);
    if (!r) throw new Error(`unexpected request ${c.method} ${url}`);
    return Promise.resolve(r);
  });
  return calls;
}

const listing = (entries: Array<[key: string, etag: string]>, more?: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
  `<Name>sync</Name><Prefix>konode/</Prefix><KeyCount>${entries.length}</KeyCount><Delimiter>/</Delimiter>` +
  `<IsTruncated>${more ? "true" : "false"}</IsTruncated>${more ? `<NextContinuationToken>${more}</NextContinuationToken>` : ""}` +
  entries.map(([k, e]) => `<Contents><Key>${k}</Key><LastModified>2026-11-27T09:00:00.000Z</LastModified><ETag>&quot;${e}&quot;</ETag><Size>10</Size><StorageClass>STANDARD</StorageClass></Contents>`).join("") +
  `<CommonPrefixes><Prefix>konode/sub/</Prefix></CommonPrefixes></ListBucketResult>`;

const md5a = "0123456789abcdef0123456789abcdef";
const md5b = "fedcba9876543210fedcba9876543210";

describe("S3: where the bucket is", () => {
  it("puts the bucket in the path for a custom endpoint, in the host for Amazon S3", () => {
    expect(s3Target(s3().s3)).toMatchObject({
      bucketUrl: "https://s3.example.com/sync", listUrl: "https://s3.example.com/sync", origin: "https://s3.example.com",
      region: "us-east-1", pathStyle: true, aws: false,
    });
    expect(s3Target(s3({ endpoint: "", region: "eu-west-1" }).s3)).toMatchObject({
      bucketUrl: "https://sync.s3.eu-west-1.amazonaws.com", listUrl: "https://sync.s3.eu-west-1.amazonaws.com/",
      origin: "https://sync.s3.eu-west-1.amazonaws.com", pathStyle: false, aws: true,
    });
    expect(s3Target(s3({ pathStyle: false }).s3)?.bucketUrl).toBe("https://sync.s3.example.com");
    expect(s3Target(s3({ endpoint: "", pathStyle: true }).s3)?.bucketUrl).toBe("https://s3.us-east-1.amazonaws.com/sync");
  });

  it("keeps an endpoint's port and path, and takes a host typed without a scheme", () => {
    expect(s3Target(s3({ endpoint: "http://localhost:9000/" }).s3)?.bucketUrl).toBe("http://localhost:9000/sync");
    expect(s3Target(s3({ endpoint: "files.example.org/s3/" }).s3)?.bucketUrl).toBe("https://files.example.org/s3/sync");
    expect(normalizeS3Endpoint("https://h.example.com/x/?a=1#b")).toBe("https://h.example.com/x");
    expect(normalizeS3Endpoint("ftp://h.example.com")).toBe("");
  });

  it("undoes the bucket pasted onto the endpoint, as R2's console and Amazon's virtual-hosted address show it", () => {
    expect(s3Target(s3({ endpoint: "https://acc.r2.cloudflarestorage.com/sync" }).s3)).toMatchObject({
      bucketUrl: "https://acc.r2.cloudflarestorage.com/sync", region: "auto",
    });
    expect(s3Target(s3({ endpoint: "sync.s3.eu-central-1.amazonaws.com" }).s3)).toMatchObject({
      bucketUrl: "https://sync.s3.eu-central-1.amazonaws.com", region: "eu-central-1", pathStyle: false,
    });
  });

  it("puts a dotted bucket name in the path on Amazon S3, where it can't be a host label under the certificate", () => {
    expect(s3Target(s3({ endpoint: "", bucket: "my.sync" }).s3)?.bucketUrl).toBe("https://s3.us-east-1.amazonaws.com/my.sync");
  });

  it("reads the region from the hosts that say it, and defaults to us-east-1", () => {
    expect(inferS3Region("s3.us-west-004.backblazeb2.com")).toBe("us-west-004");
    expect(inferS3Region("https://s3.eu-central-2.wasabisys.com")).toBe("eu-central-2");
    expect(inferS3Region("s3.fr-par.scw.cloud")).toBe("fr-par");
    expect(inferS3Region("https://abc123.r2.cloudflarestorage.com")).toBe("auto");
    expect(inferS3Region("s3-eu-west-1.amazonaws.com")).toBe("eu-west-1");
    expect(inferS3Region("s3.my-company.com")).toBe("us-east-1");
    expect(inferS3Region("")).toBe("us-east-1");
    // A region typed in wins over the one the host implies.
    expect(s3Target(s3({ endpoint: "s3.us-west-004.backblazeb2.com", region: "us-east-005" }).s3)?.region).toBe("us-east-005");
  });

  it("refuses plain http except on this computer, and says what is missing", () => {
    expect(s3SettingsProblem(s3({ endpoint: "http://nas.lan:9000" }).s3)).toMatch(/http:\/\/ is not allowed/);
    expect(s3SettingsProblem(s3({ endpoint: "http://127.0.0.1:9000" }).s3)).toBeNull();
    expect(s3SettingsProblem(s3({ endpoint: "http://localhost:9000" }).s3)).toBeNull();
    expect(s3SettingsProblem(s3({ bucket: "" }).s3)).toMatch(/No bucket/);
    expect(s3SettingsProblem(s3({ bucket: "a/b" }).s3)).toMatch(/slash/);
    expect(s3SettingsProblem(s3({ secretAccessKey: "" }).s3)).toMatch(/secret access key/);
    expect(s3SettingsProblem(s3({ endpoint: "" }).s3)).toBeNull();
    expect(new S3Backend(s3({ endpoint: "http://nas.lan:9000" })).isConfigured()).toBe(false);
  });
});

describe("S3: the listing and the #96 marker", () => {
  it("parses keys, ETags and times, and leaves the prefix's subfolders out", () => {
    const page = parseListObjectsV2(listing([["konode/konode_history_a.json", md5a], ["konode/x&amp;y.json", md5b]], "tok"), "konode");
    expect(page.objects).toEqual([
      { key: "konode/konode_history_a.json", name: "konode_history_a.json", etag: md5a, modified: Date.parse("2026-11-27T09:00:00.000Z") },
      { key: "konode/x&y.json", name: "x&y.json", etag: md5b, modified: Date.parse("2026-11-27T09:00:00.000Z") },
    ]);
    expect(page.truncated).toBe(true);
    expect(page.next).toBe("tok");
  });

  it("trusts a single-part ETag at once and a multipart or odd one only through the settle rule", () => {
    expect(normalizeEtag(`"${md5a}"`)).toBe(md5a);
    expect(normalizeEtag(`W/"${md5a}"`)).toBe(md5a);
    expect(isExactEtag(md5a)).toBe(true);
    expect(isExactEtag(`${md5a}-3`)).toBe(false);
    expect(isExactEtag("1700000000-5f3")).toBe(false);
    expect(isExactEtag(null)).toBe(false);
  });

  it("pages through the listing, skips our own file and unchanged peers, and signs every request", async () => {
    const calls = serve((c) => {
      if (c.method === "GET" && c.url.pathname === "/sync") {
        expect(c.url.searchParams.get("list-type")).toBe("2");
        expect(c.url.searchParams.get("prefix")).toBe("konode/");
        expect(c.url.searchParams.get("delimiter")).toBe("/");
        if (!c.url.searchParams.get("continuation-token")) {
          return xml(listing([["konode/konode_history_me.json", md5a], ["konode/konode_history_a.json", md5a]], "p 2/="));
        }
        expect(c.url.searchParams.get("continuation-token")).toBe("p 2/=");
        return xml(listing([["konode/konode_history_b.json", md5b], ["konode/konode_history_c.json", `${md5b}-2`], ["konode/konode_bookmarks_b.json", md5a]]));
      }
      if (c.method === "GET") {
        const id = /konode_history_(\w+)\.json$/.exec(c.url.pathname)![1];
        // b changed again between the listing and the read: its GET carries a newer ETag.
        return new Response(JSON.stringify(packet(id)), { status: 200, headers: { ETag: id === "b" ? `"${md5a}"` : `"${md5b}-2"` } });
      }
    });

    const pull = await new S3Backend(s3()).downloadChanged("history", "me", { a: md5a, b: "older" });

    expect(pull.unchanged).toEqual([{ device_id: "a", marker: md5a, exact: true }]);
    expect(pull.fetched.map((f) => f.file)).toEqual([
      { device_id: "b", marker: md5a, exact: true },
      { device_id: "c", marker: `${md5b}-2`, exact: false },
    ]);
    expect(pull.fetched.map((f) => f.packet.device_id)).toEqual(["b", "c"]);
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      "GET /sync", "GET /sync", "GET /sync/konode/konode_history_b.json", "GET /sync/konode/konode_history_c.json",
    ]);
    for (const c of calls) {
      expect(c.headers.Authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKID\/\d{8}\/us-east-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
      expect(c.headers["x-amz-content-sha256"]).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
      expect(c.headers["x-amz-date"]).toMatch(/^\d{8}T\d{6}Z$/);
      // timedFetch's signal, no cookies, no HTTP cache.
      expect(c.init.signal).toBeInstanceOf(AbortSignal);
      expect(c.init.credentials).toBe("omit");
      expect(c.init.cache).toBe("no-store");
    }
  });

  it("lists the bucket's root when the prefix is empty, and a vanished file leaves its device out", async () => {
    const calls = serve((c) => {
      if (c.url.searchParams.has("list-type")) {
        expect(c.url.searchParams.has("prefix")).toBe(false);
        return xml(listing([["konode_sessions_a.json", md5a]]).replace("<Prefix>konode/</Prefix>", ""));
      }
      return s3Error(404, "NoSuchKey");
    });
    const pull = await new S3Backend(s3({ prefix: "" })).downloadChanged("sessions", "me", {});
    expect(pull.fetched).toEqual([]);
    expect(calls[1].url.pathname).toBe("/sync/konode_sessions_a.json");
  });
});

describe("S3: writing", () => {
  it("PUTs the file with its SHA-256 signed in, and treats a missing file as nothing to delete", async () => {
    const calls = serve((c) => {
      if (c.method === "PUT") return new Response(null, { status: 200, headers: { ETag: `"${md5a}"` } });
      if (c.method === "DELETE") return s3Error(404, "NoSuchKey");
    });
    const b = new S3Backend(s3({ prefix: "/my/konode/" }));
    await b.upload(packet("me", "bookmarks"));
    await b.deleteFile("konode_snap_bookmarks_1.json");
    expect(calls[0].url.pathname).toBe("/sync/my/konode/konode_bookmarks_me.json");
    expect(calls[0].headers["Content-Type"]).toBe("application/json");
    const body = calls[0].body!;
    const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body)))].map((x) => x.toString(16).padStart(2, "0")).join("");
    expect(calls[0].headers["x-amz-content-sha256"]).toBe(digest);
    expect(calls[1].method).toBe("DELETE");
  });

  it("does not take a web page answering 200 to a PUT for a write that went through", async () => {
    serve(() => new Response("<!doctype html><title>Checking your browser</title>", { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }));
    await expect(new S3Backend(s3()).putFile("x.json", "{}")).rejects.toThrow(/answered with a web page, not the S3 API/);
  });

  it("signs again with the server's time after RequestTimeTooSkewed", async () => {
    let n = 0;
    const calls = serve(() => {
      n++;
      if (n === 1) return s3Error(403, "RequestTimeTooSkewed", "<ServerTime>2030-01-01T00:00:00Z</ServerTime>");
      return new Response(null, { status: 200 });
    });
    await new S3Backend(s3()).putFile("x.json", "{}");
    expect(calls).toHaveLength(2);
    expect(calls[0].headers["x-amz-date"].slice(0, 4)).not.toBe("2030");
    expect(calls[1].headers["x-amz-date"].slice(0, 8)).toBe("20300101");
  });
});

describe("S3: Test connection says what is wrong in plain words", () => {
  const test = (answer: (c: Call) => Response | undefined, over = {}) => {
    const calls = serve(answer);
    return new S3Backend(s3(over)).testConnection().then((r) => ({ ...r, calls }));
  };

  it("lists, writes, reads back and deletes a test file of its own", async () => {
    const r = await test((c) => {
      if (c.url.searchParams.has("list-type")) {
        expect(c.url.searchParams.get("max-keys")).toBe("1");
        return xml(listing([]));
      }
      if (c.method === "PUT" || c.method === "DELETE") return new Response(null, { status: c.method === "PUT" ? 200 : 204 });
      if (c.method === "GET") return new Response("{}", { status: 200, headers: { ETag: `"${md5a}"` } });
    });
    expect(r).toMatchObject({ ok: true, message: `Connected to the bucket "sync" on s3.example.com. Konode can list, read, write and delete there.` });
    expect(r.calls.map((c) => c.method)).toEqual(["GET", "PUT", "GET", "DELETE"]);
    expect(r.calls[1].url.pathname).toMatch(/^\/sync\/konode\/konode_connection_test_[0-9a-z]+\.json$/);
  });

  it("names a missing bucket, a wrong key, a wrong secret and a wrong region", async () => {
    expect((await test(() => s3Error(404, "NoSuchBucket"))).message).toMatch(/no bucket named "sync" on s3\.example\.com\. Create it first/);
    expect((await test(() => s3Error(403, "InvalidAccessKeyId"))).message).toMatch(/doesn't know this access key ID/);
    expect((await test(() => s3Error(403, "SignatureDoesNotMatch"))).message).toMatch(/secret access key doesn't match.*Host header/);
    expect((await test(() => s3Error(400, "AuthorizationHeaderMalformed", "<Region>eu-west-1</Region>"))).message)
      .toMatch(/The bucket is in region eu-west-1, not us-east-1\. Enter eu-west-1 under Region/);
  });

  it("says when the key can list but not write", async () => {
    const r = await test((c) => (c.method === "PUT" ? s3Error(403, "AccessDenied") : xml(listing([]))));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/^Konode can list the bucket "sync" on s3\.example\.com, but can't write to it\. The access key may not do this/);
  });

  it("says when the key can do everything but delete, and still passes", async () => {
    const r = await test((c) => {
      if (c.method === "DELETE") return s3Error(403, "AccessDenied");
      if (c.method === "PUT") return new Response(null, { status: 200 });
      if (c.url.searchParams.has("list-type")) return xml(listing([]));
      return new Response("{}", { status: 200 });
    });
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/may not delete files/);
  });

  it("recognises a bot check or a login page in front of the server", async () => {
    const anubis = await test(() => new Response("<!doctype html><html><title>Making sure you're not a bot!</title></html>", { status: 200, headers: { "Content-Type": "text/html" } }));
    expect(anubis.ok).toBe(false);
    expect(anubis.message).toMatch(/s3\.example\.com answered with a web page, not the S3 API\. Something in front of the server, such as a bot check, a login page or a proxy/);
    // No Content-Type at all, the page itself gives it away.
    const bare = await test(() => new Response("<html><body>Sign in</body></html>", { status: 200 }));
    expect(bare.message).toMatch(/answered with a web page/);
    // 200 with something that is neither a page nor a listing.
    const odd = await test(() => new Response(`{"ok":true}`, { status: 200, headers: { "Content-Type": "application/json" } }));
    expect(odd.message).toMatch(/not an S3 listing/);
    expect(looksLikeWebPage(null, "  <!DOCTYPE html>")).toBe(true);
    expect(looksLikeWebPage("application/xml", "<?xml version=\"1.0\"?><Error/>")).toBe(false);
  });

  it("refuses an http:// server before sending anything", async () => {
    const r = await test(() => undefined, { endpoint: "http://nas.lan:9000" });
    expect(r).toMatchObject({ ok: false });
    expect(r.message).toMatch(/http:\/\/ is not allowed/);
    expect(r.calls).toHaveLength(0);
  });
});
