import { describe, it, expect } from "vitest";
import { isRefusedHttpUrl, isSafeContentUrl, isSecureBackendUrl, isSensitiveUrl } from "@/lib/utils/url";

describe("isSafeContentUrl", () => {
  it("allows http(s) web URLs", () => {
    expect(isSafeContentUrl("https://example.com/page")).toBe(true);
    expect(isSafeContentUrl("http://example.com")).toBe(true);
  });
  it("rejects injection/exfiltration schemes", () => {
    expect(isSafeContentUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeContentUrl("data:text/html,<script>1</script>")).toBe(false);
    expect(isSafeContentUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeContentUrl("chrome://settings")).toBe(false);
  });
  it("rejects empty / malformed input", () => {
    expect(isSafeContentUrl("")).toBe(false);
    expect(isSafeContentUrl(undefined)).toBe(false);
    expect(isSafeContentUrl("not a url")).toBe(false);
  });
});

describe("isSensitiveUrl", () => {
  it("flags an OAuth token in the fragment (the sopronfest callback case)", () => {
    expect(isSensitiveUrl("https://sopronfest.hu/account/callback#access_token=eyJhbGciOiJ")).toBe(true);
  });
  it("flags token-bearing query params", () => {
    expect(isSensitiveUrl("https://x.com/cb?id_token=abc")).toBe(true);
    expect(isSensitiveUrl("https://x.com/reset?token=abc123")).toBe(true);
    expect(isSensitiveUrl("https://x.com/?refresh_token=z")).toBe(true);
    expect(isSensitiveUrl("https://x.com/login?password=hunter2")).toBe(true);
  });
  it("flags the pages of a Google sign-in (the Orion Drive setup, 2026-12-07)", () => {
    // The four hops that reached a backend, with made-up values.
    expect(isSensitiveUrl("https://accounts.google.hu/accounts/SetSID?ssdc=1&sidt=ALWU2cFAKE")).toBe(true);
    expect(isSensitiveUrl("https://accounts.google.com/CheckCookie?continue=https%3A%2F%2Fwww.google.com%2F")).toBe(true);
    expect(isSensitiveUrl("https://accounts.google.com/signin/oauth/v3/consent?authuser=0&part=AJi8hFAKE")).toBe(true);
    expect(isSensitiveUrl("https://accounts.google.com/v3/signin/challenge/dp?TL=APouJzFAKE")).toBe(true);
    // Every country twin, and YouTube's half of the session handoff.
    expect(isSensitiveUrl("https://accounts.google.co.uk/accounts/SetSID?sidt=x")).toBe(true);
    expect(isSensitiveUrl("https://accounts.google.com.br/accounts/SetSID?sidt=x")).toBe(true);
    expect(isSensitiveUrl("https://accounts.youtube.com/accounts/SetSID?ssdc=1&sidt=x&continue=https%3A%2F%2Fwww.youtube.com")).toBe(true);
    expect(isSensitiveUrl("https://ACCOUNTS.GOOGLE.COM/ServiceLogin")).toBe(true);
  });
  it("flags a SetSID handoff token on any host", () => {
    expect(isSensitiveUrl("https://www.blogger.com/accounts/SetSID?ssdc=1&sidt=ALWU2cFAKE")).toBe(true);
  });
  it("leaves Google's other services, and a `tl` that is a language, alone", () => {
    expect(isSensitiveUrl("https://myaccount.google.com/security")).toBe(false);
    expect(isSensitiveUrl("https://mail.google.com/mail/u/0/#inbox")).toBe(false);
    expect(isSensitiveUrl("https://translate.google.com/?sl=auto&tl=en&text=szia")).toBe(false);
    expect(isSensitiveUrl("https://www.google.com/search?q=accounts.google.com")).toBe(false);
    expect(isSensitiveUrl("https://accounts.google.com.example.net/")).toBe(false);
  });
  it("does NOT flag ordinary URLs (no over-filtering)", () => {
    expect(isSensitiveUrl("https://telex.hu/belfold/2026/07/21/cikk")).toBe(false);
    expect(isSensitiveUrl("https://shop.com/list?code=US&sort=price")).toBe(false); // discount/country code
    expect(isSensitiveUrl("https://example.com/page")).toBe(false);
    expect(isSensitiveUrl(undefined)).toBe(false);
    expect(isSensitiveUrl("not a url")).toBe(false);
  });
});

describe("isSecureBackendUrl", () => {
  it("allows https", () => {
    expect(isSecureBackendUrl("https://cloud.example.com/remote.php/dav")).toBe(true);
  });
  it("allows http only for loopback hosts", () => {
    expect(isSecureBackendUrl("http://localhost:8080/dav")).toBe(true);
    expect(isSecureBackendUrl("http://127.0.0.1/dav")).toBe(true);
    expect(isSecureBackendUrl("http://[::1]:5000/dav")).toBe(true);
  });
  it("rejects http to any non-loopback host", () => {
    expect(isSecureBackendUrl("http://cloud.example.com/dav")).toBe(false);
    expect(isSecureBackendUrl("http://192.168.1.10/dav")).toBe(false);
  });
  it("rejects empty / malformed input", () => {
    expect(isSecureBackendUrl("")).toBe(false);
    expect(isSecureBackendUrl(undefined)).toBe(false);
  });
});

describe("isRefusedHttpUrl", () => {
  it("flags http to a host other than this computer (#83)", () => {
    expect(isRefusedHttpUrl("http://alist.example.com:5244/dav/")).toBe(true);
    expect(isRefusedHttpUrl("  HTTP://192.168.1.10/dav")).toBe(true);
    expect(isRefusedHttpUrl("http://127.0.0.2/dav")).toBe(true);
  });
  it("leaves https, loopback http and non-addresses alone", () => {
    expect(isRefusedHttpUrl("https://alist.example.com/dav/")).toBe(false);
    expect(isRefusedHttpUrl("http://localhost:8080/dav")).toBe(false);
    expect(isRefusedHttpUrl("http://127.0.0.1/dav")).toBe(false);
    expect(isRefusedHttpUrl("not a web address")).toBe(false);
    expect(isRefusedHttpUrl("")).toBe(false);
    expect(isRefusedHttpUrl(undefined)).toBe(false);
  });
});
