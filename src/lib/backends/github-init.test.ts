import { describe, it, expect, afterEach, vi } from "vitest";
import { GitHubBackend } from "./github-backend";
import type { BackendConfig, SyncPacket } from "@/lib/types";

// Initializing an empty repository threw away the result of the call that creates the
// first commit and set `repoInitialized = true` either way. A token without Contents:
// write failed right there — where we know exactly what went wrong — but the user saw it
// later as an unexplained upload failure, once per data type, with nothing naming the
// cause. The same eight lines also pinned that first commit to "main" while every other
// request used the configured branch.

const cfg = (branch?: string): BackendConfig => ({
  type: "github", label: "GitHub", enabled: true,
  github: { token: "t", repo: "owner/repo", ...(branch ? { branch } : {}) },
});

/**
 * An EMPTY private repo with no default_branch at all, with the README PUT answering
 * `initStatus`. GitHub itself names one for an empty repository: see the next block.
 */
function emptyRepo(initStatus: number): { puts: Array<Record<string, unknown>> } {
  const puts: Array<Record<string, unknown>> = [];
  vi.stubGlobal("fetch", (url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === "PUT") {
      puts.push(JSON.parse(init.body ?? "{}"));
      // ONLY the README (the initializing commit) answers `initStatus`. The data file that
      // follows always succeeds — otherwise a test asserting the init failure would pass
      // just because the later upload failed too, which is how it passed with the check
      // deleted.
      const isInit = String(url).includes("README.md");
      const status = isInit ? initStatus : 201;
      return Promise.resolve({
        ok: status >= 200 && status < 300, status,
        text: () => Promise.resolve(""), json: () => Promise.resolve({}),
      } as Response);
    }
    // repo metadata: private, and empty (no default_branch)
    return Promise.resolve({
      ok: true, status: 200,
      json: () => Promise.resolve({ private: true }),
    } as Response);
  });
  return { puts };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("GitHub: initializing an empty repository", () => {
  it("fails loudly when the first commit can't be written", async () => {
    emptyRepo(403); // token without Contents: write

    await expect(
      new GitHubBackend(cfg()).upload({
        version: "1.0", device_id: "d1", timestamp: "2026-07-31T10:00:00.000Z",
        data_type: "bookmarks", checksum: "a".repeat(64), encrypted: false, payload: "[]",
      })
    ).rejects.toThrow(/403/);
  });

  it("names the likely cause rather than just the status", async () => {
    emptyRepo(403);

    await expect(
      new GitHubBackend(cfg()).upload({
        version: "1.0", device_id: "d1", timestamp: "2026-07-31T10:00:00.000Z",
        data_type: "bookmarks", checksum: "a".repeat(64), encrypted: false, payload: "[]",
      })
    ).rejects.toThrow(/Contents: write/);
  });

  it("writes the first commit to the CONFIGURED branch, not always main", async () => {
    // Pinning it to main put the initial commit on a branch nothing else touched, and
    // then every upload failed against a branch that did not exist.
    const { puts } = emptyRepo(201);

    await new GitHubBackend(cfg("konode")).upload({
      version: "1.0", device_id: "d1", timestamp: "2026-07-31T10:00:00.000Z",
      data_type: "bookmarks", checksum: "a".repeat(64), encrypted: false, payload: "[]",
    });

    const readme = puts.find((p) => String(p.message).includes("initialize"));
    expect(readme?.branch).toBe("konode");
  });

  it("still defaults to main when no branch is configured", async () => {
    const { puts } = emptyRepo(201);

    await new GitHubBackend(cfg()).upload({
      version: "1.0", device_id: "d1", timestamp: "2026-07-31T10:00:00.000Z",
      data_type: "bookmarks", checksum: "a".repeat(64), encrypted: false, payload: "[]",
    });

    expect(puts.find((p) => String(p.message).includes("initialize"))?.branch).toBe("main");
  });
});

// GitHub names a default branch for an empty repository too. A new private repository
// created without a README answers `default_branch: "main"`, `GET /branches/main` is a 404,
// and the branch list is `[]` (checked on real empty repositories, 2026-11-23). Konode read
// the named branch as "has commits": Test connection failed with "Branch 'main' doesn't
// exist in owner/repo. Its default branch is 'main'.", and the first sync skipped the
// commit that creates the branch.

type Call = { url: string; method: string; cache?: RequestCache; body?: Record<string, unknown> };

/**
 * A private repository that names `main` as its default branch, with `branches` on it
 * (none: empty). Every request is recorded; writes succeed.
 */
function githubRepo(branches: string[]): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    const c: Call = {
      url: String(url), method: init?.method ?? "GET", cache: init?.cache,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(c);
    const answer = (status: number, json: unknown = {}) => Promise.resolve({
      ok: status >= 200 && status < 300, status,
      json: () => Promise.resolve(json), text: () => Promise.resolve(JSON.stringify(json)),
    } as Response);
    const path = new URL(c.url).pathname;
    if (c.method !== "GET") return answer(201);
    if (path === "/user") return answer(200, { login: "owner" });
    if (path === "/repos/owner/repo") return answer(200, { private: true, full_name: "owner/repo", default_branch: "main" });
    if (path === "/repos/owner/repo/branches") return answer(200, branches.map((name) => ({ name })));
    const branch = path.match(/^\/repos\/owner\/repo\/branches\/(.+)$/);
    if (branch) return branches.includes(decodeURIComponent(branch[1])) ? answer(200, { name: branch[1] }) : answer(404);
    return answer(404); // contents: no such file
  });
  return calls;
}

const packet: SyncPacket = {
  version: "1.0", device_id: "d1", timestamp: "2026-11-23T10:00:00.000Z",
  data_type: "bookmarks", checksum: "a".repeat(64), encrypted: false, payload: "[]",
};

describe("GitHub: an empty repository that names a default branch", () => {
  it("passes Test connection, saying the first sync initializes it", async () => {
    githubRepo([]);
    const r = await new GitHubBackend(cfg()).testConnection();
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/empty repo, will initialize on first sync/);
  });

  it("still names a mistyped branch in a repository that has commits", async () => {
    githubRepo(["main"]);
    const r = await new GitHubBackend(cfg("mian")).testConnection();
    expect(r).toEqual({ ok: false, message: "Branch 'mian' doesn't exist in owner/repo. Its default branch is 'main'." });
  });

  it("asks the branch list only when the configured branch is missing", async () => {
    const calls = githubRepo(["main"]);
    expect((await new GitHubBackend(cfg()).testConnection()).ok).toBe(true);
    expect(calls.some((c) => new URL(c.url).pathname === "/repos/owner/repo/branches")).toBe(false);
  });

  it("makes the first commit on the configured branch at the first sync", async () => {
    const calls = githubRepo([]);
    await new GitHubBackend(cfg("konode")).upload(packet);
    const writes = calls.filter((c) => c.method === "PUT");
    // The README first, since that is the commit that creates the branch, then the data.
    expect(writes.map((c) => new URL(c.url).pathname)).toEqual([
      "/repos/owner/repo/contents/README.md",
      "/repos/owner/repo/contents/konode/konode_bookmarks_d1.json",
    ]);
    expect(writes[0].body?.branch).toBe("konode");
  });

  it("writes no README into a repository that has commits", async () => {
    const calls = githubRepo(["main"]);
    await new GitHubBackend(cfg()).upload(packet);
    expect(calls.some((c) => c.url.includes("README.md"))).toBe(false);
  });

  it("reads the branch list past the browser cache", async () => {
    // GitHub sends max-age=60 on it. A cached `[]` from before the first commit would make
    // the next sync try to create the README again, and fail because it is there.
    const calls = githubRepo([]);
    await new GitHubBackend(cfg()).upload(packet);
    const list = calls.find((c) => new URL(c.url).pathname === "/repos/owner/repo/branches");
    expect(list?.cache).toBe("no-store");
  });

  it("fails the first sync with the status when the branch list can't be read", async () => {
    vi.stubGlobal("fetch", (url: string) => {
      const path = new URL(String(url)).pathname;
      const status = path === "/repos/owner/repo/branches" ? 403 : 200;
      return Promise.resolve({
        ok: status === 200, status,
        json: () => Promise.resolve({ private: true, default_branch: "main" }),
      } as Response);
    });
    await expect(new GitHubBackend(cfg()).upload(packet)).rejects.toThrow("Branch check failed (HTTP 403)");
  });
});
