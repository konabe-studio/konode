import { useState, useEffect, useRef, Fragment } from "react";
import { sendMessage, request } from "@/lib/utils/messaging";
import { browser } from "@/lib/utils/ext";
import { t, tParts } from "@/lib/utils/i18n";
import { interactiveSignIn, isDriveAuthAvailable, getStoredGDriveUser } from "@/lib/backends/gdrive-oauth";
import { DEFAULT_DRIVE_FOLDER, driveFolderName, listDriveFolders } from "@/lib/backends/gdrive-backend";
import {
  interactiveDropboxSignIn, isDropboxAuthAvailable, getStoredDropboxUser, DROPBOX_ORIGINS,
} from "@/lib/backends/dropbox-oauth";
import { loadDraft, saveDraft, clearDraft, type DraftStep } from "@/lib/onboarding-draft";
import { isRefusedHttpUrl, isSecureBackendUrl } from "@/lib/utils/url";
import { forgeBaseUrl } from "@/lib/backends/gitea-backend";
import { inferS3Region, s3Target, s3SettingsProblem } from "@/lib/backends/s3-backend";

// Some engines (notably iOS WebKit, e.g. Orion) don't support interactive Google
// sign-in; gate the Drive option so users aren't sent into a dead end.
const DRIVE_AVAILABLE = isDriveAuthAvailable();
// Dropbox signs in through the same auth window, so the same engines lack it.
const DROPBOX_AVAILABLE = isDropboxAuthAvailable();
/** A sign-in card this browser cannot complete: dimmed, and said so on the card. */
const signInOff = (p: { signIn?: boolean; backend: BackendType }): boolean =>
  !!p.signIn && !(p.backend === "dropbox" ? DROPBOX_AVAILABLE : DRIVE_AVAILABLE);
import type { BackendType, BookmarkExclusion, DataType, SyncSettings } from "@/lib/types";
import { BookmarkExclusionTree } from "@/lib/ui/bookmark-exclusion-tree";
import {
  allDataTypeAvailability, ensurePermission, ensurePermissionWatched, hostPermissionPattern, unsupportedReason,
  permissionsToEnable, tabGroupsAskable, type Availability,
} from "@/lib/utils/capabilities";
import {
  Bookmark,
  Clock, Puzzle, Globe, CheckCircle2, ArrowRight,
  Loader2, XCircle, Eye, EyeOff, Lock, Key, RefreshCw, Check,
} from "lucide-react";

import { generateRecoveryKey, MIN_PASSPHRASE_LENGTH } from "@/lib/crypto/encryption";
import {
  providerCards, providerById, providerLabel, nextcloudUrl, pcloudRegionOf, webdavUrlForCard,
  type ProviderId,
} from "@/lib/storage-providers";
import { ProviderLogo } from "@/lib/provider-logos";

// ─── Steps ────────────────────────────────────────────────────────────────

type Step = "welcome" | "backend" | "data" | "encrypt" | "syncing" | "done";

const STEPS: Step[] = ["welcome", "backend", "data", "encrypt", "done"];

// Icon for the live sync-progress list (#3) — matches the data-types step. The label is
// the shared `datatype_*` message, looked up at render.
const TYPE_META: Record<"bookmarks" | "extensions" | "history" | "sessions", { Icon: typeof Bookmark }> = {
  bookmarks:  { Icon: Bookmark },
  extensions: { Icon: Puzzle   },
  history:    { Icon: Clock    },
  sessions:   { Icon: Globe    },
};

// ─── App ──────────────────────────────────────────────────────────────────

export default function OnboardingApp() {
  const [step, setStep] = useState<Step>("welcome");
  // Pre-filled from the auto-detected name, so this is a field to correct rather than a
  // question to answer. Left alone it costs the user nothing.
  const [deviceLabel, setDeviceLabel] = useState("");
  // Selected storage-provider card. `backend` + the effective WebDAV URL are derived
  // from it below (several cards map to the WebDAV backend).
  const [provider, setProvider] = useState<ProviderId | null>(null);
  const [saving, setSaving] = useState(false);
  // Finish is waiting on the browser's permission prompt, and whether that wait has run
  // long enough to suggest there is no prompt at all (see ensurePermissionWatched).
  const [awaitingPerm, setAwaitingPerm] = useState(false);
  const [permSlow, setPermSlow] = useState(false);
  // Each Finish press takes a number. A prompt that never answered may still answer after
  // the user has pressed again, and only the latest press may carry on from there.
  const finishSeq = useRef(0);

  // Google Drive
  const [gdriveUser, setGdriveUser] = useState<{ email: string; displayName: string } | null>(null);
  const [gdriveConnecting, setGdriveConnecting] = useState(false);
  const [gdriveError, setGdriveError] = useState<string | null>(null);
  // The Drive folder's name (#139): "" is the default, "Konode". Asked here, before the
  // first sync, because that sync is what puts this device's data in it.
  const [gdriveFolder, setGdriveFolder] = useState("");
  // The folders already in this Drive that Konode made, to join with a click. Null until read.
  const [driveFolders, setDriveFolders] = useState<string[] | null>(null);

  // Dropbox, the same three as Drive
  const [dropboxUser, setDropboxUser] = useState<{ email: string; displayName: string; account_id: string } | null>(null);
  const [dropboxConnecting, setDropboxConnecting] = useState(false);
  const [dropboxError, setDropboxError] = useState<string | null>(null);

  // GitHub
  const [githubToken, setGithubToken] = useState("");
  const [githubRepo, setGithubRepo] = useState("");
  const [githubBranch, setGithubBranch] = useState("main");
  const [githubUser, setGithubUser] = useState<{ login: string } | null>(null);
  const [githubChecking, setGithubChecking] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [githubError, setGithubError] = useState<string | null>(null);
  // Gitea / Forgejo. Its own fields, not GitHub's: a token typed for one forge must never
  // be sent to the other. Not checked as it is typed, unlike GitHub's: the instance can be
  // reached only once its host permission is granted, which Finish asks for.
  const [giteaUrl, setGiteaUrl] = useState("");
  const [giteaToken, setGiteaToken] = useState("");
  const [giteaRepo, setGiteaRepo] = useState("");
  const [giteaBranch, setGiteaBranch] = useState("main");
  // S3 and S3-compatible storage (#52). The fields setup needs and no more: the folder in
  // the bucket and path-style addressing keep their defaults here (`konode`, on for a custom
  // endpoint) and are in Settings for anyone who needs them changed. Not checked as typed,
  // like Gitea: the server can be reached only once Finish has asked for its host.
  const [s3Endpoint, setS3Endpoint] = useState("");
  const [s3Region, setS3Region] = useState("");
  const [s3Bucket, setS3Bucket] = useState("");
  const [s3AccessKeyId, setS3AccessKeyId] = useState("");
  const [s3SecretAccessKey, setS3SecretAccessKey] = useState("");
  // Latest-wins guard + debounce timer for the token check. See scheduleVerify.
  const verifySeq = useRef(0);
  const verifyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // WebDAV
  const [webdavUrl, setWebdavUrl] = useState("");
  const [webdavUser, setWebdavUser] = useState("");
  const [webdavPass, setWebdavPass] = useState("");
  const [ncHost, setNcHost] = useState(""); // Nextcloud/ownCloud server host
  const [showPass, setShowPass] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);

  // Data types
  const [dataTypes, setDataTypes] = useState({
    bookmarks: true,
    extensions: false, // opt-in: the extension list is fingerprint-grade data
    history: false,
    sessions: false,
  });
  // Bookmarks this device keeps out of sync (#54), offered here because the first sync is
  // the one that would otherwise push an extension's whole folder to every device.
  const [exclusions, setExclusions] = useState<BookmarkExclusion[]>([]);
  const [excludeOpen, setExcludeOpen] = useState(false);

  /**
   * What this browser can actually sync — see lib/utils/capabilities.
   *
   * Empty until the check resolves, and `unsupported` is the only state the wizard acts
   * on, so the brief unknown window can only ever leave a row enabled a moment longer
   * than it should. Nothing is switched OFF on a guess.
   */
  const [availability, setAvailability] = useState<Partial<Record<DataType, Availability>>>({});
  const unavailable = (key: DataType): boolean => availability[key]?.state === "unsupported";

  // Whether Open tabs may ask for `tabGroups` in the same request (#11). Read now, because
  // the Finish click has to reach permissions.request() before it awaits anything.
  const [askTabGroups, setAskTabGroups] = useState(false);

  useEffect(() => {
    void (async () => {
      setAvailability(await allDataTypeAvailability());
    })();
    void tabGroupsAskable().then(setAskTabGroups);
  }, []);

  // Whether the draft has been read back yet (#38). Nothing is written until it has, or the
  // wizard's blank first render would overwrite the very answers it is about to restore.
  const [restored, setRestored] = useState(false);
  // Set once the settings are saved. From then on the draft is only ever removed: a save
  // still waiting out its debounce would otherwise land after the removal and put the
  // credentials back for a setup that has already finished.
  const draftClosed = useRef(false);

  // Bookmarks ships on by default, so on a browser with no bookmarks API the wizard would
  // otherwise finish with a data type that cannot produce a single byte, and the progress
  // step would sit there waiting for a count that never moves. Run again once the draft is
  // back, because a restored choice must not switch a type on that this browser lacks.
  useEffect(() => {
    setDataTypes((p) => {
      const off = (Object.keys(p) as DataType[]).filter((k) => p[k] && availability[k]?.state === "unsupported");
      return off.length ? { ...p, ...Object.fromEntries(off.map((k) => [k, false])) } : p;
    });
  }, [availability, restored]);

  const toggleData = (key: keyof typeof dataTypes) => {
    if (unavailable(key)) return;
    setDataTypes((p) => ({ ...p, [key]: !p[key] }));
  };

  // Derived from the selected provider card.
  const backend: BackendType | null = provider ? providerById(provider).backend : null;
  const effectiveWebdavUrl = provider === "nextcloud" ? nextcloudUrl(ncHost, webdavUser) : webdavUrl;
  const webdavUrlRefused = isRefusedHttpUrl(effectiveWebdavUrl);
  const giteaBase = forgeBaseUrl(giteaUrl);
  const giteaUrlRefused = isRefusedHttpUrl(giteaUrl);
  // What the S3 fields add up to, as Settings would save them.
  const s3Settings = {
    endpoint: s3Endpoint.trim(), region: s3Region.trim(), bucket: s3Bucket.trim(),
    accessKeyId: s3AccessKeyId.trim(), secretAccessKey: s3SecretAccessKey,
  };
  const s3EndpointRefused = isRefusedHttpUrl(s3Endpoint);

  // Per-card WebDAV credentials, remembered while the wizard is open. The fields are
  // shared by every WebDAV card, so switching swaps them rather than wiping them —
  // clicking another card and back must not throw away what was already typed.
  const credStash = useRef<Partial<Record<ProviderId, { user: string; pass: string; host: string; url: string }>>>({});

  // Pick a provider card → for WebDAV presets, fill/clear the server URL.
  const pickProvider = (id: ProviderId) => {
    if (provider === id) return;
    const prev = provider;
    setProvider(id);

    if (prev && providerById(prev).backend === "webdav") {
      credStash.current[prev] = { user: webdavUser, pass: webdavPass, host: ncHost, url: webdavUrl };
    }

    const p = providerById(id);
    if (p.backend === "webdav") {
      // This card's own values, not the previous card's — a different account.
      const kept = credStash.current[id] ?? { user: "", pass: "", host: "", url: "" };
      setWebdavUser(kept.user); setWebdavPass(kept.pass); setNcHost(kept.host);
      setWebdavUrl(webdavUrlForCard(id, kept.url));
    }
  };

  const hintStyle = { fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.4 };

  // Sentences whose middle is a separate element: the URL is monospace, the emphasised
  // word is bold, and the storage provider's name must not be translated. `tParts` splits
  // the translated string at its placeholder, so word order stays the translator's call.
  const syncingTo = (url: string) => {
    const [before, after] = tParts("provider_syncing_to");
    return <>{before}<code>{url}</code>{after}</>;
  };
  const dropboxFolderHint = () => {
    const [before, after] = tParts("opt_dropbox_folder_hint");
    return <>{before}<code>Apps/Konode</code>{after}</>;
  };
  // The pCloud hint names the region that is actually selected ("Pick the EU region if
  // that is where your account lives"), so it needs the label of the chosen one rather
  // than a generic sentence. A card is always picked with a region already set —
  // `webdavUrlForCard` seeds the first one — so the fallback is only a belt.
  const pcloudRegionLabel = (p: { regions?: { id: string; label: string }[] }, url: string) =>
    p.regions?.find((r) => pcloudRegionOf(url) === r.id)?.label ?? p.regions?.[0]?.label ?? "";

  const plaintextNote = tParts("onb_plaintext_note");
  const doneNote = tParts("onb_done_subtitle");

  // Shared WebDAV username + password inputs (stacked). Used by every WebDAV card.
  const webdavCreds = () => (
    <>
      <input style={S.input} placeholder={t("onb_webdav_user_placeholder")} autoComplete="off"
        value={webdavUser} onChange={(e) => setWebdavUser(e.target.value)} />
      <div style={{ position: "relative" }}>
        <input style={{ ...S.input, width: "100%", paddingRight: 32 }}
          type={showPass ? "text" : "password"} placeholder={t("onb_webdav_pass_placeholder")}
          value={webdavPass} onChange={(e) => setWebdavPass(e.target.value)} />
        <button style={S.eyeBtn} onClick={() => setShowPass((v) => !v)}>
          {showPass ? <EyeOff size={12} /> : <Eye size={12} />}
        </button>
      </div>
    </>
  );

  // Encryption choice (made consciously on the "encrypt" step)
  const [encEnabled, setEncEnabled] = useState(false);
  const [encPass, setEncPass] = useState("");
  // #2 double-entry: a mistyped passphrase makes E2EE data unrecoverable, so a
  // manually-typed passphrase must be confirmed. A generated key (exact) skips it.
  const [encConfirm, setEncConfirm] = useState("");
  const [encGenerated, setEncGenerated] = useState("");
  const [showEncPass, setShowEncPass] = useState(false);
  // Set once the user hits Finish with E2EE on but the passphrase not (correctly)
  // filled — drives the red border + inline error (clears itself as they fix it).
  const [encTouched, setEncTouched] = useState(false);
  // Note: no copy-passphrase button here (unlike Settings). Onboarding is where the
  // passphrase is first CONFIRMED by re-typing; a copy button would let the user
  // paste it into the confirm field and defeat the double-entry check. Settings —
  // where the passphrase is already set — keeps copy for saving/rotating it.

  // #3: post-finish live sync progress. STATE_UPDATE only fires at sync start/end,
  // so we poll GET_STATE and light up each enabled type as its sync_counts entry
  // climbs past the baseline captured when the user hit Finish.
  const [syncCounts, setSyncCounts] = useState<Record<string, number>>({});
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncTimedOut, setSyncTimedOut] = useState(false);
  const baselineRef = useRef<Record<string, number>>({});
  const enabledTypes = (["bookmarks", "extensions", "history", "sessions"] as const).filter((k) => dataTypes[k]);

  // E2EE validation (a generated key is exact, so it skips the double-entry confirm).
  const confirmNeeded = encEnabled && encPass.length > 0 && encPass !== encGenerated;
  const passMissing = encEnabled && !encPass;
  const confirmMismatch = confirmNeeded && encConfirm !== encPass;
  // Strength floor for a manually-typed passphrase (a generated key is long by
  // construction): synced blobs sit on third-party storage and can be brute-forced
  // offline, so a short passphrase would hollow out the E2EE promise.
  const passTooShort = confirmNeeded && encPass.length < MIN_PASSPHRASE_LENGTH;

  // Pick up where the wizard was (#38): the draft if there is one, the Drive session if a
  // sign-in already completed, and otherwise the name the extension detected for this
  // device, so the field starts filled.
  useEffect(() => {
    void (async () => {
      try {
        const [res, draft, driveUser, dbxUser] = await Promise.all([
          request({ type: "GET_SETTINGS" }),
          loadDraft().catch(() => null),
          getStoredGDriveUser().catch(() => null),
          getStoredDropboxUser().catch(() => null),
        ]);
        const detected = res.ok && res.res.type === "SETTINGS" ? res.res.payload.device_label ?? "" : "";
        // interactiveSignIn stores the session as it completes, so a sign-in that finished
        // before the page went away is still here. The wizard used to know about it only
        // from its own state, showed a signed-in user as signed out, and sent them back
        // through Google's consent: on a phone, the same trip that lost the page.
        if (driveUser) setGdriveUser(driveUser);
        if (dbxUser) setDropboxUser(dbxUser);
        if (!draft) {
          setDeviceLabel(detected);
          return;
        }
        setDeviceLabel(draft.deviceLabel || detected);
        // Set directly, not through pickProvider, which would swap these very fields out.
        setProvider(draft.provider);
        setGdriveFolder(draft.gdriveFolder);
        setGithubToken(draft.githubToken);
        setGithubRepo(draft.githubRepo);
        setGithubBranch(draft.githubBranch);
        setGiteaUrl(draft.giteaUrl);
        setGiteaToken(draft.giteaToken);
        setGiteaRepo(draft.giteaRepo);
        setGiteaBranch(draft.giteaBranch);
        setS3Endpoint(draft.s3Endpoint);
        setS3Region(draft.s3Region);
        setS3Bucket(draft.s3Bucket);
        setS3AccessKeyId(draft.s3AccessKeyId);
        setS3SecretAccessKey(draft.s3SecretAccessKey);
        setWebdavUrl(draft.webdavUrl);
        setWebdavUser(draft.webdavUser);
        setWebdavPass(draft.webdavPass);
        setNcHost(draft.ncHost);
        setDataTypes(draft.dataTypes);
        setExclusions(draft.bookmarkExclusions);
        setExcludeOpen(draft.bookmarkExclusions.length > 0);
        setStep(draft.step);
        // The token was checked before the reload, but only the check sets who it belongs
        // to, and Continue waits for that.
        if (draft.provider === "github" && draft.githubToken) scheduleVerify(draft.githubToken);
      } finally {
        setRestored(true);
      }
    })();
    // Mount only: this reads back what the rest of the wizard then owns.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the draft as the answers change, from the moment it has been read back until the
  // settings are saved. Debounced, since the text fields change on every keystroke.
  useEffect(() => {
    if (!restored || !(["welcome", "backend", "data", "encrypt"] as string[]).includes(step)) return;
    const id = setTimeout(() => {
      if (draftClosed.current) return;
      void saveDraft({
        step: step as DraftStep, deviceLabel, provider, gdriveFolder,
        githubToken, githubRepo, githubBranch,
        giteaUrl, giteaToken, giteaRepo, giteaBranch,
        s3Endpoint, s3Region, s3Bucket, s3AccessKeyId, s3SecretAccessKey,
        webdavUrl, webdavUser, webdavPass, ncHost,
        dataTypes, bookmarkExclusions: exclusions,
      }).catch(() => { /* a draft that cannot be written costs a retype, nothing more */ });
    }, 300);
    return () => clearTimeout(id);
  }, [restored, step, deviceLabel, provider, gdriveFolder, githubToken, githubRepo, githubBranch,
    giteaUrl, giteaToken, giteaRepo, giteaBranch,
    s3Endpoint, s3Region, s3Bucket, s3AccessKeyId, s3SecretAccessKey,
    webdavUrl, webdavUser, webdavPass, ncHost, dataTypes, exclusions]);

  useEffect(() => {
    if (step !== "syncing") return;
    let cancelled = false;
    let elapsed = 0;
    const POLL_MS = 600;
    const TIMEOUT_MS = 20000;
    const id = setInterval(async () => {
      const res = await request({ type: "GET_STATE" });
      if (cancelled || !res.ok || res.res.type !== "STATE") return;
      const st = res.res.payload;
      setSyncCounts(st.sync_counts);
      if (st.status === "error" && st.last_error) {
        clearInterval(id);
        setSyncError(st.last_error);
        return;
      }
      const base = baselineRef.current;
      const allDone = enabledTypes.every((t) => (st.sync_counts[t] ?? 0) > (base[t] ?? 0));
      if (allDone) {
        clearInterval(id);
        setTimeout(() => { if (!cancelled) setStep("done"); }, 500);
        return;
      }
      elapsed += POLL_MS;
      if (elapsed >= TIMEOUT_MS) {
        clearInterval(id);
        setSyncTimedOut(true);
      }
    }, POLL_MS);
    return () => { cancelled = true; clearInterval(id); };
  }, [step]);

  const next = () => {
    const idx = STEPS.indexOf(step);
    if (idx < STEPS.length - 1) setStep(STEPS[idx + 1]);
  };

  const canProceedBackend = () => {
    if (!provider) return false;
    if (provider === "gdrive") return !!gdriveUser;
    if (provider === "dropbox") return !!dropboxUser;
    if (provider === "github") return !!githubUser && !!githubRepo;
    if (provider === "gitea") return !!giteaBase && isSecureBackendUrl(giteaBase) && !!giteaToken.trim() && !!giteaRepo.trim();
    if (provider === "s3") return !s3SettingsProblem(s3Settings);
    if (provider === "nextcloud") return !!(ncHost && webdavUser && webdavPass);
    if (webdavUrlRefused) return false;
    return !!(effectiveWebdavUrl && webdavUser && webdavPass);
  };

  const finish = async () => {
    setSetupError(null);

    // E2EE chosen but the passphrase is empty / not confirmed — surface it (red
    // border + inline error) instead of silently doing nothing on click.
    if (passMissing || passTooShort || confirmMismatch) {
      setEncTouched(true);
      return;
    }

    // Request every optional permission this setup needs in ONE call, while we
    // still have the click's user gesture. A SECOND permissions.request() after an
    // await can be rejected for lacking a user gesture, which stranded WebDAV users
    // who also enabled an optional data type (origin request, then perms request).
    // The chosen data types (history/tabs/management) and — for WebDAV — the server
    // origin (an arbitrary host not in host_permissions) go in the same request.
    //
    // Types this browser doesn't implement are left out: asking for `history` on a
    // browser with no history API can only fail, and one unobtainable permission drags
    // the whole combined request down with it — which is how a Fennec user ended up
    // being told their WEBDAV permission was refused.
    const optPerms: string[] = [];
    for (const type of ["history", "sessions", "extensions"] as const) {
      if (dataTypes[type] && availability[type]?.state !== "unsupported") {
        optPerms.push(...permissionsToEnable(type, askTabGroups));
      }
    }

    const origins: string[] = [];
    if (backend === "webdav") {
      // Refused before the prompt, as in Settings (#83): the manifest grants http only on
      // localhost, so asking could only fail, and the failure read as a server account
      // problem. Synchronous, so the gesture survives for the real request below. The
      // storage step already holds Continue on such an address; this is for a draft
      // restored past it.
      if (webdavUrlRefused) {
        setSetupError(t("webdav_err_http"));
        return;
      }
      try {
        origins.push(hostPermissionPattern(effectiveWebdavUrl));
      } catch {
        setSetupError(t("onb_err_bad_webdav_url"));
        return;
      }
    }
    if (backend === "gitea") {
      // The same rules as WebDAV just above, for the same reasons: synchronous, so the
      // gesture survives, and a restored draft may carry an address Continue would refuse.
      if (!giteaBase) {
        setSetupError(t("gitea_err_bad_url"));
        return;
      }
      if (!isSecureBackendUrl(giteaBase)) {
        setSetupError(t("gitea_err_http"));
        return;
      }
      origins.push(hostPermissionPattern(giteaBase));
    }
    if (backend === "s3") {
      // As Gitea: synchronous, and a restored draft may carry settings Continue would refuse.
      if (s3EndpointRefused) {
        setSetupError(t("s3_err_http"));
        return;
      }
      const target = s3Target(s3Settings);
      if (!target || s3SettingsProblem(s3Settings)) {
        setSetupError(t("s3_err_bad_settings"));
        return;
      }
      origins.push(hostPermissionPattern(target.origin));
    }
    // Granted at sign-in already, so normally no prompt: asked again in case it was taken
    // back in the browser's settings since.
    if (backend === "dropbox") origins.push(...DROPBOX_ORIGINS);

    const seq = ++finishSeq.current;
    if (optPerms.length || origins.length) {
      setPermSlow(false);
      setAwaitingPerm(true);
      setSaving(true);
      const outcome = await ensurePermissionWatched(
        {
          ...(optPerms.length ? { permissions: optPerms } : {}),
          ...(origins.length ? { origins } : {}),
        },
        // Give the button back with the hint, so a press after granting the permissions
        // in the browser's settings can go through.
        () => { if (seq === finishSeq.current) { setPermSlow(true); setSaving(false); } },
      );
      if (seq !== finishSeq.current) return;
      setAwaitingPerm(false);
      setPermSlow(false);
      setSaving(false);
      if (outcome !== "granted") {
        // Two different situations, and telling them apart is the whole point. On a
        // browser that can't show the prompt at all (Firefox for Android), "please
        // allow it" is advice for a dialog that will never appear — the permission has
        // to be granted from the browser's own add-on settings instead.
        setSetupError(
          outcome === "cannot-prompt"
            ? t("onb_err_perms_no_prompt")
            : !origins.length
              ? t("onb_err_perms_types")
              : backend === "gitea" ? t("gitea_err_perms")
              : backend === "s3" ? t("s3_err_perms")
              : backend === "dropbox" ? t("dropbox_err_perms") : t("onb_err_perms_webdav")
        );
        return;
      }
    }

    setSaving(true);
    try {
      // Never return silently here: the button reset itself, nothing was saved, and the
      // user was given no reason at all.
      const res = await request({ type: "GET_SETTINGS" });
      if (!res.ok || res.res.type !== "SETTINGS") {
        setSetupError(res.ok ? t("onb_err_read_settings") : res.error);
        return;
      }
      const current: SyncSettings = res.res.payload;

      const backends = [];
      if (backend === "gdrive") {
        // The session (incl. refresh token) was already persisted by connectGDrive. The
        // folder is left out when it is the default, as every older build wrote it.
        const folder = driveFolderName({ folder: gdriveFolder });
        backends.push({
          type: "gdrive" as const, label: "Google Drive", enabled: true,
          gdrive: folder === DEFAULT_DRIVE_FOLDER ? {} : { folder },
        });
      } else if (backend === "dropbox") {
        // The session was persisted by connectDropbox; the account goes into the config,
        // which the destination tag is built from.
        backends.push({ type: "dropbox" as const, label: "Dropbox", enabled: true, dropbox: { account: dropboxUser?.account_id } });
      } else if (backend === "github") {
        backends.push({
          type: "github" as const, label: "GitHub", enabled: true,
          github: { token: githubToken, repo: githubRepo, branch: githubBranch.trim() || "main" },
        });
      } else if (backend === "gitea") {
        backends.push({
          type: "gitea" as const, label: "Gitea / Forgejo", enabled: true,
          gitea: { url: giteaBase, token: giteaToken.trim(), repo: giteaRepo.trim(), branch: giteaBranch.trim() || "main" },
        });
      } else if (backend === "s3") {
        // Region left out when empty, so it keeps following the endpoint; the folder and
        // path-style addressing keep their defaults.
        backends.push({
          type: "s3" as const, label: "S3", enabled: true,
          s3: { ...s3Settings, region: s3Settings.region || undefined },
        });
      } else if (backend === "webdav") {
        backends.push({
          type: "webdav" as const, label: "WebDAV", enabled: true,
          webdav: { url: effectiveWebdavUrl, username: webdavUser, password: webdavPass },
        });
      }

      const enabled_types = (Object.keys(dataTypes) as Array<keyof typeof dataTypes>)
        .filter((k) => dataTypes[k]) as SyncSettings["enabled_types"];

      const saved = await request({
        type: "SAVE_SETTINGS",
        payload: {
          ...current, active_backend: backend, backends, enabled_types,
          excluded_bookmarks: exclusions,
          // Blank falls back to what was detected: an unnamed device is worse than a
          // generically named one, and the field is optional by design.
          device_label: deviceLabel.trim() || current.device_label,
          encryption_enabled: encEnabled,
          encryption_passphrase: encEnabled ? encPass : undefined,
          onboarding_completed: true,
        },
      });
      if (!saved.ok) {
        setSetupError(t("onb_err_save", saved.error));
        return;
      }
      // Everything in the draft is in the settings now, the credentials included, so the
      // copy goes: a token left behind there is one the user no longer knows about.
      draftClosed.current = true;
      await clearDraft().catch(() => {});

      // Capture pre-sync counts, show the live progress step, then start the first
      // sync WITHOUT awaiting — the "syncing" step polls GET_STATE and moves to
      // "done" when every enabled type's count has climbed (or surfaces an error).
      // Only a baseline for the progress step — an unreadable one is not worth blocking
      // the setup over, it just means the first counts start from zero.
      const stRes = await request({ type: "GET_STATE" });
      baselineRef.current = stRes.ok && stRes.res.type === "STATE" ? { ...stRes.res.payload.sync_counts } : {};
      setSyncCounts(baselineRef.current);
      setSyncError(null);
      setSyncTimedOut(false);
      setStep("syncing");
      void sendMessage({ type: "SYNC_NOW" }).catch(() => {});
    } finally {
      setSaving(false);
    }
  };

  // ─── Google OAuth ──────────────────────────────────────────────────────

  const connectGDrive = () => {
    setGdriveConnecting(true); setGdriveError(null);
    void (async () => {
      try {
        // PKCE auth-code consent → stores a refresh token (see lib/backends/gdrive-oauth).
        const s = await interactiveSignIn();
        setGdriveUser({ email: s.email, displayName: s.displayName });
      } catch (err) {
        setGdriveError(err instanceof Error ? err.message : t("onb_signin_failed"));
      } finally {
        setGdriveConnecting(false);
      }
    })();
  };

  // The folders this Drive already holds, once signed in (also after a reload that found the
  // session). A failed read only means nothing to pick from: the field still works.
  useEffect(() => {
    if (!gdriveUser) { setDriveFolders(null); return; }
    let cancelled = false;
    listDriveFolders()
      .then((names) => { if (!cancelled) setDriveFolders(names); })
      .catch(() => { if (!cancelled) setDriveFolders([]); });
    return () => { cancelled = true; };
  }, [gdriveUser]);

  // ─── Dropbox OAuth ─────────────────────────────────────────────────────

  /** The API hosts first, while the click's gesture is live, then the sign-in window. */
  const connectDropbox = () => {
    setDropboxConnecting(true); setDropboxError(null);
    void (async () => {
      try {
        const outcome = await ensurePermission({ origins: DROPBOX_ORIGINS });
        if (outcome !== "granted") {
          setDropboxError(outcome === "cannot-prompt" ? t("dropbox_err_perms_no_prompt") : t("dropbox_err_perms"));
          return;
        }
        const s = await interactiveDropboxSignIn();
        setDropboxUser({ email: s.email, displayName: s.displayName, account_id: s.account_id });
      } catch (err) {
        setDropboxError(err instanceof Error ? err.message : t("onb_signin_failed"));
      } finally {
        setDropboxConnecting(false);
      }
    })();
  };

  // ─── GitHub token verify ───────────────────────────────────────────────

  /**
   * Check the token, debounced and latest-wins.
   *
   * This used to run on EVERY keystroke: no debounce, so typing a 40-character token
   * fired up to 40 requests at GitHub (each carrying a partial token), and no ordering
   * guard, so a slow response for a partial token could land after the good one and blank
   * the result — leaving "Continue" disabled with a perfectly valid token pasted in. A
   * failure also set no error state at all, so the step became a dead end with nothing on
   * screen to explain it (unlike the Drive path, which does surface its error).
   */
  const scheduleVerify = (token: string): void => {
    if (verifyTimer.current) clearTimeout(verifyTimer.current);
    setGithubError(null);
    if (token.trim().length < 10) {
      setGithubUser(null);
      setGithubChecking(false);
      return;
    }
    setGithubChecking(true);
    verifyTimer.current = setTimeout(() => { void verifyToken(token.trim()); }, 500);
  };

  const verifyToken = async (token: string) => {
    const seq = ++verifySeq.current;
    const stale = (): boolean => seq !== verifySeq.current;
    try {
      const res = await fetch("https://api.github.com/user", {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
      });
      if (stale()) return; // a newer keystroke already superseded this check
      if (res.ok) {
        const d = await res.json();
        setGithubUser({ login: d.login });
        setGithubError(null);
      } else {
        setGithubUser(null);
        setGithubError(
          res.status === 401
            ? t("onb_github_401")
            : t("onb_github_http", String(res.status))
        );
      }
    } catch {
      if (stale()) return;
      setGithubUser(null);
      setGithubError(t("onb_github_unreachable"));
    } finally {
      if (!stale()) setGithubChecking(false);
    }
  };

  // Don't leave a pending check to fire into an unmounted tree.
  useEffect(() => () => { if (verifyTimer.current) clearTimeout(verifyTimer.current); }, []);

  // ─── Render ───────────────────────────────────────────────────────────

  return (
    <div style={S.root}>
      <style>{CSS}</style>

      {/* Progress */}
      {step !== "done" && step !== "syncing" && (
        <div style={S.progress}>
          {STEPS.filter(s => s !== "done").map((s, i) => (
            <div key={s} style={{
              ...S.dot,
              background: STEPS.indexOf(step) >= i ? "var(--accent)" : "var(--border)",
            }} />
          ))}
        </div>
      )}

      {/* ── Welcome ── */}
      {step === "welcome" && (
        <div style={S.card}>
          {/* No logo tile above the title: the title already names Konode, and a tile
              stacked on a heading is one of the marks of a generated page. Three points,
              not four: the old first and last both said "storage you own", which the
              subtitle says already. Icons, not emoji, so they take the text colour. */}
          <h1 style={S.h1}>{t("onb_welcome_title")}</h1>
          <p style={S.subtitle}>{t("onb_welcome_subtitle")}</p>
          <div style={S.featureList}>
            {([
              [Lock, "onb_feature_encryption"],
              [RefreshCw, "onb_feature_instant"],
              [Globe, "onb_feature_browsers"],
            ] as const).map(([Icon, key]) => (
              <div key={key} style={S.featureRow}>
                <Icon size={16} style={{ color: "var(--text-secondary)", flexShrink: 0 }} />
                <span style={{ color: "var(--text-secondary)", fontSize: 14 }}>{t(key)}</span>
              </div>
            ))}
          </div>
          <button style={S.btnPrimary} onClick={next}>
            {t("onb_get_started")} <ArrowRight size={16} />
          </button>
        </div>
      )}

      {/* ── Backend ── */}
      {step === "backend" && (
        <div style={S.card}>
          <h1 style={S.h1}>{t("onb_backend_title")}</h1>
          <p style={S.subtitle}>{t("onb_backend_subtitle")}</p>

          <div style={S.backendList}>
            {providerCards(t("locale_bcp47")).map((p) => {
              const on = provider === p.id;
              // No Google sign-in here at all (Firefox for Android has no identity API): said on
              // the card itself, as the unsupported Bookmarks row is, not only once it is picked.
              const driveOff = signInOff(p);
              const offText = p.backend === "dropbox" ? t("opt_dropbox_unavailable") : t("onb_drive_unavailable");
              return (
                <div
                  key={p.id}
                  style={{ ...S.backendCard, ...(on ? S.backendSelected : {}), ...(driveOff ? { opacity: 0.55 } : {}) }}
                  role="button" tabIndex={0} aria-pressed={on} aria-label={t("onb_use_provider", providerLabel(p))}
                  onClick={() => pickProvider(p.id)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickProvider(p.id); } }}
                >
                  <div style={S.backendHeader}>
                    <ProviderLogo id={p.id} size={18} color={on ? "var(--text-primary)" : "var(--text-secondary)"} />
                    <div>
                      <div style={S.backendName}>{providerLabel(p)}</div>
                      <div style={S.backendDesc}>{driveOff ? offText : t(p.descKey)}</div>
                    </div>
                    <div style={{ ...S.radio, ...(on ? S.radioChecked : {}) }} />
                  </div>

                  {/* Google Drive */}
                  {on && p.id === "gdrive" && (
                    <div style={S.authPanel} onClick={(e) => e.stopPropagation()}>
                      {gdriveUser ? (
                        <>
                          <div style={S.verifiedRow}>
                            <CheckCircle2 size={14} color="var(--success)" />
                            <span style={{ color: "var(--success)", fontSize: 14 }}>
                              {gdriveUser.displayName} ({gdriveUser.email})
                            </span>
                          </div>
                          {/* The folder, before the first sync puts anything in it (#139). */}
                          <label style={{ ...hintStyle, marginTop: 4 }} htmlFor="onb-gdrive-folder">
                            {t("opt_gdrive_folder_label")}
                          </label>
                          <input id="onb-gdrive-folder" style={S.input} dir="auto" spellCheck={false}
                            placeholder={DEFAULT_DRIVE_FOLDER}
                            value={gdriveFolder} onChange={(e) => setGdriveFolder(e.target.value)} />
                          {driveFolders && driveFolders.length > 0 && (
                            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                              <span style={hintStyle}>{t("onb_gdrive_folders_found")}</span>
                              {driveFolders.map((name) => {
                                const picked = driveFolderName({ folder: gdriveFolder }) === name;
                                return (
                                  <button key={name} type="button" aria-pressed={picked}
                                    style={{ ...S.folderChip, ...(picked ? S.folderChipPicked : {}) }}
                                    onClick={() => setGdriveFolder(name === DEFAULT_DRIVE_FOLDER ? "" : name)}>
                                    <bdi>{name}</bdi>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                          <div style={hintStyle}>{t("opt_gdrive_folder_hint")}</div>
                        </>
                      ) : !DRIVE_AVAILABLE ? (
                        <div style={S.errorRow}>
                          <XCircle size={12} /> {t("onb_drive_unavailable")}
                        </div>
                      ) : (
                        <>
                          <button style={S.btnGoogle} onClick={(e) => { e.stopPropagation(); connectGDrive(); }} disabled={gdriveConnecting}>
                            {gdriveConnecting ? <Loader2 size={14} className="spin" /> : (
                              <svg width="14" height="14" viewBox="0 0 24 24">
                                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                              </svg>
                            )}
                            {gdriveConnecting ? t("onb_connecting") : t("onb_sign_in_google")}
                          </button>
                          {gdriveError && <div style={S.errorRow}><XCircle size={12} /> {gdriveError}</div>}
                        </>
                      )}
                    </div>
                  )}

                  {/* Dropbox: a sign-in, like Drive */}
                  {on && p.backend === "dropbox" && (
                    <div style={S.authPanel} onClick={(e) => e.stopPropagation()}>
                      {dropboxUser ? (
                        <div style={S.verifiedRow}>
                          <CheckCircle2 size={14} color="var(--success)" />
                          <span style={{ color: "var(--success)", fontSize: 14 }}>
                            <bdi>{dropboxUser.displayName}</bdi>{dropboxUser.email ? ` (${dropboxUser.email})` : ""}
                          </span>
                        </div>
                      ) : driveOff ? (
                        <div style={S.errorRow}>
                          <XCircle size={12} /> {offText}
                        </div>
                      ) : (
                        <>
                          <button style={S.btnGoogle} onClick={(e) => { e.stopPropagation(); connectDropbox(); }} disabled={dropboxConnecting}>
                            {dropboxConnecting ? <Loader2 size={14} className="spin" /> : <ProviderLogo id="dropbox" size={14} color="#0061FE" />}
                            {dropboxConnecting ? t("onb_connecting") : t("onb_sign_in_dropbox")}
                          </button>
                          {dropboxError && <div style={S.errorRow}><XCircle size={12} /> {dropboxError}</div>}
                        </>
                      )}
                      <div style={hintStyle}>{dropboxFolderHint()}</div>
                    </div>
                  )}

                  {/* Koofr / Fastmail / Nutstore: any preset with a fixed endpoint, keyed on
                      `fixedUrl` so a new one cannot be left without its fields again. */}
                  {on && p.fixedUrl && (
                    <div style={S.authPanel} onClick={(e) => e.stopPropagation()}>
                      <div style={hintStyle}>{syncingTo(p.fixedUrl!)}{p.noteKey ? ` ${t(p.noteKey)}` : null}</div>
                      {webdavCreds()}
                    </div>
                  )}

                  {/* pCloud (EU/US) */}
                  {on && p.id === "pcloud" && (
                    <div style={S.authPanel} onClick={(e) => e.stopPropagation()}>
                      <div style={{ display: "flex", gap: 6 }}>
                        {p.regions!.map((r) => {
                          const sel = pcloudRegionOf(webdavUrl) === r.id;
                          return (
                            <button key={r.id} type="button" onClick={() => setWebdavUrl(r.url)}
                              style={{ flex: 1, padding: "8px 0", borderRadius: 8, cursor: "pointer",
                                border: sel ? "1px solid var(--accent)" : "1px solid var(--border-input)",
                                background: sel ? "var(--accent-solid)" : "var(--bg-input)",
                                color: sel ? "var(--on-accent)" : "var(--text-secondary)",
                                fontFamily: "var(--font)", fontSize: 13, fontWeight: sel ? 600 : 400 }}>
                              {r.label}
                            </button>
                          );
                        })}
                      </div>
                      <div style={hintStyle}>
                        {syncingTo(webdavUrl)}{" "}
                        {p.noteKey ? t(p.noteKey, pcloudRegionLabel(p, webdavUrl)) : null}
                      </div>
                      {webdavCreds()}
                    </div>
                  )}

                  {/* Nextcloud / ownCloud (per-user host) */}
                  {on && p.id === "nextcloud" && (
                    <div style={S.authPanel} onClick={(e) => e.stopPropagation()}>
                      <input style={S.input} placeholder="cloud.example.com" /* an example host, the same in every language */
                        value={ncHost} onChange={(e) => setNcHost(e.target.value)} />
                      {webdavCreds()}
                      <div style={hintStyle}>
                        {effectiveWebdavUrl
                          ? <>{syncingTo(effectiveWebdavUrl)} {p.noteKey ? t(p.noteKey) : null}</>
                          : p.noteKey ? t(p.noteKey) : null}
                      </div>
                    </div>
                  )}

                  {/* WebDAV (custom URL) */}
                  {on && p.id === "webdav" && (
                    <div style={S.authPanel} onClick={(e) => e.stopPropagation()}>
                      <input style={S.input} placeholder="https://host/remote.php/dav/files/user/"
                        value={webdavUrl} onChange={(e) => setWebdavUrl(e.target.value)} />
                      {/* Said here, where the address is typed, and not two steps on at
                          Finish, which is where the refusal first surfaced (#83). */}
                      {webdavUrlRefused && (
                        <div style={S.errorRow} role="alert"><XCircle size={12} style={{ flexShrink: 0 }} /> {t("webdav_err_http")}</div>
                      )}
                      {webdavCreds()}
                    </div>
                  )}

                  {/* GitHub (only — the backend is pinned to api.github.com) */}
                  {on && p.id === "github" && (
                    <div style={S.authPanel} onClick={(e) => e.stopPropagation()}>
                      <div style={{ position: "relative" }}>
                        <input
                          style={{ ...S.input, fontFamily: "monospace", paddingRight: 32 }}
                          type={showToken ? "text" : "password"}
                          placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                          value={githubToken}
                          onChange={(e) => { setGithubToken(e.target.value); scheduleVerify(e.target.value); }}
                        />
                        <button style={S.eyeBtn} onClick={() => setShowToken(v => !v)}>
                          {showToken ? <EyeOff size={12} /> : <Eye size={12} />}
                        </button>
                      </div>
                      {githubChecking && (
                        <div style={S.verifyRow}><Loader2 size={12} className="spin" /> {t("onb_verifying")}</div>
                      )}
                      {githubUser && !githubChecking && (
                        <div style={{ ...S.verifyRow, color: "var(--success)" }}>
                          <CheckCircle2 size={12} /> @{githubUser.login}
                        </div>
                      )}
                      {githubError && !githubChecking && (
                        <div style={{ ...S.verifyRow, color: "var(--danger)" }} role="alert">
                          <XCircle size={12} /> {githubError}
                        </div>
                      )}
                      <input style={{ ...S.input, fontFamily: "monospace" }}
                        placeholder="username/konode-sync"
                        value={githubRepo} onChange={(e) => setGithubRepo(e.target.value)} />
                      <input style={{ ...S.input, fontFamily: "monospace" }}
                        placeholder={t("onb_github_branch_placeholder")}
                        value={githubBranch} onChange={(e) => setGithubBranch(e.target.value)} />
                      <a
                        href="https://github.com/settings/personal-access-tokens/new"
                        target="_blank" rel="noreferrer"
                        style={{ fontSize: 12, color: "var(--text-link)", textDecoration: "none", marginTop: 4, display: "inline-block" }}
                      >
                        {t("onb_github_token_link")}
                      </a>
                    </div>
                  )}

                  {/* Gitea / Forgejo: the instance's address, then GitHub's fields */}
                  {on && p.backend === "gitea" && (
                    <div style={S.authPanel} onClick={(e) => e.stopPropagation()}>
                      <input style={{ ...S.input, fontFamily: "monospace" }}
                        placeholder="git.example.com" /* an example host, the same in every language */
                        value={giteaUrl} onChange={(e) => setGiteaUrl(e.target.value)} />
                      {giteaUrlRefused && (
                        <div style={S.errorRow} role="alert"><XCircle size={12} style={{ flexShrink: 0 }} /> {t("gitea_err_http")}</div>
                      )}
                      <div style={{ position: "relative" }}>
                        <input
                          style={{ ...S.input, fontFamily: "monospace", paddingRight: 32 }}
                          type={showToken ? "text" : "password"}
                          placeholder={t("opt_gitea_token_label")}
                          value={giteaToken}
                          onChange={(e) => setGiteaToken(e.target.value)}
                        />
                        <button style={S.eyeBtn} onClick={() => setShowToken(v => !v)}>
                          {showToken ? <EyeOff size={12} /> : <Eye size={12} />}
                        </button>
                      </div>
                      <input style={{ ...S.input, fontFamily: "monospace" }}
                        placeholder="username/konode-sync"
                        value={giteaRepo} onChange={(e) => setGiteaRepo(e.target.value)} />
                      <input style={{ ...S.input, fontFamily: "monospace" }}
                        placeholder={t("onb_github_branch_placeholder")}
                        value={giteaBranch} onChange={(e) => setGiteaBranch(e.target.value)} />
                      {p.noteKey && <div style={hintStyle}>{t(p.noteKey)}</div>}
                      {giteaBase && isSecureBackendUrl(giteaBase) && (
                        <a
                          href={`${giteaBase}/user/settings/applications`}
                          target="_blank" rel="noreferrer"
                          style={{ fontSize: 12, color: "var(--text-link)", textDecoration: "none", marginTop: 4, display: "inline-block" }}
                        >
                          {t("gitea_token_link")}
                        </a>
                      )}
                    </div>
                  )}

                  {/* S3-compatible: the endpoint, the bucket, the region (empty follows the
                      endpoint), and the key pair */}
                  {on && p.backend === "s3" && (
                    <div style={S.authPanel} onClick={(e) => e.stopPropagation()}>
                      <input style={{ ...S.input, fontFamily: "monospace" }}
                        placeholder="s3.example.com" /* an example host, the same in every language */
                        spellCheck={false}
                        value={s3Endpoint} onChange={(e) => setS3Endpoint(e.target.value)} />
                      {s3EndpointRefused && (
                        <div style={S.errorRow} role="alert"><XCircle size={12} style={{ flexShrink: 0 }} /> {t("s3_err_http")}</div>
                      )}
                      <input style={{ ...S.input, fontFamily: "monospace" }}
                        placeholder={t("opt_s3_bucket_label")}
                        spellCheck={false}
                        value={s3Bucket} onChange={(e) => setS3Bucket(e.target.value)} />
                      <input style={{ ...S.input, fontFamily: "monospace" }}
                        placeholder={`${t("opt_region_label")} (${inferS3Region(s3Endpoint)})`}
                        spellCheck={false}
                        value={s3Region} onChange={(e) => setS3Region(e.target.value)} />
                      <input style={{ ...S.input, fontFamily: "monospace" }}
                        placeholder={t("opt_s3_access_key_label")}
                        autoComplete="off" spellCheck={false}
                        value={s3AccessKeyId} onChange={(e) => setS3AccessKeyId(e.target.value)} />
                      <div style={{ position: "relative" }}>
                        <input
                          style={{ ...S.input, fontFamily: "monospace", paddingRight: 32 }}
                          type={showToken ? "text" : "password"}
                          placeholder={t("opt_s3_secret_label")}
                          autoComplete="off"
                          value={s3SecretAccessKey}
                          onChange={(e) => setS3SecretAccessKey(e.target.value)}
                        />
                        <button style={S.eyeBtn} onClick={() => setShowToken(v => !v)}>
                          {showToken ? <EyeOff size={12} /> : <Eye size={12} />}
                        </button>
                      </div>
                      {p.noteKey && <div style={hintStyle}>{t(p.noteKey)}</div>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div style={S.navRow}>
            <button style={S.btnSecondary} onClick={() => { setSetupError(null); setStep("welcome"); }}>{t("common_back")}</button>
            <button
              style={{ ...S.btnPrimary, flex: 1, opacity: canProceedBackend() ? 1 : 0.45, cursor: canProceedBackend() ? "pointer" : "not-allowed" }}
              onClick={next}
              disabled={!canProceedBackend()}
            >
              {t("common_continue")} <ArrowRight size={16} />
            </button>
          </div>
        </div>
      )}

      {/* ── Data Types ── */}
      {step === "data" && (
        <div style={S.card}>
          <h1 style={S.h1}>{t("onb_data_title")}</h1>
          <p style={S.subtitle}>{t("onb_data_subtitle")}</p>

          <div style={S.dataList}>
            {([
              { key: "bookmarks",  Icon: Bookmark },
              { key: "extensions", Icon: Puzzle   },
              { key: "history",    Icon: Clock    },
              { key: "sessions",   Icon: Globe    },
            ] as const).map(({ key, Icon }) => {
              const label = t(`datatype_${key}`);
              // The same description Settings shows. The wizard used to have its own,
              // terser copy, and it drifted: it promised "Last 30 days" when the limit is
              // a setting, and called sessions "tab groups", which is a Chrome feature
              // Konode does not sync.
              const desc = t(`datatype_${key}_desc`);
              // A type this browser has no API for. Shown rather than hidden, with the
              // reason: a row that quietly disappears reads as a missing feature, and the
              // one thing this user needs to know is that it's the browser, not Konode.
              const off = unavailable(key);
              return (
              <Fragment key={key}>
              <label
                style={{ ...S.dataRow, ...(off ? { opacity: 0.55, cursor: "not-allowed" } : null) }}
                role="switch"
                aria-checked={dataTypes[key]}
                aria-disabled={off}
                aria-label={label}
                tabIndex={off ? -1 : 0}
                onClick={() => toggleData(key)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleData(key); } }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <Icon size={16} style={{ flexShrink: 0 }} color={dataTypes[key] ? "var(--accent)" : "var(--text-secondary)"} />
                  <div>
                    <div style={{ fontSize: 14, color: "var(--text-primary)" }}>{label}</div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      {off ? unsupportedReason(key) : desc}
                    </div>
                  </div>
                </div>
                {!off && (
                  <div style={{
                    ...S.toggleTrack,
                    background: dataTypes[key] ? "var(--accent)" : "var(--toggle-off)",
                  }}>
                    <div style={{
                      ...S.toggleThumb,
                      transform: dataTypes[key] ? "translateX(16px)" : "translateX(0)",
                    }} />
                  </div>
                )}
              </label>
              {/* Under Bookmarks, while it is on: the first sync is the one that would push an
                  extension's whole folder to every device, so this is the moment to say no
                  to it (#54). Outside the row's label, which toggles the type on a click. */}
              {key === "bookmarks" && !off && dataTypes.bookmarks && (
                <div style={S.excludeBox}>
                  <label style={S.excludeToggle}>
                    <input
                      type="checkbox" checked={excludeOpen}
                      style={{ margin: "2px 0 0", accentColor: "var(--accent)", cursor: "pointer", flexShrink: 0 }}
                      onChange={(e) => {
                        setExcludeOpen(e.target.checked);
                        if (!e.target.checked) setExclusions([]);
                      }}
                    />
                    <span>
                      <span style={{ display: "block", fontSize: 13, color: "var(--text-primary)" }}>{t("bm_exclude_label")}</span>
                      <span style={{ display: "block", fontSize: 12, color: "var(--text-secondary)" }}>{t("bm_exclude_desc")}</span>
                    </span>
                  </label>
                  {excludeOpen && (
                    <div style={{ marginTop: 10 }}>
                      <BookmarkExclusionTree value={exclusions} onChange={setExclusions} />
                    </div>
                  )}
                </div>
              )}
              </Fragment>
              );
            })}
          </div>

          {/* Here rather than on a step of its own. Which types this device syncs and what
              this device is called are the same kind of setting, and the auto-detected name
              is only good enough while you have one machine: two Windows laptops both on
              Brave are both "Windows 10/11 · Brave", and then the popup's session list and
              any future device management can't tell them apart. */}
          <div style={{ marginTop: 20 }}>
            <div style={S.backendName}>{t("onb_device_name_label")}</div>
            <div style={{ ...S.backendDesc, marginBottom: 8 }}>{t("onb_device_name_desc")}</div>
            <input
              style={S.input}
              dir="auto"
              value={deviceLabel}
              onChange={(e) => setDeviceLabel(e.target.value)}
              placeholder={t("onb_device_name_placeholder")}
              aria-label={t("onb_device_name_label")}
            />
          </div>

          {setupError && (
            <div style={{ ...S.errorRow, marginTop: 12, marginBottom: 12 }}><XCircle size={12} style={{ flexShrink: 0 }} /> {setupError}</div>
          )}
          <div style={S.navRow}>
            <button style={S.btnSecondary} onClick={() => { setSetupError(null); setStep("backend"); }}>{t("common_back")}</button>
            <button style={{ ...S.btnPrimary, flex: 1 }} onClick={() => setStep("encrypt")}>
              {t("common_continue")} <ArrowRight size={14} />
            </button>
          </div>
        </div>
      )}

      {step === "encrypt" && (
        <div style={S.card}>
          <h1 style={S.h1}>{t("onb_encrypt_title")}</h1>
          <p style={S.subtitle}>{t("onb_encrypt_subtitle")}</p>

          <label
            style={{ ...S.dataRow, marginBottom: 12 }}
            role="switch"
            aria-checked={encEnabled}
            aria-label={t("common_e2ee")}
            tabIndex={0}
            onClick={() => setEncEnabled((v) => !v)}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setEncEnabled((v) => !v); } }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <Lock size={16} color={encEnabled ? "var(--accent)" : "var(--text-secondary)"} />
              <div>
                <div style={{ fontSize: 14, color: "var(--text-primary)" }}>{t("common_e2ee")}</div>
                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{t("onb_e2ee_desc")}</div>
              </div>
            </div>
            <div style={{ ...S.toggleTrack, background: encEnabled ? "var(--accent)" : "var(--toggle-off)" }}>
              <div style={{ ...S.toggleThumb, transform: encEnabled ? "translateX(16px)" : "translateX(0)" }} />
            </div>
          </label>

          {encEnabled ? (
            <div style={{ marginBottom: 12 }}>
              <div style={{ position: "relative" }}>
                <input
                  style={{ ...S.input, width: "100%", paddingRight: 34, ...(encTouched && passMissing ? { borderColor: "var(--danger)" } : {}) }}
                  type={showEncPass ? "text" : "password"}
                  placeholder={t("onb_pass_placeholder")}
                  value={encPass}
                  onChange={(e) => setEncPass(e.target.value)}
                  aria-invalid={encTouched && passMissing}
                />
                <div style={S.inputBtnGroup}>
                  <button type="button" style={S.iconBtn} onClick={() => setShowEncPass(v => !v)} title={t(showEncPass ? "common_hide" : "common_show")}>
                    {showEncPass ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
              {encTouched && passMissing && (
                <div style={{ fontSize: 12, color: "var(--danger)", marginTop: 4 }}>
                  {t("onb_pass_missing")}
                </div>
              )}
              {passTooShort && (
                <div style={{ fontSize: 12, color: "var(--danger)", marginTop: 4 }}>
                  {t("onb_pass_too_short", String(MIN_PASSPHRASE_LENGTH))}
                </div>
              )}
              {confirmNeeded && (
                <>
                  <input
                    style={{ ...S.input, marginTop: 8, ...((encTouched || encConfirm.length > 0) && confirmMismatch ? { borderColor: "var(--danger)" } : {}) }}
                    type="password"
                    placeholder={t("onb_pass_confirm_placeholder")}
                    value={encConfirm}
                    onChange={(e) => setEncConfirm(e.target.value)}
                    aria-invalid={(encTouched || encConfirm.length > 0) && confirmMismatch}
                  />
                  {(encTouched || encConfirm.length > 0) && confirmMismatch && (
                    <div style={{ fontSize: 12, color: "var(--danger)", marginTop: 4 }}>
                      {t(encConfirm.length === 0 ? "onb_pass_confirm_missing" : "onb_pass_mismatch")}
                    </div>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={() => { const k = generateRecoveryKey(); setEncPass(k); setEncGenerated(k); setEncConfirm(""); setShowEncPass(true); }}
                style={{ marginTop: 8, display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--accent)", background: "none", border: "none", cursor: "pointer", padding: 0 }}>
                <Key size={12} /> {t("common_generate_key")}
              </button>
              <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 10, lineHeight: 1.5 }}>
                <b>{t("onb_save_passphrase_lead")}</b> {t("onb_save_passphrase_rest")}
              </div>
            </div>
          ) : (
            <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 12, lineHeight: 1.5 }}>
              {plaintextNote[0]}<b>{t("onb_plaintext_word")}</b>{plaintextNote[1]}
            </div>
          )}

          {setupError && (
            <div style={{ ...S.errorRow, marginBottom: 12 }}><XCircle size={12} style={{ flexShrink: 0 }} /> {setupError}</div>
          )}
          {permSlow && (
            <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 12, lineHeight: 1.5 }}>
              {t("onb_perm_prompt_slow")}
            </div>
          )}
          <div style={S.navRow}>
            <button style={S.btnSecondary} onClick={() => { finishSeq.current++; setAwaitingPerm(false); setPermSlow(false); setSaving(false); setSetupError(null); setStep("data"); }}>{t("common_back")}</button>
            <button style={{ ...S.btnPrimary, flex: 1 }} onClick={finish} disabled={saving}>
              {saving ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />}
              {awaitingPerm && saving ? t("onb_waiting_permission") : saving ? t("onb_setting_up") : t("onb_finish_sync")}
            </button>
          </div>
        </div>
      )}

      {/* ── Syncing (live progress) ── */}
      {step === "syncing" && (
        <div style={S.card}>
          <h1 style={S.h1}>{t(syncError ? "onb_sync_error_title" : "onb_sync_title")}</h1>
          <p style={S.subtitle}>{t(syncError ? "onb_sync_error_subtitle" : "onb_sync_subtitle")}</p>

          <div style={S.dataList}>
            {enabledTypes.map((key) => {
              const done = (syncCounts[key] ?? 0) > (baselineRef.current[key] ?? 0);
              const { Icon } = TYPE_META[key];
              return (
                <div key={key} style={{ ...S.dataRow, cursor: "default" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <Icon size={16} color={done ? "var(--accent)" : "var(--text-secondary)"} />
                    <div style={{ fontSize: 14, color: "var(--text-primary)" }}>{t(`datatype_${key}`)}</div>
                  </div>
                  {done ? (
                    <CheckCircle2 size={16} color="var(--accent)" />
                  ) : syncError ? (
                    <XCircle size={16} color="var(--text-disabled)" />
                  ) : (
                    <Loader2 size={16} className="spin" color="var(--text-secondary)" />
                  )}
                </div>
              );
            })}
          </div>

          {syncError && (
            <div style={{ ...S.errorRow, marginBottom: 12 }}><XCircle size={12} /> {syncError}</div>
          )}
          {syncTimedOut && !syncError && (
            <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 12, lineHeight: 1.5 }}>
              {t("onb_sync_timeout")}
            </div>
          )}

          {(syncError || syncTimedOut) && (
            <div style={S.navRow}>
              {syncError && (
                <button style={{ ...S.btnPrimary, flex: 1 }} onClick={() => browser.runtime.openOptionsPage()}>
                  {t("common_open_settings")}
                </button>
              )}
              <button
                style={syncError ? S.btnSecondary : { ...S.btnPrimary, flex: 1 }}
                onClick={() => setStep("done")}
              >
                {t(syncError ? "onb_finish_anyway" : "onb_finish")} <ArrowRight size={14} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── Done ── */}
      {step === "done" && (
        <div style={{ ...S.card, textAlign: "center" }}>
          <CheckCircle2 size={40} strokeWidth={1.75} style={{ color: "var(--accent)", marginBottom: 16 }} />
          <h1 style={S.h1}>{t("onb_done_title")}</h1>
          <p style={S.subtitle}>
            {doneNote[0]}
            <strong>{provider ? providerLabel(providerById(provider)) : backend === "gdrive" ? "Google Drive" : backend === "github" ? "GitHub" : "WebDAV"}</strong>
            {doneNote[1]}
          </p>
          <div style={{ ...S.featureList, marginBottom: 24 }}>
            {["onb_done_backend", "onb_done_autosync", "onb_done_adjust"].map((key) => (
              <div key={key} style={S.featureRow}>
                <Check size={16} style={{ color: "var(--accent)", flexShrink: 0 }} />
                <span style={{ fontSize: 14, color: "var(--text-secondary)" }}>{t(key)}</span>
              </div>
            ))}
          </div>
          <button style={S.btnPrimary} onClick={() => window.close()}>
            {t("common_close")} <ArrowRight size={16} />
          </button>
          <button
            style={{ ...S.btnSecondary, marginTop: 8, width: "100%", justifyContent: "center" }}
            onClick={() => browser.runtime.openOptionsPage()}
          >
            {t("common_open_settings")}
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────

const S: Record<string, React.CSSProperties> = {
  root: {
    minHeight: "100vh", background: "var(--bg)",
    display: "flex", alignItems: "flex-start", justifyContent: "center",
    padding: "40px 16px 60px",
    fontFamily: "-apple-system, 'Google Sans', BlinkMacSystemFont, 'Segoe UI', sans-serif",
  },
  progress: {
    position: "fixed", top: 20, left: "50%", transform: "translateX(-50%)",
    display: "flex", gap: 6,
  },
  dot: { width: 24, height: 4, borderRadius: 2, transition: "background .2s" },
  card: {
    width: "100%", maxWidth: 480,
    background: "var(--bg-card)",
    borderRadius: 20,
    padding: "36px 36px 30px",
    // A ring and a 2px lift. The 28px blur under a 1px ring was the "hairline with a wide
    // shadow" look; the page tone behind the card already separates it.
    boxShadow: "0 1px 2px rgba(17,21,26,.06), 0 0 0 1px rgba(17,21,26,.08)",
    marginTop: 20,
  },
  h1: { fontSize: 24, fontWeight: 600, letterSpacing: "-0.02em", color: "var(--text-primary)", margin: "0 0 8px" },
  subtitle: { fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.55, margin: "0 0 24px" },
  featureList: { display: "flex", flexDirection: "column", gap: 12, marginBottom: 28 },
  featureRow: { display: "flex", alignItems: "center", gap: 10, textAlign: "left" },
  btnPrimary: {
    display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8,
    width: "100%", height: 44, padding: "0 20px", borderRadius: 14, border: "none",
    background: "var(--accent-solid)", color: "var(--on-accent)",
    fontSize: 14, fontWeight: 600, cursor: "pointer",
    fontFamily: "inherit", transition: "background .15s, box-shadow .15s",
    boxShadow: "0 1px 2px rgba(18,183,106,.30)",
  },
  btnSecondary: {
    display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, flexShrink: 0,
    height: 44, padding: "0 18px", borderRadius: 14,
    border: "1px solid var(--border-input)", background: "var(--bg-card)",
    fontSize: 14, fontWeight: 500, color: "var(--text-secondary)", cursor: "pointer", fontFamily: "inherit",
  },
  btnGoogle: {
    display: "flex", alignItems: "center", justifyContent: "center", gap: 8,
    width: "100%", height: 40, padding: "0 14px", borderRadius: 12,
    border: "1px solid var(--border-input)", background: "var(--bg-card)",
    fontSize: 14, fontWeight: 500, cursor: "pointer", fontFamily: "inherit",
    color: "var(--text-primary)",
  },
  backendList: { display: "flex", flexDirection: "column", gap: 0, marginBottom: 24,
    borderRadius: 16, overflow: "hidden", boxShadow: "0 1px 2px rgba(17,21,26,.04), 0 0 0 1px rgba(17,21,26,.07)" },
  backendCard: {
    padding: "14px 16px", cursor: "pointer",
    borderBottom: "1px solid var(--border)",
    background: "var(--bg-card)", transition: "background .1s",
  },
  backendSelected: { background: "var(--bg-card-sel)" },
  backendHeader: { display: "flex", alignItems: "flex-start", gap: 10 },
  backendName: { fontSize: 14, fontWeight: 500, color: "var(--text-primary)", marginBottom: 2 },
  backendDesc: { fontSize: 12, color: "var(--text-secondary)" },
  radio: {
    width: 16, height: 16, borderRadius: "50%",
    border: "2px solid var(--border-input)", marginLeft: "auto", marginTop: 2, flexShrink: 0,
    background: "var(--bg-card)",
  },
  radioChecked: {
    borderColor: "var(--accent)",
    background: "radial-gradient(circle at center, var(--accent) 38%, transparent 42%)",
  },
  authPanel: { marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 8 },
  input: {
    width: "100%", padding: "10px 12px",
    background: "var(--bg-input)", border: "1px solid var(--border-input)",
    borderRadius: 12, fontSize: 14, color: "var(--text-primary)", outline: "none",
    fontFamily: "inherit",
  },
  eyeBtn: {
    position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)",
    background: "none", border: "none", cursor: "pointer", color: "var(--text-secondary)",
    display: "flex", alignItems: "center",
  },
  inputBtnGroup: {
    position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)",
    display: "flex", alignItems: "center", gap: 2,
  },
  iconBtn: {
    background: "none", border: "none", cursor: "pointer", color: "var(--text-secondary)",
    display: "flex", alignItems: "center", padding: 4, borderRadius: 8,
  },
  verifiedRow: { display: "flex", alignItems: "center", gap: 6, fontSize: 12 },
  // A Drive folder that is already there, to join with a click (#139).
  folderChip: {
    padding: "4px 10px", borderRadius: 999, border: "1px solid var(--border-input)",
    background: "var(--bg-card)", color: "var(--text-primary)",
    fontSize: 12, fontFamily: "inherit", cursor: "pointer",
  },
  folderChipPicked: { borderColor: "var(--accent)", background: "var(--bg-card-sel)" },
  verifyRow: { display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--text-secondary)" },
  errorRow: { display: "flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--danger)" },
  dataList: { display: "flex", flexDirection: "column", gap: 0, marginBottom: 24,
    borderRadius: 16, overflow: "hidden", boxShadow: "0 1px 2px rgba(17,21,26,.04), 0 0 0 1px rgba(17,21,26,.07)" },
  excludeBox: {
    padding: "12px 16px 14px 44px", borderBottom: "1px solid var(--border)", background: "var(--bg-card)",
  },
  excludeToggle: { display: "flex", alignItems: "flex-start", gap: 8, cursor: "pointer" },
  dataRow: {
    display: "flex", alignItems: "center", justifyContent: "space-between",
    padding: "14px 16px", borderBottom: "1px solid var(--border)",
    background: "var(--bg-card)", cursor: "pointer", transition: "background .1s",
  },
  toggleTrack: { width: 34, height: 18, borderRadius: 10, position: "relative", transition: "background .2s", flexShrink: 0 },
  toggleThumb: {
    position: "absolute", top: 2, left: 2, width: 14, height: 14,
    background: "white", borderRadius: "50%", transition: "transform .18s",
    boxShadow: "0 1px 2px rgba(0,0,0,.2)",
  },
  navRow: { display: "flex", alignItems: "stretch", gap: 12, marginTop: 20 },
};

const CSS = `
  @font-face { font-family: 'Inter'; font-style: normal; font-weight: 400; font-display: swap; src: url('/fonts/inter-400.woff2') format('woff2'); }
  @font-face { font-family: 'Inter'; font-style: normal; font-weight: 500; font-display: swap; src: url('/fonts/inter-500.woff2') format('woff2'); }
  /* Color tokens live in src/theme.css (imported by main.tsx), shared with the
     options page. */
  html, body, #root { margin: 0; padding: 0; background: var(--bg); font-family: 'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
  * { box-sizing: border-box; }
  .spin { animation: spin .8s linear infinite; display: inline-block; }
  @keyframes spin { to { transform: rotate(360deg); } }
  button:hover { opacity: .9; }
`;
