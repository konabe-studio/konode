import { describe, it, expect } from "vitest";
import { importBookmarks, exportBookmarkPayload } from "@/lib/handlers/bookmarks-handler";
import { getMergeDates, setTombstones } from "@/lib/utils/storage";
import type { BookmarkPayload, SyncBookmark } from "@/lib/types";

// A bookmark a merge creates is stamped by the browser with the moment it was created, and
// `dateAdded` is what every device compares a deletion against. So a copy made from a peer's
// file read just before that peer deleted the bookmark looked NEWER than the deletion: the
// deleting device took the bookmark back from the copy, and the copy's own device refused the
// deletion. Seen in a Helium + Waterfox log (2026-11-28): Helium recorded 6 deletions at
// 22:08:38, Waterfox's merge created the same 6 from Helium's previous file at 22:08:50, and
// at 22:09:00 Helium merged the 6 back in.

const SECOND = 1000;
const DAY = 24 * 60 * 60 * SECOND;

function bookmark(id: string, url: string, dateAdded: number): SyncBookmark {
  return { id, parentId: "1", title: url, url, dateAdded };
}

function payload(barChildren: SyncBookmark[], tombstones: BookmarkPayload["tombstones"] = []): BookmarkPayload {
  return {
    tree: [{
      id: "0", parentId: null, title: "", dateAdded: 0,
      children: [
        { id: "1", parentId: "0", title: "Bookmarks bar", dateAdded: 0, children: barChildren },
        { id: "2", parentId: "0", title: "Other bookmarks", dateAdded: 0, children: [] },
        { id: "3", parentId: "0", title: "Mobile bookmarks", dateAdded: 0, children: [] },
      ],
    }],
    tombstones,
  };
}

async function localUrls(): Promise<string[]> {
  return (await chrome.bookmarks.getChildren("1")).map((c) => c.url!).filter(Boolean).sort();
}

function exported(out: BookmarkPayload, url: string): SyncBookmark | undefined {
  return out.tree[0].children![0].children!.find((c) => c.url === url);
}

/** Switch to playing another device: no bookmarks, no Konode state. */
async function anotherDevice(): Promise<void> {
  for (const c of await chrome.bookmarks.getChildren("1")) await chrome.bookmarks.removeTree(c.id);
  await chrome.storage.local.clear();
}

describe("a bookmark a merge created carries the peer's date, not the moment of the copy", () => {
  it("publishes the date the peer gave it", async () => {
    const savedAt = Date.now() - DAY;
    await importBookmarks(payload([bookmark("p1", "https://a.com", savedAt)]), "merge", "lww");

    const out = await exportBookmarkPayload();
    expect(exported(out, "https://a.com")?.dateAdded).toBe(savedAt);
  });

  it("does not bring a deletion back to the device that made it", async () => {
    // Play the copying device: it reads the peer's file from before the deletion.
    const savedAt = Date.now() - DAY;
    await importBookmarks(payload([bookmark("p1", "https://a.com", savedAt)]), "merge", "lww");
    const copy = await exportBookmarkPayload();

    // Play the deleting device: the deletion is older than the copy, newer than the bookmark.
    await anotherDevice();
    await setTombstones([{ url: "https://a.com", deletedAt: Date.now() - 12 * SECOND, own: true }]);
    await importBookmarks(copy, "merge", "lww");

    expect(await localUrls()).toEqual([]);
  });

  it("lets the deletion take the copy on the device that made it", async () => {
    const savedAt = Date.now() - DAY;
    await importBookmarks(payload([bookmark("p1", "https://a.com", savedAt)]), "merge", "lww");

    // The peer's next file: the bookmark gone, the deletion made just before the copy.
    await importBookmarks(payload([], [{ url: "https://a.com", deletedAt: Date.now() - 12 * SECOND }]), "merge", "lww");

    expect(await localUrls()).toEqual([]);
  });

  it("still lets a newer re-add on the peer win over an older deletion", async () => {
    const deletedAt = Date.now() - 60 * SECOND;
    const readdedAt = Date.now() - 30 * SECOND;
    await importBookmarks(payload([bookmark("p1", "https://a.com", readdedAt)]), "merge", "lww");
    const copy = await exportBookmarkPayload();

    await anotherDevice();
    await setTombstones([{ url: "https://a.com", deletedAt, own: true }]);
    await importBookmarks(copy, "merge", "lww");

    expect(await localUrls()).toEqual(["https://a.com"]);
  });

  it("goes back to the browser's date once the user adds the bookmark again by hand", async () => {
    await importBookmarks(payload([bookmark("p1", "https://a.com", Date.now() - DAY)]), "merge", "lww");
    const [made] = await chrome.bookmarks.getChildren("1");
    await chrome.bookmarks.remove(made.id);
    const before = Date.now();
    await chrome.bookmarks.create({ parentId: "1", title: "A again", url: "https://a.com" });

    const out = await exportBookmarkPayload();
    expect(exported(out, "https://a.com")?.dateAdded).toBeGreaterThanOrEqual(before);
  });

  it("publishes the date the peer gave a folder the merge made, and a folder of our own as is", async () => {
    // A device copying the folder from this one dates its copy by what it reads here.
    const savedAt = Date.now() - DAY;
    const mine = await chrome.bookmarks.create({ parentId: "1", title: "Mine" });
    await importBookmarks(payload([
      { id: "p-f", parentId: "1", title: "Theirs", dateAdded: savedAt, children: [bookmark("p1", "https://a.com", savedAt)] },
      { id: "p-m", parentId: "1", title: "Mine", dateAdded: savedAt, children: [bookmark("p2", "https://b.com", savedAt)] },
    ]), "merge", "lww");

    const bar = (await exportBookmarkPayload()).tree[0].children![0].children!;
    expect(bar.find((n) => n.title === "Theirs")?.dateAdded).toBe(savedAt);
    expect(bar.find((n) => n.title === "Mine")?.dateAdded).toBe(mine.dateAdded);

    // The folder's record goes with the folder.
    const theirs = (await chrome.bookmarks.getChildren("1")).find((c) => c.title === "Theirs")!;
    expect((await getMergeDates()).some((r) => r.id === theirs.id)).toBe(true);
    await chrome.bookmarks.removeTree(theirs.id);
    await exportBookmarkPayload();
    expect((await getMergeDates()).some((r) => r.id === theirs.id)).toBe(false);
  });

  it("forgets the record when the bookmark goes or its URL is edited", async () => {
    await importBookmarks(payload([
      bookmark("p1", "https://a.com", Date.now() - DAY),
      bookmark("p2", "https://b.com", Date.now() - DAY),
      bookmark("p3", "https://c.com", Date.now() - DAY),
    ]), "merge", "lww");
    expect(await getMergeDates()).toHaveLength(3);

    const made = await chrome.bookmarks.getChildren("1");
    await chrome.bookmarks.remove(made.find((c) => c.url === "https://a.com")!.id);
    const edited = made.find((c) => c.url === "https://b.com")!;
    await chrome.bookmarks.update(edited.id, { url: "https://b2.com" });
    const out = await exportBookmarkPayload();

    expect((await getMergeDates()).map((r) => r.url)).toEqual(["https://c.com"]);
    // The edited bookmark is no longer the one the merge made, so it carries the browser's date.
    expect(exported(out, "https://b2.com")?.dateAdded).toBe(edited.dateAdded);
  });
});
