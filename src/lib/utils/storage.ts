import type {
  AppearedRecord,
  BookmarkExclusion,
  KeptShellRecord,
  CreatedRecord,
  MergeDateRecord,
  PeerRemovalRecord,
  DataType,
  SyncPacket,
  FolderDeleteRecord,
  FolderMoveRecord,
  FolderRenameRecord,
  MoveRecord,
  TitleRecord,
  RemoteExtensionEntry,
  RemoteSessionEntry,
  SyncExtension,
  SyncSettings,
  SyncState,
  Tombstone,
} from "@/lib/types";
import { browser } from "@/lib/utils/ext";
import { BACKEND_LABEL } from "@/lib/constants";
import { inferStore, storeUrlFor } from "@/lib/utils/extensions-match";
import { canonicalUrlKey } from "@/lib/utils/url";
import { sanitizeExclusions } from "@/lib/utils/bookmark-exclusions";
import type { TrashMark } from "@/lib/utils/bookmark-roots";

// ─── Device name detection ─────────────────────────────────────────────────

export function detectDeviceName(): string {
  const ua = navigator.userAgent;

  // OS detection. ORDER MATTERS, and it used to be wrong in both directions: an Android
  // user agent contains "Linux" and an iPhone's contains "Mac OS X", so those two were
  // caught by the desktop branch above them and no device ever identified as Android or
  // iOS. The mobile platforms have to be tested FIRST, because they are the specific case.
  let os = "Device";
  if (ua.includes("Android")) os = "Android";
  else if (ua.includes("iPhone") || ua.includes("iPad")) os = "iOS";
  // "Windows NT 10.0" is sent by BOTH Windows 10 and Windows 11 — Microsoft never bumped
  // it — so calling it Windows 11 was simply wrong for every Windows 10 user, in a label
  // they see next to their device. Telling them apart needs an async high-entropy
  // client-hint this sync function can't make.
  else if (ua.includes("Windows NT 10.0")) os = "Windows 10/11";
  else if (ua.includes("Windows NT 6.3")) os = "Windows 8.1";
  else if (ua.includes("Windows NT 6.1")) os = "Windows 7";
  else if (ua.includes("Windows")) os = "Windows";
  else if (ua.includes("Mac OS X")) os = "Mac";
  else if (ua.includes("Linux")) os = "Linux";

  // Browser detection
  let browser = "";
  if ((navigator as any).brave) browser = " · Brave";
  else if (ua.includes("Edg/")) browser = " · Edge";
  // "Chrome/" is in every Chromium build's user agent, Helium's, Vivaldi's and
  // ungoogled-chromium's included, so it proves the engine and nothing more. Calling that
  // Chrome named a fresh Helium "Linux · Chrome" (2026-11-05).
  else if (ua.includes("Chrome")) browser = " · Chromium";
  else if (ua.includes("Firefox")) browser = " · Firefox";

  return `${os}${browser}`;
}

// ─── Default Settings ──────────────────────────────────────────────────────

export const DEFAULT_SETTINGS: SyncSettings = {
  // Intentionally EMPTY: the real identity is minted and persisted by getSettings().
  // This used to be a module-load `crypto.randomUUID()`, which meant every extension
  // context — service worker, popup, options, onboarding — carried its own different
  // default, and nothing ever wrote it down. See getSettings().
  device_id: "",
  device_label: detectDeviceName(),
  // Bookmarks only by default. The extension list is fingerprint-grade data and
  // history/tabs are sensitive, so those are opt-in (turned on in onboarding/settings).
  enabled_types: ["bookmarks"],
  backends: [],
  active_backend: null,
  sync_interval_seconds: 60,
  conflict_strategy: "lww",
  history_days_limit: 30,
  bulk_delete_percent: 60,
  excluded_bookmarks: [],
  auto_sync: true,
  sync_on_change: true,
  notifications_enabled: true,
  debug_mode: false,
  encryption_enabled: false,
  onboarding_completed: false,
};

export const DEFAULT_STATE: SyncState = {
  status: "idle",
  last_sync: null,
  last_error: null,
  failed_types: [],
  pending_conflicts: [],
  sync_counts: { bookmarks: 0, history: 0, sessions: 0, extensions: 0 },
  bytes_transferred: 0,
  recovery_notice: null,
};

// ─── Keys ──────────────────────────────────────────────────────────────────

// The single source of truth for every chrome.storage.local key. Exported so the
// UI reads/writes go through KEYS.* instead of re-typing raw "konode_*" strings
// (a mistyped/legacy literal is what left the options "missing extensions" list
// silently empty).
export const KEYS = {
  SETTINGS: "konode_settings",
  STATE: "konode_state",
  AUDIT_LOG: "konode_audit",
  BOOKMARK_CACHE: "konode_bm_cache",
  BOOKMARK_TOMBSTONES: "konode_bm_tombstones",
  BOOKMARK_MOVES: "konode_bm_moves",
  BOOKMARK_FOLDER_MOVES: "konode_bm_folder_moves",
  BOOKMARK_TITLES: "konode_bm_titles",
  BOOKMARK_FOLDER_RENAMES: "konode_bm_folder_renames",
  BOOKMARK_FOLDER_DELETES: "konode_bm_folder_deletes",
  BOOKMARK_APPEARED: "konode_bm_appeared",
  BOOKMARK_KEPT_SHELLS: "konode_bm_kept_shells",
  BOOKMARK_CREATED: "konode_bm_created",
  BOOKMARK_MERGE_DATES: "konode_bm_merge_dates",
  BOOKMARK_PEER_REMOVED: "konode_bm_peer_removed",
  // Where this browser's `bookmarks.remove()` puts a bookmark instead of removing it (Opera's
  // Trash), once a merge has seen it happen. A remembered engine measurement.
  BOOKMARK_TRASH: "konode_bm_trash",
  // Superseded by the backend-side `konode_snap_index.json`, which every device can
  // read. Kept only so the one-time migration in sync/snapshots.ts can drain the
  // counts this device recorded before dropping the key.
  LEGACY_SNAPSHOTS: "konode_bm_snapshots",
  HIST_IMPORTED: "konode_hist_imported",
  HIST_REJECTED: "konode_hist_rejected",
  HIST_VISITTIME_OK: "konode_hist_visittime_ok",
  HIST_APPLIED: "konode_hist_applied",
  HIST_REACH: "konode_hist_reach",
  HIST_PUBLISHED: "konode_hist_published",
  // One key per data type, `konode_peer_files_<type>` (#96, see peerFilesKey).
  PEER_FILES_PREFIX: "konode_peer_files_",
  // Sent tabs (#92, lib/sync/sent-tabs.ts).
  SENT_OUT: "konode_sent_out",
  SENT_OPENED: "konode_sent_opened",
  SENT_SYNC: "konode_sent_sync",
  SEND_TARGETS: "konode_send_targets",
  TABS_SINGLE_OPEN: "konode_tabs_single_open",
  REMOTE_SESSIONS: "konode_remote_sessions",
  REMOTE_EXTENSIONS: "konode_remote_extensions",
  UPLOAD_CHECKSUMS: "konode_upload_checksums",
  RESOLVED_CONFLICTS: "konode_resolved_conflicts",
  CONFLICT_PACKETS: "konode_conflict_packets",
  RECOVERY_SNAPSHOT: "konode_recovery_snap",
  BULK_DELETE_APPROVAL: "konode_bulk_delete_ok",
  LIST_FAILURE_NOTED: "konode_list_fail_noted",
  SYNC_LOCK: "konode_sync_lock",
  GDRIVE_SESSION: "konode_gdrive_session",
  GDRIVE_FOLDER: "konode_gdrive_folder",
  // Dropbox's OAuth session (lib/backends/dropbox-oauth.ts): refresh token, access token,
  // the account it belongs to. Device-local like every credential.
  DROPBOX_SESSION: "konode_dropbox_session",
  ONBOARDING_DRAFT: "konode_onboarding_draft",
  // The one-time rating card (lib/rate-prompt.ts). Two keys because two contexts write:
  // the service worker counts into PROGRESS, the popup records the answer in ANSWERED.
  RATE_PROGRESS: "konode_rate_progress",
  RATE_ANSWERED: "konode_rate_answered",
} as const;

// ─── Generic Helpers ───────────────────────────────────────────────────────

async function get<T>(key: string, fallback: T): Promise<T> {
  const result = await browser.storage.local.get(key);
  return (result[key] as T) ?? fallback;
}

async function set(key: string, value: unknown): Promise<void> {
  await browser.storage.local.set({ [key]: value });
}

// ─── Serialized read-modify-write ──────────────────────────────────────────
// `chrome.storage.local` has no atomic update, so every get → mutate → set pair is
// a lost-update race. Bookmark bursts make that concrete: Chrome fires one
// `onRemoved` per removed node, so deleting five selected bookmarks starts five
// overlapping recordRemovedTombstones() runs that all read the SAME list and then
// clobber one another. Deletions were silently lost and the bookmarks came back
// from a peer on the next merge — the deletion-propagation model's whole point.
//
// `updateKey` chains updates per key, so each one observes every write before it.
// This guards a single JS context, which is where the bursts happen: the bookmark
// listeners and the sync engine all live in the service worker.

const updateChains = new Map<string, Promise<unknown>>();

export function updateKey<T>(key: string, mutate: (current: T) => T, fallback: T): Promise<T> {
  const run = async (): Promise<T> => {
    const next = mutate(await get<T>(key, fallback));
    await set(key, next);
    return next;
  };
  // Continue on both settle paths, so one failed update can't wedge the key.
  const chained = (updateChains.get(key) ?? Promise.resolve()).then(run, run);
  updateChains.set(key, chained.catch(() => {}));
  return chained;
}

// ─── Settings ──────────────────────────────────────────────────────────────

/**
 * Settings, with a STABLE device identity guaranteed.
 *
 * Every synced file is named `konode_<type>_<device_id>.json`, so the id must never
 * change: a new one means a fresh set of files on the backend while the old ones linger as
 * orphans forever. It used to be a module-load `crypto.randomUUID()` in DEFAULT_SETTINGS
 * that this function merged in but never PERSISTED — so until something happened to call
 * saveSettings(), the answer differed per extension context (each has its own module
 * instance) and per worker wake.
 *
 * That is not cosmetic. `konode_upload_checksums` is a separate key, so a device_id that
 * changed while those survived left the NEW identity's file unwritten for any payload
 * static enough not to change on its own — which is exactly the installed-extension list.
 * It matches a field report where two devices each had an extensions file that was never
 * uploaded and an orphan file from a third id sitting next to them.
 *
 * Minted through the serialized `updateKey`, so two contexts reading at the same moment
 * cannot mint two different ids.
 */
/**
 * An active backend with no config row cannot be reached by anything.
 *
 * `active_backend` names the backend; `backends` holds the row that says how to talk to
 * it. The engine looks the row up by that name, and with no row it answers "no backend
 * configured" on every cycle, forever, while the Storage tab shows the provider as ACTIVE
 * and signed in. Reported from a device that switched from Koofr to Google Drive: the
 * OAuth consent succeeded, the refresh token was stored, and every sync after it logged
 * "Active backend config not found".
 *
 * The Storage tab was creating that row only for WebDAV providers, because those have
 * fields to fill in and the row came along with the first one. Drive has no fields at all
 * beyond an optional folder id, so nothing ever created it. That is fixed where it
 * happened, and repaired here as well, for two reasons: a profile already in this state
 * cannot fix itself, and the row carries no user data, so filling in a missing one is
 * the same thing the setup wizard does rather than a guess.
 *
 * Pure, and applied on read rather than written back, so it costs one array lookup and
 * persists on the next save like any other change.
 */
export function ensureActiveBackendConfig(settings: SyncSettings): SyncSettings {
  const type = settings.active_backend;
  if (!type || settings.backends.some((b) => b.type === type)) return settings;
  return {
    ...settings,
    backends: [...settings.backends, { type, label: BACKEND_LABEL[type], enabled: true }],
  };
}

export async function getSettings(): Promise<SyncSettings> {
  // Fallback `{}`, NOT DEFAULT_SETTINGS: "nothing stored" has to be distinguishable so we
  // know to mint an identity, and the defaults get merged over it either way.
  const stored = await get<Partial<SyncSettings>>(KEYS.SETTINGS, {});
  if (stored.device_id) return ensureActiveBackendConfig({ ...DEFAULT_SETTINGS, ...stored });
  const settled = await updateKey<Partial<SyncSettings>>(
    KEYS.SETTINGS,
    (cur) => (cur.device_id ? cur : { ...cur, device_id: crypto.randomUUID() }),
    {}
  );
  return ensureActiveBackendConfig({ ...DEFAULT_SETTINGS, ...settled });
}

/**
 * The bookmarks this device keeps out of sync (#54), straight from the stored settings.
 *
 * Not through getSettings(): the bookmark listeners ask on every event, and getSettings()
 * mints a device id when there is none, which is no business of a bookmark recorder.
 */
export async function getBookmarkExclusions(): Promise<BookmarkExclusion[]> {
  const stored = await get<Partial<SyncSettings>>(KEYS.SETTINGS, {});
  return sanitizeExclusions(stored.excluded_bookmarks);
}

/**
 * Whether a session restore opens the peer's pinned tabs, straight from the stored settings.
 * Not through getSettings(), which mints a device id when there is none: a restore has no
 * business doing that. Absent means off.
 */
export async function getRestorePinnedTabs(): Promise<boolean> {
  const stored = await get<Partial<SyncSettings>>(KEYS.SETTINGS, {});
  return stored.restore_pinned_tabs === true;
}

/**
 * Whether "Send to device" belongs in the right-click menu, straight from the stored settings
 * for the same reason as getRestorePinnedTabs: the worker rebuilds the menu at startup, before
 * anything should mint a device id. Absent means on.
 */
export async function getSendContextMenu(): Promise<boolean> {
  const stored = await get<Partial<SyncSettings>>(KEYS.SETTINGS, {});
  return sendContextMenuOn(stored);
}

/** The switch as a settings object holds it: anything but an explicit `false` is on. */
export const sendContextMenuOn = (s: Partial<SyncSettings> | undefined): boolean => s?.send_context_menu !== false;

export async function saveSettings(partial: Partial<SyncSettings>): Promise<SyncSettings> {
  const current = await getSettings();
  const next = { ...current, ...partial };
  await set(KEYS.SETTINGS, next);
  return next;
}

// ─── State ─────────────────────────────────────────────────────────────────

export async function getState(): Promise<SyncState> {
  return get<SyncState>(KEYS.STATE, DEFAULT_STATE);
}

export async function setState(partial: Partial<SyncState>): Promise<SyncState> {
  const current = await getState();
  const next = { ...current, ...partial };
  await set(KEYS.STATE, next);
  return next;
}

// ─── Audit Log ─────────────────────────────────────────────────────────────

/**
 * `level` says what an entry MEANS; `ok` says only whether it went well.
 *
 * Two states were being asked to carry a three-state idea. logger has five levels but
 * flattened them onto `ok` at write time — warn and error both wrote `ok: false` — so a
 * warning and a failure were identical in STORAGE, not merely rendered alike. The
 * information was gone before the UI ever saw it, and since almost every deliberate
 * "we're not syncing this" path is a warn, a normal import painted the log red. A field
 * report put it at 176 of 188 entries flagged as errors, nearly all of them benign.
 *
 * Optional on purpose: entries already on users' devices have no `level`, and the renderer
 * falls back to `ok` for those. `ok` is still written, so nothing that reads it breaks.
 */
export type AuditLevel = "ok" | "notice" | "error";

export interface AuditEntry {
  timestamp: string;
  action: string;
  detail?: string;
  ok: boolean;
  level?: AuditLevel;
  /** How many times this line was written, when more than once (see appendAudit). */
  count?: number;
  /** When it was written last, when more than once. `timestamp` stays the first time. */
  last?: string;
}

const AUDIT_CAP = 200;

/**
 * A warning or error written again within this long of its last time is the same condition
 * still going on, not a new one.
 *
 * Most of what reaches the log as a warning is a state, re-checked every sync: a permission
 * taken away, a peer whose passphrase differs, a file that will not download, a server that
 * redirects. Each wrote a line per cycle for as long as it lasted, and a passphrase mismatch
 * one per peer per data type, so three peers filled all 200 entries in about 17 minutes and
 * evicted the very event that explained them. An hour is several syncs at the longest
 * interval (600s), so a condition that is still there keeps its one entry, and one that
 * comes back after the browser was closed for the evening gets a new one.
 */
const AUDIT_REPEAT_MS = 60 * 60 * 1000;

export async function appendAudit(entry: AuditEntry): Promise<void> {
  // Serialized: the logger calls this without awaiting, so a sync emits several
  // overlapping appends and a plain get→set pair dropped all but the last.
  await updateKey<AuditEntry[]>(KEYS.AUDIT_LOG, (log) => {
    // Only warnings and errors fold. Events and Debug-mode lines are a timeline, where the
    // same words at two different moments are two different things to see.
    if (entry.level === "notice" || entry.level === "error") {
      // The newest entry with the same words, reached across other warnings and errors only.
      // Those are the rest of the same cycles (three peers each on the wrong passphrase
      // interleave), but an event in between means something happened: a merge, a restore,
      // the folder readable again. Folding across it would put the repeat before the thing
      // it came after, so the event ends the run and the warning starts a new entry. The
      // folded entry keeps its place, so the log reads in the order things began.
      let i = -1;
      for (let k = 0; k < log.length; k++) {
        const e = log[k];
        if (e.level === entry.level && e.action === entry.action && e.detail === entry.detail) { i = k; break; }
        if ((e.level ?? (e.ok ? "ok" : "error")) === "ok") break;
      }
      const prev = i >= 0 ? log[i] : undefined;
      const at = Date.parse(entry.timestamp);
      const seen = prev ? Date.parse(prev.last ?? prev.timestamp) : NaN;
      if (prev && at - seen <= AUDIT_REPEAT_MS) {
        const next = [...log];
        next[i] = { ...prev, count: (prev.count ?? 1) + 1, last: at >= seen ? entry.timestamp : prev.last };
        return next;
      }
    }
    return [entry, ...log].slice(0, AUDIT_CAP);
  }, []);
}

// ─── Caches ────────────────────────────────────────────────────────────────

export async function getBookmarkCache<T>(): Promise<T | null> {
  return get<T | null>(KEYS.BOOKMARK_CACHE, null);
}

export async function setBookmarkCache<T>(data: T): Promise<void> {
  await set(KEYS.BOOKMARK_CACHE, data);
}

export async function getTombstones(): Promise<Tombstone[]> {
  return get<Tombstone[]>(KEYS.BOOKMARK_TOMBSTONES, []);
}

export async function setTombstones(list: Tombstone[]): Promise<void> {
  await set(KEYS.BOOKMARK_TOMBSTONES, list);
}

// Per-URL "last (re)placed at" log, so bookmark MOVES propagate with LWW
// (folders carry no identity; a move keeps the URL but changes its parent).
export async function getMoves(): Promise<MoveRecord[]> {
  return get<MoveRecord[]>(KEYS.BOOKMARK_MOVES, []);
}

export async function setMoves(list: MoveRecord[]): Promise<void> {
  await set(KEYS.BOOKMARK_MOVES, list);
}

// Per-path "folder last repositioned at" log, so a folder reordered among its
// siblings propagates with LWW (a folder has no URL, so the URL move-log above
// can't describe it — see FolderMoveRecord).
export async function getFolderMoves(): Promise<FolderMoveRecord[]> {
  return get<FolderMoveRecord[]>(KEYS.BOOKMARK_FOLDER_MOVES, []);
}

export async function setFolderMoves(list: FolderMoveRecord[]): Promise<void> {
  await set(KEYS.BOOKMARK_FOLDER_MOVES, list);
}

// Serialized read-modify-write for the three change logs (see `updateKey`). Every
// caller that APPENDS to a log — the bookmark listeners, which run unawaited and in
// bursts — must go through these, not a get/set pair, or concurrent events overwrite
// each other and the deletion/move is silently lost. `setX` remains for callers that
// replace the whole log wholesale (the merge, restore, tests).

export function updateTombstones(mutate: (current: Tombstone[]) => Tombstone[]): Promise<Tombstone[]> {
  return updateKey<Tombstone[]>(KEYS.BOOKMARK_TOMBSTONES, mutate, []);
}

export function updateMoves(mutate: (current: MoveRecord[]) => MoveRecord[]): Promise<MoveRecord[]> {
  return updateKey<MoveRecord[]>(KEYS.BOOKMARK_MOVES, mutate, []);
}

export function updateFolderMoves(
  mutate: (current: FolderMoveRecord[]) => FolderMoveRecord[]
): Promise<FolderMoveRecord[]> {
  return updateKey<FolderMoveRecord[]>(KEYS.BOOKMARK_FOLDER_MOVES, mutate, []);
}

export async function getTitles(): Promise<TitleRecord[]> {
  return get<TitleRecord[]>(KEYS.BOOKMARK_TITLES, []);
}
export async function setTitles(list: TitleRecord[]): Promise<void> {
  await set(KEYS.BOOKMARK_TITLES, list);
}
export function updateTitles(
  mutate: (current: TitleRecord[]) => TitleRecord[]
): Promise<TitleRecord[]> {
  return updateKey<TitleRecord[]>(KEYS.BOOKMARK_TITLES, mutate, []);
}

export async function getFolderRenames(): Promise<FolderRenameRecord[]> {
  return get<FolderRenameRecord[]>(KEYS.BOOKMARK_FOLDER_RENAMES, []);
}
export async function setFolderRenames(list: FolderRenameRecord[]): Promise<void> {
  await set(KEYS.BOOKMARK_FOLDER_RENAMES, list);
}
export function updateFolderRenames(
  mutate: (current: FolderRenameRecord[]) => FolderRenameRecord[]
): Promise<FolderRenameRecord[]> {
  return updateKey<FolderRenameRecord[]>(KEYS.BOOKMARK_FOLDER_RENAMES, mutate, []);
}

// Folders THIS device deleted, path-keyed (see FolderDeleteRecord). Only our own are kept:
// a peer's arrive in its packet and are read from there, because the one question they
// answer is whether that peer meant to delete the folder its tombstones just emptied.
export async function getFolderDeletes(): Promise<FolderDeleteRecord[]> {
  return get<FolderDeleteRecord[]>(KEYS.BOOKMARK_FOLDER_DELETES, []);
}
export function updateFolderDeletes(
  mutate: (current: FolderDeleteRecord[]) => FolderDeleteRecord[]
): Promise<FolderDeleteRecord[]> {
  return updateKey<FolderDeleteRecord[]>(KEYS.BOOKMARK_FOLDER_DELETES, mutate, []);
}

// Bookmarks that arrived here carrying an older `dateAdded` than the moment they appeared,
// which is what a browser's own bookmark import does (see AppearedRecord). Local-only.
export async function getAppeared(): Promise<AppearedRecord[]> {
  return get<AppearedRecord[]>(KEYS.BOOKMARK_APPEARED, []);
}
export function updateAppeared(
  mutate: (current: AppearedRecord[]) => AppearedRecord[]
): Promise<AppearedRecord[]> {
  return updateKey<AppearedRecord[]>(KEYS.BOOKMARK_APPEARED, mutate, []);
}

// Empty folders a merge left standing here (see KeptShellRecord). Local-only.
export async function getKeptShells(): Promise<KeptShellRecord[]> {
  return get<KeptShellRecord[]>(KEYS.BOOKMARK_KEPT_SHELLS, []);
}
export function updateKeptShells(
  mutate: (current: KeptShellRecord[]) => KeptShellRecord[]
): Promise<KeptShellRecord[]> {
  return updateKey<KeptShellRecord[]>(KEYS.BOOKMARK_KEPT_SHELLS, mutate, []);
}

// Bookmarks a merge created here, and what the browser made of them (see CreatedRecord).
// Local-only.
export async function getCreated(): Promise<CreatedRecord[]> {
  return get<CreatedRecord[]>(KEYS.BOOKMARK_CREATED, []);
}
export function updateCreated(
  mutate: (current: CreatedRecord[]) => CreatedRecord[]
): Promise<CreatedRecord[]> {
  return updateKey<CreatedRecord[]>(KEYS.BOOKMARK_CREATED, mutate, []);
}

// The peer's date for each bookmark a merge created here (see MergeDateRecord). Local-only.
export async function getMergeDates(): Promise<MergeDateRecord[]> {
  return get<MergeDateRecord[]>(KEYS.BOOKMARK_MERGE_DATES, []);
}
export function updateMergeDates(
  mutate: (current: MergeDateRecord[]) => MergeDateRecord[]
): Promise<MergeDateRecord[]> {
  return updateKey<MergeDateRecord[]>(KEYS.BOOKMARK_MERGE_DATES, mutate, []);
}

// What peers' deletions removed here lately, for the mass-delete guard's window (see
// PeerRemovalRecord). Local-only.
export async function getPeerRemovals(): Promise<PeerRemovalRecord[]> {
  return get<PeerRemovalRecord[]>(KEYS.BOOKMARK_PEER_REMOVED, []);
}
export function updatePeerRemovals(
  mutate: (current: PeerRemovalRecord[]) => PeerRemovalRecord[]
): Promise<PeerRemovalRecord[]> {
  return updateKey<PeerRemovalRecord[]>(KEYS.BOOKMARK_PEER_REMOVED, mutate, []);
}

// ─── Imported history (CO-6) ─────────────────────────────────────────────────
// URLs this device RECEIVED via history import (not genuinely visited here).
// Excluded from this device's export so imported entries don't get re-published
// as native visits and resurrect across the device mesh forever.

const HIST_IMPORTED_CAP = 20_000;
const HIST_REJECTED_CAP = 5_000;
/**
 * How long a URL this browser refused stays refused.
 *
 * Nothing remembered a rejection, so every cycle re-attempted every URL the browser will
 * never accept — and wrote a warning for each one. Measured on a reported first sync: with
 * nothing at all to do, a cycle still made 100 addUrl calls, took 100 rejections, and did
 * 100 whole-array rewrites of the 200-entry audit log. The log therefore turned over
 * completely every two cycles, which is why a user's Activity read 176 errors out of 188.
 *
 * Not forever, though: a rejection can be transient (a locked Places database, a
 * momentarily malformed entry), so this expires and the URL gets one more chance a week
 * later instead of one a minute.
 */
const HIST_REJECT_RETRY_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Canonical URL → the local last-visit time that OUR OWN import produced for it.
 *
 * Read it as "suppress until": while the page's local last-visit time is still this
 * value, every visit we hold for it arrived from a peer, so publishing it would be
 * claiming someone else's browsing as ours (CO-6). The moment the user genuinely
 * navigates there, the local time moves past the stamp and the page becomes ours to
 * publish.
 *
 * This replaces a plain `string[]`. The list could only answer "did this ever arrive
 * here", which is not the question — it conflated "arrived here" with "never visited
 * here", so a page stopped being published FOREVER once any peer had sent it.
 */
export type ImportedHistoryStamps = Record<string, number>;

/**
 * The legacy `string[]` becomes a map stamped with the current time — i.e. "suppressed as
 * of now". That keeps today's behaviour exactly (nothing suddenly re-floods the mesh on
 * upgrade) while making every one of those pages publishable again the next time the user
 * actually visits it.
 */
function asStampMap(current: unknown, stamp: number): ImportedHistoryStamps {
  if (Array.isArray(current)) {
    const migrated: ImportedHistoryStamps = {};
    for (const u of current as string[]) {
      if (typeof u === "string") migrated[canonicalUrlKey(u)] = stamp;
    }
    return migrated;
  }
  return { ...((current as ImportedHistoryStamps) ?? {}) };
}

export async function getImportedHistoryStamps(): Promise<ImportedHistoryStamps> {
  const raw = await get<unknown>(KEYS.HIST_IMPORTED, {});
  if (!Array.isArray(raw)) return (raw as ImportedHistoryStamps) ?? {};
  // Legacy shape — convert once and write it back, so the stamp is fixed at the upgrade
  // moment instead of drifting forward on every read (which would suppress the pages
  // permanently, the very bug this replaces).
  return updateKey<ImportedHistoryStamps>(
    KEYS.HIST_IMPORTED,
    (cur) => asStampMap(cur, Date.now()),
    {}
  );
}

/** Record that these URLs' newest local visit came from an import made at `stamp`. */
export async function recordImportedHistory(urls: string[], stamp: number): Promise<void> {
  if (!urls.length) return;
  await updateKey<ImportedHistoryStamps>(KEYS.HIST_IMPORTED, (current) => {
    const map = asStampMap(current, stamp);
    for (const u of urls) map[canonicalUrlKey(u)] = stamp;
    const keys = Object.keys(map);
    if (keys.length <= HIST_IMPORTED_CAP) return map;
    // Cap to bound storage, evicting the OLDEST imports first. Dropping an entry makes
    // that page publishable again, so at worst a very old imported URL circulates once
    // more — it can't perpetually resurrect, because the receiving side only adds a visit
    // for a time genuinely newer than its own.
    keys.sort((a, b) => (map[a] ?? 0) - (map[b] ?? 0));
    for (const k of keys.slice(0, keys.length - HIST_IMPORTED_CAP)) delete map[k];
    return map;
  }, {});
}

/** Canonical URL → when this browser last refused to store it. */
export async function getRejectedHistoryUrls(): Promise<Record<string, number>> {
  const raw = await get<Record<string, number>>(KEYS.HIST_REJECTED, {});
  return raw ?? {};
}

/** Note that the browser refused these, so the next cycles don't try them all again. */
export async function recordRejectedHistoryUrls(urls: string[], at: number): Promise<void> {
  if (!urls.length) return;
  await updateKey<Record<string, number>>(KEYS.HIST_REJECTED, (current) => {
    const map = { ...(current ?? {}) };
    for (const u of urls) map[canonicalUrlKey(u)] = at;
    const keys = Object.keys(map);
    if (keys.length <= HIST_REJECTED_CAP) return map;
    keys.sort((a, b) => (map[a] ?? 0) - (map[b] ?? 0));
    for (const k of keys.slice(0, keys.length - HIST_REJECTED_CAP)) delete map[k];
    return map;
  }, {});
}

/**
 * The checksum of each peer's history packet this device last imported in full, by
 * device id (#96). A packet that has not changed since holds nothing new for us, so the
 * next sync skips it before decrypting it or reading local history to compare. Persisted,
 * because the worker is usually gone between two syncs.
 */
export async function getAppliedHistory(): Promise<Record<string, string>> {
  const v = await get<Record<string, string>>(KEYS.HIST_APPLIED, {});
  return v && typeof v === "object" ? v : {};
}
export async function recordAppliedHistory(
  deviceId: string,
  checksum: string,
  reach?: HistoryReach | null,
): Promise<void> {
  if (!deviceId) return;
  await updateKey<Record<string, string>>(KEYS.HIST_APPLIED, (current) => ({
    ...(current ?? {}),
    [deviceId]: checksum,
  }), {});
  await updateKey<Record<string, HistoryReach>>(KEYS.HIST_REACH, (current) => {
    const map = { ...(current ?? {}) };
    // A packet with no dated entry says nothing about where the next one starts, so the
    // old record goes rather than standing for a packet it no longer describes.
    if (reach) map[deviceId] = reach;
    else delete map[deviceId];
    return map;
  }, {});
}

/**
 * The visit times a peer's last imported history packet spanned (#96): its newest and its
 * oldest `lastVisitTime`, in the peer's own clock. The next CHANGED packet from that peer
 * is compared against local history only from `newest` on, since everything before it was
 * weighed by that import already. See `historySinceApplied`.
 */
export interface HistoryReach {
  newest: number;
  oldest: number;
}

/** Device id → the reach of its last imported history packet. Written with konode_hist_applied. */
export async function getHistoryReach(): Promise<Record<string, HistoryReach>> {
  const v = await get<Record<string, HistoryReach>>(KEYS.HIST_REACH, {});
  return v && typeof v === "object" ? v : {};
}

/**
 * When this device last exported its history to decide what to publish, epoch ms (#96).
 * History is published at most every `HISTORY_PUBLISH_EVERY_MS` on a scheduled sync, so
 * a device in use does not rewrite its whole history file, and every peer download it,
 * once a minute. Null before the first.
 */
export async function getHistoryPublishedAt(): Promise<number | null> {
  const v = await get<number | null>(KEYS.HIST_PUBLISHED, null);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
export async function setHistoryPublishedAt(at: number): Promise<void> {
  await set(KEYS.HIST_PUBLISHED, at);
}

// ─── Peer files read (#96) ──────────────────────────────────────────────────

/**
 * A peer's sync file as this device last read it, so the next sync can leave it on the
 * server while its listing still carries the same marker (see PeerFile in types.ts).
 */
export interface PeerFileRecord {
  /** The listing's change marker for the file this record describes. */
  marker: string;
  /**
   * Whether the marker may stand in for a download. An exact marker (a content hash) may at
   * once; a WebDAV ETag only after a read made well after the marker was first listed.
   */
  settled: boolean;
  /** When this device first saw the marker, epoch ms, taken after that listing returned. */
  seen_at: number;
  /**
   * The packet behind the marker, handed to the sync in place of a download. History keeps
   * the envelope alone (`payload: ""`): its packets run to megabytes and an unchanged one is
   * never opened (see `applyRemote`), so the payload is fetched only if something asks.
   */
  packet: SyncPacket;
}

export interface PeerFileMemory {
  /** Which folder the markers came from. Records from another one are ignored. */
  scope: string;
  peers: Record<string, PeerFileRecord>;
}

/**
 * One key per data type, so a session or history change elsewhere doesn't rewrite the
 * bookmark trees held here.
 */
export function peerFilesKey(dataType: DataType): string {
  return `${KEYS.PEER_FILES_PREFIX}${dataType}`;
}

export async function getPeerFiles(dataType: DataType): Promise<PeerFileMemory | null> {
  const v = await get<PeerFileMemory | null>(peerFilesKey(dataType), null);
  return v && typeof v === "object" && typeof v.scope === "string" && v.peers && typeof v.peers === "object" ? v : null;
}

export async function setPeerFiles(dataType: DataType, memory: PeerFileMemory): Promise<void> {
  await set(peerFilesKey(dataType), memory);
}

/**
 * Whether this browser's history.addUrl accepts a `visitTime`, once we've found out.
 * Persisted rather than kept in memory so an MV3 worker restart doesn't re-probe, and so
 * the answer can't leak between tests.
 */
export async function getVisitTimeSupport(): Promise<boolean | null> {
  const v = await get<boolean | null>(KEYS.HIST_VISITTIME_OK, null);
  return typeof v === "boolean" ? v : null;
}
export async function setVisitTimeSupport(ok: boolean): Promise<void> {
  await set(KEYS.HIST_VISITTIME_OK, ok);
}

/**
 * Whether this browser allows only ONE programmatic tab/window open per user gesture,
 * once a restore has found out. WebKit (Orion) does: the first `tabs.create` after the
 * click goes through and everything after it is silently swallowed, which is why a
 * 10-tab session restored as 1 tab in the field.
 *
 * Persisted for the same reasons as `visitTime` above, plus one specific to this case:
 * the answer can only be learned by SPENDING the gesture, so a worker restart must not
 * throw it away and make the user pay for the lesson twice.
 */
export async function getSingleTabOpenLimit(): Promise<boolean | null> {
  const v = await get<boolean | null>(KEYS.TABS_SINGLE_OPEN, null);
  return typeof v === "boolean" ? v : null;
}
export async function setSingleTabOpenLimit(limited: boolean): Promise<void> {
  await set(KEYS.TABS_SINGLE_OPEN, limited);
}

/**
 * The root this browser's `bookmarks.remove()` moves a bookmark into instead of removing it
 * (Opera's Trash), once a merge has seen it happen, or null. Persisted for the same reason as
 * the two measurements above: it is learned from what the browser did, and only when a peer's
 * deletion gives the merge something to remove.
 */
export async function getTrashMark(): Promise<TrashMark | null> {
  const v = await get<TrashMark | null>(KEYS.BOOKMARK_TRASH, null);
  return v && typeof v.id === "string" && typeof v.slot === "number" ? v : null;
}
export async function setTrashMark(mark: TrashMark): Promise<void> {
  await set(KEYS.BOOKMARK_TRASH, mark);
}

/** Forget every recorded rejection, e.g. once we learn WE were the cause. */
export async function clearRejectedHistoryUrls(): Promise<void> {
  await set(KEYS.HIST_REJECTED, {});
}

/** True while the rejection is still fresh enough to trust. */
export function rejectionStillHolds(at: number | undefined, now: number): boolean {
  return at !== undefined && now - at < HIST_REJECT_RETRY_MS;
}

/** These pages have since been visited here for real — they're ours to publish now. */
export async function releaseImportedHistory(urls: string[]): Promise<void> {
  if (!urls.length) return;
  const drop = new Set(urls.map(canonicalUrlKey));
  await updateKey<ImportedHistoryStamps>(KEYS.HIST_IMPORTED, (current) => {
    const map = asStampMap(current, Date.now());
    for (const k of Object.keys(map)) if (drop.has(k)) delete map[k];
    return map;
  }, {});
}

// ─── Last resolved Drive folder ──────────────────────────────────────────────
// Drive FINDS its folder by lookup instead of taking it from config, so the engine's
// destination tag — which is built from the config — cannot see when that folder changes.
// Remembering the last one lets the Drive backend flush the upload checksums exactly when
// the destination really moved. See GDriveBackend.noteResolvedFolder.

export async function getLastDriveFolder(): Promise<string | null> {
  return get<string | null>(KEYS.GDRIVE_FOLDER, null);
}

export async function setLastDriveFolder(id: string): Promise<void> {
  await set(KEYS.GDRIVE_FOLDER, id);
}

// ─── Recovery-snapshot latch ─────────────────────────────────────────────────
// The mass-delete guard re-evaluates the SAME peer deletions on every merge (a
// peer's tombstones live for 90 days and the local bookmarks are still there,
// because we refused to remove them), so "blocked → save a restore point" fired
// on every sync. With a 10-slot snapshot ring and a 60s interval that evicted
// every pre-incident restore point in ~10 minutes — destroying exactly the
// history the user would want to recover from.
//
// So: one restore point per INCIDENT. Latched after a successful recovery
// snapshot, cleared by the first bookmark sync that blocks nothing. A failed
// write leaves the latch clear so the next cycle retries.

export async function getRecoverySnapshotTaken(): Promise<boolean> {
  return get<boolean>(KEYS.RECOVERY_SNAPSHOT, false);
}

export async function setRecoverySnapshotTaken(taken: boolean): Promise<void> {
  await set(KEYS.RECOVERY_SNAPSHOT, taken);
}

// The user's one-shot "yes, apply that deletion" from Settings → Activity.
//
// The percentage slider cannot express this. It tops out at 95%, so a peer clearing
// nearly its whole tree stays blocked at every setting and the warning never clears
// (#18) — and even where raising it does work, it permanently weakens the guard to wave
// through a single event that has already happened.
//
// So the approval is a latch, not a threshold: set from the UI, then read and cleared by
// the sync engine at the top of the NEXT sync, which hands the value to every bookmark
// merge that sync runs. One cycle, whatever that cycle manages to do with it. The restore
// point is already on the backend before the button can exist, which is what makes saying
// yes cheap.
//
// The read-and-clear belongs to the sync rather than to the merge that spends it. Letting
// the merge clear it meant a cycle that never reached an over-cap merge left it armed with
// nothing to spend it on, and it stayed armed until an unrelated deletion happened to fit
// under it — applied silently, with no restore point and nothing in the log.
//
// It stores the SIZE that was approved rather than a bare true, and a merge honours it
// only for a deletion that size or smaller. A plain boolean would wave through whatever
// arrived in the meantime, so approving "48 of your 49" could have cashed out against a
// different and much larger deletion. 0 means none.

export async function getBulkDeleteApproval(): Promise<number> {
  return get<number>(KEYS.BULK_DELETE_APPROVAL, 0);
}

export async function setBulkDeleteApproval(maxBlocked: number): Promise<void> {
  await set(KEYS.BULK_DELETE_APPROVAL, maxBlocked);
}

// Whether the Activity log already carries "couldn't list the sync folder" for the
// failure now in progress.
//
// Same shape as the recovery latch above, and for the same reason. The folder listing is
// re-checked every sync, so a listing that keeps failing is one condition, not one per
// cycle, and `logger.warn` is retained: reporting it every time wrote a kept entry a
// minute and turned the 200-entry ring over in about three hours, evicting the very
// warnings the popup banner sends people to read. That is #20 in a different place.
// Written once when the listing starts failing, cleared when it works again.

export async function getListFailureNoted(): Promise<boolean> {
  return get<boolean>(KEYS.LIST_FAILURE_NOTED, false);
}

export async function setListFailureNoted(noted: boolean): Promise<void> {
  await set(KEYS.LIST_FAILURE_NOTED, noted);
}

// ─── Sync lock (CO-4) ─────────────────────────────────────────────────────────
// A persisted, TTL'd lock so a sync interrupted by an MV3 worker suspension can't
// leave a later wake double-running (belt-and-braces with the in-memory isSyncing,
// which only guards within a single worker instance). A stale lock (older than the
// TTL) is ignored, so a crashed sync self-heals rather than blocking forever.

export async function acquireSyncLock(ttlMs: number): Promise<boolean> {
  const now = Date.now();
  const lockedAt = await get<number>(KEYS.SYNC_LOCK, 0);
  if (lockedAt && now - lockedAt < ttlMs) return false; // a fresh lock is held
  await set(KEYS.SYNC_LOCK, now);
  return true;
}

export async function releaseSyncLock(): Promise<void> {
  await set(KEYS.SYNC_LOCK, 0);
}

/**
 * Drop a lock left behind by a worker that died mid-sync, reporting whether one was
 * actually held. Called from the service worker's startup recovery.
 *
 * On a fresh worker any lock is stale BY DEFINITION: MV3 runs one worker at a time and
 * tears the entire JS context down, so nothing can still be holding it — which is also
 * why this doesn't consult the TTL. Without it the lock sat there for its full 2 minutes
 * while every sync returned early, including the manual "Sync now", and still reported
 * success.
 */
export async function clearStaleSyncLock(): Promise<boolean> {
  const lockedAt = await get<number>(KEYS.SYNC_LOCK, 0);
  if (!lockedAt) return false;
  await set(KEYS.SYNC_LOCK, 0);
  return true;
}

// ─── Remote sessions (one per peer device) ──────────────────────────────────

/**
 * Normalizes the `konode_remote_sessions` value into an array, newest first.
 * Accepts the current device-keyed map, the legacy single-object shape, and
 * empty/undefined. Pure so the popup can use it synchronously after a
 * `chrome.storage.local.get` callback.
 */
export function normalizeRemoteSessions(raw: unknown): RemoteSessionEntry[] {
  if (!raw || typeof raw !== "object") return [];
  // Legacy single-object shape: { device_id, timestamp, session }
  if ("session" in (raw as Record<string, unknown>)) {
    const entry = raw as RemoteSessionEntry;
    return entry.session?.tabs?.length ? [entry] : [];
  }
  // Current map shape: { [device_id]: RemoteSessionEntry }
  // The timestamps are coalesced because they come from a peer's packet, which nothing
  // validates them in: one entry with a missing timestamp threw a TypeError out of this
  // sort, and the popup lost the whole session list to it.
  return Object.values(raw as Record<string, RemoteSessionEntry>)
    .filter((e) => e?.session?.tabs?.length)
    .sort((a, b) => (b.timestamp ?? "").localeCompare(a.timestamp ?? ""));
}

export async function getRemoteSessions(): Promise<RemoteSessionEntry[]> {
  const r = await browser.storage.local.get(KEYS.REMOTE_SESSIONS);
  return normalizeRemoteSessions(r[KEYS.REMOTE_SESSIONS]);
}

/** Upserts one peer's session into the device-keyed map. See `upsertRemoteEntry`. */
export async function setRemoteSession(entry: RemoteSessionEntry): Promise<void> {
  await updateKey<Record<string, RemoteSessionEntry>>(
    KEYS.REMOTE_SESSIONS,
    (cur) => upsertRemoteEntry(cur, entry, "session"),
    {}
  );
}

// ─── Remote extensions (aggregated across all peers) ────────────────────────

/** The device-keyed peer cache each data type fills. The other two types have none. */
const REMOTE_CACHE_KEY: Partial<Record<DataType, string>> = {
  sessions: KEYS.REMOTE_SESSIONS,
  extensions: KEYS.REMOTE_EXTENSIONS,
};

/** Removes device ids from one device-keyed cache value, tolerating the legacy shape. */
function withoutDevices(
  current: Record<string, unknown> | undefined,
  deviceIds: string[]
): Record<string, unknown> {
  // The legacy single-object shape has no id key to delete; clear it outright when it is
  // one of the devices being dropped.
  if (current && typeof current === "object" && "device_id" in current) {
    const id = (current as { device_id?: string }).device_id;
    return id && deviceIds.includes(id) ? {} : current;
  }
  const next = { ...(current ?? {}) };
  for (const id of deviceIds) delete next[id];
  return next;
}

/**
 * Upserts one peer's entry into a device-keyed cache value, keeping the NEWER of the two
 * and tolerating the legacy shape.
 *
 * Both setters used to be a raw get-then-set across an `await`, which is the lost-update
 * race `updateKey` exists for. Sessions and extensions are imported independently, so two
 * peers landing at the same moment each built their map from the value BEFORE the other's
 * write, and one peer's entry was gone. Gone for good, too: the packet it came from is
 * unchanged, so `uploadIfChanged` on that peer never sends it again and nothing here
 * re-reads it. That is what made a frozen peer list permanent instead of something the
 * next sync fixed.
 *
 * The timestamp check is the other half. Peer files arrive in whatever order the backend
 * lists them, and a folder can hold more than one file for one device, so writing
 * unconditionally lets an older list win. Keep the newer packet whichever order it turns up
 * in, by the same clock the engine orders peers by, compared as the string it already is.
 */
function upsertRemoteEntry<T extends { device_id: string; timestamp: string }>(
  current: Record<string, T> | undefined,
  entry: T,
  payloadField: keyof T & string
): Record<string, T> {
  // The legacy single-object shape IS one peer's entry, recognized by its payload field.
  // Replace it rather than nesting the new entry inside it.
  const map: Record<string, T> =
    current && typeof current === "object" && !(payloadField in current) ? { ...current } : {};
  const held: T | undefined = map[entry.device_id];
  // A held entry that CAN be ordered is never displaced by one that cannot. Nothing
  // validates a peer packet's timestamp — `normalizeRemoteSessions` above coalesces a
  // missing one because a real packet arrived without it — and `held.timestamp >= entry
  // .timestamp` is false whenever the right side is undefined, so the malformed entry
  // used to win every time. Worse than the one bad write: the entry it left behind had no
  // timestamp either, so from then on nothing could be ordered against it and a stale file
  // could take that device's slot, which is the case this check exists to prevent.
  //
  // A held entry with no timestamp is still replaced, so one bad packet cannot pin a
  // device's cache forever.
  if (held?.timestamp && (!entry.timestamp || held.timestamp >= entry.timestamp)) return map;
  map[entry.device_id] = entry;
  return map;
}

/**
 * Forget one device in both device-keyed caches.
 *
 * Local only: these are this device's view of its peers. Without it, the popup keeps
 * listing a session and an extension set for a device whose files are gone. Being local is
 * also why it isn't enough on its own — every OTHER device has the same two caches and
 * never saw the click, which is what `dropRemoteDevices` exists to settle.
 */
export async function dropRemoteDevice(deviceId: string): Promise<void> {
  for (const key of [KEYS.REMOTE_SESSIONS, KEYS.REMOTE_EXTENSIONS]) {
    await updateKey<Record<string, unknown>>(key, (c) => withoutDevices(c, [deviceId]), {});
  }
}

/**
 * The peer device ids this device currently caches for a type ([] for a type with no cache).
 */
export async function getRemoteDeviceIds(dataType: DataType): Promise<string[]> {
  const key = REMOTE_CACHE_KEY[dataType];
  if (!key) return [];
  const raw = (await browser.storage.local.get(key))[key];
  if (!raw || typeof raw !== "object") return [];
  // The legacy single-object shape carries its one id in a field, not in the keys.
  if ("device_id" in (raw as Record<string, unknown>)) {
    const id = (raw as { device_id?: string }).device_id;
    return id ? [id] : [];
  }
  return Object.keys(raw as Record<string, unknown>);
}

/**
 * Drop devices from ONE type's cache.
 *
 * Deliberately not `dropRemoteDevice`, which clears both: a missing
 * `konode_sessions_<id>.json` says nothing about that device's extension list, and
 * throwing away a cache we were never told about would be its own version of this bug.
 */
export async function dropRemoteDevices(dataType: DataType, deviceIds: string[]): Promise<void> {
  const key = REMOTE_CACHE_KEY[dataType];
  if (!key || deviceIds.length === 0) return;
  await updateKey<Record<string, unknown>>(key, (c) => withoutDevices(c, deviceIds), {});
}

/**
 * Normalizes the `konode_remote_extensions` value into a **deduped union** of every
 * peer device's installed-extension list (first occurrence per id wins). Accepts the
 * current device-keyed map, the legacy single-object shape, and empty/undefined.
 * Pure so the popup can use it synchronously after a `chrome.storage.local.get`.
 */
export function normalizeRemoteExtensions(raw: unknown): SyncExtension[] {
  if (!raw || typeof raw !== "object") return [];
  const entries: RemoteExtensionEntry[] =
    "extensions" in (raw as Record<string, unknown>)
      ? [raw as RemoteExtensionEntry] // legacy single-object shape
      : Object.values(raw as Record<string, RemoteExtensionEntry>); // device-keyed map
  const byId = new Map<string, SyncExtension>();
  for (const entry of entries) {
    for (const ext of entry?.extensions ?? []) {
      // Rebuild storeUrl locally rather than trusting the peer's value. The whole
      // entry is persisted verbatim from a peer's packet — which, with E2EE off,
      // anyone with backend write access can forge — and the popup opens storeUrl
      // in a tab / the options page links to it. A forged storeUrl is a phishing
      // vector; storeUrlFor() pins the host to the Web Store (chrome, by id) or
      // Firefox Add-ons (firefox, by name search), so at worst a bogus value yields
      // a dead but same-host link. Also stamp the inferred source store.
      if (ext?.id && !byId.has(ext.id)) {
        const store = inferStore(ext);
        byId.set(ext.id, { ...ext, store, storeUrl: storeUrlFor({ id: ext.id, name: ext.name, store }) });
      }
    }
  }
  return [...byId.values()];
}

/** Upserts one peer's extension list into the device-keyed map. See `upsertRemoteEntry`. */
export async function setRemoteExtensions(entry: RemoteExtensionEntry): Promise<void> {
  await updateKey<Record<string, RemoteExtensionEntry>>(
    KEYS.REMOTE_EXTENSIONS,
    (cur) => upsertRemoteEntry(cur, entry, "extensions"),
    {}
  );
}

// ─── Upload de-dup (skip re-uploading unchanged data) ───────────────────────

/** Checksum of the payload this device last uploaded for a data type, if any. */
export async function getLastUploadChecksum(dataType: DataType): Promise<string | null> {
  const r = await browser.storage.local.get(KEYS.UPLOAD_CHECKSUMS);
  return (r[KEYS.UPLOAD_CHECKSUMS] as Record<string, string> | undefined)?.[dataType] ?? null;
}

export async function setLastUploadChecksum(dataType: DataType, checksum: string): Promise<void> {
  const r = await browser.storage.local.get(KEYS.UPLOAD_CHECKSUMS);
  const map = { ...((r[KEYS.UPLOAD_CHECKSUMS] as Record<string, string>) ?? {}), [dataType]: checksum };
  await set(KEYS.UPLOAD_CHECKSUMS, map);
}

/**
 * Forget every "last uploaded" checksum so the next sync re-uploads all data types.
 * Called when encryption is toggled or the passphrase changes: the checksum is over
 * the *plaintext* payload, so an encryption change alone wouldn't otherwise trigger a
 * re-upload — the device's own file would keep sitting on the backend in its previous
 * (e.g. plaintext) form even though E2EE is now on.
 */
export async function clearUploadChecksums(): Promise<void> {
  await browser.storage.local.remove(KEYS.UPLOAD_CHECKSUMS);
}

// ─── Pending-conflict packets (parked OUTSIDE konode_state) ─────────────────
// The raw peer packet is what "use remote" needs in order to decrypt, verify and apply
// the version the user picked — so it has to be kept. It just must not live in
// `konode_state`: every setState() rewrites that whole object (several times per sync)
// and every STATE_UPDATE broadcasts it to the popup, so a few hundred KB of bookmark
// tree per conflict turned routine status updates into megabytes of churn.
//
// Keyed by conflict id. The popup only ever renders a conflict's `id` and `data_type`,
// so nothing else needs the bulk.

export async function getConflictPacket(id: string): Promise<SyncPacket | null> {
  const map = await get<Record<string, SyncPacket>>(KEYS.CONFLICT_PACKETS, {});
  return map[id] ?? null;
}

export async function putConflictPacket(id: string, packet: SyncPacket): Promise<void> {
  await updateKey<Record<string, SyncPacket>>(
    KEYS.CONFLICT_PACKETS, (cur) => ({ ...cur, [id]: packet }), {}
  );
}

/** Keep only the packets still backing a pending conflict. Called whenever the pending
 *  list changes, so it covers both resolve-cleanup and any orphan left by an earlier
 *  interruption — the packets are the largest thing this extension stores per conflict. */
export async function pruneConflictPackets(keepIds: string[]): Promise<void> {
  const keep = new Set(keepIds);
  await updateKey<Record<string, SyncPacket>>(KEYS.CONFLICT_PACKETS, (cur) => {
    const next: Record<string, SyncPacket> = {};
    for (const [id, p] of Object.entries(cur)) if (keep.has(id)) next[id] = p;
    return next;
  }, {});
}

// ─── Resolved manual conflicts (make a resolution sticky) ───────────────────
// Under the `manual` strategy the engine queues a conflict per diverging peer.
// Resolving one (keep-local OR keep-remote) doesn't change the *peer's* file on
// the backend, so it still diverges from ours next cycle — without this record the
// same conflict re-queues and re-notifies forever. We remember the peer CHECKSUM we
// resolved against, keyed by `${data_type}:${device_id}`; the queue loop skips a peer
// whose current checksum still matches. If the peer's data genuinely changes later,
// its checksum changes, this record no longer matches, and a fresh conflict surfaces.
// Bounded by peer-count × data-types (tiny), so no GC needed.

export async function getResolvedConflicts(): Promise<Record<string, string>> {
  return get<Record<string, string>>(KEYS.RESOLVED_CONFLICTS, {});
}

export async function setResolvedConflict(key: string, checksum: string): Promise<void> {
  const map = { ...(await getResolvedConflicts()), [key]: checksum };
  await set(KEYS.RESOLVED_CONFLICTS, map);
}

// ─── Rating card ────────────────────────────────────────────────────────────
// See lib/rate-prompt.ts for what these mean and when the card shows.

export interface RateProgress {
  /** ISO-8601 of the first sync that counted. */
  first_at: string;
  /** Syncs that counted, up to the threshold: counting stops there. */
  syncs: number;
}

export async function getRateProgress(): Promise<RateProgress | null> {
  const v = await get<RateProgress | null>(KEYS.RATE_PROGRESS, null);
  return v && typeof v.first_at === "string" && typeof v.syncs === "number" ? v : null;
}
export async function setRateProgress(p: RateProgress): Promise<void> {
  await set(KEYS.RATE_PROGRESS, p);
}

export async function getRateAnswered(): Promise<string | null> {
  const v = await get<string | null>(KEYS.RATE_ANSWERED, null);
  return typeof v === "string" ? v : null;
}
export async function setRateAnswered(at: string): Promise<void> {
  await set(KEYS.RATE_ANSWERED, at);
}
