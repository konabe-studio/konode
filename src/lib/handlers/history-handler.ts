import type { SyncHistoryItem } from "@/lib/types";
import { logger } from "@/lib/utils/logger";
import { canonicalUrlKey, isSafeContentUrl, isSensitiveUrl } from "@/lib/utils/url";
import {
  getImportedHistoryStamps, recordImportedHistory, releaseImportedHistory,
  getRejectedHistoryUrls, recordRejectedHistoryUrls, rejectionStillHolds,
  clearRejectedHistoryUrls, getVisitTimeSupport, setVisitTimeSupport,
  type HistoryReach,
} from "@/lib/utils/storage";
import { browser } from "@/lib/utils/ext";
import { assertDataTypeApi } from "@/lib/utils/capabilities";

const EXPORT_MAX_RESULTS = 5000;

/**
 * Slack when comparing a page's local last-visit time against the moment we imported it.
 *
 * We stamp the import with `Date.now()`, but the browser records the visit a beat later,
 * so the read-back time is a hair AFTER our stamp. Without slack that difference reads as
 * "the user visited this page themselves" and the import bounces straight back out.
 * Anything under this is an import; anything over it is a person.
 */
const IMPORT_STAMP_TOLERANCE_MS = 5_000;

/**
 * How many history writes are allowed in flight at once.
 *
 * The import used to await one addUrl per URL, in order. Every one of those is a round
 * trip out to the browser process, so a first sync of 3,737 entries was 3,737 round trips
 * end to end, with nothing else happening in between. That is the reported "Firefox takes
 * forever on the first sync", and it is a shape problem, not a volume problem: the same
 * number of writes overlapped is a fraction of the wall clock.
 *
 * Bounded rather than unbounded. Both engines funnel these into one history database, so
 * firing several thousand at once buys nothing over a modest window and risks starving
 * the rest of the browser on a big first sync.
 */
const IMPORT_CONCURRENCY = 16;

/**
 * Does this browser's history.addUrl accept a `visitTime`?
 *
 * Firefox does, and keeps the page's real date. CHROME REJECTS THE WHOLE CALL: its
 * `details` parameter is validated strictly, and an unknown property throws "Error at
 * parameter 'details': Unexpected property: 'visitTime'". The code here claimed for a long
 * time that passing it was "a harmless no-op on Chrome", which was simply wrong. Because
 * the failure was swallowed by a bare `catch {}`, the consequence stayed invisible: on
 * Chromium virtually every page arriving from another device was refused, since virtually
 * every one carries a visit time. It surfaced only once rejections began reporting why.
 *
 * Detected by CAPABILITY, not by engine: send it, and if the call fails, try the same page
 * again without it. A browser that accepts the property is never charged for the probe,
 * and the answer holds for any engine, including ones that don't exist yet. The answer is
 * persisted so an MV3 worker restart doesn't have to rediscover it.
 */

// ─── Seconds or milliseconds ─────────────────────────────────────────────

/**
 * Below this a history time is SECONDS since the epoch, at or above it milliseconds.
 *
 * The history API counts milliseconds on Chrome and Firefox, and Konode's packets always
 * have. Orion counts seconds (Orion 1.1.4 on macOS, measured 2026-12-07): its
 * `history.search` reported a visit made that morning as 1796641020, and its
 * `history.addUrl` stored the 1796642560038 we sent as a visit in the year 58903. Read as
 * milliseconds, its own visits reached the other devices dated January 1970.
 *
 * The size of the number settles the unit with room on both sides: 1e11 milliseconds is
 * March 1973, older than any visit a browser holds, and 1e11 seconds is the year 5138.
 */
const SECONDS_BELOW = 1e11;

/** A history time in milliseconds, whichever unit the browser or the peer reported it in. */
export function historyTimeMs(t: number): number;
export function historyTimeMs(t: number | undefined): number | undefined;
export function historyTimeMs(t: number | undefined): number | undefined {
  return t !== undefined && t > 0 && t < SECONDS_BELOW ? t * 1000 : t;
}

/** A peer's entries with every visit time in milliseconds: an Orion on Konode 1.7.0 or older sends seconds. */
export function historyInMilliseconds(items: SyncHistoryItem[]): SyncHistoryItem[] {
  return items.map((item) => {
    const t = historyTimeMs(item.lastVisitTime);
    return t === item.lastVisitTime ? item : { ...item, lastVisitTime: t };
  });
}

/**
 * Is this Orion's history API, which counts seconds?
 *
 * Read off the browser's own recent visits, since nothing else tells: Orion presents itself to
 * extensions as Chromium (its packets said `engine: "chromium"`), so the engine can't be asked.
 * One visit reported in seconds settles it. Pages that only arrived from peers are left out.
 *
 * The same API has two more traits, both measured on Orion 1.1.4 (2026-12-07), and the answer
 * here stands for them as well:
 * - A query with an `endTime` answers nothing at all, so it is never sent one (see
 *   coverLocalHistory). The first version of this check asked with one and saw no visits.
 * - A visit filed in the future is left out of every answer. A peer's visit that an older
 *   build stored in milliseconds lands tens of thousands of years ahead, so Konode never saw
 *   it again and added it once more on every changed packet.
 *
 * With no visit of its own to go by, the browser is taken to use the standard unit. On Orion
 * that leaves one case open, an import before Orion has a single visit of its own, which can't
 * happen to a user who installed Konode from a store page in that same browser.
 *
 * Asked once per worker, since the answer can't change while the browser runs.
 */
let countsSeconds: Promise<boolean> | null = null;

/** Forget the cached answer. Tests only: a worker never changes browsers. */
export function resetHistoryClock(): void {
  countsSeconds = null;
}

function historyCountsSeconds(): Promise<boolean> {
  countsSeconds ??= (async () => {
    try {
      const stamps = await getImportedHistoryStamps();
      const rows = await browser.history.search({ text: "", startTime: 0, maxResults: 200 });
      return rows.some((h) => {
        const t = h.lastVisitTime;
        return !!h.url && !!t && t > 0 && t < SECONDS_BELOW && stamps[canonicalUrlKey(h.url)] === undefined;
      });
    } catch {
      return false;
    }
  })();
  return countsSeconds;
}

// ─── Export ──────────────────────────────────────────────────────────────

export async function exportHistory(daysLimit = 30): Promise<SyncHistoryItem[]> {
  assertDataTypeApi("history");
  const startTime = Date.now() - daysLimit * 24 * 60 * 60 * 1000;

  const items = await browser.history.search({
    text: "",
    startTime,
    maxResults: EXPORT_MAX_RESULTS,
  });

  if (items.length >= EXPORT_MAX_RESULTS) {
    // Console only. This is a standing fact about the user's history size, not an event:
    // warning about it every cycle put one line a minute into a 200-entry log and pushed
    // out everything worth reading. The cap belongs in Settings, where it stays visible
    // without repeating.
    logger.info("exportHistory", `Hit the ${EXPORT_MAX_RESULTS}-entry export cap: older history in the window is not synced this cycle`);
  }

  // Exclude pages this device only RECEIVED (CO-6) — publishing those as native visits
  // would circulate the mesh's own history back through it forever. But "received here"
  // is not "never visited here", and the old string[] could not tell them apart: once a
  // page had arrived from any peer, this device stopped publishing it PERMANENTLY, even
  // after the user genuinely browsed there. With three devices that had each received
  // most of the group's URLs, a day on familiar sites exported nothing at all.
  //
  // The stamp map answers the real question. A page is ours to publish as soon as its
  // local last-visit time has moved past the moment our import put it there.
  const stamps = await getImportedHistoryStamps();

  const publishable: chrome.history.HistoryItem[] = [];
  const reclaimed: string[] = [];
  for (const item of items) {
    // Never sync a URL that embeds an auth secret (OAuth callback token, reset link, …) —
    // even E2EE'd, that's uploading a live credential to third-party storage. It stays in
    // the local browser history; it just isn't published.
    // Non-web URLs are dropped BEFORE they go out. Only isSensitiveUrl was checked here,
    // so a Chromium device happily published its `file://` paths and `chrome://` pages —
    // a privacy leak in its own right (the tab sync already refuses these for that very
    // reason), and the far end can never store them, so it re-rejects the same URLs on
    // every cycle forever. The loop was feeding itself.
    if (!item.url || !isSafeContentUrl(item.url) || isSensitiveUrl(item.url)) continue;
    const key = canonicalUrlKey(item.url);
    const stamp = stamps[key];
    if (stamp !== undefined) {
      if ((historyTimeMs(item.lastVisitTime) ?? 0) <= stamp + IMPORT_STAMP_TOLERANCE_MS) continue;
      reclaimed.push(key); // visited here since it arrived — it's genuinely ours now
    }
    publishable.push(item);
  }
  if (reclaimed.length) {
    await releaseImportedHistory(reclaimed);
    logger.info("exportHistory", `Publishing ${reclaimed.length} page(s) visited here since they arrived`);
  }

  return publishable.map((item) => ({
    url: item.url!,
    title: item.title,
    // Always milliseconds on the way out, whatever the browser counts in.
    lastVisitTime: historyTimeMs(item.lastVisitTime) ?? Date.now(),
    visitCount: item.visitCount ?? 1,
  }));
}

// ─── Import (merge remote history) ───────────────────────────────────────

/**
 * Canonical URL → local last-visit time, for the pages this browser visited since `since`.
 *
 * Shared by every peer's import in one sync, because reading it is the expensive part of an
 * import. The import keeps it CURRENT: every page it stores is written back, so the second
 * peer sees what the first one added and "is the peer's visit newer than ours" still
 * answers correctly.
 *
 * It holds only the window the peers' packets reach back to, never the whole history
 * (#96). It used to read every page the browser had ever stored, up to 100,000 rows, once
 * a sync, which is once a minute at the default interval. On a long history that request
 * froze Edge. The window is enough: a page last visited here before a peer's oldest entry
 * is older than every visit that peer sends, so the import takes the peer's visit whether
 * or not the page is in the map, exactly as it would with the whole history read.
 */
export interface LocalHistoryIndex {
  visits: Map<string, number>;
  /** How far back `visits` has been read. Infinity: nothing read yet. */
  since: number;
}

export function newLocalHistoryIndex(): LocalHistoryIndex {
  return { visits: new Map(), since: Infinity };
}

/** Read slack under the oldest peer visit, so rounding never leaves a local visit out. */
const WINDOW_SLACK_MS = 1_000;
const INDEX_MAX_RESULTS = 100_000;

/**
 * Where the local read has to start for these peer entries: just under the oldest visit
 * they carry. An entry without a visit time can only be judged against the whole history,
 * so it asks for all of it, as before. Infinity when there is nothing to compare.
 */
export function historyWindowStart(items: SyncHistoryItem[]): number {
  let oldest = Infinity;
  for (const item of items) {
    if (!item.url) continue;
    if (!item.lastVisitTime) return 0;
    if (item.lastVisitTime < oldest) oldest = item.lastVisitTime;
  }
  return oldest === Infinity ? Infinity : Math.max(0, Math.floor(oldest) - WINDOW_SLACK_MS);
}

/**
 * The newest and oldest visit a peer's history packet carries, or null when no entry has a
 * visit time. Remembered with the packet's checksum once it is imported (`konode_hist_reach`),
 * so the next changed packet can be cut down to what is new (`historySinceApplied`).
 */
export function historyReach(items: SyncHistoryItem[]): HistoryReach | null {
  let newest = -Infinity;
  let oldest = Infinity;
  for (const item of items) {
    if (!item.url || !item.lastVisitTime) continue;
    if (item.lastVisitTime > newest) newest = item.lastVisitTime;
    if (item.lastVisitTime < oldest) oldest = item.lastVisitTime;
  }
  return oldest === Infinity ? null : { newest, oldest };
}

/**
 * The entries of a peer's CHANGED history packet that still need weighing against local
 * history, given the reach of the last packet from that peer this device imported (#96).
 *
 * A peer rewrites its whole history file on every visit, so in a group of devices in use
 * nearly every sync brings a changed packet from every peer, and comparing all of it meant
 * reading local history as far back as the peer's window: 30 days, 100,000 rows, a stall
 * of a third of a second in the browser, once a minute. But everything up to the newest
 * visit of the last packet was weighed by that import already. Since then a page's local
 * time can only have moved forward, which an import never has to undo, so an entry dated
 * before that point would be skipped again. Only what is at or after it is new, which is
 * minutes of browsing, and the local read shrinks with it.
 *
 * Everything is compared again, as before, when:
 * - there is no record of an earlier import from this peer;
 * - the new packet reaches further back than the last one. A peer's window only slides
 *   forward on its own, so an older start means it now sends entries the last import never
 *   saw: the days limit was raised there, or History was switched back on;
 * - an entry has no visit time at all (then `historyWindowStart` asks for everything anyway).
 *
 * `retry` holds the canonical URLs this browser refused earlier whose hold has run out
 * (`HIST_REJECT_RETRY_MS`). They are kept whatever their date, so a refusal that was only
 * transient still heals the way it did when every import compared everything.
 *
 * Deliberately, a page this device deleted from its own history after it arrived is not
 * brought back by the peer's next visit elsewhere: only a newer visit there brings it.
 */
export function historySinceApplied(
  items: SyncHistoryItem[],
  last: HistoryReach | undefined,
  retry: ReadonlySet<string> = new Set(),
): SyncHistoryItem[] {
  if (!last || !Number.isFinite(last.newest) || !Number.isFinite(last.oldest)) return items;
  const reach = historyReach(items);
  if (!reach || reach.oldest < last.oldest) return items;
  return items.filter((item) =>
    !item.lastVisitTime ||
    item.lastVisitTime >= last.newest ||
    (retry.size > 0 && !!item.url && retry.has(canonicalUrlKey(item.url))));
}

/**
 * Make `index` reach back to `since`, reading only the stretch it does not cover yet. A
 * later peer whose history reaches further back than the first one's extends it; one that
 * fits inside costs nothing.
 *
 * `orion`: Orion answers a query with an `endTime` with nothing, so there the read starts at
 * `since` and runs to now, covered stretch included. The map keeps the newest time per page,
 * so reading a stretch twice changes nothing.
 */
async function coverLocalHistory(index: LocalHistoryIndex, since: number, orion: boolean): Promise<void> {
  if (!(since < index.since)) return;
  const query: { text: string; startTime: number; maxResults: number; endTime?: number } = {
    text: "", startTime: since, maxResults: INDEX_MAX_RESULTS,
  };
  if (Number.isFinite(index.since) && !orion) query.endTime = index.since;
  const rows = await browser.history.search(query);
  for (const h of rows) {
    if (!h.url) continue;
    const key = canonicalUrlKey(h.url);
    const t = historyTimeMs(h.lastVisitTime) ?? 0;
    // Never lower a time: the import may already have written a newer one for this page.
    const known = index.visits.get(key);
    if (known === undefined || t > known) index.visits.set(key, t);
  }
  index.since = since;
}

export async function importHistory(
  items: SyncHistoryItem[],
  localIndex: LocalHistoryIndex = newLocalHistoryIndex()
): Promise<void> {
  assertDataTypeApi("history");
  // NOTE: on Chrome, history.addUrl records a visit only at the *current* time
  // (its API takes no visitTime), so the original lastVisitTime is lost and
  // visitCount can't be restored at all — history restore is lossy there
  // (export/backup is the faithful path). Firefox's addUrl does accept visitTime,
  // so the original date IS preserved below on Firefox. Either way we de-dup
  // against existing local URLs so repeated syncs don't re-add pages.
  // De-dup on the CANONICAL url, not the raw string. The browser canonicalizes on write
  // (a bare origin gains its trailing slash, the host lowercases, a default port drops),
  // so a peer that published `https://x.com` never matched the `https://x.com/` sitting
  // in local history — and the entry was re-added as a FRESH VISIT on every sync cycle,
  // forever, quietly inflating the visit count and the "most visited" ranking. Same
  // canonical key the bookmark merge uses for the same reason.
  // The LAST VISIT TIME per URL, not just "do we have it". Presence alone meant a page the
  // receiver had ever opened could never receive another visit from a peer, so two devices
  // browsing the same sites synced nothing and the log read "Added 0 new history entries"
  // forever. Reported from the field as a full day of browsing that never showed up.
  //
  // The sync engine hands every peer's import the same index, once per cycle, because
  // reading local history is the expensive part of an import and it was being paid per
  // peer. Only the window these entries reach back to is read (see LocalHistoryIndex).
  //
  // Everything below counts milliseconds. An Orion peer on Konode 1.7.0 or older sends
  // seconds, and this browser may store seconds (see SECONDS_BELOW).
  items = historyInMilliseconds(items);
  // null until this browser has told us, one way or the other.
  let visitTimeAccepted = await getVisitTimeSupport();
  // Only worth asking where a visit time may be sent at all: Chrome refuses the property.
  const seconds = visitTimeAccepted !== false && await historyCountsSeconds();
  await coverLocalHistory(localIndex, historyWindowStart(items), seconds);
  const localLastVisit = localIndex.visits;

  // One stamp for the whole batch: the moment these visits arrived here. exportHistory
  // compares against it to tell an import apart from the user's own later visit.
  const stamp = Date.now();
  // What this browser has already refused. Re-attempting those every cycle was the single
  // biggest source of both wasted work and audit-log noise (see HIST_REJECT_RETRY_MS).
  const rejectedBefore = await getRejectedHistoryUrls();
  let added = 0;
  let staleRejects = 0;
  const importedUrls: string[] = [];
  const freshlyRejected: string[] = [];
  const rejectedHosts = new Set<string>();
  let rejectReason = "";
  let unsafeSkipped = 0;

  // ── Decide everything first, write afterwards.
  //
  // Every test below is synchronous, so the whole work list can be settled in one pass
  // and the writes can then overlap. Interleaving them was what forced the writes to be
  // sequential: each iteration's decision depended on the previous iteration's await.
  const pending: Array<{ url: string; key: string; visitTime?: number }> = [];
  const claimed = new Set<string>();
  for (const item of items) {
    if (!item.url) continue;
    const key = canonicalUrlKey(item.url);
    const localTime = localLastVisit.get(key);
    // The peer's time in the form it is stored: Firefox's addUrl takes whole milliseconds
    // only, and Chrome's history hands out fractions (1783492571151.999), so it goes in
    // rounded. It has to be COMPARED rounded too. Compared raw, a Chromium visit whose
    // fraction was under .5 was stored as 151 and read as 151.4 on the next cycle, which is
    // newer, so Firefox took the same visit again on every sync: half of a Chromium peer's
    // history, every minute, since 1.0.2. A browser that stores whole seconds gets the same
    // rule one step coarser: the time is cut to the second it will be read back as.
    const peerTime = !item.lastVisitTime ? undefined
      : seconds ? Math.floor(item.lastVisitTime / 1000) * 1000
      : Math.round(item.lastVisitTime);
    // Take a peer's visit only when it is genuinely NEWER than anything we already hold
    // for that page. That single test is what keeps this from looping, on both engines:
    // Chrome's addUrl stamps the visit NOW, so our local time immediately exceeds the
    // peer's and the same visit can never be taken twice; Firefox's honors visitTime, so
    // our local time becomes exactly the peer's and the strict `>` blocks the repeat.
    // Without it, addUrl would re-record the same visit every cycle — the visit-count
    // inflation that made the blanket skip necessary in the first place.
    if (localTime !== undefined && !(peerTime !== undefined && peerTime > localTime)) continue;
    // Already known to be unstorable here — don't spend another call finding out.
    if (rejectionStillHolds(rejectedBefore[key], stamp)) { staleRejects++; continue; }
    // Only add plain web URLs from a remote packet — never javascript:/data:/file:.
    if (!isSafeContentUrl(item.url)) { unsafeSkipped++; continue; }
    // Defense in depth: a legacy packet (written before export filtered these) may
    // still carry an auth-secret URL — don't re-add it locally either.
    if (isSensitiveUrl(item.url)) continue;
    // A packet is URL-keyed, so it shouldn't list one page twice — but the writes overlap
    // now, and two concurrent adds of the same URL would each record a visit. Dedupe here
    // instead of relying on the loop's own bookkeeping to catch it.
    if (claimed.has(key)) continue;
    claimed.add(key);
    pending.push({
      url: item.url,
      key,
      // Firefox's addUrl requires an INTEGER visitTime and rejects a fractional value, so
      // this is the rounded time from above. Chrome ignores it either way.
      visitTime: peerTime,
    });
  }

  // ── Write, several at a time.
  /**
   * Record locally what a stored page's last-visit time now is, so the shared index stays
   * true for the peers folded after this one. Firefox keeps the visit time we sent;
   * Chrome ignores it and stamps the moment of the call, which is `stamp` for this batch.
   */
  const noteStored = (job: { key: string; visitTime?: number }, sentTime: boolean): void => {
    localLastVisit.set(job.key, sentTime && job.visitTime !== undefined ? job.visitTime : stamp);
  };

  const writeOne = async (job: { url: string; key: string; visitTime?: number }): Promise<void> => {
    // Only send the visit time to a browser that takes it. Firefox keeps the page's real
    // date that way; Chrome throws on the property, so there it must not be sent at all.
    const sendTime = job.visitTime !== undefined && visitTimeAccepted !== false;
    try {
      const details: chrome.history.Url & { visitTime?: number } = { url: job.url };
      // In the unit the browser stores, or Orion files the visit in the year 58903.
      if (sendTime) details.visitTime = seconds ? job.visitTime! / 1000 : job.visitTime;
      await browser.history.addUrl(details);
      if (sendTime && visitTimeAccepted === null) {
        visitTimeAccepted = true;
        await setVisitTimeSupport(true);
      }
      noteStored(job, sendTime);
      importedUrls.push(job.key);
      added++;
      return;
    } catch (err) {
      // Only worth a second try while we still don't know whether this browser takes the
      // property. Once it has accepted one, a failure is the page's own problem.
      if (sendTime && visitTimeAccepted === null) {
        // We sent a property this browser may not accept, so the page itself isn't
        // necessarily the problem. Try it again plainly before blaming it.
        try {
          await browser.history.addUrl({ url: job.url });
          if (visitTimeAccepted !== false) {
            visitTimeAccepted = false;
            await setVisitTimeSupport(false);
            logger.info("importHistory", "This browser doesn't accept visit times; pages will be dated when they arrive");
            // Every rejection recorded up to now was recorded while we were sending a
            // property this browser refuses, so all of them are suspect. Forget them
            // rather than leaving pages suppressed for a week over our own mistake.
            await clearRejectedHistoryUrls();
          }
          noteStored(job, false);
          importedUrls.push(job.key);
          added++;
          return;
        } catch { /* genuinely unstorable — fall through and record it */ }
      }
      // A per-URL rejection is non-fatal and expected for some entries the local browser
      // refuses to add (Firefox rejects over-long / malformed URLs, etc.). Collected and
      // reported ONCE below rather than a line each: these arrive in bursts, every line is
      // a whole-array rewrite of the audit log, and a burst of them used to bury
      // everything else in the 200-entry ring within two cycles.
      freshlyRejected.push(job.key);
      try { rejectedHosts.add(new URL(job.url).host); } catch { rejectedHosts.add("?"); }
      // The reason used to be discarded entirely (`catch {}`), which is why nobody ever
      // found out WHY Firefox refuses accounts.google.com. One message per batch is
      // affordable, and it's the only way that question ever gets answered.
      if (!rejectReason) rejectReason = err instanceof Error ? err.message : String(err);
    }
  };
  // The FIRST write goes alone while the answer is still unknown, and only then does the
  // rest overlap. `visitTimeAccepted` is one variable read and written by every concurrent
  // writeOne, so a batch of 16 starting against `null` had all 16 send the property, all
  // 16 fail on Chrome, and all 16 run the fallback probe and the `clearRejectedHistoryUrls`
  // that goes with it. Harmless, being idempotent, but it is 16 round trips and a repeated
  // log line to learn something one call answers. One probe costs one round trip, once per
  // browser, and the answer is persisted.
  let start = 0;
  if (visitTimeAccepted === null && pending.length) {
    await writeOne(pending[0]);
    start = 1;
  }
  for (let i = start; i < pending.length; i += IMPORT_CONCURRENCY) {
    await Promise.all(pending.slice(i, i + IMPORT_CONCURRENCY).map(writeOne));
  }
  // Remember WHEN these arrived, so exportHistory won't re-publish them as native visits
  // (CO-6: stops old history from circulating the mesh indefinitely) while still letting
  // the user's own later visit through.
  await recordImportedHistory(importedUrls, stamp);

  // ── One line per outcome, and each says WHAT was skipped and WHY. The old messages
  // ("Skipping an unsafe URL") named neither, so a user reading their Activity log saw a
  // wall of red that told them nothing except that something was wrong.
  if (freshlyRejected.length) {
    await recordRejectedHistoryUrls(freshlyRejected, stamp);
    const hosts = [...rejectedHosts].slice(0, 3).join(", ");
    const more = rejectedHosts.size > 3 ? ` and ${rejectedHosts.size - 3} more` : "";
    logger.warn(
      "importHistory",
      `Your browser wouldn't store ${freshlyRejected.length} page(s) from another device (${hosts}${more})` +
        `${rejectReason ? `: ${rejectReason}` : ""}. Konode won't keep retrying them.`
    );
  }
  if (unsafeSkipped) {
    logger.warn(
      "importHistory",
      `Skipped ${unsafeSkipped} page(s) that aren't ordinary web addresses. Konode only syncs http and https pages, never local files or browser-internal pages.`
    );
  }
  if (staleRejects) {
    logger.info("importHistory", `Skipped ${staleRejects} page(s) this browser refused earlier`);
  }

  const summary = `Added ${added} new history entries (skipped existing)`;
  // Only worth remembering when it actually added something.
  if (added) logger.event("importHistory", summary);
  else logger.info("importHistory", summary);
}
