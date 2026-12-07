import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  exportHistory, importHistory, historyTimeMs, historyInMilliseconds, historyWindowStart, resetHistoryClock,
  newLocalHistoryIndex,
} from "@/lib/handlers/history-handler";

// Orion counts history time in SECONDS where Chrome and Firefox count milliseconds (Orion
// 1.1.4 on macOS, 2026-12-07). Before this was handled, its own visits reached the other
// devices dated January 1970, and a visit from another device was filed in Orion's history in
// the year 58903. The fake models it with __engine "orion" (test/setup.ts).

const ORION_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const fake = chrome.history as unknown as { __engine: string };
const all = () => chrome.history.search({ text: "", startTime: 0, maxResults: 1000 });
const entry = async (url: string) => (await all()).find((h) => h.url === url);

/** A visit Orion made itself, `minutesAgo` ago, as it stores and reports it: in seconds. */
async function orionVisit(url: string, minutesAgo = 0): Promise<number> {
  const seconds = Math.floor((Date.now() - minutesAgo * 60_000) / 1000);
  await chrome.history.addUrl({ url, visitTime: seconds } as chrome.history.Url);
  return seconds;
}

beforeEach(() => {
  vi.stubGlobal("navigator", { userAgent: ORION_UA });
  fake.__engine = "orion";
  resetHistoryClock();
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetHistoryClock();
});

describe("historyTimeMs", () => {
  it("turns seconds into milliseconds and leaves milliseconds alone", () => {
    expect(historyTimeMs(1796641020)).toBe(1796641020000);
    expect(historyTimeMs(1796642560038)).toBe(1796642560038);
    expect(historyTimeMs(undefined)).toBeUndefined();
    expect(historyTimeMs(0)).toBe(0);
  });

  it("fixes a peer packet from an older Orion build before anything weighs it", () => {
    const fixed = historyInMilliseconds([
      { url: "https://a.example/", lastVisitTime: 1796641020, visitCount: 1 },
      { url: "https://b.example/", lastVisitTime: 1796642560038, visitCount: 1 },
    ]);
    expect(fixed.map((i) => i.lastVisitTime)).toEqual([1796641020000, 1796642560038]);
    // Read as milliseconds, the seconds entry pulled the local read back to 1970.
    expect(historyWindowStart(fixed)).toBeGreaterThan(1_700_000_000_000);
  });
});

describe("Orion: history counts seconds", () => {
  it("publishes Orion's own visits in milliseconds, not dated 1970", async () => {
    const seconds = await orionVisit("https://own.example/", 5);
    const [item] = await exportHistory();
    expect(item.url).toBe("https://own.example/");
    expect(item.lastVisitTime).toBe(seconds * 1000);
  });

  it("files a peer's visit at its real date, not in the year 58903", async () => {
    await orionVisit("https://native.example/", 60); // Orion's own, so the unit is known
    const peerTime = Date.now() - 10 * 60_000 + 437; // a peer's millisecond time
    await importHistory([{ url: "https://peer.example/", lastVisitTime: peerTime, visitCount: 1 }]);
    const stored = await entry("https://peer.example/");
    // Stored in seconds, as Orion keeps it, and on the second the peer visited.
    expect(stored?.lastVisitTime).toBe(Math.floor(peerTime / 1000));
    expect(new Date(historyTimeMs(stored!.lastVisitTime!)).getUTCFullYear()).toBe(new Date().getUTCFullYear());
  });

  it("tells the unit next to the visits an older build filed in the year 58903", async () => {
    // What 1.7.0 left on an Orion that synced history: peer visits filed far ahead, which
    // Orion then leaves out of every answer, and which this build has no record of importing.
    for (let i = 0; i < 5; i++) {
      await chrome.history.addUrl({ url: `https://old-${i}.example/`, visitTime: 1796642560038 + i } as chrome.history.Url);
    }
    await orionVisit("https://native.example/", 90);
    const peerTime = Date.now() - 3 * 60_000;
    await importHistory([{ url: "https://after.example/", lastVisitTime: peerTime, visitCount: 1 }]);
    expect((await entry("https://after.example/"))?.lastVisitTime).toBe(Math.floor(peerTime / 1000));
  });

  it("never asks Orion with an end time, which it answers with nothing", async () => {
    // Two peers in one sync, the second reaching further back: the shared index has to be
    // extended. Asked with an end time, Orion returned no visits, so the page Orion already
    // had looked new and the older visit was added on top of the newer one.
    await orionVisit("https://shared.example/", 120);
    const index = newLocalHistoryIndex();
    await importHistory([{ url: "https://recent.example/", lastVisitTime: Date.now() - 30 * 60_000, visitCount: 1 }], index);
    await importHistory([{ url: "https://shared.example/", lastVisitTime: Date.now() - 180 * 60_000, visitCount: 1 }], index);
    expect((await entry("https://shared.example/"))?.visitCount).toBe(1);
  });

  it("does not detect it from the device's own build: Orion tells extensions it is Chromium", async () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36" });
    await orionVisit("https://native.example/", 90);
    const peerTime = Date.now() - 3 * 60_000;
    await importHistory([{ url: "https://chromium-ua.example/", lastVisitTime: peerTime, visitCount: 1 }]);
    expect((await entry("https://chromium-ua.example/"))?.lastVisitTime).toBe(Math.floor(peerTime / 1000));
  });

  it("takes a peer's visit once, not again on every sync, though Orion drops the milliseconds", async () => {
    await orionVisit("https://native.example/", 60);
    const item = { url: "https://once.example/", lastVisitTime: Date.now() - 120_000 + 999, visitCount: 1 };
    await importHistory([item]);
    await importHistory([item]);
    await importHistory([item]);
    expect((await entry("https://once.example/"))?.visitCount).toBe(1);
  });

  it("still takes a NEWER visit to a page Orion already has", async () => {
    await orionVisit("https://both.example/", 30);
    await importHistory([{ url: "https://both.example/", lastVisitTime: Date.now() - 60_000, visitCount: 1 }]);
    expect((await entry("https://both.example/"))?.visitCount).toBe(2);
  });

  it("does not take an OLDER visit to a page Orion holds in seconds", async () => {
    await orionVisit("https://newer-here.example/", 1);
    await importHistory([{ url: "https://newer-here.example/", lastVisitTime: Date.now() - 3_600_000, visitCount: 1 }]);
    expect((await entry("https://newer-here.example/"))?.visitCount).toBe(1);
  });

  it("does not publish a page that only arrived from a peer (CO-6 holds in seconds too)", async () => {
    await importHistory([{ url: "https://arrived.example/", lastVisitTime: Date.now() - 300_000, visitCount: 1 }]);
    expect((await exportHistory()).map((i) => i.url)).not.toContain("https://arrived.example/");
  });

  it("publishes such a page once the user visits it on Orion", async () => {
    await importHistory([{ url: "https://revisit.example/", lastVisitTime: Date.now() - 300_000, visitCount: 1 }]);
    // Orion stamps its own visit in whole seconds, so it has to land a few seconds later.
    await chrome.history.addUrl({ url: "https://revisit.example/", visitTime: Math.floor(Date.now() / 1000) + 10 } as chrome.history.Url);
    expect((await exportHistory()).map((i) => i.url)).toContain("https://revisit.example/");
  });

  it("keeps milliseconds when the browser's own visits come in milliseconds", async () => {
    // Should Orion move to the standard unit, its own visits say so, and Konode follows.
    fake.__engine = "firefox"; // stores and reports exactly what it is given
    await chrome.history.addUrl({ url: "https://ms-native.example/", visitTime: Date.now() - 600_000 } as chrome.history.Url);
    const peerTime = Date.now() - 120_000;
    await importHistory([{ url: "https://ms-peer.example/", lastVisitTime: peerTime, visitCount: 1 }]);
    expect((await entry("https://ms-peer.example/"))?.lastVisitTime).toBe(peerTime);
  });
});

describe("other engines are untouched", () => {
  it("Firefox keeps the millisecond time it is given", async () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:161.0) Gecko/20100101 Firefox/161.0" });
    fake.__engine = "firefox";
    const peerTime = 1_783_492_571_152;
    await importHistory([{ url: "https://ff.example/", lastVisitTime: peerTime, visitCount: 1 }]);
    expect((await entry("https://ff.example/"))?.lastVisitTime).toBe(peerTime);
  });
});
