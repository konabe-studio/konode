import { describe, it, expect } from "vitest";
import { signV4, sha256Hex, uriEncode, canonicalPath, canonicalQuery, amzDate, EMPTY_SHA256 } from "./s3-sigv4";

// The signer against AWS's own published vectors. A signature is a hash of everything
// before it, so one matching hex string proves the canonical request, the string to sign
// and the key derivation all at once: none of these can pass by accident.

describe("SigV4: the generic test suite (aws-c-auth, tests/aws-signing-test-suite/v4)", () => {
  // context.json of every vector below: these credentials, us-east-1, service "service",
  // 2015-08-30T12:36:00Z. The expected values are each folder's header-signature.txt.
  const creds = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
  const base = { region: "us-east-1", service: "service", date: new Date("2015-08-30T12:36:00Z") };
  const get = (path: string, headers?: Record<string, string>) =>
    signV4({ ...base, method: "GET", url: `https://example.amazonaws.com${path}`, headers, payloadHash: EMPTY_SHA256 }, creds);

  it("get-vanilla", async () => {
    const s = await get("/");
    expect(s.canonicalRequest).toBe(
      "GET\n/\n\nhost:example.amazonaws.com\nx-amz-date:20150830T123600Z\n\nhost;x-amz-date\n" + EMPTY_SHA256,
    );
    expect(s.signature).toBe("5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31");
    expect(s.headers.Authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    );
  });

  it("get-vanilla-query-order-key-case: parameters sorted", async () => {
    expect((await get("/?Param2=value2&Param1=value1")).signature)
      .toBe("b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500");
  });

  it("get-vanilla-query-unreserved: the unreserved characters stay as they are", async () => {
    const u = "-._~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    expect((await get(`/?${u}=${u}`)).signature)
      .toBe("9c3e54bfcdf0b19771a7f523ee5669cdf59bc7cc0884027167c21bb143a40197");
  });

  it("get-utf8: a non-ASCII path, encoded once as UTF-8", async () => {
    const s = await get("/ሴ");
    expect(s.canonicalRequest.split("\n")[1]).toBe("/%E1%88%B4");
    expect(s.signature).toBe("8318018e0b0f223aa2bbf98705b62bb787dc9c0e678f255a891fd03141be5d85");
  });

  it("get-header-value-trim: values trimmed, inner runs of spaces made one", async () => {
    expect((await get("/", { "My-Header1": " value1", "My-Header2": ' "a   b   c"' })).signature)
      .toBe("acc3ed3afb60bb290fc8d2dd0098b9911fcaa05412b367055dee359757a9c736");
  });

  it("post-vanilla-query", async () => {
    const s = await signV4({ ...base, method: "POST", url: "https://example.amazonaws.com/?Param1=value1", payloadHash: EMPTY_SHA256 }, creds);
    expect(s.signature).toBe("28038455d6de14eafc1f9222cf5aa6f1a96197d7deb8263271d420d138af7f11");
  });

  it("post-x-www-form-urlencoded: a signed body (sign_body, so x-amz-content-sha256 is signed)", async () => {
    const body = "Param1=value1";
    const hash = await sha256Hex(body);
    const s = await signV4({
      ...base, method: "POST", url: "https://example.amazonaws.com/", payloadHash: hash,
      headers: { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": "13", "x-amz-content-sha256": hash },
    }, creds);
    expect(s.signature).toBe("d3875051da38690788ef43de4db0d8f280229d82040bfac253562e56c3f20e0b");
  });
});

describe("SigV4: the S3 API reference's worked examples", () => {
  // "Signature Calculations for the Authorization Header: Transferring Payload in a Single
  // Chunk", Amazon S3 API Reference: these credentials, us-east-1, s3, 2013-05-24.
  const creds = { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" };
  const base = { region: "us-east-1", service: "s3", date: new Date("2013-05-24T00:00:00Z") };
  const host = "https://examplebucket.s3.amazonaws.com";

  it("GET Object, with a Range header", async () => {
    const s = await signV4({
      ...base, method: "GET", url: `${host}/test.txt`, payloadHash: EMPTY_SHA256,
      headers: { Range: "bytes=0-9", "x-amz-content-sha256": EMPTY_SHA256 },
    }, creds);
    expect(s.canonicalRequest).toBe([
      "GET", "/test.txt", "",
      "host:examplebucket.s3.amazonaws.com", "range:bytes=0-9",
      `x-amz-content-sha256:${EMPTY_SHA256}`, "x-amz-date:20130524T000000Z", "",
      "host;range;x-amz-content-sha256;x-amz-date", EMPTY_SHA256,
    ].join("\n"));
    expect(s.signature).toBe("f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41");
  });

  it("PUT Object, a key with $ in it", async () => {
    const hash = await sha256Hex("Welcome to Amazon S3.");
    expect(hash).toBe("44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072");
    const s = await signV4({
      ...base, method: "PUT", url: `${host}/test$file.text`, payloadHash: hash,
      headers: { Date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-storage-class": "REDUCED_REDUNDANCY", "x-amz-content-sha256": hash },
    }, creds);
    expect(s.canonicalRequest.split("\n")[1]).toBe("/test%24file.text");
    expect(s.signature).toBe("98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd");
  });

  it("GET Bucket Lifecycle, a parameter with no value", async () => {
    const s = await signV4({
      ...base, method: "GET", url: `${host}/?lifecycle`, payloadHash: EMPTY_SHA256,
      headers: { "x-amz-content-sha256": EMPTY_SHA256 },
    }, creds);
    expect(s.canonicalRequest.split("\n")[2]).toBe("lifecycle=");
    expect(s.signature).toBe("fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543");
  });

  it("Get Bucket (List Objects)", async () => {
    const s = await signV4({
      ...base, method: "GET", url: `${host}/?max-keys=2&prefix=J`, payloadHash: EMPTY_SHA256,
      headers: { "x-amz-content-sha256": EMPTY_SHA256 },
    }, creds);
    expect(s.signature).toBe("34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7");
  });
});

describe("SigV4: the pieces", () => {
  it("encodes what encodeURIComponent leaves alone, and keeps / only in a path", () => {
    expect(uriEncode("a!b'c(d)e*f~g h/i")).toBe("a%21b%27c%28d%29e%2Af~g%20h%2Fi");
    expect(uriEncode("konode/x y", true)).toBe("konode/x%20y");
  });

  it("decodes and re-encodes each path segment once, so a pre-encoded path is not encoded twice", () => {
    expect(canonicalPath("/bucket/konode/a%20b.json")).toBe("/bucket/konode/a%20b.json");
    expect(canonicalPath("/bucket/a b+c")).toBe("/bucket/a%20b%2Bc");
    expect(canonicalPath("/bucket/./x/../y")).toBe("/bucket/./x/../y");
    expect(canonicalPath("")).toBe("/");
  });

  it("sorts the query by name, then value, and encodes / in a value", () => {
    expect(canonicalQuery("?prefix=konode/&list-type=2&delimiter=/"))
      .toBe("delimiter=%2F&list-type=2&prefix=konode%2F");
    expect(canonicalQuery("?b=2&a=2&a=1")).toBe("a=1&a=2&b=2");
    expect(canonicalQuery("")).toBe("");
  });

  it("dates as x-amz-date wants them", () => {
    expect(amzDate(new Date("2026-11-27T09:05:03.456Z"))).toBe("20261127T090503Z");
  });

  it("adds a session token, signed", async () => {
    const s = await signV4({
      method: "GET", url: "https://b.example.com/k", payloadHash: EMPTY_SHA256, region: "auto", service: "s3",
      date: new Date("2026-01-01T00:00:00Z"),
    }, { accessKeyId: "A", secretAccessKey: "S", sessionToken: "T" });
    expect(s.headers["x-amz-security-token"]).toBe("T");
    expect(s.headers.Authorization).toContain("SignedHeaders=host;x-amz-date;x-amz-security-token,");
  });
});
