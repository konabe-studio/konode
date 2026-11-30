// Shared storage-provider (card) model for the storage picker — consumed by BOTH
// the options page and the onboarding wizard so the two never drift. A "provider"
// is a card in the picker; several providers map to the same underlying WebDAV
// backend (the sync engine only knows gdrive/dropbox/webdav/github/gitea/s3). Selecting a card sets
// `active_backend` and, for WebDAV presets, the server URL — nothing about the sync
// format changes, so switching a card is not a breaking change.

import type { BackendType } from "@/lib/types";
import { t } from "@/lib/utils/i18n";

export type ProviderId =
  | "gdrive" | "dropbox" | "koofr" | "pcloud" | "nextcloud" | "fastmail" | "jianguoyun" | "webdav" | "github" | "gitea" | "s3";

export interface ProviderDef {
  id: ProviderId;
  backend: BackendType;
  label: string;
  /** Message key for a name with a word in it to translate. Read names through `providerLabel()`. */
  labelKey?: string;
  /** Message key, not text — resolve with `t()` at the render site. */
  descKey: string;
  /** Message key for the one short line under the name on a grid tile (Settings, Storage).
   *  The full description moves into the settings panel the tile opens. */
  hintKey: string;
  fixedUrl?: string;                                       // koofr, fastmail, jianguoyun
  regions?: { id: string; label: string; url: string }[];  // pcloud (EU/US)
  needsHost?: boolean;                                      // nextcloud/ownCloud, gitea/forgejo, s3
  /** Set up by signing in to an account in the browser's auth window (`identity.
   *  launchWebAuthFlow`), with no fields to type: Google Drive, Dropbox. Where the browser has
   *  no such window (Firefox for Android) the card is dimmed and says so. */
  signIn?: boolean;
  custom?: boolean;                                         // generic WebDAV (Synology, kDrive, …)
  /** Message key, not text. Extra hint shown once the card is selected. */
  noteKey?: string;
}

// Endpoints verified against each provider's own docs (2026-07): Koofr, pCloud EU/US,
// Fastmail (myfiles.* roots straight into the user's files — no domain path), and
// Nutstore / 坚果云 (2026-09). Box was dropped (discontinued WebDAV in 2023). Nextcloud/ownCloud/Synology need a per-user
// host, so they take a host field (Nextcloud) or a full custom URL (WebDAV) instead.
// Card order (2026-07): Google Drive leads (most familiar entry point), Dropbox next to it
// (1.7.0), then the
// privacy-friendly own-storage options, GitHub, Gitea / Forgejo, S3-compatible storage, and
// the generic WebDAV catch-all last.
// Simplified Chinese moves Nutstore to the front: see `providerCards()`.
export const PROVIDERS: ProviderDef[] = [
  {
    id: "gdrive", backend: "gdrive", label: "Google Drive", signIn: true,
    descKey: "provider_gdrive_desc",
    hintKey: "provider_gdrive_hint",
  },
  {
    // Dropbox (1.7.0): an App folder, so Konode sees `Apps/Konode` and nothing else, with a
    // PKCE sign-in that needs no app secret. See `dropbox-backend.ts` and `dropbox-oauth.ts`.
    // Next to Drive: the other account most people already have.
    id: "dropbox", backend: "dropbox", label: "Dropbox", signIn: true,
    descKey: "provider_dropbox_desc",
    hintKey: "provider_dropbox_hint",
  },
  {
    id: "nextcloud", backend: "webdav", label: "Nextcloud / ownCloud", needsHost: true,
    descKey: "provider_nextcloud_desc",
    hintKey: "provider_nextcloud_hint",
    noteKey: "provider_nextcloud_note",
  },
  {
    id: "pcloud", backend: "webdav", label: "pCloud",
    descKey: "provider_pcloud_desc",
    hintKey: "provider_pcloud_hint",
    regions: [
      { id: "eu", label: "EU", url: "https://ewebdav.pcloud.com" },
      { id: "us", label: "US", url: "https://webdav.pcloud.com" },
    ],
    noteKey: "provider_pcloud_note",
  },
  {
    id: "koofr", backend: "webdav", label: "Koofr", fixedUrl: "https://app.koofr.net/dav/Koofr",
    descKey: "provider_koofr_desc",
    hintKey: "provider_koofr_hint",
    noteKey: "provider_koofr_note",
  },
  {
    id: "fastmail", backend: "webdav", label: "Fastmail", fixedUrl: "https://myfiles.fastmail.com",
    descKey: "provider_fastmail_desc",
    hintKey: "provider_fastmail_hint",
    noteKey: "provider_fastmail_note",
  },
  {
    // Nutstore / 坚果云. The dominant hosted-WebDAV provider in mainland China, and the
    // only realistic backend for users there: Google Drive is unreachable from the
    // mainland, which makes the card Konode leads with useless to that entire audience.
    //
    // The note carries an interval warning the other presets don't need. Nutstore caps
    // WebDAV at 600 requests per 30 minutes on a free account (1500 on a paid one), and
    // a sync cycle costs `types x (1 + peers)` requests plus uploads: at the default 60s
    // interval that is ~480-600 per half hour with four devices, which is the ceiling.
    // Raising the interval is the fix and it already exists as a setting, so the card
    // says so rather than letting the user find out as intermittent failures.
    id: "jianguoyun", backend: "webdav", label: "Nutstore / 坚果云",
    fixedUrl: "https://dav.jianguoyun.com/dav/",
    descKey: "provider_jianguoyun_desc",
    hintKey: "provider_jianguoyun_hint",
    noteKey: "provider_jianguoyun_note",
  },
  {
    // GitHub ONLY. This card talks to api.github.com and must not name a host it can't
    // reach: a user who believed the old "GitHub / Gitea / GitLab" label pasted a
    // self-hosted instance's token and sent it straight to GitHub, then got a misleading
    // "invalid token". Gitea and Forgejo have their own card below, with their own config
    // block, so a token typed on one is never sent to the other. GitLab's API differs
    // entirely and would need its own backend; until it ships, don't advertise it.
    id: "github", backend: "github", label: "GitHub",
    descKey: "provider_github_desc",
    hintKey: "provider_github_hint",
  },
  {
    // Gitea and Forgejo (#32, #76): the GitHub backend on the user's own instance, see
    // `gitea-backend.ts`. `needsHost` draws the host field; the instance's origin is asked
    // for as an optional host permission at save time, as for a WebDAV server.
    id: "gitea", backend: "gitea", label: "Gitea / Forgejo", needsHost: true,
    descKey: "provider_gitea_desc",
    hintKey: "provider_gitea_hint",
    noteKey: "provider_gitea_note",
  },
  {
    // Amazon S3 and S3-compatible storage (#52): MinIO, RustFS, Cloudflare R2, Backblaze B2,
    // Wasabi. Its own backend, see `s3-backend.ts`. `needsHost` because the endpoint is the
    // user's own server (blank only for Amazon S3), asked for as an optional host permission
    // at save time like a WebDAV or Gitea server. The name has a word in it to translate.
    id: "s3", backend: "s3", label: "S3-compatible", labelKey: "provider_s3_label", needsHost: true,
    descKey: "provider_s3_desc",
    hintKey: "provider_s3_hint",
    noteKey: "provider_s3_note",
  },
  {
    id: "webdav", backend: "webdav", label: "WebDAV (other)", labelKey: "provider_webdav_other", custom: true,
    descKey: "provider_webdav_desc",
    hintKey: "provider_webdav_hint",
  },
];

/** The cards in the order a picker shows them, for the language the page is rendered in.
 *
 *  Simplified Chinese puts Nutstore first. It is the language most Konode users read the
 *  UI in (2026-10), and from the mainland Google Drive answers only through a VPN, which a
 *  background sync every minute would need held open for good. Nutstore is the backend
 *  that works there without one, and leading with Drive sent that audience to the one card
 *  that fails for it. Traditional Chinese keeps the default order: Taiwan and Hong Kong
 *  reach Drive directly.
 *
 *  Pass `t("locale_bcp47")`, the CATALOGUE's own tag, not the browser's language, for the
 *  reason `applyDocumentLanguage()` gives: it names the language the page is actually in. */
export function providerCards(localeTag: string): ProviderDef[] {
  if (localeTag !== "zh-CN") return PROVIDERS;
  return [
    ...PROVIDERS.filter((p) => p.id === "jianguoyun"),
    ...PROVIDERS.filter((p) => p.id !== "jianguoyun"),
  ];
}

/** A card's name as the page shows it: the brand name, which is never translated, or for the
 *  catch-all WebDAV card its catalogue entry, since "(other)" is a word like any other. It
 *  stayed English in every language until QA AR (2026-10-26). */
export function providerLabel(p: ProviderDef): string {
  return p.labelKey ? t(p.labelKey) : p.label;
}

export function providerById(id: ProviderId): ProviderDef {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown provider id: ${id}`);
  return p;
}

/** Trailing-slash- and case-insensitive URL compare. */
export const sameUrl = (a: string, b: string): boolean =>
  (a ?? "").replace(/\/+$/, "").toLowerCase() === (b ?? "").replace(/\/+$/, "").toLowerCase();

/** Build a Nextcloud/ownCloud files-DAV URL from a base (host + optional subpath) +
 *  username. The base may include a subdirectory install (e.g. `host/nextcloud`). */
export function nextcloudUrl(base: string, username: string): string {
  const b = base.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  if (!b) return "";
  return `https://${b}/remote.php/dav/files/${encodeURIComponent(username.trim())}/`;
}

/** Recover the base (host + optional subpath) from a stored Nextcloud URL, so the
 *  host field round-trips a subdirectory install instead of truncating at the first
 *  slash (e.g. `cloud.example.com/nextcloud`, not just `cloud.example.com`). */
export function nextcloudBaseFromUrl(url: string | undefined): string {
  return (url ?? "")
    .replace(/^https?:\/\//i, "")
    .replace(/\/remote\.php\/dav\/.*$/i, "")
    .replace(/\/+$/, "");
}

/** pCloud region id ("eu"/"us") for a stored URL, defaulting to EU. */
export function pcloudRegionOf(url: string | undefined): string {
  const r = providerById("pcloud").regions?.find((x) => sameUrl(x.url, url ?? ""));
  return r?.id ?? "eu";
}

/** Server URL a WebDAV card should show when the user switches onto it.
 *
 *  `keptUrl` is whatever that same card held last time it was open (empty on a
 *  first visit) — NOT the card being switched away from, whose URL belongs to a
 *  different account. Presets pin their own endpoint; the custom card keeps what
 *  the user typed; Nextcloud keeps a URL only if it still looks like a files-DAV
 *  path, so a leftover preset endpoint can't masquerade as a server host.
 *
 *  Shared by the options page and the onboarding wizard so the two can't drift. */
export function webdavUrlForCard(id: ProviderId, keptUrl: string): string {
  const p = providerById(id);
  if (p.fixedUrl) return p.fixedUrl;
  if (p.regions) return p.regions.some((r) => sameUrl(r.url, keptUrl)) ? keptUrl : p.regions[0].url;
  if (p.needsHost) return /\/remote\.php\/dav\//i.test(keptUrl) ? keptUrl : "";
  return keptUrl; // custom WebDAV — the user's own URL, restored as typed
}

/**
 * Does `url` read exactly as the Nextcloud / ownCloud card would build it for `username`?
 *
 * That card does not keep a URL, it rebuilds one from the host and the username every time
 * either changes. A server URL whose `files/<name>/` is not the login name (a Nextcloud app
 * password created while signed in with an email address only works with that email as the
 * username, #51), or one that points into a subfolder, can only be kept by the WebDAV card.
 */
export function isNextcloudCardUrl(url: string, username: string | undefined): boolean {
  const base = nextcloudBaseFromUrl(url);
  return !!base && sameUrl(nextcloudUrl(base, username ?? ""), url);
}

/**
 * Which provider card matches a saved config (for seeding the selected card).
 *
 * A files-DAV address counts as Nextcloud only when the Nextcloud card would build that very
 * address from the saved username. It used to count whenever the address merely contained
 * `/remote.php/dav/`, so a setup made on the WebDAV card showed up as the Nextcloud card, and
 * changing the username or the server there silently rewrote the address into one that no
 * longer worked.
 */
export function providerFromConfig(
  backend: BackendType | null | undefined,
  webdavUrl: string | undefined,
  webdavUsername?: string,
): ProviderId | null {
  if (backend === "gdrive") return "gdrive";
  if (backend === "github") return "github";
  if (backend === "gitea") return "gitea";
  if (backend === "dropbox") return "dropbox";
  if (backend === "s3") return "s3";
  if (backend === "webdav") {
    const url = webdavUrl ?? "";
    if (!url) return "webdav";
    for (const p of PROVIDERS) {
      if (p.fixedUrl && sameUrl(p.fixedUrl, url)) return p.id;
      if (p.regions?.some((r) => sameUrl(r.url, url))) return p.id;
    }
    if (isNextcloudCardUrl(url, webdavUsername)) return "nextcloud";
    return "webdav";
  }
  return null;
}
