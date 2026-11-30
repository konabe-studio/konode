import { describe, it, expect } from "vitest";
import {
  PROVIDERS, providerCards,
  webdavUrlForCard, providerFromConfig, providerById, nextcloudUrl, nextcloudBaseFromUrl,
  pcloudRegionOf, sameUrl, providerLabel,
} from "./storage-providers";
import { t } from "@/lib/utils/i18n";

/**
 * The English text a user actually reads for a message key.
 *
 * The card copy moved into the locale catalogues, so checking `p.descKey` would only
 * check a key name — and this test exists because the GitHub card once advertised Gitea
 * and GitLab, which is a claim in the TEXT. `t()` resolves through the same catalogue the
 * extension ships (test/setup.ts serves the real en/messages.json), and an unresolved key
 * comes back as itself, which would make every assertion below vacuously true.
 */
function en(key: string): string {
  const msg = t(key);
  expect(msg).not.toBe(key);
  return msg;
}

const KOOFR = "https://app.koofr.net/dav/Koofr";
const FASTMAIL = "https://myfiles.fastmail.com";
const PCLOUD_EU = "https://ewebdav.pcloud.com";
const PCLOUD_US = "https://webdav.pcloud.com";

describe("webdavUrlForCard", () => {
  it("pins a fixed-endpoint preset regardless of what the card held before", () => {
    expect(webdavUrlForCard("koofr", "")).toBe(KOOFR);
    expect(webdavUrlForCard("koofr", "https://stale.example.com")).toBe(KOOFR);
    expect(webdavUrlForCard("fastmail", "")).toBe(FASTMAIL);
  });

  it("keeps a region the card was already on, else defaults to EU", () => {
    expect(webdavUrlForCard("pcloud", PCLOUD_US)).toBe(PCLOUD_US);
    expect(webdavUrlForCard("pcloud", `${PCLOUD_US}/`)).toBe(`${PCLOUD_US}/`); // trailing slash still matches
    expect(webdavUrlForCard("pcloud", "")).toBe(PCLOUD_EU);
    expect(webdavUrlForCard("pcloud", KOOFR)).toBe(PCLOUD_EU); // another card's URL is not a region
  });

  it("keeps a files-DAV URL for Nextcloud but rejects a foreign endpoint", () => {
    const nc = nextcloudUrl("cloud.example.com", "ben");
    expect(webdavUrlForCard("nextcloud", nc)).toBe(nc);
    expect(webdavUrlForCard("nextcloud", KOOFR)).toBe("");
    expect(webdavUrlForCard("nextcloud", "")).toBe("");
  });

  it("restores the custom card's own URL as typed", () => {
    expect(webdavUrlForCard("webdav", "https://nas.example.com/dav/")).toBe("https://nas.example.com/dav/");
    expect(webdavUrlForCard("webdav", "")).toBe("");
  });

  // The bug this guards: every WebDAV card shares one config slot, so switching
  // cards used to blank the shared fields. Leaving a card and coming back must
  // return that card's own endpoint, never the one in between.
  it("round-trips a preset across a detour through another card", () => {
    const parked = webdavUrlForCard("koofr", "");
    const detour = webdavUrlForCard("fastmail", "");
    expect(detour).not.toBe(parked);
    expect(webdavUrlForCard("koofr", parked)).toBe(KOOFR);
  });
});

describe("providerFromConfig", () => {
  it("maps the non-WebDAV backends straight through", () => {
    expect(providerFromConfig("gdrive", undefined)).toBe("gdrive");
    expect(providerFromConfig("github", undefined)).toBe("github");
    expect(providerFromConfig(null, undefined)).toBeNull();
  });

  it("recognizes each WebDAV preset from its saved URL", () => {
    expect(providerFromConfig("webdav", KOOFR)).toBe("koofr");
    expect(providerFromConfig("webdav", `${KOOFR}/`)).toBe("koofr");
    expect(providerFromConfig("webdav", FASTMAIL)).toBe("fastmail");
    expect(providerFromConfig("webdav", PCLOUD_EU)).toBe("pcloud");
    expect(providerFromConfig("webdav", PCLOUD_US)).toBe("pcloud");
    expect(providerFromConfig("webdav", nextcloudUrl("cloud.example.com", "ben"), "ben")).toBe("nextcloud");
  });

  // #51. The Nextcloud card rebuilds its URL from the username whenever either field
  // changes, so it may only claim a config whose URL it would build itself. An app password
  // made while signed in with an email address needs the email as the username, while the
  // files path still has to carry the plain account name: only the WebDAV card can hold that.
  it("leaves a files-DAV URL on the WebDAV card when the username isn't the one in its path", () => {
    const url = "https://cloud.disroot.org/remote.php/dav/files/someone/";
    expect(providerFromConfig("webdav", url, "someone@disroot.org")).toBe("webdav");
    expect(providerFromConfig("webdav", url, "someone")).toBe("nextcloud");
    expect(providerFromConfig("webdav", url, undefined)).toBe("webdav");
  });

  it("leaves a files-DAV URL into a subfolder on the WebDAV card", () => {
    // The Nextcloud card has no field for the folder and would drop it on the next edit.
    expect(providerFromConfig("webdav", "https://cloud.example.com/remote.php/dav/files/ben/Sync/", "ben")).toBe("webdav");
  });

  it("still recognises a Nextcloud setup by an email-address username it built itself", () => {
    const url = nextcloudUrl("cloud.example.com/nextcloud", "ben@example.com");
    expect(providerFromConfig("webdav", url, "ben@example.com")).toBe("nextcloud");
  });

  it("falls back to the generic card for an unknown or empty URL", () => {
    expect(providerFromConfig("webdav", "https://nas.example.com/dav/")).toBe("webdav");
    expect(providerFromConfig("webdav", "")).toBe("webdav");
    expect(providerFromConfig("webdav", undefined)).toBe("webdav");
  });

  // The "active" badge reads this off the SAVED config, so a saved Koofr setup has
  // to keep resolving to Koofr while another card is merely selected.
  it("is stable for a saved preset — the selection can't move it", () => {
    expect(providerFromConfig("webdav", KOOFR)).toBe("koofr");
    expect(providerFromConfig("webdav", KOOFR)).toBe("koofr");
  });
});

describe("nextcloud URL round-trip", () => {
  it("preserves a subdirectory install", () => {
    const url = nextcloudUrl("cloud.example.com/nextcloud", "ben");
    expect(nextcloudBaseFromUrl(url)).toBe("cloud.example.com/nextcloud");
  });

  it("strips the scheme and trailing slashes from the base", () => {
    expect(nextcloudUrl("https://cloud.example.com/", "ben"))
      .toBe("https://cloud.example.com/remote.php/dav/files/ben/");
  });

  it("encodes a username with an @ (email logins)", () => {
    expect(nextcloudUrl("cloud.example.com", "ben@example.com"))
      .toContain("files/ben%40example.com/");
  });

  it("returns empty for a blank base rather than a bare https:// URL", () => {
    expect(nextcloudUrl("", "ben")).toBe("");
    expect(nextcloudUrl("   ", "ben")).toBe("");
  });
});

describe("sameUrl / pcloudRegionOf", () => {
  it("compares case- and trailing-slash-insensitively", () => {
    expect(sameUrl("https://A.example.com/", "https://a.example.com")).toBe(true);
    expect(sameUrl("https://a.example.com", "https://b.example.com")).toBe(false);
  });

  it("reads the pCloud region back, defaulting to EU", () => {
    expect(pcloudRegionOf(PCLOUD_US)).toBe("us");
    expect(pcloudRegionOf(PCLOUD_EU)).toBe("eu");
    expect(pcloudRegionOf(undefined)).toBe("eu");
    expect(pcloudRegionOf(KOOFR)).toBe("eu");
  });
});

describe("providerCards", () => {
  const ids = (tag: string) => providerCards(tag).map((p) => p.id);

  it("leads with Google Drive in every language but Simplified Chinese", () => {
    for (const tag of ["en", "hu", "de", "es", "it", "ru", "zh-TW"]) {
      expect(ids(tag)).toEqual(PROVIDERS.map((p) => p.id));
    }
    expect(ids(t("locale_bcp47"))[0]).toBe("gdrive"); // the suite renders English
  });

  it("puts Nutstore first for Simplified Chinese and keeps the rest in order", () => {
    const zh = ids("zh-CN");
    expect(zh[0]).toBe("jianguoyun");
    expect(zh.slice(1)).toEqual(PROVIDERS.map((p) => p.id).filter((id) => id !== "jianguoyun"));
  });
});

describe("providerById", () => {
  it("throws on an unknown id instead of returning undefined", () => {
    expect(() => providerById("nope" as never)).toThrow(/Unknown provider id/);
  });
});

describe("provider cards only name hosts the backend can actually reach", () => {
  // The GitHub card used to read "GitHub / Gitea / GitLab" while the backend hardcodes
  // api.github.com and BackendConfig.github has no base-URL field. A user who believed
  // the label pasted a self-hosted instance's token, which was then sent to GitHub, and
  // got back a misleading "Invalid token. Check it hasn't expired".
  it("does not advertise Gitea or GitLab on the GitHub card", () => {
    const github = providerById("github");
    expect(github.label).toBe("GitHub");
    expect(`${github.label} ${en(github.descKey)}`).not.toMatch(/gitea|gitlab/i);
  });

  it("names Gitea and Forgejo only on their own card, and no Git host Konode can't reach", () => {
    // Gitea and Forgejo have a card of their own since #32, with their own config block,
    // so naming them there is true. Anywhere else it is the old mistake again, and GitLab,
    // Bitbucket and Codeberg are reached by no card at all.
    for (const p of PROVIDERS) {
      const copy = `${p.label} ${en(p.descKey)} ${p.noteKey ? en(p.noteKey) : ""}`;
      expect(copy).not.toMatch(/gitlab|bitbucket|codeberg/i);
      if (p.id !== "gitea") expect(copy).not.toMatch(/gitea|forgejo/i);
    }
    expect(providerById("gitea").backend).toBe("gitea");
  });
});

describe("providerLabel", () => {
  it("leaves brand names alone and reads the catch-all WebDAV card's name from the catalogue", () => {
    // "(other)" stayed English in every language until QA AR (2026-10-26).
    expect(providerLabel(providerById("koofr"))).toBe("Koofr");
    expect(providerLabel(providerById("jianguoyun"))).toBe("Nutstore / 坚果云");
    expect(providerById("webdav").labelKey).toBe("provider_webdav_other");
    expect(providerLabel(providerById("webdav"))).toBe(en("provider_webdav_other"));
  });
});

describe("the Dropbox card (1.7.0)", () => {
  it("is a sign-in card on the dropbox backend, next to Drive, and round-trips from the config", () => {
    const p = providerById("dropbox");
    expect(p).toMatchObject({ backend: "dropbox", label: "Dropbox", signIn: true });
    expect(providerById("gdrive").signIn).toBe(true);
    expect(PROVIDERS.filter((x) => x.signIn).map((x) => x.id)).toEqual(["gdrive", "dropbox"]);
    expect(providerCards("en").map((x) => x.id).slice(0, 2)).toEqual(["gdrive", "dropbox"]);
    expect(providerFromConfig("dropbox", undefined)).toBe("dropbox");
    en(p.descKey);
    en(p.hintKey);
    // Sign-in cards have nothing to type, so none of the WebDAV shapes may apply.
    expect(p.fixedUrl ?? p.regions ?? p.needsHost ?? p.custom).toBeUndefined();
  });

  it("can reach the Dropbox API through the manifest's optional hosts", async () => {
    const { backendOrigins, storageName } = await import("@/lib/sync/sync-engine");
    const cfg = { type: "dropbox" as const, label: "Dropbox", enabled: true };
    expect(backendOrigins(cfg)).toEqual(["https://api.dropboxapi.com/*", "https://content.dropboxapi.com/*"]);
    expect(storageName(cfg)).toBe("Dropbox");
    const { readFileSync } = await import("node:fs");
    const manifest = JSON.parse(readFileSync("public/manifest.json", "utf8"));
    // Optional `https://*/*` covers both: asked for at sign-in, never at install.
    expect(manifest.optional_host_permissions).toContain("https://*/*");
    expect(manifest.host_permissions.join(" ")).not.toMatch(/dropbox/);
  });
});

describe("the S3-compatible card (#52)", () => {
  it("is a host card on the s3 backend, before the WebDAV catch-all, with a translated name", () => {
    const p = providerById("s3");
    expect(p).toMatchObject({ backend: "s3", needsHost: true, labelKey: "provider_s3_label" });
    expect(providerLabel(p)).toBe(en("provider_s3_label"));
    en(p.descKey);
    en(p.hintKey);
    en(p.noteKey!);
    const ids = PROVIDERS.map((x) => x.id);
    expect(ids.indexOf("s3")).toBe(ids.indexOf("webdav") - 1);
    expect(providerFromConfig("s3", undefined)).toBe("s3");
    // The WebDAV shapes would draw WebDAV fields; the S3 block keys on the backend.
    expect(p.fixedUrl ?? p.regions ?? p.custom ?? p.signIn).toBeUndefined();
  });

  it("asks for the bucket's own origin, which carries the bucket under virtual-hosted addressing", async () => {
    const { backendOrigins, storageName } = await import("@/lib/sync/sync-engine");
    const cfg = (s3: Record<string, unknown>) => ({ type: "s3" as const, label: "S3", enabled: true, s3 });
    const minio = cfg({ endpoint: "https://minio.example.com:9000", bucket: "sync" });
    expect(backendOrigins(minio)).toEqual(["https://minio.example.com:9000/*"]);
    expect(storageName(minio)).toBe("minio.example.com:9000");
    const aws = cfg({ endpoint: "", region: "eu-west-1", bucket: "sync" });
    expect(backendOrigins(aws)).toEqual(["https://sync.s3.eu-west-1.amazonaws.com/*"]);
    // No bucket yet: nothing to ask for.
    expect(backendOrigins(cfg({ endpoint: "https://minio.example.com" }))).toEqual([]);
  });
});
