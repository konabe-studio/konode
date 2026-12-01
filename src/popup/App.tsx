import { useEffect, useState, useCallback, useRef } from "react";
import type { SyncState, SyncSettings, DataType, SyncExtension, RemoteSessionEntry, SendTarget } from "@/lib/types";
import { pageToSend } from "@/lib/sent-tabs-browser";
import { providerFromConfig, providerById, providerLabel } from "@/lib/storage-providers";
import { sendMessage, request } from "@/lib/utils/messaging";
import { browser, currentStore } from "@/lib/utils/ext";
import { missingLocally, installOrSearchUrl } from "@/lib/utils/extensions-match";
import { KEYS, getSettings, getState, normalizeRemoteSessions, normalizeRemoteExtensions, getRateProgress, getRateAnswered, setRateAnswered } from "@/lib/utils/storage";
import { rateCardDue, stateNeedsUser } from "@/lib/rate-prompt";
import { openTabUrls, restorableTabs, tabsToRestore } from "@/lib/session-restore";
import { reviewPageFor } from "@/lib/store-review";
import { STATE_UPDATE } from "@/lib/constants";
import { streamState, streamInputFor, streamColor, streamLabelKey } from "@/popup/stream-state";
import { groupConflictsByDevice } from "@/popup/conflict-groups";
import { t, plural, isolate } from "@/lib/utils/i18n";
import { dataTypeApiPresent, hasPermission } from "@/lib/utils/capabilities";
import {
  RefreshCw, Settings, Bookmark, Clock, Globe,
  AlertCircle, Loader2, ChevronRight,
  Wifi, Puzzle, ExternalLink, GitMerge, RotateCcw, Star, Pause, Play, Send, Check,
} from "lucide-react";

// ─── Constants ────────────────────────────────────────────────────────────

// Icons are static; the labels are looked up per render so they follow the browser's
// language. Same for STATUS_CONFIG below: the colour classes stay in the table, the
// wording moves out of it.
const DATA_TYPE_META: Record<DataType, { icon: typeof Bookmark }> = {
  bookmarks:  { icon: Bookmark },
  history:    { icon: Clock    },
  sessions:   { icon: Globe    },
  extensions: { icon: Puzzle   },
};

const STATUS_CONFIG = {
  idle:     { color: "text-sk-muted",  dot: "bg-sk-subtle", ring: "border-sk-subtle" },
  syncing:  { color: "text-sk-warn",   dot: "bg-sk-warn",   ring: "border-sk-warn"   },
  success:  { color: "text-sk-text",   dot: "bg-sk-signal", ring: "border-sk-signal" },
  error:    { color: "text-sk-danger", dot: "bg-sk-danger", ring: "border-sk-danger" },
  conflict: { color: "text-sk-warn",   dot: "bg-sk-warn",   ring: "border-sk-warn"   },
};

const SYNC_ORDER: DataType[] = ["bookmarks", "history", "sessions", "extensions"];

/**
 * A session larger than this asks before it opens.
 *
 * The count sits beside the button, and still a reviewer pressed Restore on a 142-tab
 * session and closed them one by one (appinn, 2026-09-10). One click should not be able to
 * bury a window. Below this a restore is still a single click, which is what it is for.
 */
const RESTORE_CONFIRM_TABS = 20;

// Where this install can be rated. Null on a build no store knows, and then the rating
// card never shows (see lib/rate-prompt.ts for when it does).
const REVIEW_PAGE = reviewPageFor(browser.runtime.id);

// ─── App ──────────────────────────────────────────────────────────────────

export default function PopupApp() {
  const [state, setState]       = useState<SyncState | null>(null);
  const [settings, setSettings] = useState<SyncSettings | null>(null);
  const [syncingType, setSyncingType]   = useState<DataType | null>(null);
  const [syncedTypes, setSyncedTypes]   = useState<Set<DataType>>(new Set());
  const [missingExtensions, setMissingExtensions] = useState<SyncExtension[]>([]);
  const [remoteSessions, setRemoteSessions] = useState<RemoteSessionEntry[]>([]);
  // What is open in this browser, so each session can say how much of it a restore would
  // still open (lib/session-restore). Undefined entries: no `tabs` permission to read them.
  const [openUrls, setOpenUrls] = useState<Array<string | undefined>>([]);
  const [loadError, setLoadError] = useState(false);
  // Send to device (#92): who can receive, the page in front, and what the last send did.
  const [sendTargets, setSendTargets] = useState<SendTarget[]>([]);
  const [activeTab, setActiveTab] = useState<{ url: string; title?: string } | null>(null);
  const [sendResult, setSendResult] = useState<{ device_id: string; ok: boolean } | null>(null);
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const [sendMenuOpen, setSendMenuOpen] = useState(false);
  const sendMenuRef = useRef<HTMLDivElement | null>(null);
  const sendButtonRef = useRef<HTMLButtonElement | null>(null);
  // Why the last button press did nothing. Every one of these handlers used to
  // `await sendMessage(...)` and drop the answer, so an ERROR response — "a sync is
  // already running", a peer whose data can't be applied — looked like a dead button.
  const [actionError, setActionError] = useState<string | null>(null);
  // Which conflict button is in flight, as `${id}:${resolution}`: the resolution is part
  // of the key so the spinner lands on the button that was actually pressed.
  const [resolving, setResolving] = useState<string | null>(null);
  // The session whose Restore was pressed and now waits for "Open N tabs".
  const [confirmRestore, setConfirmRestore] = useState<string | null>(null);
  // The rating card has earned its one showing. Decided once, when the popup opens, from a
  // settled clean `success`; after that it can only be taken away: by either button, or by
  // anything appearing that needs the user (see `stateNeedsUser`).
  const [rateDue, setRateDue] = useState(false);

  // Track animation state separately from sync state
  const animTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const prevStatusRef = useRef<string>("__init__");

  const load = useCallback(async () => {
    try {
      // Read state + settings DIRECTLY from storage (authoritative + fast). The
      // GET_STATE/GET_SETTINGS messages only round-trip to read the same storage,
      // and on Firefox's non-persistent event page that round-trip can lag while
      // the worker cold-starts — long enough that the popup painted its initial
      // `settings === null` state as "No backend configured", then corrected when
      // the message resolved (the transient flash). Reading storage removes that
      // dependency; the flash is also gated below on `settingsLoaded`.
      const [st, se, rp, ra] = await Promise.all([getState(), getSettings(), getRateProgress(), getRateAnswered()]);
      setState(st);
      setSettings(se);
      setRateDue(st.status === "success" && !stateNeedsUser(st) && rateCardDue(rp, ra));
      setLoadError(false);
    } catch (err) {
      console.error("Popup load error:", err);
      setLoadError(true);
    }
    // Still wake the background so it (re)inits alarms / clears a stuck "syncing",
    // but don't block the UI on it (fire-and-forget — cold event page is fine).
    void sendMessage({ type: "GET_STATE" }).catch(() => {});
  }, []);

  // Start the per-type animation
  const startAnimation = useCallback((enabledTypes: DataType[]) => {
    if (animTimerRef.current) clearInterval(animTimerRef.current);

    const types = SYNC_ORDER.filter((t) => enabledTypes.includes(t));
    if (!types.length) return;

    let idx = 0;
    setSyncingType(types[0]);
    setSyncedTypes(new Set());

    animTimerRef.current = setInterval(() => {
      idx++;
      if (idx < types.length) {
        setSyncedTypes((prev) => new Set([...prev, types[idx - 1]]));
        setSyncingType(types[idx]);
      } else {
        setSyncedTypes(new Set(types));
        setSyncingType(null);
        if (animTimerRef.current) clearInterval(animTimerRef.current);
      }
    }, 600);
  }, []);

  // Stop animation and mark all done
  const stopAnimation = useCallback(() => {
    if (animTimerRef.current) clearInterval(animTimerRef.current);
    setSyncingType(null);
    setSyncedTypes(new Set());
  }, []);

  /**
   * The two things this popup shows about its peers: each device's session, and the union
   * of their extension lists minus what is installed here.
   *
   * Read on mount AND again when a sync finishes, because a sync is what writes both of
   * them. The STATE_UPDATE handler only ever replaced the status, so a popup left open
   * across a sync went on showing the numbers from BEFORE it: a session that had just
   * arrived was not listed, and "missing on this device" was the pre-sync count. That
   * cannot leave a permanent gap, since the next open reads storage fresh, but it corrupts
   * any single measurement somebody takes while watching, which is how a bug report ends up
   * with a number nobody can reproduce.
   */
  const loadOpenTabs = useCallback(async () => {
    try {
      setOpenUrls(await openTabUrls(await browser.tabs.query({})));
    } catch {
      setOpenUrls([]); // no tabs API: every session tab counts as not open, as before
    }
  }, []);

  const loadPeerCaches = useCallback(async () => {
    try {
      const r = await browser.storage.local.get([KEYS.REMOTE_SESSIONS, KEYS.REMOTE_EXTENSIONS, KEYS.SEND_TARGETS]);
      setRemoteSessions(normalizeRemoteSessions(r[KEYS.REMOTE_SESSIONS]));
      setSendTargets(Array.isArray(r[KEYS.SEND_TARGETS]) ? (r[KEYS.SEND_TARGETS] as SendTarget[]) : []);
      void loadOpenTabs();
      // Union of every peer device's extension list (deduped by id).
      const remote = normalizeRemoteExtensions(r[KEYS.REMOTE_EXTENSIONS]);
      // Three ways to arrive at "we cannot say what is missing here", and all three now
      // CLEAR the list rather than leave the last answer on screen: nothing cached from any
      // peer, no API, or the permission not granted. "management" is optional, so the last
      // two are different questions. A permission can be held on a browser that never
      // implemented the API, and then the call below is a TypeError inside a popup, where
      // nobody sees it.
      if (
        !remote.length ||
        !dataTypeApiPresent("extensions") ||
        !(await hasPermission({ permissions: ["management"] }))
      ) {
        setMissingExtensions([]);
        return;
      }
      const local = await browser.management.getAll();
      const here = currentStore();
      // Cross-store the same extension has different ids, so match on id (same
      // store) OR normalized name / homepage host. Otherwise every extension on a
      // different-browser peer would show as "missing" here.
      setMissingExtensions(missingLocally(remote, local, here));
    } catch (err) {
      // Both of these are peer data, so a malformed entry from another device must not take
      // the status, the buttons or Sync now down with it. It matters more now that they load
      // together: as two separate loaders, one failing left the other alone, and this keeps
      // that true.
      console.error("Popup peer-cache load error:", err);
    }
  }, [loadOpenTabs]);

  useEffect(() => {
    load();
    void loadPeerCaches();
    // The page this popup was opened over (see pageToSend for Firefox for Android).
    void (async () => {
      try {
        setActiveTab(await pageToSend());
      } catch { /* no tabs API: nothing to send */ }
    })();

    return () => {
      if (animTimerRef.current) clearInterval(animTimerRef.current);
    };
  }, [load, loadPeerCaches]);

  // React to state changes — drive animation from status
  useEffect(() => {
    if (!state) return;

    const prevStatus = prevStatusRef.current;
    const currStatus = state.status;

    // On initial load (prevStatus is "idle" sentinel)
    if (prevStatus === "__init__") {
      prevStatusRef.current = currStatus;
      // If state was stuck as "syncing" (e.g. crashed mid-sync), reset animation
      if (currStatus !== "syncing") {
        stopAnimation();
      }
      return;
    }

    prevStatusRef.current = currStatus;

    // Sync just started
    if (currStatus === "syncing" && prevStatus !== "syncing") {
      const enabled = settings?.enabled_types ?? SYNC_ORDER;
      startAnimation(enabled);
    }

    // Sync just finished
    if (prevStatus === "syncing" && currStatus !== "syncing") {
      stopAnimation();
      setTimeout(() => setSyncedTypes(new Set()), 1500);
      // It just wrote the peer caches, so what is on screen is now the old answer.
      void loadPeerCaches();
    }
  }, [state?.status, settings?.enabled_types, startAnimation, stopAnimation, loadPeerCaches]);

  // Listen for real-time state updates from background
  useEffect(() => {
    const handler = (msg: { type: string; payload: SyncState }) => {
      if (msg.type === STATE_UPDATE) setState(msg.payload);
    };
    browser.runtime.onMessage.addListener(handler);
    return () => browser.runtime.onMessage.removeListener(handler);
  }, []);

  const handleSyncNow = async () => {
    setActionError(null);
    // The engine reports whether the sync actually started (a stranded lock used to make
    // this a no-op that answered OK). Success still arrives via STATE_UPDATE.
    const r = await request({ type: "SYNC_NOW" });
    if (!r.ok) setActionError(r.error);
  };

  /**
   * Pause and resume (#89). Paused holds both automatic triggers; Sync now keeps working.
   *
   * Shown at once and put back if the save fails, so the popup never claims a
   * state the worker did not take. Resuming syncs straight away: whatever was
   * changed while paused has been waiting for exactly this, and the person who resumes
   * expects to see sync happen, not to wait out an interval.
   */
  const setPaused = async (paused: boolean) => {
    if (!settings) return;
    setActionError(null);
    setSettings((s) => (s ? { ...s, sync_paused: paused } : s));
    const r = await request({ type: "SAVE_SETTINGS", payload: { sync_paused: paused } });
    if (!r.ok) {
      setSettings((s) => (s ? { ...s, sync_paused: !paused } : s));
      setActionError(r.error);
      return;
    }
    if (!paused && !isSyncing && (settings.enabled_types?.length ?? 0) > 0) await handleSyncNow();
  };

  const openOptions = () => browser.runtime.openOptionsPage();

  // Opened from a click, never from a lifecycle event — see `showSetupCard`.
  const openOnboarding = () =>
    void browser.tabs.create({ url: browser.runtime.getURL("onboarding.html") });

  // The audit log lives in Settings → Activity (a popup is too cramped to scan a
  // long history). The hash selects that tab on load.
  const openActivityLog = () =>
    void browser.tabs.create({ url: browser.runtime.getURL("options.html#activity") });

  // What differs on a conflict does not fit in 360px, so the card's Resolve button opens
  // the full list in Settings → Activity, where the same two answers are given (#35).
  const openConflicts = () =>
    void browser.tabs.create({ url: browser.runtime.getURL("options.html#activity") });

  const openDataTypes = () =>
    void browser.tabs.create({ url: browser.runtime.getURL("options.html#data") });

  const openAllMissing = () => {
    const here = currentStore();
    missingExtensions.forEach((ext) => {
      // Same-store → the direct listing; cross-store → a name search in THIS
      // browser's store (a peer's CWS id can't resolve on Firefox and vice-versa).
      browser.tabs.create({ url: installOrSearchUrl(ext, here), active: false });
    });
  };

  /**
   * Resolving takes real time, so the click has to be visible while it does.
   *
   * Either answer is seconds of work, not a state flip: keep local exports the tree,
   * derives a key if E2EE is on (600k PBKDF2 rounds), and PUTs it; use remote decrypts and
   * merges. Nothing on screen said any of that was happening, so a press read as a press
   * that missed, and the natural response is to press it again. Reported from a device at
   * two to three seconds a click.
   *
   * Every button on every card is disabled while one is in flight, not just the one
   * pressed. Answering a second card mid-flight is what put two uploads of one file on the
   * wire at once, which is the 423 the same session hit. The UI is the right place to stop
   * that: the second click was never going to do anything useful anyway.
   */
  const resolveConflict = async (id: string, resolution: "local" | "remote") => {
    if (resolving) return;
    setActionError(null);
    setResolving(`${id}:${resolution}`);
    try {
      // "Use remote" can legitimately fail — an encrypted peer this device can't read, or
      // a packet that is no longer available. Silently reloading made the click look inert.
      const r = await request({ type: "RESOLVE_CONFLICT", payload: { id, resolution } });
      if (!r.ok) setActionError(r.error);
      await load();
    } finally {
      setResolving(null);
    }
  };

  // The send menu closes on a click outside it and on Escape, like the browser's own menus.
  useEffect(() => {
    if (!sendMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!sendMenuRef.current?.contains(e.target as Node)) setSendMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setSendMenuOpen(false);
      sendButtonRef.current?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    sendMenuRef.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [sendMenuOpen]);

  useEffect(() => {
    if (!sendResult) return;
    const timer = setTimeout(() => setSendResult(null), 6000);
    return () => clearTimeout(timer);
  }, [sendResult]);

  /** Send the page in front to another device (#92). */
  const sendTab = async (to: string) => {
    if (!activeTab || sendingTo) return;
    setSendMenuOpen(false);
    setSendResult(null);
    setSendingTo(to);
    try {
      const r = await request({ type: "SEND_TAB", payload: { to, url: activeTab.url, title: activeTab.title } });
      // A failed publish leaves the tab queued for the next sync, which is what the
      // message says; it is not an error to report as one.
      setSendResult({ device_id: to, ok: r.ok });
    } finally {
      setSendingTo(null);
    }
  };

  /** `tabs`: how many of the session's tabs are not open here, which is what will open. */
  const restoreSession = async (id: string, tabs: number) => {
    if (tabs > RESTORE_CONFIRM_TABS && confirmRestore !== id) {
      setConfirmRestore(id);
      return;
    }
    setConfirmRestore(null);
    setActionError(null);
    const r = await request({ type: "RESTORE_SESSION", payload: { id } });
    if (!r.ok) setActionError(r.error);
    // The restored tabs are open now, so the session reads "All open" instead of offering
    // the same tabs again.
    await loadOpenTabs();
  };

  /** Either answer ends the card for good. Recorded before the store tab opens, because
   *  opening it closes the popup. */
  const answerRate = async (rate: boolean) => {
    setRateDue(false);
    await setRateAnswered(new Date().toISOString());
    if (rate && REVIEW_PAGE) void browser.tabs.create({ url: REVIEW_PAGE.url });
  };

  const status = state?.status ?? "idle";
  const statusCfg = STATUS_CONFIG[status];
  const isSyncing = status === "syncing";
  const settingsLoaded = settings !== null;
  const hasBackend = !!settings?.active_backend;
  /**
   * A first install that never saw the wizard.
   *
   * The service worker opens onboarding from `onInstalled`, and on WebKit (Orion) that
   * open is a no-op, so the wizard simply never appeared and setup had to be found by
   * opening Settings and knowing what to look for. This card is the way back in, and it
   * works there precisely because a popup click is a real user gesture, which is the one
   * thing WebKit does honour.
   *
   * It earns its place on every engine, though: the `onInstalled` tab is also gone for
   * good on Chrome if you close it, or never noticed if the install left you looking
   * somewhere else.
   */
  const showSetupCard = settingsLoaded && !settings?.onboarding_completed && !hasBackend;
  // Only treat "no backend" as real once settings have actually loaded — otherwise
  // the first paint (settings still null) flashes a false "No backend configured".
  // Suppressed while the setup card is up: on a fresh install both are true, and the
  // card already says the same thing in a more useful way.
  const showNoBackend = settingsLoaded && !hasBackend && !showSetupCard;
  const lastSync = state?.last_sync
    ? new Date(state.last_sync).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : null;
  // Show the chosen provider's name (e.g. "Koofr"), not the raw backend type
  // ("webdav") — several providers map to the WebDAV backend.
  const backendLabel = (() => {
    if (!settings?.active_backend) return t("popup_backend_none");
    const dav = settings.backends.find((b) => b.type === "webdav")?.webdav;
    const pid = providerFromConfig(settings.active_backend, dav?.url, dav?.username);
    return pid ? providerLabel(providerById(pid)) : settings.active_backend;
  })();
  // Only while something is happening. A dot pulsing at rest says nothing the colour does
  // not, and a status dot that breathes forever is one of the marks of a generated page.
  const pulsing = status === "syncing";
  // Pause only means something when there is somewhere to sync to and Settings has at
  // least one automatic sync on. With both of those off there is nothing to pause.
  const paused = !!settings?.sync_paused;
  const pauseAvailable = hasBackend && !!(settings?.sync_on_change || settings?.auto_sync);
  // Paused says so in place of a resting status. A running sync, an error or a conflict
  // still shows: those are news, and Sync now works while paused.
  const showPaused = paused && pauseAvailable && (status === "idle" || status === "success");
  const conflictGroups = groupConflictsByDevice(state?.pending_conflicts ?? []);
  // Settings loaded and every data type switched off. `settingsLoaded` matters: before the
  // read lands, enabled_types is undefined and an empty list would be indistinguishable
  // from "we don't know yet".
  // Each peer session with the tabs a restore would consider: pinned ones only when Settings
  // asks for them, the same filter importSession applies, so the count is the number that
  // opens. A session left with nothing to restore is not listed at all: an "All open" button
  // for a device whose only tabs are pinned would say something untrue.
  const restorePinned = !!settings?.restore_pinned_tabs;
  const restorable = remoteSessions
    .map((entry) => ({ entry, tabs: restorableTabs(entry.session.tabs, restorePinned) }))
    .filter((s) => s.tabs.length > 0);
  const nothingEnabled = settingsLoaded && (settings?.enabled_types?.length ?? 0) === 0;
  // Never during setup, never beside anything that needs the user. Once something does, the
  // card is gone for as long as this popup stays open: the retry that follows clears the
  // error for a moment, and the card must not come back in that gap.
  const rateBlocked = stateNeedsUser(state) || !!actionError || loadError;
  useEffect(() => {
    if (rateBlocked) setRateDue(false);
  }, [rateBlocked]);
  const showRateCard = !!REVIEW_PAGE && rateDue && !rateBlocked && hasBackend && !!settings?.onboarding_completed;

  return (
    <div className="flex max-h-[600px] w-[360px] flex-col bg-sk-bg text-sk-text">
      {/* Pinned top — header, status, banners and the primary action stay put while
          the body below scrolls. Chrome caps a popup at ~600px tall, so once the
          (expanded) content exceeds that, only the body region scrolls instead of
          the whole popup pushing its header off the top. */}
      <div className="shrink-0 px-4 pt-4">
      {/* ── Status + settings (the toolbar icon already identifies the popup,
            so the wordmark header is dropped; settings moves to the top-right) ── */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="relative flex h-2 w-2 shrink-0 items-center justify-center">
            {pulsing && (
              <span className={`absolute h-2 w-2 rounded-full border-[1.5px] ${statusCfg.ring} animate-konode-pulse`} />
            )}
            <span className={`h-2 w-2 rounded-full ${showPaused ? "bg-sk-subtle" : statusCfg.dot}`} />
          </span>
          <span
            className={`truncate text-sm font-medium ${showPaused ? "text-sk-muted" : statusCfg.color}`}
            title={showPaused ? t("popup_paused_hint") : undefined}
          >
            {showPaused ? t("popup_status_paused") : t(`status_${status}`)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {lastSync && <span className="mr-1 whitespace-nowrap text-[14px] tabular-nums text-sk-muted">{lastSync}</span>}
          {/* Send this tab (#92): an icon here rather than a row in the body, which it would
              take for something used now and then. Shown only when there is a page to send
              and a device to send it to. */}
          {hasBackend && activeTab && sendTargets.length > 0 && (
            <div ref={sendMenuRef} className="relative">
              <button
                ref={sendButtonRef}
                onClick={() => setSendMenuOpen((o) => !o)}
                disabled={!!sendingTo}
                aria-haspopup="menu"
                aria-expanded={sendMenuOpen}
                aria-label={t("send_menu_title")}
                title={t("send_menu_title")}
                className="flex h-8 w-8 items-center justify-center rounded-icon text-sk-muted transition-colors hover:bg-sk-raised disabled:cursor-default"
              >
                {sendingTo
                  ? <Loader2 size={18} className="animate-spin" />
                  : sendResult?.ok ? <Check size={18} strokeWidth={1.75} className="text-sk-signal" /> : <Send size={18} strokeWidth={1.75} />}
              </button>
              {sendMenuOpen && (
                <div
                  role="menu"
                  aria-label={t("send_menu_title")}
                  className="absolute right-0 top-full z-20 mt-1 w-64 rounded-box border border-sk-hairline bg-sk-surface py-1 shadow-lg"
                >
                  <div className="border-b border-sk-hairline px-3 pb-2 pt-1">
                    <span className="block text-[12px] text-sk-subtle">{t("popup_send_label")}</span>
                    <span className="block truncate text-[12px] text-sk-muted">
                      {activeTab.title ? <bdi>{activeTab.title}</bdi> : activeTab.url}
                    </span>
                  </div>
                  {sendTargets.map((target) => (
                    <button
                      key={target.device_id}
                      role="menuitem"
                      onClick={() => void sendTab(target.device_id)}
                      className="block w-full truncate px-3 py-2 text-left text-[14px] text-sk-text transition-colors hover:bg-sk-tint focus:bg-sk-tint focus:outline-none"
                    >
                      {target.label ? <bdi>{target.label}</bdi> : t("popup_unknown_device")}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {/* Pause (#89): one icon in one place, whatever the status is doing, the same size
              and weight in both states. Most people never pause, so it costs them nothing;
              while paused, the status line is what says so. It used to move to the status
              line once a sync ended, so the button just pressed turned up somewhere else. */}
          {pauseAvailable && (paused ? (
            <button
              onClick={() => void setPaused(false)}
              aria-label={t("popup_resume")}
              title={t("popup_resume")}
              className="flex h-8 w-8 items-center justify-center rounded-icon text-sk-muted transition-colors hover:bg-sk-raised"
            >
              <Play size={18} strokeWidth={1.75} />
            </button>
          ) : (
            <button
              onClick={() => void setPaused(true)}
              aria-label={t("popup_pause")}
              title={t("popup_pause")}
              className="flex h-8 w-8 items-center justify-center rounded-icon text-sk-muted transition-colors hover:bg-sk-raised"
            >
              <Pause size={18} strokeWidth={1.75} />
            </button>
          ))}
          <button
            onClick={openOptions}
            aria-label={t("popup_settings_aria")}
            className="flex h-8 w-8 items-center justify-center rounded-icon text-sk-muted transition-colors hover:bg-sk-raised"
          >
            <Settings size={18} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* What the last Send did, for a few seconds: the menu that was clicked is gone. */}
      {sendResult && (
        <p role="status" className={`mt-1 text-[12px] ${sendResult.ok ? "text-sk-subtle" : "text-sk-warn"}`}>
          {sendResult.ok ? t("popup_send_done", isolate(sendTargets.find((x) => x.device_id === sendResult.device_id)?.label ?? t("popup_unknown_device"))) : t("popup_send_later")}
        </p>
      )}

      {/* ── First-run setup ── */}
      {showSetupCard && (
        <div className="mt-3 rounded-box border border-sk-hairline bg-sk-raised px-3 py-3">
          <p className="text-[14px] font-medium text-sk-text">{t("popup_setup_title")}</p>
          <p className="mt-1 text-[12px] text-sk-muted">{t("popup_setup_body")}</p>
          <button
            onClick={openOnboarding}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-box bg-sk-signal-solid px-3 py-2 text-[12px] font-medium text-sk-on-signal transition-opacity hover:opacity-90 active:scale-[0.99]"
          >
            {t("popup_setup_cta")}
            <ChevronRight size={14} />
          </button>
        </div>
      )}

      {/* ── Banners ── */}
      {(loadError || actionError || state?.last_error || state?.recovery_notice || (state?.pending_conflicts?.length ?? 0) > 0 || showNoBackend) && (
        <div className="mt-3 space-y-2">
          {/* With nothing turned on, the error the button gives back ends by telling you to
              turn one on in Data Types, and the popup cannot get you there. So the banner
              becomes the way there, the same shape the no-backend one already uses, rather
              than a sentence naming a screen you then have to go and find. Decided on the
              settings rather than on the text of the error: nothing else can fail while
              every data type is off, since the sync returns before it reaches the backend,
              and "go turn something on" is the right next step for any of it anyway. */}
          {actionError && (nothingEnabled ? (
            <button
              onClick={openDataTypes}
              className="flex w-full items-start gap-2 rounded-box border border-sk-hairline bg-sk-raised px-3 py-2 text-left transition-colors hover:bg-sk-tint"
            >
              <AlertCircle size={12} className="mt-0.5 shrink-0 text-sk-danger" />
              <span className="flex-1 text-[12px] text-sk-danger">{actionError}</span>
              <ChevronRight size={12} className="mt-0.5 shrink-0 text-sk-danger" />
            </button>
          ) : (
            <div className="flex items-start gap-2 rounded-box border border-sk-hairline bg-sk-raised px-3 py-2" role="alert">
              <AlertCircle size={12} className="mt-0.5 shrink-0 text-sk-danger" />
              <span className="text-[12px] text-sk-danger">{actionError}</span>
            </div>
          ))}
          {state?.recovery_notice && (
            <button
              onClick={openActivityLog}
              className="flex w-full items-start gap-2 rounded-box border border-sk-warn bg-sk-raised px-3 py-2 text-left transition-colors hover:bg-sk-tint"
            >
              <AlertCircle size={12} className="mt-0.5 shrink-0 text-sk-warn" />
              <span className="text-[12px] text-sk-warn">
                {t("popup_recovery_notice", String(state.recovery_notice.blocked))}
              </span>
            </button>
          )}

          {loadError && (
            <button
              onClick={load}
              className="flex w-full items-center justify-center gap-2 rounded-box border border-sk-hairline bg-sk-raised px-3 py-2 text-[12px] text-sk-danger transition-colors hover:bg-sk-tint"
            >
              <AlertCircle size={12} /> {t("popup_load_error")}
            </button>
          )}

          {state?.last_error && (
            <div className="flex items-start gap-2 rounded-box border border-sk-hairline bg-sk-raised px-3 py-2">
              <AlertCircle size={12} className="mt-0.5 shrink-0 text-sk-danger" />
              <span className="line-clamp-2 text-[12px] text-sk-danger">{state.last_error}</span>
            </div>
          )}

          {/* One card per DEVICE, one row per data type inside it. These sit in the pinned
              header, above the region that scrolls, so a card per peer per type squeezed
              the body to nothing at four of them and would have left nothing at six. The
              types keep separate buttons on purpose (see popup/conflict-groups), and the
              list has its own ceiling so the count of devices can no longer decide how
              much of the popup is left for everything else. */}
          {conflictGroups.length > 0 && (
            <div className="max-h-[200px] space-y-2 overflow-y-auto">
              {conflictGroups.map((group) => (
                <div key={group[0].device_id} className="rounded-box border border-sk-hairline bg-sk-raised px-3 py-2">
                  <div className="flex items-center gap-2">
                    <GitMerge size={12} className="shrink-0 text-sk-warn" />
                    <span className="min-w-0 flex-1 truncate text-[12px] text-sk-warn">
                      {group[0].device_label ? <bdi>{group[0].device_label}</bdi> : t("popup_unknown_device")}
                    </span>
                    {/* The way to see what the two buttons below are about (#35). */}
                    <button
                      onClick={openConflicts}
                      className="flex shrink-0 items-center gap-0.5 text-[12px] text-sk-muted transition-colors hover:text-sk-text"
                    >
                      {t("popup_conflict_resolve")} <ChevronRight size={12} />
                    </button>
                  </div>
                  {group.map((c) => {
                    const TypeIcon = DATA_TYPE_META[c.data_type].icon;
                    const typeLabel = t(`datatype_${c.data_type}`);
                    return (
                    <div key={c.id} className="mt-1.5 flex items-center gap-1.5">
                      {/* The type as its icon, the same one Active Streams uses for it a
                          section below. Spelled out, this column has to hold "Könyvjelzők"
                          and "Lesezeichen", which leaves the two buttons too narrow for
                          "Entfernte übernehmen" and wraps them onto two lines: the row grows
                          back exactly as much as grouping saved. The name is on the tooltip
                          and read out to a screen reader. */}
                      <span className="flex shrink-0 items-center" title={typeLabel} aria-label={typeLabel}>
                        <TypeIcon size={12} className="text-sk-muted" />
                      </span>
                      {/* The spinner REPLACES the label rather than joining it: these two
                          buttons share about 270px, and "Entfernte übernehmen" already
                          fills one of them. */}
                      <button
                        onClick={() => resolveConflict(c.id, "local")}
                        disabled={resolving !== null}
                        className="flex flex-1 items-center justify-center rounded-box border border-sk-hairline bg-sk-surface py-1.5 text-[12px] text-sk-muted transition-colors hover:text-sk-text disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {resolving === `${c.id}:local`
                          ? <Loader2 size={12} className="animate-spin" />
                          : t("popup_keep_local")}
                      </button>
                      <button
                        onClick={() => resolveConflict(c.id, "remote")}
                        disabled={resolving !== null}
                        className="flex flex-1 items-center justify-center rounded-box border border-sk-hairline bg-sk-surface py-1.5 text-[12px] text-sk-muted transition-colors hover:text-sk-text disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {resolving === `${c.id}:remote`
                          ? <Loader2 size={12} className="animate-spin" />
                          : t("popup_use_remote")}
                      </button>
                    </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}

          {showNoBackend && (
            <button
              onClick={openOptions}
              className="flex w-full items-center justify-between rounded-box border border-sk-hairline bg-sk-raised px-3 py-2 transition-colors hover:bg-sk-tint"
            >
              <span className="flex items-center gap-2 text-sk-warn">
                <Wifi size={12} />
                <span className="text-[12px]">{t("popup_no_backend")}</span>
              </span>
              <ChevronRight size={12} className="text-sk-warn" />
            </button>
          )}
        </div>
      )}

      {/* ── Sync now ── */}
      <button
        onClick={handleSyncNow}
        disabled={isSyncing || !hasBackend}
        className={`mt-4 flex h-11 w-full select-none items-center justify-center gap-2 rounded-box text-sm font-medium transition-colors ${
          hasBackend
            ? "bg-sk-signal-solid text-sk-on-signal hover:opacity-90 active:scale-[0.99]"
            : "cursor-not-allowed bg-sk-raised text-sk-subtle"
        } disabled:opacity-60`}
      >
        {isSyncing ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} strokeWidth={2} />}
        {isSyncing ? t("status_syncing") : t("popup_sync_now")}
      </button>
      </div>

      {/* Scrollable body — the popup grows to fit this; when it would exceed
          Chrome's ~600px ceiling, this region scrolls and the header stays pinned. */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
      {/* ── Data types (live per-type status) ──
          Icon, name and the state in words, two to a row. The four circles before this
          told the state by colour alone, which a colour-blind reader and a screen reader
          both lose; the colour stays on the icon, so a glance still reads green as done. */}
      <section className="mt-4">
        <h2 className="mb-1.5 pl-0.5 text-[12px] font-medium text-sk-muted">
          {t("popup_active_streams")}
        </h2>
        <ul className="grid grid-cols-2 gap-x-2 gap-y-1">
          {SYNC_ORDER.map((type) => {
            const Icon = DATA_TYPE_META[type].icon;
            const typeLabel = t(`datatype_${type}`);
            // Derived in one tested place: see popup/stream-state.ts. Inline, this
            // collapsed to green/"synced" for every enabled type whenever a sync wasn't
            // running, including before the first one and right after a failure.
            const ss = streamState(
              streamInputFor(type, {
                state,
                enabledTypes: settings?.enabled_types,
                syncingType,
                syncedTypes,
              })
            );
            const iconColor = streamColor(ss);
            const off = ss === "off";

            return (
              <li key={type} className="flex min-w-0 items-center gap-2.5 px-0.5 py-1.5">
                {ss === "syncing" ? (
                  <Loader2 size={18} className={`shrink-0 animate-spin ${iconColor}`} aria-hidden="true" />
                ) : (
                  <Icon size={18} strokeWidth={1.75} className={`shrink-0 ${iconColor}`} aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-[14px] ${off ? "text-sk-subtle" : "text-sk-text"}`}>{typeLabel}</span>
                  {/* The stream_* words are lower case for the tooltip they used to be;
                      standing alone under a name they start with a capital. */}
                  <span className={`block truncate text-[12px] first-letter:uppercase ${ss === "stale" ? "text-sk-danger" : "text-sk-muted"}`}>
                    {t(streamLabelKey(ss))}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      {/* ── Missing extensions ── */}
      {missingExtensions.length > 0 && (
        <div className="flex items-center justify-between px-0.5 pb-0.5 pt-[12px]">
          <span className="text-[14px] font-medium text-sk-warn">
            {plural("popup_missing_extensions", missingExtensions.length)}
          </span>
          <button
            onClick={openAllMissing}
            className="inline-flex items-center gap-1.5 text-[14px] font-medium text-sk-text hover:underline hover:underline-offset-2"
          >
            {t("popup_open_all")}
            <ExternalLink size={14} strokeWidth={2} />
          </button>
        </div>
      )}

      {/* ── Restore sessions (one per peer device) ── */}
      {restorable.length > 0 && (
        <section className="mt-4">
          <h2 className="mb-2 pl-0.5 text-[12px] font-medium text-sk-muted">
            {t("popup_sessions_head")}
          </h2>
          <div className="space-y-1.5">
            {restorable.map(({ entry, tabs }) => {
              const total = tabs.length;
              const missing = tabsToRestore(tabs, openUrls).length;
              const openHere = total - missing;
              return (
              <div key={entry.session.id} className="flex items-center gap-2 px-0.5 py-0.5">
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-[14px]">{entry.session.label ? <bdi>{entry.session.label}</bdi> : t("popup_unknown_device")}</span>
                  <span className="block truncate text-[12px] tabular-nums text-sk-subtle">
                    {plural("popup_tabs", total)}
                    {openHere > 0 && ` · ${plural("popup_tabs_open_here", openHere)}`}
                    {entry.timestamp &&
                      ` · ${new Date(entry.timestamp).toLocaleString([], {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}`}
                  </span>
                </div>
                {confirmRestore === entry.session.id && (
                  <button
                    onClick={() => setConfirmRestore(null)}
                    className="shrink-0 px-1.5 py-1.5 text-[12px] text-sk-muted transition-colors hover:text-sk-text"
                  >
                    {t("opt_cancel")}
                  </button>
                )}
                <button
                  onClick={() => restoreSession(entry.session.id, missing)}
                  disabled={missing === 0}
                  className="flex shrink-0 items-center gap-1.5 rounded-box border border-sk-hairline bg-sk-raised px-2.5 py-1.5 text-[12px] text-sk-muted transition-colors hover:text-sk-text disabled:cursor-default disabled:opacity-60 disabled:hover:text-sk-muted"
                >
                  <RotateCcw size={12} />{" "}
                  {missing === 0
                    ? t("popup_restore_all_open")
                    : confirmRestore === entry.session.id
                      ? plural("popup_restore_confirm", missing)
                      : t("popup_restore")}
                </button>
              </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ── Rating, once ── */}
      {showRateCard && (
        <div className="mt-4 rounded-box border border-sk-hairline bg-sk-raised px-3 py-3">
          <p className="text-[12px] text-sk-muted">{t("popup_rate_body")}</p>
          <div className="mt-2 flex gap-2">
            <button
              onClick={() => void answerRate(true)}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-box border border-sk-hairline bg-sk-surface py-1.5 text-[12px] text-sk-text transition-colors hover:bg-sk-tint"
            >
              <Star size={12} /> {t("popup_rate_yes")}
            </button>
            <button
              onClick={() => void answerRate(false)}
              className="flex flex-1 items-center justify-center rounded-box py-1.5 text-[12px] text-sk-muted transition-colors hover:text-sk-text"
            >
              {t("popup_rate_no")}
            </button>
          </div>
        </div>
      )}

      {/* ── Footer ── */}
      <footer className="mt-3.5 flex items-end justify-between border-t border-sk-hairline pt-3.5">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <span className="text-xs text-sk-muted">{t("popup_backend_label")}</span>
            <span className="text-xs">{backendLabel}</span>
          </div>
          {settings?.device_label && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-sk-muted">{t("popup_device_label")}</span>
              <bdi className="text-xs">{settings.device_label}</bdi>
            </div>
          )}
        </div>
        {/* Settings is the gear at the top; a second "Configure" link here opened the
            same page and only competed with it. */}
        <button
          onClick={openActivityLog}
          className="text-[12px] text-sk-muted hover:text-sk-text hover:underline hover:underline-offset-2"
        >
          {t("popup_activity_log")}
        </button>
      </footer>
      </div>
    </div>
  );
}
