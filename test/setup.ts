// Minimal chrome.* stub so modules that touch chrome.storage (logger/audit,
// storage helpers) and chrome.notifications can be imported and exercised under
// Vitest's Node environment. storage.local is a real in-memory store, cleared
// between tests. This file lives outside src/ so tsc/eslint don't check it.
import { vi, beforeEach } from "vitest";
// The one src import here, and a leaf module with no imports of its own: the merge's record
// of its own title writes is in-memory, and the bookmark fake below hands out the same ids
// to every test, so an unclaimed entry from one test would silence a rename in another.
// Global rather than per-file for that reason — any test that drives the listeners is
// exposed, not just the merge ones.
import { resetSelfWrites } from "../src/lib/utils/self-writes";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

const store = new Map();
// chrome.storage.session: in memory on a real browser too, gone when the browser closes.
const sessionStore = new Map();

// ─── chrome.bookmarks in-memory fake ───────────────────────────────────────
// Flat node map (id → node); the tree is materialized on demand. Models Chrome's
// virtual root "0" with the three stable roots: "1" bar, "2" other, "3" mobile.
let bmSeq = 100;
let alarmStore = new Map();
let bmNodes = new Map();
// Opera and Vivaldi keep what `remove()` is given (Opera 140, Vivaldi 8.3, 2026-11-23): the
// node, a folder with all it holds, goes into the Trash root at index 0, and only a remove of
// something already in the Trash removes it. `__setTrash(id)` plays that with root `id`; null
// is every other browser.
// The fake fires no events, so a test fires the `onMoved` Opera would, as for any move.
let bmTrash = null;

function resetBookmarks(roots) {
  bmSeq = 100;
  bmTrash = null;
  bmNodes = new Map();
  bmNodes.set("0", { id: "0", parentId: undefined, title: "", index: 0 });
  const defaults = [
    { id: "1", title: "Bookmarks bar", folderType: "bookmarks-bar" },
    { id: "2", title: "Other bookmarks", folderType: "other" },
    { id: "3", title: "Mobile bookmarks", folderType: "mobile" },
  ];
  (roots ?? defaults).forEach(({ id, title, folderType, syncing, trash }, i) =>
    bmNodes.set(id, { id, parentId: "0", title, index: i, folderType, syncing, trash })
  );
}
resetBookmarks();

// ─── chrome.history in-memory fake ─────────────────────────────────────────
//
// `__engine` selects which browser's addUrl semantics to model. Chrome's addUrl takes no
// visitTime at all and always stamps the visit NOW; Firefox's honors the one it is given.
// Konode's history sync turns on exactly that difference — it is how a visit that arrived
// from a peer is told apart from one the user made — so both have to be testable. The
// default is firefox, which is what the original tests were written against.
//
// "orion" models Orion 1.1.4 on macOS (measured 2026-12-07): its history counts SECONDS.
// `search` reports lastVisitTime in seconds, and `addUrl` takes visitTime in seconds, so a
// millisecond time sent there is stored as a visit tens of thousands of years ahead. The
// search RANGE is still taken in milliseconds: Konode's export asked for the last 30 days
// in milliseconds and got that morning's visits back. Entries are stored as reported. Two more
// traits, measured the same day: a query with an `endTime` answers nothing at all, and a visit
// filed in the future is left out of every answer.
let histEntries = new Map();
const histApi = {
  __engine: "firefox",
  // The time range is honoured (#96): the import reads only the window a peer's packet
  // reaches back to, and a fake that returned everything whatever the range would hide a
  // window that leaves pages out. A browser matches a page by its visits in the range; the
  // fake keeps only the last visit, so it matches on that.
  search: ({ maxResults, startTime, endTime } = {}) => {
    const orion = histApi.__engine === "orion";
    if (orion && endTime !== undefined) return Promise.resolve([]);
    const msOf = (h) => orion ? h.lastVisitTime * 1000 : h.lastVisitTime;
    return Promise.resolve([...histEntries.values()]
      .filter((h) => (startTime === undefined || msOf(h) >= startTime) &&
        (endTime === undefined || msOf(h) < endTime) &&
        (!orion || msOf(h) <= Date.now() + 60_000))
      .slice(0, maxResults ?? Infinity));
  },
  addUrl: ({ url, visitTime }) => {
    // Chrome validates `details` STRICTLY and throws on an unknown property. It does not
    // quietly ignore visitTime, which the handler assumed for a long time — so on Chromium
    // virtually every page arriving from a peer was refused, and a bare catch hid it. The
    // fake accepted anything, which is why the suite never saw it.
    if (histApi.__engine === "chrome" && visitTime !== undefined) {
      return Promise.reject(new Error(
        "Error in invocation of history.addUrl(history.UrlDetails details, optional function callback): " +
        "Error at parameter 'details': Unexpected property: 'visitTime'."
      ));
    }
    // Browsers CANONICALIZE on write: a bare origin gains its trailing slash, the
    // host lowercases, a default port drops. The fake used to store the string
    // verbatim, which hid a re-add loop — the import de-duped on the raw peer string
    // while the browser had stored the normalized one, so the same URL was added as a
    // fresh visit on every single sync.
    let key = url;
    try { key = new URL(url).href; } catch { /* unparseable — store as given */ }
    const prev = histEntries.get(key);
    // The fake used to KEEP the previous time when no visitTime was passed, which is
    // neither engine — it made a plain user visit invisible in the timeline, so a
    // republish loop couldn't be observed at all.
    const stamp = histApi.__engine === "chrome" ? Date.now()
      : histApi.__engine === "orion" ? (visitTime ?? Math.floor(Date.now() / 1000))
      : (visitTime ?? Date.now());
    histEntries.set(key, {
      id: key, url: key, title: "",
      lastVisitTime: stamp,
      // addUrl records a VISIT. The URL row already exists, so a repeat add doesn't
      // create a second row — it bumps the count. Modelling that is what makes a
      // re-add loop observable at all; a plain Map.set() just overwrote it silently.
      visitCount: (prev?.visitCount ?? 0) + 1,
    });
    return Promise.resolve();
  },
  // Lets one test play BOTH devices in turn: export here, wipe, replay the packet as the
  // other machine. A round trip is the only way to show a visit doesn't ping-pong.
  __reset: () => { histEntries = new Map(); },
};
function resetHistory() { histEntries = new Map(); histApi.__engine = "firefox"; }
resetHistory();

// ─── chrome.tabs / chrome.windows in-memory fake ───────────────────────────
//
// `__popupBlocked` models WebKit/Orion: the click buys ONE programmatic open and every
// one after it is SILENTLY swallowed — it resolves with a real-looking object and opens
// nothing. That silence is the whole difficulty; a thrown error would be easy.
//
// The allowance is spent by tabs.create AND windows.create alike, because it belongs to
// the user gesture, not to the method. An earlier version of this fake exempted
// windows.create ("one user-initiated action, so it is never blocked"), and that single
// wrong assumption is why a real regression stayed invisible: the code under test spent
// the allowance on the first tab and then rescued the rest with a windows.create that the
// fake always honoured and Orion always swallowed. The suite was green while a 10-tab
// session restored as 1 tab in the field.
//
// Tab groups (#11) follow both engines: every tab carries `groupId` (-1 when in none) and a
// `windowId` (the current window is 1, each windows.create gets the next id), and
// `tabs.group` UNPINS what it groups, as Chrome and Firefox do. `tabGroups` is present
// because every permission is held here; a test that wants the namespace gone, or
// `tabs.group` gone, removes it and puts it back.
let openTabs = [];
let windowsCreated = [];
let programmaticOpens = 0;
let groupStore = new Map();
let nextGroupId = 100;
let nextWindowId = 2;
const allowanceSpent = () => tabsApi.__popupBlocked && programmaticOpens > 1;
const tabsApi = {
  __popupBlocked: false,
  query: (q = {}) => Promise.resolve(
    openTabs.filter((t) => q.windowId == null || t.windowId === q.windowId).map((t) => ({ ...t })),
  ),
  create: (props = {}) => {
    const t = {
      id: openTabs.length + 1, url: props.url, pinned: !!props.pinned, active: props.active ?? true,
      groupId: -1, windowId: props.windowId ?? 1,
    };
    programmaticOpens++;
    if (allowanceSpent()) return Promise.resolve(t); // resolves, opens nothing
    openTabs.push(t);
    return Promise.resolve(t);
  },
  group: (opts = {}) => {
    const ids = Array.isArray(opts.tabIds) ? opts.tabIds : opts.tabIds != null ? [opts.tabIds] : [];
    const tabs = ids.map((id) => openTabs.find((t) => t.id === id));
    if (!ids.length || tabs.some((t) => !t)) return Promise.reject(new Error("No tab with that id"));
    // `groupId` adds to a group that already exists, which is how a restore joins the one
    // already on screen instead of making a second one beside it. Both engines take it.
    const existing = opts.groupId != null ? groupStore.get(opts.groupId) : undefined;
    if (opts.groupId != null && !existing) return Promise.reject(new Error(`No group with id: ${opts.groupId}`));
    const windowId = existing?.windowId ?? opts.createProperties?.windowId ?? tabs[0].windowId;
    const id = existing?.id ?? nextGroupId++;
    if (!existing) groupStore.set(id, { id, title: "", color: "grey", collapsed: false, windowId });
    for (const t of tabs) { t.groupId = id; t.pinned = false; t.windowId = windowId; }
    return Promise.resolve(id);
  },
};
const tabGroupsApi = {
  get: (id) => (groupStore.has(id)
    ? Promise.resolve({ ...groupStore.get(id) })
    : Promise.reject(new Error(`No group with id: ${id}`))),
  update: (id, props = {}) => {
    const g = groupStore.get(id);
    if (!g) return Promise.reject(new Error(`No group with id: ${id}`));
    Object.assign(g, props);
    return Promise.resolve({ ...g });
  },
  __groups: () => [...groupStore.values()].map((g) => ({ ...g })),
};
const windowsApi = {
  create: (props = {}) => {
    const urls = Array.isArray(props.url) ? props.url : props.url != null ? [props.url] : [];
    programmaticOpens++;
    windowsCreated.push({ urls, focused: !!props.focused, blocked: allowanceSpent() });
    if (allowanceSpent()) return Promise.resolve({ id: 1, focused: !!props.focused, tabs: [] });
    const windowId = nextWindowId++;
    const tabs = urls.map((u) => {
      const t = { id: openTabs.length + 1, url: u, pinned: false, groupId: -1, windowId };
      openTabs.push(t);
      return { ...t };
    });
    return Promise.resolve({ id: windowId, focused: !!props.focused, tabs });
  },
  __created: () => windowsCreated.slice(),
};
function resetTabs() {
  openTabs = [];
  windowsCreated = [];
  tabsApi.__popupBlocked = false;
  programmaticOpens = 0;
  groupStore = new Map();
  nextGroupId = 100;
  nextWindowId = 2;
}
resetTabs();

function bmChildren(parentId) {
  return [...bmNodes.values()]
    .filter((n) => n.parentId === parentId)
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
}

// The browser keeps a folder's children at contiguous indices, so a removal closes the gap.
// The fake used to leave it open, and an index read from getChildren (a position) then landed
// somewhere else in a later create: the #29 restore run put `L4` before `F2 renamed` here
// while the device, correctly, put it after. `move` has always re-packed.
function bmRepack(parentId) {
  bmChildren(parentId).forEach((s, i) => { s.index = i; });
}

/** Is `id` the Trash or somewhere inside it? */
function bmInTrash(id) {
  for (let n = bmNodes.get(id); n; n = bmNodes.get(n.parentId)) if (n.id === bmTrash) return true;
  return false;
}

/** Opera's remove: into the Trash, first, with the old folder re-packed. */
function bmToTrash(id) {
  const n = bmNodes.get(id);
  if (!n) return Promise.reject(new Error("Can't find bookmark for id."));
  const from = n.parentId;
  for (const s of bmChildren(bmTrash)) s.index = (s.index ?? 0) + 1;
  n.parentId = bmTrash;
  n.index = 0;
  if (from) bmRepack(from);
  return Promise.resolve();
}

function bmBuild(id) {
  const n = bmNodes.get(id);
  const node = { id: n.id, parentId: n.parentId, title: n.title, dateAdded: n.dateAdded, index: n.index };
  // Chromium 134+ types its permanent folders (`folderType`) and flags the account copy
  // of one (`syncing`). The fake used to drop both, which is precisely why the suite
  // could not see Edge's renumbered roots (#66) — root resolution reads these first.
  if (n.folderType !== undefined) node.folderType = n.folderType;
  if (n.syncing !== undefined) node.syncing = n.syncing;
  // Vivaldi flags its Trash root (`trash: true`).
  if (n.trash !== undefined) node.trash = n.trash;
  if (typeof n.url === "string") node.url = n.url;
  else node.children = bmChildren(id).map((c) => bmBuild(c.id));
  return node;
}

function makeBookmarks() {
  return {
    getTree: () => Promise.resolve([bmBuild("0")]),
    getChildren: (parentId) => Promise.resolve(bmChildren(parentId).map((c) => bmBuild(c.id))),
    create: (props) => {
      const siblings = bmChildren(props.parentId);
      // Chrome and Firefox REJECT an index past the child count ("Index out of
      // bounds."). The fake used to clamp it silently, which hid a real bug: the
      // merge passed a peer's absolute index into a smaller local parent, the create
      // threw, the handler's catch swallowed it, and the bookmark was never added —
      // on every sync. Reject like the browser so that can't hide again.
      if (typeof props.index === "number" && (props.index < 0 || props.index > siblings.length)) {
        return Promise.reject(
          new Error(`Index out of bounds. (index ${props.index}, ${siblings.length} children)`)
        );
      }
      const id = String(bmSeq++);
      const idx = typeof props.index === "number" ? props.index : siblings.length;
      for (const s of siblings) if ((s.index ?? 0) >= idx) s.index = (s.index ?? 0) + 1; // shift to insert
      const node = { id, parentId: props.parentId, title: props.title ?? "", dateAdded: Date.now(), index: idx };
      if (typeof props.url === "string") node.url = props.url;
      bmNodes.set(id, node);
      return Promise.resolve(bmBuild(id));
    },
    remove: (id) => {
      if (bmTrash && !bmInTrash(id)) {
        // Opera, like Chromium, refuses a non-empty folder here.
        if (bmChildren(id).length) return Promise.reject(new Error("Can't remove non-empty folder (use recursive to force)."));
        return bmToTrash(id);
      }
      const parentId = bmNodes.get(id)?.parentId;
      bmNodes.delete(id);
      if (parentId) bmRepack(parentId);
      return Promise.resolve();
    },
    removeTree: (id) => {
      if (bmTrash && !bmInTrash(id)) return bmToTrash(id);
      const parentId = bmNodes.get(id)?.parentId;
      const collect = (pid) => {
        for (const c of bmChildren(pid)) { collect(c.id); bmNodes.delete(c.id); }
      };
      collect(id);
      bmNodes.delete(id);
      if (parentId) bmRepack(parentId);
      return Promise.resolve();
    },
    move: (id, dest) => {
      const n = bmNodes.get(id);
      if (n && dest) {
        // Chrome keeps the node in its current parent when parentId is omitted
        // (a same-folder reorder), so default target to the node's current parent.
        const target = dest.parentId ?? n.parentId;
        // Chromium checks the index against the target's children BEFORE the node leaves
        // its old place, and rejects one past that count ("Index out of bounds.", as an Edge
        // user's log showed for a merge move, #96). The fake clamped it, so the merge's moves
        // could never fail here the way they do in the browser, as `create` once could not.
        if (typeof dest.index === "number" && (dest.index < 0 || dest.index > bmChildren(target).length)) {
          return Promise.reject(
            new Error(`Index out of bounds. (index ${dest.index}, ${bmChildren(target).length} children)`)
          );
        }
        // Model the real remove-then-insert: pull the node out, re-pack the rest to
        // contiguous indices, then splice in at the requested FINAL index. (dest.index
        // is the final-array position — Firefox's convention; the handler's moveToIndex
        // corrects Chromium's pre-removal-array quirk against the real browser.)
        const siblings = bmChildren(target).filter((s) => s.id !== id);
        const idx = typeof dest.index === "number" ? Math.max(0, Math.min(dest.index, siblings.length)) : siblings.length;
        siblings.splice(idx, 0, n);
        siblings.forEach((s, i) => { s.index = i; });
        n.parentId = target;
      }
      return Promise.resolve(n ? bmBuild(id) : undefined);
    },
    update: (id, changes) => {
      const n = bmNodes.get(id);
      if (n) {
        if (typeof changes.title === "string") n.title = changes.title;
        if (typeof changes.url === "string") n.url = changes.url;
      }
      return Promise.resolve(n ? bmBuild(id) : undefined);
    },
    getSubTree: (id) => Promise.resolve(bmNodes.has(id) ? [bmBuild(id)] : []),
    get: (idOrList) => {
      const ids = Array.isArray(idOrList) ? idOrList : [idOrList];
      return Promise.resolve(ids.filter((i) => bmNodes.has(i)).map((i) => bmBuild(i)));
    },
    onCreated: { addListener: () => {} },
    onChanged: { addListener: () => {} },
    onMoved: { addListener: () => {} },
    onRemoved: { addListener: () => {} },
    // Re-seed the profile with another browser's roots (same idea as history's
    // `__engine`): Edge after its id renumbering, a managed root, an account + local
    // pair. Clears every bookmark, so call it before seeding. Reset per test as usual.
    __setRoots: (roots) => resetBookmarks(roots),
    // Opera's Trash (see bmTrash). Call after __setRoots, which resets it.
    __setTrash: (id) => { bmTrash = id ?? null; },
  };
}

function makeChrome() {
  return {
    runtime: {
      id: "test-extension-id",
      lastError: undefined,
      // Desktop by default. lib/utils/capabilities asks this to work out whether the
      // browser can show a permission prompt at all (Firefox for Android can't), so the
      // fake has to answer — a test that wants the mobile answer overrides it.
      getPlatformInfo: () => Promise.resolve({ os: "win", arch: "x86-64" }),
    },
    // A browser where every permission is already held. That is what the manifest's
    // required permissions look like at runtime, and the optional ones are granted by
    // the same code path in every test that exercises a type needing one.
    permissions: {
      contains: () => Promise.resolve(true),
      request: () => Promise.resolve(true),
      getAll: () => Promise.resolve({ permissions: [], origins: [] }),
      remove: () => Promise.resolve(true),
    },
    // Present but empty. It exists at all because the capability checks read the API
    // surface to decide what this browser can sync, and a fake missing `management`
    // models a browser that cannot sync extensions — which is not what these tests mean.
    management: { getAll: () => Promise.resolve([]) },
    storage: {
      local: {
        get: (keys) => {
          const out = {};
          if (typeof keys === "string") {
            if (store.has(keys)) out[keys] = store.get(keys);
          } else if (Array.isArray(keys)) {
            for (const k of keys) if (store.has(k)) out[k] = store.get(k);
          } else {
            for (const [k, v] of store) out[k] = v;
          }
          return Promise.resolve(out);
        },
        set: (obj) => {
          for (const [k, v] of Object.entries(obj)) store.set(k, v);
          return Promise.resolve();
        },
        remove: (key) => {
          store.delete(key);
          return Promise.resolve();
        },
        // Real chrome.storage.local has this, and a test that plays two devices in turn
        // needs it to become the second machine mid-test.
        clear: () => {
          store.clear();
          return Promise.resolve();
        },
      },
      session: {
        get: (keys) => {
          const out = {};
          for (const k of typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : [...sessionStore.keys()]) {
            if (sessionStore.has(k)) out[k] = sessionStore.get(k);
          }
          return Promise.resolve(out);
        },
        set: (obj) => {
          for (const [k, v] of Object.entries(obj)) sessionStore.set(k, v);
          return Promise.resolve();
        },
        remove: (key) => {
          sessionStore.delete(key);
          return Promise.resolve();
        },
      },
    },
    bookmarks: makeBookmarks(),
    tabs: tabsApi,
    tabGroups: tabGroupsApi,
    windows: windowsApi,
    history: histApi,
    notifications: { create: vi.fn() },
    // A real in-memory alarms registry, not a mock: the scheduling rule under test is
    // "don't recreate an alarm that already exists", which a create() stub can't show.
    alarms: {
      create: (name, info = {}) => {
        alarmStore.set(name, { name, ...info });
        return Promise.resolve();
      },
      get: (name) => Promise.resolve(alarmStore.get(name)),
      getAll: () => Promise.resolve([...alarmStore.values()]),
      clear: (name) => Promise.resolve(alarmStore.delete(name)),
      clearAll: () => { alarmStore.clear(); return Promise.resolve(true); },
    },
    action: { setBadgeText: vi.fn(), setBadgeBackgroundColor: vi.fn() },
    // Serves the REAL English messages, not a stub that echoes the key back. A fake that
    // always answers means a missing key still looks fine under test, which is the whole
    // failure mode i18n.test.ts exists to catch — so this behaves like the browser:
    // unknown key → empty string, and substitutions actually get substituted.
    i18n: {
      getMessage: (key, subs) => {
        const entry = enMessages[key];
        if (!entry) return "";
        const list = subs === undefined ? [] : Array.isArray(subs) ? subs : [subs];
        let out = entry.message;
        for (const [name, ph] of Object.entries(entry.placeholders ?? {})) {
          const idx = Number(String(ph.content).replace("$", "")) - 1;
          out = out.replace(new RegExp("\\$" + name + "\\$", "gi"), list[idx] ?? "");
        }
        return out.replace(/\$(\d)/g, (_m, d) => list[Number(d) - 1] ?? "");
      },
      getUILanguage: () => "en",
    },
  };
}

// Read once at setup: the same file the extension ships.
const enMessages = JSON.parse(
  readFileSync(resolve(__dirname, "../public/_locales/en/messages.json"), "utf8")
);

/* eslint-disable @typescript-eslint/no-explicit-any */
(globalThis as any).chrome = makeChrome();

// storage.ts computes DEFAULT_SETTINGS at module load via detectDeviceName(),
// which reads navigator.userAgent — not defined in Vitest's Node env (Node < 21).
if (typeof navigator === "undefined") {
  (globalThis as any).navigator = { userAgent: "Konode Test (Windows NT 10.0)" };
}

beforeEach(() => {
  store.clear();
  sessionStore.clear();
  resetBookmarks();
  resetHistory();
  resetTabs();
  resetSelfWrites();
  alarmStore = new Map();
});

// ─── Device switching, for the three-device tests ──────────────────────────
//
// A group bug needs a group. #31 took three devices, a blocked deletion and several
// cycles before anyone could see it, and a suite that can only ever BE one browser
// cannot produce that shape at all, which is why the rules were provable in isolation
// while the loop they describe went on running in the field for weeks.
//
// What makes a device a device here is its bookmark tree, its `chrome.storage.local`
// and its history, so a device IS a snapshot of those three and switching is a swap.
// The raw maps are cloned rather than replayed through the chrome API on purpose: a
// replay hands every bookmark a new local id, and the id-keyed caches (the bookmark
// cache behind folder renames, the move logs) would then be describing a tree that no
// longer exists. Ids have to survive the switch for the same reason they survive a
// browser restart.
(globalThis as any).__konodeDevices = {
  snapshot: () => ({
    store: new Map([...store].map(([k, v]) => [k, structuredClone(v)])),
    bookmarks: new Map([...bmNodes].map(([k, v]) => [k, { ...v }])),
    seq: bmSeq,
    trash: bmTrash,
    history: new Map([...histEntries].map(([k, v]) => [k, { ...v }])),
  }),
  restore: (snap) => {
    store.clear();
    for (const [k, v] of snap.store) store.set(k, structuredClone(v));
    bmNodes = new Map([...snap.bookmarks].map(([k, v]) => [k, { ...v }]));
    bmSeq = snap.seq;
    bmTrash = snap.trash ?? null;
    histEntries = new Map([...snap.history].map(([k, v]) => [k, { ...v }]));
  },
  // A brand-new browser. `seq` starts each device's local ids in its own range, so no
  // assertion can pass by accident on two devices agreeing about an id. Real ones never
  // do, and a cross-device id match in this suite would be a fake's artefact.
  fresh: (seq) => {
    store.clear();
    resetBookmarks();
    resetHistory();
    bmSeq = seq;
  },
};
