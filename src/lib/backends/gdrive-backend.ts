import { peerDeviceId } from "@/lib/types";
import type { IBackend, BackendConfig, DataType, ListedFile, PeerFile, PeerPull, SyncPacket } from "@/lib/types";
import { withRetry, HttpError, rateLimitMessage, timedFetch } from "@/lib/utils/retry";
import { logger } from "@/lib/utils/logger";
import { getAccessToken, getStoredGDriveUser } from "./gdrive-oauth";
import { clearUploadChecksums, getLastDriveFolder, setLastDriveFolder } from "@/lib/utils/storage";

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const FOLDER_MIME = "application/vnd.google-apps.folder";

/** The folder Konode syncs into when the config names none: the one every build before
 *  #139 used, so an existing group stays where it is. */
export const DEFAULT_DRIVE_FOLDER = "Konode";

/**
 * The name of the Drive folder a config syncs into (#139). A folder at the top of the
 * user's Drive, found and created by its name, which is how a second browser profile on the
 * same Google account gets a group of its own ("Konode Work") instead of joining the one
 * every profile used to share. Blank means the default.
 *
 * A NAME and not a path: "/" is an ordinary character in a Drive name, and nesting groups
 * inside each other would put every other group in the bin with the default one's folder.
 */
export function driveFolderName(g: BackendConfig["gdrive"] | undefined): string {
  const name = g?.folder?.trim();
  return name ? name : DEFAULT_DRIVE_FOLDER;
}

/**
 * Where a Drive config writes, for the sync engine's destination tag and peer-file scope.
 * A pinned `folderId` (the "Drive Folder ID" field of older builds) wins, as it does in
 * `resolveFolder`. The default folder is `null`, so the tag of every device set up before
 * #139 (`gdrive:default`) is what it was, and the update re-uploads nothing.
 */
export function driveDestination(g: BackendConfig["gdrive"] | undefined): string | null {
  if (g?.folderId) return g.folderId;
  const name = driveFolderName(g);
  return name === DEFAULT_DRIVE_FOLDER ? null : `name:${name}`;
}

/** A value for a Drive query's single-quoted string: a backslash and a quote escaped, so a
 *  folder named "Anna's" is a name and not the end of the query. */
function driveQuoted(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/**
 * The names of the Drive folders Konode can see, for setup to offer (#139). Under the
 * drive.file scope that is the folders Konode created and nothing else, so each one is a
 * folder some device of this account synced into. Duplicates of a name (two devices
 * creating it at once) are one entry, and the default comes first.
 */
export async function listDriveFolders(): Promise<string[]> {
  return withRetry(async () => {
    const token = await getAccessToken(false);
    const q = encodeURIComponent(`mimeType='${FOLDER_MIME}' and trashed=false`);
    const res = await timedFetch(`${DRIVE_API}/files?q=${q}&fields=files(name)&pageSize=100`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!res.ok) throw new HttpError(res.status, `Drive folder list failed: ${res.status}`);
    const names = new Set(
      (((await res.json()).files ?? []) as Array<{ name?: string }>)
        .map((f) => f.name?.trim() ?? "")
        .filter((n) => n !== "")
    );
    return [...names].sort((a, b) =>
      a === DEFAULT_DRIVE_FOLDER ? -1 : b === DEFAULT_DRIVE_FOLDER ? 1 : a.localeCompare(b)
    );
  });
}

/** The subset of a Drive file we need in order to choose between duplicates. */
export interface DriveFileRef {
  id: string;
  createdTime?: string;
}

/**
 * Pick ONE match deterministically when Drive returns several.
 *
 * Drive has no atomic create-if-absent, so two devices connecting for the first time at
 * the same moment both see nothing and both create a "Konode" folder; a retried upload
 * whose create response was lost can likewise leave two files with the same name (Drive
 * permits duplicate names within a folder).
 *
 * Taking files[0] meant devices could settle on DIFFERENT duplicates and then sync into
 * separate folders forever, each convinced it was the only device. Duplicates can't always
 * be prevented, but agreeing on which one wins can — and that turns a permanent split into
 * something the group converges out of. Oldest first, id as the tie-break: stable across
 * devices and across calls. createdTime is RFC 3339, so a lexicographic compare is
 * chronological; without it the id alone is still deterministic.
 */
export function pickCanonical<T extends DriveFileRef>(files: T[]): T | undefined {
  return [...files].sort(
    (a, b) => (a.createdTime ?? "").localeCompare(b.createdTime ?? "") || a.id.localeCompare(b.id)
  )[0];
}

export interface GDriveUserInfo {
  email: string;
  displayName: string;
  photoUrl?: string;
}

export class GDriveBackend implements IBackend {
  readonly type = "gdrive" as const;
  private folderId: string | null = null;

  constructor(private config: BackendConfig) {}

  isConfigured(): boolean { return true; }

  /** Valid access token, refreshing via the stored refresh token when needed. */
  async getToken(interactive = false): Promise<string> {
    return getAccessToken(interactive);
  }

  // signIn()/signOut() used to live here and nothing ever called them: the UI drives
  // sign-in through `interactiveSignIn` and sign-out through `clearGDriveSession`, both
  // from gdrive-oauth directly, because neither needs a backend instance. Two paths to
  // one action is how they drift, and these had already drifted — signOut() wrote an
  // Activity entry the path people actually use never wrote.

  async getSignedInUser(): Promise<GDriveUserInfo | null> {
    return getStoredGDriveUser();
  }

  private async authHeaders(): Promise<HeadersInit> {
    const token = await this.getToken(false);
    return { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  }

  /** The configured folder's name (#139), "Konode" unless the user chose another. */
  private get folderName(): string {
    return driveFolderName(this.config.gdrive);
  }

  async connect(): Promise<void> {
    this.folderId = await this.ensureFolder();
    logger.info("GDrive.connect", `Folder "${this.folderName}", ID: ${this.folderId}`);
  }

  async disconnect(): Promise<void> { this.folderId = null; }

  /** Every non-trashed folder of the configured name this app can see. Anywhere in the
   *  Drive, not only at its top, as before #139: a user who moved the folder into another
   *  one keeps syncing into it. */
  private async findFolders(h: HeadersInit): Promise<DriveFileRef[]> {
    const q = encodeURIComponent(`name='${driveQuoted(this.folderName)}' and mimeType='${FOLDER_MIME}' and trashed=false`);
    // connect() runs this on every sync, and it was the one Drive call outside withRetry, so
    // a single transient 500 failed the whole cycle and put an error in the Activity log.
    return withRetry(async () => {
      const res = await timedFetch(`${DRIVE_API}/files?q=${q}&fields=files(id,name,createdTime)`, { headers: h });
      if (!res.ok) throw new HttpError(res.status, `Drive folder lookup failed: ${res.status}`);
      return ((await res.json()).files ?? []) as DriveFileRef[];
    });
  }

  private async ensureFolder(): Promise<string> {
    const id = await this.resolveFolder();
    await this.noteResolvedFolder(id);
    return id;
  }

  /**
   * Remember which folder we resolved, and if it MOVED, forget what we think we uploaded.
   *
   * `destinationTag()` in the sync engine is built from the CONFIG, and Drive's folder
   * isn't in the config — it's found by lookup. So the tag is blind to a change here, and
   * a device that started writing into a different folder kept its upload checksums and
   * left the new folder EMPTY while reporting a clean sync. That is precisely the failure
   * the destination tag exists to prevent, in the one case it cannot see.
   *
   * Reachable, and the duplicate-folder warning actively invites it: told that "the empty
   * duplicate can be deleted in Drive", a user who trashes the wrong one sends this device
   * to a brand-new folder it would then never populate.
   *
   * Only flushes when there WAS a previous folder and it differs — a first run has no
   * checksums to invalidate. The key is the engine's, which is a small reach from a
   * backend; the alternative was an IBackend method threaded through the tag, for one
   * backend that needs it.
   *
   * Since #139 the user can also move the device on purpose, by naming another folder. The
   * old folder is left exactly as it was, peers' files and restore points included: they
   * may be another group's, or wanted for something else, and only this device moved.
   */
  private async noteResolvedFolder(id: string): Promise<void> {
    const previous = await getLastDriveFolder();
    if (previous === id) return;
    await setLastDriveFolder(id);
    if (previous) {
      logger.warn(
        "GDrive",
        `Now syncing into the Drive folder "${this.folderName}": re-uploading this device's files there. The previous folder is left as it was.`
      );
      await clearUploadChecksums();
    }
  }

  private async resolveFolder(): Promise<string> {
    const h = await this.authHeaders();
    const configured = this.config.gdrive?.folderId;
    if (configured) return configured;

    const found = await this.findFolders(h);
    if (found.length > 1) {
      logger.warn(
        "GDrive.ensureFolder",
        `${found.length} folders named "${this.folderName}" exist in this Drive; using the oldest. You can delete the extras.`
      );
    }
    const existing = pickCanonical(found);
    if (existing) return existing.id;

    // At the top of the Drive (no `parents`), where Drive puts a new file by default.
    const create = await timedFetch(`${DRIVE_API}/files`, {
      method: "POST", headers: h,
      body: JSON.stringify({ name: this.folderName, mimeType: FOLDER_MIME }),
    });
    if (!create.ok) throw new HttpError(create.status, `Drive folder create failed: ${create.status}`);
    const created = await create.json();
    if (!created.id) throw new Error("Drive folder create returned no id");

    // Re-resolve. Another device setting up at the same moment saw an empty Drive too and
    // created its own folder; if we each kept the one we made, the group would be split
    // from the very first sync. Applying the same rule on both sides lands them together.
    // The losing folder is deliberately left alone: it is the user's Drive, and quietly
    // trashing something on a heuristic is not this code's call. The warning says so.
    const winner = pickCanonical(await this.findFolders(h));
    if (winner && winner.id !== created.id) {
      logger.warn(
        "GDrive.ensureFolder",
        `Another device created the "${this.folderName}" folder at the same time; using the older one. The empty duplicate can be deleted in Drive.`
      );
      return winner.id;
    }
    return created.id as string;
  }

  async upload(packet: SyncPacket): Promise<void> {
    await withRetry(async () => {
      const folderId = this.folderId ?? (await this.ensureFolder());
      const h = await this.authHeaders();
      const token = await this.getToken(false);
      const filename = `konode_${packet.data_type}_${packet.device_id}.json`;
      const content = JSON.stringify(packet, null, 2);
      // Was an inline copy of findFileId; routed through it so the duplicate handling
      // lives in exactly one place.
      const existingId = await this.findFileId(filename, folderId, h);
      if (existingId) {
        const res = await timedFetch(`${UPLOAD_API}/files/${existingId}?uploadType=media`, {
          method: "PATCH",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: content,
        });
        if (!res.ok) throw new HttpError(res.status, `Drive update failed: ${res.status}`);
      } else {
        // Drive's multipart upload expects multipart/related (metadata part then
        // media part) — a FormData multipart/form-data body is silently ignored
        // for metadata, landing the file outside the folder / with no name.
        const boundary = `konode_${packet.checksum}_${packet.device_id.slice(0, 8)}`;
        const metadata = JSON.stringify({ name: filename, parents: [folderId], mimeType: "application/json" });
        const body =
          `--${boundary}\r\n` +
          `Content-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
          `--${boundary}\r\n` +
          `Content-Type: application/json\r\n\r\n${content}\r\n` +
          `--${boundary}--`;
        const res = await timedFetch(`${UPLOAD_API}/files?uploadType=multipart`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` },
          body,
        });
        if (!res.ok) throw new HttpError(res.status, `Drive create failed: ${res.status}`);
      }
      logger.info("GDrive.upload", `${packet.data_type} → ${filename}`);
    });
  }

  async downloadAll(data_type: DataType, excludeDeviceId?: string): Promise<SyncPacket[]> {
    return (await this.downloadChanged(data_type, excludeDeviceId ?? "", {})).fetched.map((f) => f.packet);
  }

  /**
   * Every peer file, minus the ones whose `md5Checksum` still equals the one in `known`
   * (#96). The checksum comes with the listing, which is fetched anyway, and it is over the
   * file's bytes, so an equal one is equal content (`exact`). A file the listing gives no
   * checksum for is always downloaded.
   */
  async downloadChanged(data_type: DataType, excludeDeviceId: string, known: Record<string, string>): Promise<PeerPull> {
    return withRetry(async () => {
      const folderId = this.folderId ?? (await this.ensureFolder());
      const h = await this.authHeaders();
      const q = encodeURIComponent(`name contains 'konode_${data_type}_' and '${folderId}' in parents and trashed=false`);
      const listRes = await timedFetch(`${DRIVE_API}/files?q=${q}&fields=files(id,name,modifiedTime,md5Checksum)&orderBy=modifiedTime desc`, { headers: h, cache: "no-store" });
      if (!listRes.ok) throw new HttpError(listRes.status, `Drive list failed: ${listRes.status}`);
      const { files } = await listRes.json();
      if (!files?.length) return { fetched: [], unchanged: [] };
      // Every peer file (newest first), minus our own, and at most ONE file per device.
      //
      // Both filters are about Drive in particular. `contains` is a loose token match, the
      // reason listFiles below narrows to a real startsWith, so a name that merely shares
      // the words can answer this query. A restore point is rejected later by the checksum
      // guard, but only after being downloaded and complained about, once per sync. And
      // Drive keys files by id, not by name, so one folder can legitimately hold
      // two files called konode_<type>_<device>.json: an upload that created where it
      // should have patched, or two writes racing. This list is newest-first by
      // modifiedTime, so a device's first sighting is its current file and any later one is
      // a stale copy. Untouched, that copy came back as a SECOND peer for the same device
      // and, folded in last, was the one that won. The device-keyed caches now refuse an
      // older entry on their own, but a stale bookmark tree has no business being merged in
      // the first place, and neither has the download it costs.
      const seen = new Set<string>();
      const fetched: PeerPull["fetched"] = [];
      const unchanged: PeerFile[] = [];
      for (const f of files as Array<{ id: string; name: string; md5Checksum?: string }>) {
        const deviceId = f.name ? peerDeviceId(f.name, data_type) : null;
        if (!deviceId || deviceId === excludeDeviceId || seen.has(deviceId)) continue;
        seen.add(deviceId);
        const file: PeerFile = { device_id: deviceId, marker: f.md5Checksum || null, exact: true };
        if (file.marker && known[deviceId] === file.marker) {
          unchanged.push(file);
          continue;
        }
        const r = await timedFetch(`${DRIVE_API}/files/${f.id}?alt=media`, { headers: h, cache: "no-store" });
        if (!r.ok) {
          // See the note in webdav-backend: a peer we can't fetch silently vanished from
          // the sync while it still reported success.
          logger.warn(
            "GDrive.downloadAll",
            `Couldn't download ${f.name} (HTTP ${r.status}) — that device is left out of this sync`
          );
          continue;
        }
        try {
          fetched.push({ packet: JSON.parse(await r.text()) as SyncPacket, file });
        } catch {
          logger.warn("GDrive.downloadAll", `Skipping unreadable sync file: ${f.name}`);
        }
      }
      return { fetched, unchanged };
    });
  }

  private async findFileId(name: string, folderId: string, h: HeadersInit): Promise<string | null> {
    const q = encodeURIComponent(`name='${name}' and '${folderId}' in parents and trashed=false`);
    const res = await timedFetch(`${DRIVE_API}/files?q=${q}&fields=files(id,createdTime)`, { headers: h });
    if (!res.ok) throw new HttpError(res.status, `Drive lookup failed: ${res.status}`);
    const files = ((await res.json()).files ?? []) as DriveFileRef[];
    if (files.length > 1) {
      // A retried upload whose create response was lost can leave two files with the same
      // name. Always updating the same one keeps a single file authoritative, instead of
      // writing alternately into both and leaving peers to read whichever they pick.
      logger.warn("GDrive", `${files.length} copies of ${name} in the "${this.folderName}" folder; updating the oldest.`);
    }
    return pickCanonical(files)?.id ?? null;
  }

  async putFile(name: string, content: string): Promise<void> {
    await withRetry(async () => {
      const folderId = this.folderId ?? (await this.ensureFolder());
      const h = await this.authHeaders();
      const token = await this.getToken(false);
      const existingId = await this.findFileId(name, folderId, h);
      if (existingId) {
        const res = await timedFetch(`${UPLOAD_API}/files/${existingId}?uploadType=media`, {
          method: "PATCH",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: content,
        });
        if (!res.ok) throw new HttpError(res.status, `Drive update failed: ${res.status}`);
      } else {
        const boundary = `konode_snap_${name.length}_${content.length}`;
        const metadata = JSON.stringify({ name, parents: [folderId], mimeType: "application/json" });
        const body =
          `--${boundary}\r\n` +
          `Content-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
          `--${boundary}\r\n` +
          `Content-Type: application/json\r\n\r\n${content}\r\n` +
          `--${boundary}--`;
        const res = await timedFetch(`${UPLOAD_API}/files?uploadType=multipart`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": `multipart/related; boundary=${boundary}` },
          body,
        });
        if (!res.ok) throw new HttpError(res.status, `Drive create failed: ${res.status}`);
      }
    });
  }

  async getFile(name: string): Promise<string | null> {
    return withRetry(async () => {
      const folderId = this.folderId ?? (await this.ensureFolder());
      const h = await this.authHeaders();
      const id = await this.findFileId(name, folderId, h);
      if (!id) return null;
      const r = await timedFetch(`${DRIVE_API}/files/${id}?alt=media`, { headers: h, cache: "no-store" });
      if (r.status === 404) return null;
      if (!r.ok) throw new HttpError(r.status, `Drive GET failed: ${r.status}`);
      return r.text();
    });
  }

  async listFiles(prefix: string): Promise<string[]> {
    return withRetry(async () => {
      const folderId = this.folderId ?? (await this.ensureFolder());
      const h = await this.authHeaders();
      // Drive's `contains` is a loose token match, so filter to a real startsWith below.
      const q = encodeURIComponent(`name contains '${prefix}' and '${folderId}' in parents and trashed=false`);
      const res = await timedFetch(`${DRIVE_API}/files?q=${q}&fields=files(name)`, { headers: h, cache: "no-store" });
      if (!res.ok) throw new HttpError(res.status, `Drive list failed: ${res.status}`);
      const { files } = await res.json();
      return ((files ?? []) as Array<{ name: string }>).map(f => f.name).filter(n => n.startsWith(prefix));
    });
  }

  async listFilesWithTimes(prefix: string): Promise<ListedFile[]> {
    return withRetry(async () => {
      const folderId = this.folderId ?? (await this.ensureFolder());
      const h = await this.authHeaders();
      const q = encodeURIComponent(`name contains '${prefix}' and '${folderId}' in parents and trashed=false`);
      const res = await timedFetch(`${DRIVE_API}/files?q=${q}&fields=files(name,modifiedTime)`, { headers: h, cache: "no-store" });
      if (!res.ok) throw new HttpError(res.status, `Drive list failed: ${res.status}`);
      const { files } = await res.json();
      return ((files ?? []) as Array<{ name: string; modifiedTime?: string }>)
        .filter(f => f.name.startsWith(prefix))
        .map(f => {
          const t = f.modifiedTime ? Date.parse(f.modifiedTime) : NaN;
          return { name: f.name, modified: Number.isNaN(t) ? null : t };
        });
    });
  }

  async deleteFile(name: string): Promise<void> {
    await withRetry(async () => {
      const folderId = this.folderId ?? (await this.ensureFolder());
      const h = await this.authHeaders();
      const id = await this.findFileId(name, folderId, h);
      if (!id) return;
      const res = await timedFetch(`${DRIVE_API}/files/${id}`, { method: "DELETE", headers: h });
      if (!res.ok && res.status !== 404) throw new HttpError(res.status, `Drive DELETE failed: ${res.status}`);
    });
  }


  async testConnection(): Promise<{ ok: boolean; message: string }> {
    try {
      const stored = await this.getSignedInUser();
      if (!stored) return { ok: false, message: "Not signed in to Google Drive yet." };
      // Actually CALL Drive. This used to report success from stored session data alone,
      // so a revoked grant or a dead refresh token still answered "Connected as …" — a
      // connection test that never touched the connection. getToken() renews via the
      // refresh token first, and throws a clear message if that no longer works.
      const token = await this.getToken(false);
      const res = await timedFetch(`${DRIVE_API}/about?fields=user`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        return { ok: false, message: "Google rejected the saved access. Sign in again." };
      }
      if (res.status === 429) return { ok: false, message: rateLimitMessage("Google Drive") };
      if (!res.ok) return { ok: false, message: `Drive check failed (HTTP ${res.status})` };
      const d = await res.json();
      const name = d.user?.displayName ?? stored.displayName;
      const email = d.user?.emailAddress ?? stored.email;
      return { ok: true, message: `Connected as ${name}${email ? ` (${email})` : ""}` };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : "Connection failed" };
    }
  }
}
