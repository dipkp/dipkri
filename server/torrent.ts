import WebTorrent from "webtorrent";
import { spawn, execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import config from "./config.ts";
// @ts-ignore
import ffmpegStatic from "ffmpeg-static";
// @ts-ignore
import ffprobeStatic from "ffprobe-static";

function getFfmpegPath(): string {
  return (ffmpegStatic as any)?.default || (ffmpegStatic as any) || "ffmpeg";
}

function getFfprobePath(): string {
  return (ffprobeStatic as any)?.path || (ffprobeStatic as any)?.default?.path || "ffprobe";
}

const AUDIO_CACHE_DIR = path.join(os.tmpdir(), "watchparty_audio_cache");
if (!fs.existsSync(AUDIO_CACHE_DIR)) {
  try {
    fs.mkdirSync(AUDIO_CACHE_DIR, { recursive: true });
  } catch { }
}

const TORRENT_META_DIR = path.join(os.tmpdir(), "watchparty_torrent_meta");
if (!fs.existsSync(TORRENT_META_DIR)) {
  try {
    fs.mkdirSync(TORRENT_META_DIR, { recursive: true });
  } catch { }
}

interface AudioCacheState {
  filePath: string;
  complete: boolean;
  process?: any;
}
const audioTranscodeMap = new Map<string, AudioCacheState>();


// Singleton WebTorrent client for server-side torrent streaming
let torrentClient: WebTorrent.Instance | null = null;

function getClient(): WebTorrent.Instance {
  if (!torrentClient) {
    torrentClient = new WebTorrent({
      maxConns: config.TORRENT_MAX_CONNS,
    });
    try {
      (torrentClient as any).throttleUpload?.(config.TORRENT_UPLOAD_KBPS * 1024);
    } catch { }
    torrentClient.on("error", (err: any) => {
      console.warn("[WebTorrent Server Error]:", err?.message || err);
    });
  }
  return torrentClient;
}

function canSpawnFfmpeg(): boolean {
  return activeStreamProcs.size < config.MAX_CONCURRENT_FFMPEG;
}

// Per-client stream tracker: key = `${clientIp}:${infoHash}:${endpoint}` (endpoint = "stream" or "audio")
// Allows killing stale FFmpeg from same client seeking on same torrent
const clientStreamMap = new Map<string, ReturnType<typeof spawn>>();

function killClientStream(clientIp: string, infoHash: string, endpoint: string): void {
  const key = `${clientIp}:${infoHash}:${endpoint}`;
  const proc = clientStreamMap.get(key);
  if (proc) {
    killFfmpegGracefully(proc);
    clientStreamMap.delete(key);
  }
}

function registerClientStream(clientIp: string, infoHash: string, endpoint: string, proc: ReturnType<typeof spawn>): void {
  const key = `${clientIp}:${infoHash}:${endpoint}`;
  const existing = clientStreamMap.get(key);
  if (existing) {
    killFfmpegGracefully(existing);
  }
  clientStreamMap.set(key, proc);
}

function unregisterClientStream(clientIp: string, infoHash: string, endpoint: string, proc: ReturnType<typeof spawn>): void {
  const key = `${clientIp}:${infoHash}:${endpoint}`;
  const current = clientStreamMap.get(key);
  if (current === proc) {
    clientStreamMap.delete(key);
  }
}

function killFfmpegGracefully(proc: any): void {
  if (!proc) return;
  try {
    if (proc.exitCode === null && !proc.killed) {
      proc.kill("SIGTERM");
    }
  } catch { }
  const timer = setTimeout(() => {
    try {
      if (proc.exitCode === null && !proc.killed) {
        proc.kill("SIGKILL");
      }
    } catch { }
  }, 2000);
  timer.unref?.();
}

// Startup stale-temp sweep for AUDIO_CACHE_DIR and /tmp/webtorrent (non-blocking)
void (async () => {
  const maxAgeMs = config.TORRENT_IDLE_MINUTES * 60_000;
  const now = Date.now();
  for (const dir of [AUDIO_CACHE_DIR, path.join(os.tmpdir(), "webtorrent")]) {
    try {
      const entries = await fs.promises.readdir(dir);
      for (const entry of entries) {
        const full = path.join(dir, entry);
        try {
          const st = await fs.promises.stat(full);
          if (now - st.mtimeMs > maxAgeMs) {
            await fs.promises.rm(full, { recursive: true, force: true });
          }
        } catch { }
      }
    } catch { }
  }
})();

// High-availability BitTorrent and WebTorrent trackers for accelerated peer discovery
const DEFAULT_TRACKERS = [
  "wss://tracker.openwebtorrent.com",
  "wss://tracker.btorrent.xyz",
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://tracker.openbittorrent.com:6969/announce",
  "udp://exodus.desync.com:6969/announce",
  "udp://tracker.cyberia.is:6969/announce",
  "http://tracker.opentrackr.org:1337/announce",
  "https://tracker.tamersunion.org:443/announce",
];

// Map to deduplicate concurrent requests for the same torrent metadata
const pendingTorrents = new Map<string, Promise<WebTorrent.Torrent>>();

// --- Temporary-cache guard ---------------------------------------------------
// WebTorrent writes every streamed piece into os.tmpdir(). On a small Oracle
// disk that adds up fast, so idle torrents are evicted and new streams are
// refused when free space gets critical. Knobs:
//   TORRENT_IDLE_MINUTES  (default 15)  destroy a torrent after N idle minutes
//   TORRENT_MIN_FREE_GB   (default 3)   refuse/evict below this free space
const CACHE_MIN_FREE_GB = Number(process.env.TORRENT_MIN_FREE_GB || 3);
const CACHE_IDLE_MINUTES = config.TORRENT_IDLE_MINUTES;

function freeDiskGB(): number {
  try {
    const statfs = (fs as any).statfsSync;
    if (typeof statfs === "function") {
      const s = statfs(os.tmpdir());
      return (Number(s.bavail) * Number(s.bsize)) / 1e9;
    }
  } catch { }
  return Number.POSITIVE_INFINITY;
}

function touchTorrent(t: any) {
  if (t) t.__lastAccess = Date.now();
}

function destroyCachedTorrent(t: any, reason: string) {
  try {
    console.warn(`[Cache] evict ${t?.infoHash || t?.magnetURI || "torrent"} (${reason})`);
    const hash = t?.infoHash ? String(t.infoHash).toLowerCase() : "";
    if (hash) {
      for (const proc of [...activeStreamProcs]) {
        if ((proc as any).__infoHash === hash) {
          try { proc.kill("SIGKILL"); } catch { }
          activeStreamProcs.delete(proc);
        }
      }
      for (const [key, state] of [...audioTranscodeMap.entries()]) {
        if (key.startsWith(`${hash}:`)) {
          try { state.process?.kill("SIGKILL"); } catch { }
          try { if (fs.existsSync(state.filePath)) fs.unlinkSync(state.filePath); } catch { }
          audioTranscodeMap.delete(key);
        }
      }
      for (const key of [...streamInfoCache.keys()]) {
        if (key.startsWith(`${hash}:`)) {
          streamInfoCache.delete(key);
        }
      }
    }
    t.destroy({ destroyStore: true });
    if (hash) {
      const metaFile = path.join(TORRENT_META_DIR, `${hash}.torrent`);
      try {
        if (fs.existsSync(metaFile)) fs.unlinkSync(metaFile);
      } catch { }
    }
  } catch { }
}

export function removeTorrent(magnetUriOrHash: string, reason = "room terminated") {
  const client = torrentClient;
  if (!client || client.torrents.length === 0 || !magnetUriOrHash) return;
  try {
    const hash = extractInfoHash(magnetUriOrHash);
    const target = hash
      ? client.torrents.find((t) => t.infoHash && t.infoHash.toLowerCase() === hash.toLowerCase())
      : client.torrents.find((t) => t.magnetURI === magnetUriOrHash);
    if (target) {
      destroyCachedTorrent(target, reason);
    }
  } catch (err) {
    console.warn("removeTorrent error:", err);
  }
}

async function sweepTorrentCache() {
  const client = torrentClient;
  if (!client || client.torrents.length === 0) return;

  const now = Date.now();
  const idleMs = CACHE_IDLE_MINUTES * 60_000;

  for (const t of [...client.torrents]) {
    const active = (t as any).__activeStreams || 0;
    const last = (t as any).__lastAccess || 0;
    if (active <= 0 && last && now - last > idleMs) {
      destroyCachedTorrent(t, "idle");
    }
  }

  // Clean up unused .torrent metadata files regardless of free disk space
  try {
    const metaFiles = fs.readdirSync(TORRENT_META_DIR);
    for (const file of metaFiles) {
      if (!file.endsWith(".torrent")) continue;
      const hash = file.replace(".torrent", "");
      const inClient = client?.torrents.some(t => t.infoHash?.toLowerCase() === hash);
      if (!inClient) {
        try { fs.unlinkSync(path.join(TORRENT_META_DIR, file)); } catch { }
      }
    }
  } catch { }

  // Clean up orphaned files/folders in /tmp/webtorrent not belonging to any active torrent
  try {
    const wtDir = path.join(os.tmpdir(), "webtorrent");
    if (fs.existsSync(wtDir)) {
      const activeNames = new Set<string>();
      for (const t of client.torrents) {
        if (t.name) activeNames.add(t.name);
        for (const f of t.files || []) {
          const topSeg = String((f as any).path || "").split(/[\\/]/)[0];
          if (topSeg) activeNames.add(topSeg);
        }
      }
      for (const entry of fs.readdirSync(wtDir)) {
        if (activeNames.has(entry)) continue;
        const full = path.join(wtDir, entry);
        try {
          const st = fs.statSync(full);
          const ageMs = now - st.mtimeMs;
          // Only delete if old (> 30 min) AND no active torrent uses the name
          // Directory size is not a reliable indicator (always 0/4096)
          if (ageMs > 30 * 60_000) {
            fs.rmSync(full, { recursive: true, force: true });
          }
        } catch { }
      }
    }
  } catch { }

  let free = freeDiskGB();
  if (free >= CACHE_MIN_FREE_GB) return;

  const oldestFirst = [...client.torrents].sort(
    (a: any, b: any) => (a.__lastAccess || 0) - (b.__lastAccess || 0)
  );
  for (const t of oldestFirst) {
    if (free >= CACHE_MIN_FREE_GB) break;
    if (((t as any).__activeStreams || 0) > 0) continue;
    destroyCachedTorrent(t, `low disk (${free.toFixed(1)} GB free)`);
    await new Promise((r) => setTimeout(r, 600));
    free = freeDiskGB();
  }
}

if (!(globalThis as any).__wpCacheSweeper) {
  (globalThis as any).__wpCacheSweeper = setInterval(() => {
    void sweepTorrentCache();
  }, 5 * 60_000);
  (globalThis as any).__wpCacheSweeper.unref?.();
}

// --- audio cache sweeper ------------------------------------------------------
const AUDIO_CACHE_MAX_ENTRIES = 50;
const AUDIO_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24h

if (!(globalThis as any).__audioCacheSweeper) {
  (globalThis as any).__audioCacheSweeper = setInterval(() => {
    const now = Date.now();
    for (const [key, state] of audioTranscodeMap) {
      if (state.complete) {
        try {
          const stat = fs.statSync(state.filePath);
          if (now - stat.mtimeMs > AUDIO_CACHE_MAX_AGE_MS) {
            fs.unlinkSync(state.filePath);
            audioTranscodeMap.delete(key);
          }
        } catch {
          audioTranscodeMap.delete(key);
        }
      } else if (state.process && !state.process.killed) {
        // Incomplete transcode abandoned > 10 min ago
        const startTime = (state.process as any).startTime;
        if (startTime && now - startTime > 10 * 60 * 1000) {
          state.process.kill("SIGKILL");
          try { fs.unlinkSync(state.filePath); } catch { }
          audioTranscodeMap.delete(key);
        }
      }
    }
    // Hard cap: delete oldest complete entries
    if (audioTranscodeMap.size > AUDIO_CACHE_MAX_ENTRIES) {
      const entries = [...audioTranscodeMap.entries()].filter(([, s]) => s.complete);
      entries.sort((a, b) => {
        try {
          return fs.statSync(a[1].filePath).mtimeMs - fs.statSync(b[1].filePath).mtimeMs;
        } catch {
          return 0;
        }
      });
      for (const [key, state] of entries.slice(0, entries.length - AUDIO_CACHE_MAX_ENTRIES)) {
        try { fs.unlinkSync(state.filePath); } catch { }
        audioTranscodeMap.delete(key);
      }
    }
  }, 5 * 60 * 1000).unref();
}


// Export destroyTorrentClient for graceful shutdown
export function destroyTorrentClient() {
  for (const proc of activeStreamProcs) {
    try { proc.kill("SIGKILL"); } catch { }
  }
  activeStreamProcs.clear();
  for (const state of audioTranscodeMap.values()) {
    try { state.process?.kill("SIGKILL"); } catch { }
  }
  audioTranscodeMap.clear();
  pendingTorrents.clear();
  streamInfoCache.clear();
  pendingStreamInfo.clear();
  if (torrentClient) {
    torrentClient.destroy();
    torrentClient = null;
  }
  if ((globalThis as any).__wpCacheSweeper) {
    clearInterval((globalThis as any).__wpCacheSweeper);
    (globalThis as any).__wpCacheSweeper = null;
  }
  if ((globalThis as any).__audioCacheSweeper) {
    clearInterval((globalThis as any).__audioCacheSweeper);
    (globalThis as any).__audioCacheSweeper = null;
  }
}

/**
 * Extracts 40-char hex or 32-char base32 infoHash from a magnet link or raw hash.
 */
function extractInfoHash(magnetUri: string): string | null {
  if (!magnetUri) return null;
  let decoded = magnetUri;
  for (let i = 0; i < 3; i++) {
    if (decoded.includes("%")) {
      try {
        decoded = decodeURIComponent(decoded);
      } catch {
        break;
      }
    } else {
      break;
    }
  }
  const match = decoded.match(/xt=urn:btih:([a-zA-Z0-9]+)/i);
  if (match) {
    return match[1].toLowerCase();
  }
  const hexMatch = decoded.match(/(?:^|[=/?&])([a-fA-F0-9]{40})(?:[&/?#]|$)/);
  if (hexMatch) {
    return hexMatch[1].toLowerCase();
  }
  if (/^[a-fA-F0-9]{40}$/.test(decoded.trim())) {
    return decoded.trim().toLowerCase();
  }
  return null;
}

/**
 * Extracts fileIndex parameter safely from query, raw URL, or encoded params.
 */
function extractFileIndexFromRequest(req: any): number | undefined {
  if (req.query?.fileIndex != null && req.query.fileIndex !== "") {
    const parsed = parseInt(String(req.query.fileIndex), 10);
    if (!isNaN(parsed)) return parsed;
  }
  const fullUrl = req.originalUrl || req.url || "";
  const match = fullUrl.match(/[?&]fileIndex=(\d+)/i) || fullUrl.match(/%26fileIndex%3D(\d+)/i);
  if (match) {
    const parsed = parseInt(match[1], 10);
    if (!isNaN(parsed)) return parsed;
  }
  return undefined;
}

/**
 * Extracts season number safely from query, URL, or dn parameter (e.g. S01E03, season=1).
 */
function extractSeasonFromRequest(req: any): number | undefined {
  if (req.query?.season != null && req.query.season !== "") {
    const parsed = parseInt(String(req.query.season), 10);
    if (!isNaN(parsed)) return parsed;
  }
  const fullUrl = req.originalUrl || req.url || "";
  const match =
    fullUrl.match(/[?&]season=(\d+)/i) ||
    fullUrl.match(/%26season%3D(\d+)/i) ||
    fullUrl.match(/[sS](\d+)[eE]\d+/i) ||
    fullUrl.match(/%20S(\d+)E\d+/i) ||
    fullUrl.match(/\bS(\d+)\b/i);
  if (match) {
    const parsed = parseInt(match[1], 10);
    if (!isNaN(parsed)) return parsed;
  }
  return undefined;
}

/**
 * Extracts episode number safely from query, URL, or dn parameter (e.g. S01E03, episode=3).
 */
function extractEpisodeFromRequest(req: any): number | undefined {
  if (req.query?.episode != null && req.query.episode !== "") {
    const parsed = parseInt(String(req.query.episode), 10);
    if (!isNaN(parsed)) return parsed;
  }
  const fullUrl = req.originalUrl || req.url || "";
  const match =
    fullUrl.match(/[?&]episode=(\d+)/i) ||
    fullUrl.match(/%26episode%3D(\d+)/i) ||
    fullUrl.match(/[sS]\d+[eE](\d+)/i) ||
    fullUrl.match(/%20S\d+E(\d+)/i) ||
    fullUrl.match(/\bE(\d+)\b/i);
  if (match) {
    const parsed = parseInt(match[1], 10);
    if (!isNaN(parsed)) return parsed;
  }
  return undefined;
}

/**
 * Extracts the full magnet link from the request query or raw URL,
 * safely preserving all tracker parameters even if unencoded.
 */
function extractMagnetFromRequest(req: any): string {
  const value = extractRawTorrentParam(req);
  // WebTorrent treats a bare string as magnet, http(s) URL or file path.
  // Only magnets are legitimate here, and only magnets may be fetched.
  return /^magnet:\?[^#\s]*xt=urn:btih:[a-z0-9]{32,40}/i.test(value) ? value : "";
}

function extractRawTorrentParam(req: any): string {
  const fullUrl = req.originalUrl || req.url || "";
  const idx = fullUrl.indexOf("torrent=");
  if (idx !== -1) {
    let sub = fullUrl.slice(idx + 8);
    const cutParams = [
      "&fileIndex=",
      "&season=",
      "&episode=",
      "&track=",
      "&audioTrack=",
      "&format=",
      "&key=",
      "&ss=",
      "&streamIndex=",
      "%26fileIndex%3D",
      "%26season%3D",
      "%26episode%3D",
      "%26track%3D",
      "%26audioTrack%3D",
      "%26format%3D",
      "%26key%3D",
      "%26ss%3D",
      "%26streamIndex%3D",
    ];
    let minIdx = -1;
    for (const param of cutParams) {
      const pIdx = sub.indexOf(param);
      if (pIdx !== -1 && (minIdx === -1 || pIdx < minIdx)) {
        minIdx = pIdx;
      }
    }
    if (minIdx !== -1) {
      sub = sub.slice(0, minIdx);
    }
    for (let i = 0; i < 3; i++) {
      if (sub.includes("%")) {
        try {
          sub = decodeURIComponent(sub);
        } catch {
          break;
        }
      } else {
        break;
      }
    }
    const decodedCutParams = [
      "&fileIndex=",
      "&season=",
      "&episode=",
      "&track=",
      "&ss=",
      "&streamIndex=",
    ];
    for (const param of decodedCutParams) {
      const pIdx = sub.indexOf(param);
      if (pIdx !== -1) {
        sub = sub.slice(0, pIdx);
      }
    }
    if (sub.includes("torrent=")) {
      const nested = sub.indexOf("torrent=");
      sub = sub.slice(nested + 8);
      try { sub = decodeURIComponent(sub); } catch { }
    }
    return sub;
  }

  const queryTorrent = req.query?.torrent;
  if (queryTorrent) {
    let sub = String(queryTorrent);
    for (let i = 0; i < 3; i++) {
      if (sub.includes("%")) {
        try {
          sub = decodeURIComponent(sub);
        } catch {
          break;
        }
      } else {
        break;
      }
    }
    const decodedCutParams = ["&fileIndex=", "&track=", "&ss=", "&streamIndex="];
    for (const param of decodedCutParams) {
      const pIdx = sub.indexOf(param);
      if (pIdx !== -1) {
        sub = sub.slice(0, pIdx);
      }
    }
    return sub;
  }
  return "";
}

/**
 * Retrieves an existing torrent from the client or adds a new one.
 * Resolves once the torrent metadata ('ready' event) is available.
 * Handles duplicate add race conditions smoothly without throwing 500 errors.
 */
export async function getOrAddTorrent(magnetUri: string): Promise<WebTorrent.Torrent> {
  const client = getClient();
  const infoHash = extractInfoHash(magnetUri);

  // 1. Check existing torrents in client.torrents synchronously
  let existing: WebTorrent.Torrent | undefined = undefined;
  if (infoHash) {
    existing = client.torrents.find(
      (t) => t.infoHash && t.infoHash.toLowerCase() === infoHash.toLowerCase()
    );
  }
  if (!existing) {
    existing = client.torrents.find((t) => t.magnetURI === magnetUri);
  }

  if (existing) {
    touchTorrent(existing);
    if (existing.ready) {
      return existing;
    }
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        reject(new Error("Torrent metadata lookup timed out. No active seeders responded."));
      }, 60000);
      existing!.once("ready", () => { clearTimeout(t); touchTorrent(existing); resolve(existing!); });
      existing!.once("error", (err) => { clearTimeout(t); reject(err); });
    });
  }

  // 2. Check pending promises by infoHash or magnetUri
  const cacheKey = infoHash || magnetUri;
  if (pendingTorrents.has(cacheKey)) {
    return pendingTorrents.get(cacheKey)!.then((t) => { touchTorrent(t); return t; });
  }

  // 3. Storage & concurrency guard: never start a stream that could fill disk or exceed MAX_ACTIVE_TORRENTS
  if (freeDiskGB() < CACHE_MIN_FREE_GB || client.torrents.length >= config.MAX_ACTIVE_TORRENTS) {
    await sweepTorrentCache();
    if (client.torrents.length >= config.MAX_ACTIVE_TORRENTS) {
      const idleTorrents = [...client.torrents]
        .filter((t: any) => ((t as any).__activeStreams || 0) <= 0)
        .sort((a: any, b: any) => ((a as any).__lastAccess || 0) - ((b as any).__lastAccess || 0));
      while (client.torrents.length >= config.MAX_ACTIVE_TORRENTS && idleTorrents.length > 0) {
        const victim = idleTorrents.shift();
        if (victim) destroyCachedTorrent(victim, "max_active_torrents");
      }
    }
    if (client.torrents.length >= config.MAX_ACTIVE_TORRENTS) {
      throw new Error(
        "Server stream capacity reached right now. Please try again in a moment."
      );
    }
    if (freeDiskGB() < CACHE_MIN_FREE_GB) {
      throw new Error(
        "Server storage is nearly full right now. Try another stream, or retry in a couple of minutes."
      );
    }
  }

  // 4. Add torrent safely
  const promise = new Promise<WebTorrent.Torrent>(async (resolve, reject) => {
    try {
      // Re-check right before adding in case of concurrent execution
      const doubleCheck = infoHash
        ? client.torrents.find((t) => t.infoHash && t.infoHash.toLowerCase() === infoHash.toLowerCase())
        : client.torrents.find((t) => t.magnetURI === magnetUri);

      if (doubleCheck) {
        pendingTorrents.delete(cacheKey);
        touchTorrent(doubleCheck);
        if (doubleCheck.ready) {
          return resolve(doubleCheck);
        }
        return doubleCheck.once("ready", () => resolve(doubleCheck));
      }

      // Check if we have cached .torrent metadata on disk for instant 0ms reload
      const metaPath = infoHash ? path.join(TORRENT_META_DIR, `${infoHash.toLowerCase()}.torrent`) : null;
      let targetToAdd: any = magnetUri;
      if (metaPath) {
        try {
          targetToAdd = await fs.promises.readFile(metaPath);
        } catch {
          targetToAdd = magnetUri;
        }
      }

      const torrent = client.add(targetToAdd, {
        announce: DEFAULT_TRACKERS,
        path: path.join(os.tmpdir(), "webtorrent"),
        destroyStoreOnDestroy: true,
      });
      (torrent as any).setMaxListeners?.(50);
      touchTorrent(torrent);

      const timeout = setTimeout(() => {
        pendingTorrents.delete(cacheKey);
        if (!torrent.ready) {
          try { torrent.destroy({ destroyStore: true }); } catch { }
          reject(new Error("Torrent metadata lookup timed out. No active seeders responded."));
        }
      }, 60000);

      const onTorrentReady = () => {
        clearTimeout(timeout);
        pendingTorrents.delete(cacheKey);
        touchTorrent(torrent);
        // Persist .torrent metadata so next reload is instantaneous without DHT lookup
        if (torrent.torrentFile && torrent.infoHash) {
          try {
            const savePath = path.join(TORRENT_META_DIR, `${torrent.infoHash.toLowerCase()}.torrent`);
            if (!fs.existsSync(savePath)) {
              fs.writeFile(savePath, torrent.torrentFile, (err) => {
                if (!err) console.log(`[TorrentMeta] Cached metadata for ${torrent.infoHash}`);
              });
            }
          } catch { }
        }
        resolve(torrent);
      };

      if (torrent.ready) {
        onTorrentReady();
      } else {
        torrent.once("ready", onTorrentReady);
      }

      torrent.once("error", (err) => {
        clearTimeout(timeout);
        pendingTorrents.delete(cacheKey);
        reject(err);
      });
    } catch (err: any) {
      pendingTorrents.delete(cacheKey);
      // Gracefully recover if duplicate torrent was added
      if (err?.message?.includes("duplicate") || err?.message?.includes("already exists")) {
        const found = infoHash
          ? client.torrents.find((t) => t.infoHash && t.infoHash.toLowerCase() === infoHash.toLowerCase())
          : client.torrents.find((t) => t.magnetURI === magnetUri);
        if (found) {
          if (found.ready) return resolve(found);
          return found.once("ready", () => resolve(found));
        }
      }
      reject(err);
    }
  });

  pendingTorrents.set(cacheKey, promise);
  return promise;
}

/**
 * Automatically chooses the primary video file in a multi-file torrent.
 */
function pickBestVideoFile(
  files: WebTorrent.TorrentFile[]
): WebTorrent.TorrentFile | undefined {
  if (!files || files.length === 0) return undefined;

  const videoExtensions = [".mp4", ".mkv", ".webm", ".avi", ".mov", ".m4v", ".flv", ".ts"];
  let videoFiles = files.filter((f) =>
    videoExtensions.some((ext) => f.name.toLowerCase().endsWith(ext))
  );

  if (videoFiles.length > 0) {
    if (videoFiles.length > 1) {
      // Filter out small sample clips / trailers (< 40MB)
      const withoutSamples = videoFiles.filter((f) => {
        const lower = f.name.toLowerCase();
        return !(lower.includes("sample") || lower.includes("trailer")) || f.length > 40 * 1024 * 1024;
      });
      if (withoutSamples.length > 0) {
        videoFiles = withoutSamples;
      }
      // If multiple episodes/parts, pick Episode 1 by natural alphanumeric sorting
      videoFiles.sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
      );
      return videoFiles[0];
    }
    return videoFiles[0];
  }

  // Fallback to largest file overall
  const sorted = [...files].sort((a, b) => b.length - a.length);
  return sorted[0];
}

/**
 * Optimizes WebTorrent bandwidth & memory:
 * Deselects all other files in the torrent so WebTorrent ONLY downloads chunks for the active target file,
 * and prioritizes the first ~5% (header) + last ~2% (MP4 moov atom) pieces for fast startup.
 */
function selectOnlyTargetFile(
  torrent: WebTorrent.Torrent,
  target: WebTorrent.TorrentFile
): WebTorrent.TorrentFile {
  try {
    if (torrent.files && torrent.files.length > 1) {
      for (const f of torrent.files) {
        if (f !== target) {
          try { (f as any).deselect?.(); } catch { }
        }
      }
      try { (target as any).select?.(); } catch { }
    }

    const pieceLength = (torrent as any).pieceLength || 256 * 1024;
    const pieces = (torrent as any).pieces;
    if (pieces && pieces.length > 0 && target.length > 0) {
      const startOffset = (target as any).offset || 0;
      const startPiece = Math.max(0, Math.floor(startOffset / pieceLength));
      const endPiece = Math.min(pieces.length - 1, Math.floor((startOffset + target.length - 1) / pieceLength));
      const totalPieces = Math.max(1, endPiece - startPiece + 1);
      const headerCount = Math.max(2, Math.ceil(totalPieces * 0.05));
      const tailCount = Math.max(1, Math.ceil(totalPieces * 0.02));

      for (let i = startPiece; i < Math.min(endPiece + 1, startPiece + headerCount); i++) {
        pieces[i]?.setPriority?.(2);
      }
      for (let i = Math.max(startPiece, endPiece - tailCount + 1); i <= endPiece; i++) {
        pieces[i]?.setPriority?.(2);
      }
    }
  } catch { }
  return target;
}

/**
 * Resolves the EXACT video file to stream.
 * For TV Series with season packs (containing 10-25 episodes),
 * it matches the specific Season & Episode requested via regex patterns,
 * natural index sorting, or fileIndex, and deselects all other episodes!
 */
function resolveTargetVideoFile(
  torrent: WebTorrent.Torrent,
  req: any
): WebTorrent.TorrentFile | undefined {
  if (!torrent || !torrent.files || torrent.files.length === 0) return undefined;

  const fileIndex = extractFileIndexFromRequest(req);
  const season = extractSeasonFromRequest(req);
  const episode = extractEpisodeFromRequest(req);

  const videoExtensions = [".mp4", ".mkv", ".webm", ".avi", ".mov", ".m4v", ".flv", ".ts"];
  const videoFiles = torrent.files.filter((f) =>
    videoExtensions.some((ext) => f.name.toLowerCase().endsWith(ext))
  );

  // Filter out tiny sample clips or trailers (< 35MB)
  const withoutSamples = videoFiles.filter((f) => {
    const lower = f.name.toLowerCase();
    const isSample = lower.includes("sample") || lower.includes("trailer");
    const isTiny = f.length < 35 * 1024 * 1024;
    return !(isSample && isTiny);
  });
  const candidates = withoutSamples.length > 0 ? withoutSamples : videoFiles.length > 0 ? videoFiles : torrent.files;

  // 1. If an individual episode is requested (Web Series mode):
  if (episode != null && !isNaN(episode)) {
    const matchEpisodeInText = (text: string): boolean => {
      if (!text) return false;
      if (season != null) {
        const sEp = text.match(/\bs0?(\d{1,3})e0?(\d{1,4})\b/i);
        if (sEp && Number(sEp[1]) === season && Number(sEp[2]) === episode) return true;
        const xPat = text.match(/\b0?(\d{1,3})x0?(\d{1,4})\b/i);
        if (xPat && Number(xPat[1]) === season && Number(xPat[2]) === episode) return true;
      } else {
        const ePat = text.match(/\be0?(\d{1,4})\b/i);
        if (ePat && Number(ePat[1]) === episode) return true;
      }
      const epWord = text.match(/(?:episode|ep|part)[\s._-]*0?(\d{1,4})\b/i);
      if (epWord && Number(epWord[1]) === episode) return true;
      return false;
    };

    // Search candidate video files
    for (const f of candidates) {
      const name = f.name || "";
      const filePath = (f as any).path || "";
      if (matchEpisodeInText(name) || matchEpisodeInText(filePath)) {
        return selectOnlyTargetFile(torrent, f);
      }
    }

    for (const f of candidates) {
      const standalone = (f.name || "").match(/(?:^|[\W_])0*(\d{1,4})(?:[\W_]|$)/);
      if (standalone && Number(standalone[1]) === episode) {
        return selectOnlyTargetFile(torrent, f);
      }
    }

    // If fileIndex was specifically provided and points to a video in candidates
    if (fileIndex != null && !isNaN(fileIndex) && torrent.files[fileIndex]) {
      const f = torrent.files[fileIndex];
      const isVideo = videoExtensions.some((ext) => f.name.toLowerCase().endsWith(ext));
      if (isVideo) {
        return selectOnlyTargetFile(torrent, f);
      }
    }

    // Natural alphabetical/numeric sorted order fallback:
    // S01E01, S01E02, S01E03...
    const sorted = [...candidates].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
    );
    const targetIdx = episode - 1;
    if (targetIdx >= 0 && targetIdx < sorted.length) {
      return selectOnlyTargetFile(torrent, sorted[targetIdx]);
    }
  }

  // 2. Direct fileIndex fallback (must actually be a video file if larger video exists)
  if (fileIndex != null && !isNaN(fileIndex) && torrent.files[fileIndex]) {
    const f = torrent.files[fileIndex];
    const isVideo = videoExtensions.some((ext) => f.name.toLowerCase().endsWith(ext));
    if (isVideo || videoFiles.length === 0) {
      return selectOnlyTargetFile(torrent, f);
    }
  }

  // 3. Overall best video file
  const chosen = pickBestVideoFile(torrent.files);
  return chosen ? selectOnlyTargetFile(torrent, chosen) : undefined;
}

export interface TorrentEpisodeFile {
  name: string;
  index: number;
  length: number;
  file: WebTorrent.TorrentFile;
}

export function getPlayableEpisodeFiles(
  files: WebTorrent.TorrentFile[]
): TorrentEpisodeFile[] {
  if (!files || files.length === 0) return [];

  const videoExtensions = [".mp4", ".mkv", ".webm", ".avi", ".mov", ".m4v", ".flv", ".ts"];
  let videoFiles = files
    .map((f, i) => ({ file: f, index: i, name: f.name, length: f.length }))
    .filter((f) => videoExtensions.some((ext) => f.name.toLowerCase().endsWith(ext)));

  // If multiple video files, filter out tiny sample clips or trailers (< 40MB)
  if (videoFiles.length > 1) {
    const withoutSamples = videoFiles.filter((f) => {
      const lower = f.name.toLowerCase();
      const isSampleName = lower.includes("sample") || lower.includes("trailer");
      const isVerySmall = f.length < 40 * 1024 * 1024;
      return !(isSampleName && isVerySmall);
    });
    if (withoutSamples.length > 0) {
      videoFiles = withoutSamples;
    }
  }

  // Natural alphabetical/numeric sort so S01E01 comes before S01E02, Episode 1 before Episode 2
  videoFiles.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
  );

  return videoFiles;
}

function getMimeType(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mkv")) return "video/x-matroska";
  if (lower.endsWith(".avi")) return "video/x-msvideo";
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".vtt")) return "text/vtt";
  if (lower.endsWith(".srt")) return "text/plain";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".aac")) return "audio/aac";
  if (lower.endsWith(".ogg")) return "audio/ogg";
  return "video/mp4";
}

// RFC 7233 compliant Range header parser
function parseRangeHeader(range: string, fileSize: number): { start: number; end: number } | null {
  if (fileSize <= 0) return null;
  // Only handle single byte-range-spec (multi-range not supported)
  const match = range.trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!match) return null;

  const [, startStr, endStr] = match;

  // Reject empty range: bytes=-
  if (!startStr && !endStr) return null;

  let start = startStr ? parseInt(startStr, 10) : 0;
  let end = endStr ? parseInt(endStr, 10) : fileSize - 1;

  // Suffix-byte-range-spec: bytes=-N
  if (!startStr && endStr) {
    const suffixLength = parseInt(endStr, 10);
    if (suffixLength <= 0) return null;
    start = Math.max(0, fileSize - suffixLength);
    end = fileSize - 1;
  } else if (end >= fileSize) {
    // RFC 7233: clamp end to fileSize - 1 when start < fileSize
    end = fileSize - 1;
  }

  // Validate
  if (isNaN(start) || isNaN(end) || start < 0 || start >= fileSize || start > end) {
    return null;
  }

  return { start, end };
}

/**
 * GET /data?torrent=...
 * Returns torrent name, infoHash, and list of files with lengths and indexes.
 */
export async function handleTorrentData(req: any, res: any) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
  const magnetUri = extractMagnetFromRequest(req);
  if (!magnetUri) {
    return res.status(400).json({ error: "Missing torrent query parameter" });
  }

  try {
    const torrent = await getOrAddTorrent(magnetUri);
    return res.json({
      name: torrent.name,
      infoHash: torrent.infoHash,
      files: torrent.files.map((f, i) => ({
        name: f.name,
        length: f.length,
        index: i,
      })),
    });
  } catch (err: any) {
    console.error("[Torrent Data Error]:", err?.message || err);
    return res.status(500).json({ error: err?.message || "Failed to load torrent metadata" });
  }
}

function getVerifiedFileBytes(
  torrent: WebTorrent.Torrent,
  targetFile?: WebTorrent.TorrentFile,
): number {
  const anyTorrent = torrent as any;
  const bitfield = anyTorrent?.bitfield;
  const pieces = anyTorrent?.pieces;
  const pieceLength = anyTorrent?.pieceLength || 0;
  const lastPieceLength = anyTorrent?.lastPieceLength || pieceLength;
  if (!bitfield || !pieces || !pieceLength || !targetFile) return 0;

  const startPiece = (targetFile as any)._startPiece ?? 0;
  const endPiece = (targetFile as any)._endPiece ?? (pieces.length - 1);
  const fileOffset = (targetFile as any).offset ?? 0;
  let verified = 0;

  for (let i = startPiece; i <= endPiece && i < pieces.length; i++) {
    if (!bitfield.get(i)) continue;
    let len = i === pieces.length - 1 ? lastPieceLength : pieceLength;
    if (i === startPiece) {
      len -= Math.min(fileOffset % pieceLength, len);
    }
    if (i === endPiece) {
      const rem = (fileOffset + targetFile.length) % pieceLength;
      if (rem !== 0) {
        len -= Math.max(0, (i === pieces.length - 1 ? lastPieceLength : pieceLength) - rem);
      }
    }
    if (len > 0) verified += len;
  }

  return Math.max(0, Math.min(verified, targetFile.length || verified));
}

/**
 * GET /progress?torrent=...
 * Returns real-time verified download statistics (speed, progress, peer connections).
 */
export async function handleTorrentProgress(req: any, res: any) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
  const magnetUri = extractMagnetFromRequest(req);
  if (!magnetUri) {
    return res.status(400).json({ error: "Missing torrent query parameter" });
  }

  const client = getClient();
  const infoHash = extractInfoHash(magnetUri);
  const torrent = infoHash
    ? client.torrents.find((t) => t.infoHash && t.infoHash.toLowerCase() === infoHash)
    : client.torrents.find((t) => t.magnetURI === magnetUri);

  if (!torrent) {
    return res.json({
      downloaded: 0,
      total: 0,
      speed: 0,
      connections: 0,
      progress: 0,
      fileProgress: 0,
    });
  }

  const targetFile = resolveTargetVideoFile(torrent, req);
  const fileLen = targetFile?.length || torrent.length || 0;
  const verifiedBytes = targetFile
    ? getVerifiedFileBytes(torrent, targetFile)
    : Math.min(torrent.downloaded || 0, torrent.length || 0);
  const fileProgress = fileLen > 0 ? Math.min(1, verifiedBytes / fileLen) : 0;

  return res.json({
    downloaded: verifiedBytes,
    total: fileLen,
    speed: torrent.downloadSpeed,
    connections: torrent.numPeers,
    progress: fileProgress,
    fileProgress,
    fileLength: fileLen,
  });
}

/**
 * GET /stream?torrent=...&fileIndex=...
 * Streams the torrent's video directly over HTTP with full Range / seek support.
 * Optimized for jumping into the middle of the video without server errors.
 */
export async function handleTorrentStream(req: any, res: any) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
  const magnetUri = extractMagnetFromRequest(req);
  if (!magnetUri) {
    return res.status(400).send("Missing torrent parameter");
  }

  const infoHash = extractInfoHash(magnetUri) || magnetUri;
  const clientIp = req.ip || req.socket?.remoteAddress || "unknown";

  try {
    // Per-client stream replacement: kill any stale FFmpeg from same client on same torrent
    killClientStream(clientIp, infoHash, "stream");

    const torrent = await getOrAddTorrent(magnetUri);
    const targetFile = resolveTargetVideoFile(torrent, req);

    if (!targetFile) {
      return res.status(404).send("No playable file found in torrent");
    }

    // Automatically remux unsupported containers (.mkv, .avi, .ts, etc.) to fragmented MP4
    // so any browser (Chrome Android, Safari iOS, Desktop Chrome) plays with full hardware acceleration!
    const fileName = (targetFile.name || "").toLowerCase();
    const isUnsupportedContainer =
      fileName.endsWith(".mkv") ||
      fileName.endsWith(".avi") ||
      fileName.endsWith(".ts") ||
      fileName.endsWith(".flv") ||
      fileName.endsWith(".mov");
    const shouldRemuxToMp4 =
      req.query?.format === "mp4" ||
      (isUnsupportedContainer && req.query?.raw !== "1");

    if (shouldRemuxToMp4) {
      // Check if this is a seek request (has ss parameter or Range header for remuxed stream)
      const ss = parseFloat(req.query?.ss || "0");
      // For remuxed streams, we also check for Range header on the initial request
      // but we'll handle seeking via ss parameter since we set Accept-Ranges: none

      if (req.method === "HEAD") {
        if (!canSpawnFfmpeg()) {
        return res.status(503).send("Server transcode capacity busy — retry in a moment.");
      }

      res.writeHead(200, {
          "Content-Type": "video/mp4",
          "Accept-Ranges": "none",
          "Access-Control-Allow-Origin": "*",
        });
        return res.end();
      }

      if (!canSpawnFfmpeg()) {
        return res.status(503).send("Server transcode capacity busy — retry in a moment.");
      }

      res.writeHead(200, {
        "Content-Type": "video/mp4",
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
        "Accept-Ranges": "none",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges",
      });
      const diskPath = (targetFile as any).path ? path.join(torrent.path, (targetFile as any).path) : null;
      const canReadDirect = Boolean(
        (torrent.done || ((targetFile as any)?.progress != null && (targetFile as any).progress >= 0.99)) &&
        diskPath &&
        fs.existsSync(diskPath)
      );
      const rawAudioTrackIdx = parseInt(String(req.query?.audioTrack ?? "0"), 10);
      const audioTrackIdx = Number.isFinite(rawAudioTrackIdx) && rawAudioTrackIdx >= 0 ? rawAudioTrackIdx : 0;
      const useHttpSeek = ss > 0 && !canReadDirect;
      const internalPort = process.env.INTERNAL_STREAM_PORT;
      const localPort = internalPort ? parseInt(internalPort, 10) : (req.socket as any)?.localPort || parseInt(process.env.PORT || "8080", 10);
      const fileIdxQ = req.query?.fileIndex !== undefined ? `&fileIndex=${encodeURIComponent(String(req.query.fileIndex))}` : "";
      const keyQ = req.query?.key ? `&key=${encodeURIComponent(String(req.query.key))}` : "";
      const loopbackProto = config.SSL_KEY_FILE && config.SSL_CRT_FILE ? "https" : "http";
      const httpRawInput = `${loopbackProto}://127.0.0.1:${localPort}/stream?torrent=${encodeURIComponent(magnetUri)}${fileIdxQ}${keyQ}&raw=1`;
      const inputSource = canReadDirect && diskPath ? diskPath : useHttpSeek ? httpRawInput : "pipe:0";

      const args = [
        "-nostdin",
        "-v", "error",
        "-fflags", "+nobuffer+fastseek",
        "-probesize", "1000000",
        "-analyzeduration", "1200000",
        ...(ss > 0 ? ["-ss", String(ss)] : []),
        // Prevent ffmpeg from following redirects on loopback HTTP inputs (SSRF hardening)
        "-reconnect", "0",
        "-reconnect_streamed", "0",
        "-reconnect_delay_max", "0",
        "-i", inputSource,
        "-map", "0:v:0",
        "-map", `0:a:${audioTrackIdx}?`,
        "-sn",
        "-dn",
        "-threads", String(config.FFMPEG_THREADS),
        "-c:v", "copy",
        "-c:a", "aac",
        "-ac", "2",
        "-b:a", "192k",
        "-movflags", "frag_keyframe+empty_moov+default_base_moof",
        "-f", "mp4",
        "pipe:1"
      ];
      if (!canSpawnFfmpeg()) {
      return res.status(503).send("Server audio transcode capacity busy — retry in a moment.");
    }

    const ff = spawn(getFfmpegPath(), args);
      const torrentRef = (targetFile as any)._torrent;
      (ff as any).startTime = Date.now();
      (ff as any).__infoHash = torrentRef?.infoHash ? String(torrentRef.infoHash).toLowerCase() : "";
      activeStreamProcs.add(ff);
      // Register for per-client stream replacement
      registerClientStream(clientIp, infoHash, "stream", ff);
      if (torrentRef) {
        (torrentRef as any).__activeStreams = ((torrentRef as any).__activeStreams || 0) + 1;
        touchTorrent(torrentRef);
      }
      let lastTouch = Date.now();
      let ffStderr = "";
      ff.stderr?.on("data", (chunk: Buffer) => {
        if (ffStderr.length < 1000) {
          ffStderr += chunk.toString("utf8");
        }
      });
      let inStream: any = null;
      if (!canReadDirect && !useHttpSeek) {
        inStream = targetFile.createReadStream();
        inStream.on("data", () => {
          const now = Date.now();
          if (torrentRef && now - lastTouch > 30_000) {
            lastTouch = now;
            touchTorrent(torrentRef);
          }
        });
        inStream.pipe(ff.stdin);
        inStream.on("error", (err: Error) => {
          console.error("[server] /stream remux input error:", err?.message ?? err);
          try { ff.stdin?.end(); } catch { }
        });
      }
      // Register cleanup handlers BEFORE piping to res to ensure they fire on early disconnect
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        activeStreamProcs.delete(ff);
        unregisterClientStream(clientIp, infoHash, "stream", ff);
        if (torrentRef) {
          (torrentRef as any).__activeStreams = Math.max(0, ((torrentRef as any).__activeStreams || 1) - 1);
          touchTorrent(torrentRef);
        }
        try { inStream?.destroy?.(); } catch { }
        killFfmpegGracefully(ff);
      };
      req.on("close", cleanup);
      res.on("close", cleanup);
      res.on("error", cleanup);

      if (inStream) {
        inStream.on("error", () => {
          cleanup();
        });
      }
      ff.stdin?.on("error", cleanup);
      ff.on("error", (err) => {
        console.warn("[Torrent remux ffmpeg error]:", err?.message);
        cleanup();
        if (!res.headersSent) res.status(500).end();
      });
      ff.on("exit", (code, signal) => {
        if (code && code !== 0 && !cleaned) {
          console.warn(`[Torrent remux ffmpeg exited] code=${code} signal=${signal}: ${ffStderr.trim()}`);
        }
        cleanup();
      });

      ff.stdout.pipe(res);
      return;
    }

    const fileSize = targetFile.length;
    const range = req.headers?.range;
    const contentType = getMimeType(targetFile.name);

    if (range) {
      const parsed = parseRangeHeader(range, fileSize);
      if (!parsed) {
        res.setHeader("Content-Range", `bytes */${fileSize}`);
        return res.status(416).end();
      }
      const { start, end } = parsed;
      const chunkSize = end - start + 1;

      // Prioritize the requested byte range in WebTorrent for faster buffering
      // Access the parent torrent via the private _torrent property on the file
      const torrent = (targetFile as any)._torrent;
      if (torrent) {
        const pieceLength = torrent.pieceLength || 256 * 1024; // Default piece length
        const startPiece = Math.floor(start / pieceLength);
        const endPiece = Math.floor(end / pieceLength);

        // Prioritize pieces that overlap with the requested range
        if (torrent.pieces) {
          for (let i = startPiece; i <= endPiece && i < torrent.pieces.length; i++) {
            torrent.pieces[i]?.setPriority?.(2); // High priority
          }
          // Also prioritize a few pieces ahead for smooth seeking
          const lookAhead = Math.min(5, torrent.pieces.length - endPiece - 1);
          for (let i = endPiece + 1; i <= endPiece + lookAhead && i < torrent.pieces.length; i++) {
            torrent.pieces[i]?.setPriority?.(1); // Normal priority
          }
        }
      }

      if (req.method === "HEAD") {
        res.writeHead(206, {
          "Content-Range": `bytes ${start}-${end}/${fileSize}`,
          "Accept-Ranges": "bytes",
          "Content-Length": chunkSize,
          "Content-Type": contentType,
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges",
        });
        return res.end();
      }

      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${fileSize}`,
        "Accept-Ranges": "bytes",
        "Content-Length": chunkSize,
        "Content-Type": contentType,
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges",
      });

      const stream = targetFile.createReadStream({ start, end });
      if (torrent) {
        (torrent as any).__activeStreams = ((torrent as any).__activeStreams || 0) + 1;
        touchTorrent(torrent);
      }
      let lastTouch = Date.now();
      stream.on("data", () => {
        const now = Date.now();
        if (torrent && now - lastTouch > 30_000) {
          lastTouch = now;
          touchTorrent(torrent);
        }
      });

      stream.on("error", (err) => {
        console.error("[server] /stream read error:", err?.message ?? err);
        if (!res.headersSent) {
          res.status(500).end();
        } else {
          res.end();
        }
      });

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (torrent) {
          (torrent as any).__activeStreams = Math.max(0, ((torrent as any).__activeStreams || 1) - 1);
          touchTorrent(torrent);
        }
        try {
          (stream as any)?.destroy?.();
        } catch { }
      };

      req.on("close", cleanup);
      res.on("close", cleanup);

      stream.pipe(res);
    } else {
      if (req.method === "HEAD") {
        res.writeHead(200, {
          "Content-Length": fileSize,
          "Content-Type": contentType,
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
          "Accept-Ranges": "bytes",
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges",
        });
        return res.end();
      }

      res.writeHead(200, {
        "Content-Length": fileSize,
        "Content-Type": contentType,
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
        "Accept-Ranges": "bytes",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges",
      });

      const torrentRef = (targetFile as any)._torrent;
      if (torrentRef) {
        (torrentRef as any).__activeStreams = ((torrentRef as any).__activeStreams || 0) + 1;
        touchTorrent(torrentRef);
      }
      const stream = targetFile.createReadStream();
      let lastTouch = Date.now();
      stream.on("data", () => {
        const now = Date.now();
        if (torrentRef && now - lastTouch > 30_000) {
          lastTouch = now;
          touchTorrent(torrentRef);
        }
      });

      stream.on("error", (err) => {
        console.error("[server] /stream read error:", err?.message ?? err);
        if (!res.headersSent) {
          res.status(500).end();
        } else {
          res.end();
        }
      });

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (torrentRef) {
          (torrentRef as any).__activeStreams = Math.max(0, ((torrentRef as any).__activeStreams || 1) - 1);
          touchTorrent(torrentRef);
        }
        try {
          (stream as any)?.destroy?.();
        } catch { }
      };

      req.on("close", cleanup);
      res.on("close", cleanup);

      stream.pipe(res);
    }
  } catch (err: any) {
    console.error("[Torrent Stream Error]:", err?.message || err);
    if (!res.headersSent) {
      res.status(500).send("Torrent streaming error: " + (err?.message || "unknown"));
    }
  }
}

const activeStreamProcs = new Set<ReturnType<typeof spawn>>();
const MAX_STREAM_INFO_CACHE = 200;
const streamInfoCache = new Map<string, any>();
function setStreamInfoCache(key: string, value: any) {
  if (streamInfoCache.has(key)) streamInfoCache.delete(key);
  streamInfoCache.set(key, value);
  if (streamInfoCache.size > MAX_STREAM_INFO_CACHE) {
    const oldest = streamInfoCache.keys().next().value;
    if (oldest !== undefined) streamInfoCache.delete(oldest);
  }
}
const pendingStreamInfo = new Map<string, Promise<any>>();

/**
 * GET /streamInfo?torrent=...
 * Probes the actual stream tracks (audio languages, codecs, subtitle streams, total duration) using ffprobe.
 */
export async function handleTorrentInfo(req: any, res: any) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  const magnetUri = extractMagnetFromRequest(req);
  if (!magnetUri) {
    return res.status(400).json({ error: "Missing torrent parameter" });
  }

  const infoHash = extractInfoHash(magnetUri) || magnetUri;
  const fileIndex = extractFileIndexFromRequest(req);
  const season = extractSeasonFromRequest(req);
  const episode = extractEpisodeFromRequest(req);
  const sEpKey = season != null && episode != null ? `_s${season}e${episode}` : "";
  const cacheKey = `${infoHash}${sEpKey}_file_${fileIndex != null ? fileIndex : "default"}`;
  if (streamInfoCache.has(cacheKey)) {
    return res.json(streamInfoCache.get(cacheKey));
  }
  if (pendingStreamInfo.has(cacheKey)) {
    try {
      return res.json(await pendingStreamInfo.get(cacheKey));
    } catch {
      return res.json({ duration: undefined, isRemuxed: false, audioTracks: [], subtitleTracks: [], videoTracks: [] });
    }
  }

  try {
    if (!magnetUri.startsWith("magnet:?") && !magnetUri.startsWith("/")) {
      return res.status(400).json({ error: "Only magnet links and local paths are accepted" });
    }
    const torrent = await getOrAddTorrent(magnetUri).catch(() => null);
    const targetFile = torrent ? resolveTargetVideoFile(torrent, req) : null;
    const targetFileName = (targetFile?.name || "").toLowerCase();
    const isRemuxed =
      targetFileName.endsWith(".mkv") ||
      targetFileName.endsWith(".avi") ||
      targetFileName.endsWith(".ts") ||
      targetFileName.endsWith(".flv") ||
      targetFileName.endsWith(".mov");

    const diskPath =
      torrent && (targetFile as any)?.path
        ? path.join(torrent.path, (targetFile as any).path)
        : null;
    const canReadDirect = Boolean(diskPath && fs.existsSync(diskPath));

    const streamPort = config.PORT || process.env.PORT || 8080;
    const loopbackProto = config.SSL_KEY_FILE && config.SSL_CRT_FILE ? "https" : "http";
    const keyQ = req.query?.key ? `&key=${encodeURIComponent(String(req.query.key))}` : "";
    const seasonEpParam = season != null && episode != null ? `&season=${season}&episode=${episode}` : "";
    const rawUrl = magnetUri.startsWith("/")
      ? `${loopbackProto}://127.0.0.1:${streamPort}${magnetUri}${magnetUri.includes("?") ? "&" : "?"}raw=1${keyQ}`
      : `${loopbackProto}://127.0.0.1:${streamPort}/stream?torrent=${encodeURIComponent(magnetUri)}${fileIndex != null ? `&fileIndex=${fileIndex}` : ""}${seasonEpParam}${keyQ}&raw=1`;

    const probeTarget = canReadDirect ? diskPath! : rawUrl;

    const probePromise = new Promise<any>((resolve) => {
      execFile(
        getFfprobePath(),
        [
          "-v",
          "error",
          "-probesize",
          "2000000",
          "-analyzeduration",
          "2000000",
          "-show_entries",
          "format=duration:stream=index,codec_name,codec_type,width,height,pix_fmt,duration:stream_tags=language,title",
          "-of",
          "json",
          probeTarget,
        ],
        { timeout: Number(process.env.FFPROBE_TIMEOUT_MS || 45000) },
        (err, stdout) => {
          if (err || !stdout) {
            resolve({ duration: undefined, isRemuxed, audioTracks: [], subtitleTracks: [], videoTracks: [] });
            return;
          }
          try {
            const parsed = JSON.parse(stdout);
            const rawDur = parseFloat(parsed?.format?.duration || "0");
            const streams: any[] = parsed.streams || [];
            const streamDur = streams
              .map((s) => parseFloat(s.duration || "0"))
              .find((d) => Number.isFinite(d) && d > 0) || 0;
            const duration =
              Number.isFinite(rawDur) && rawDur > 0
                ? rawDur
                : streamDur > 0
                  ? streamDur
                  : undefined;

            const audioStreams = streams.filter((s) => s.codec_type === "audio");
            const subStreams = streams.filter((s) => s.codec_type === "subtitle");
            const videoStreams = streams.filter((s) => s.codec_type === "video");

            const videoTracks = videoStreams.map((s) => ({
              index: s.index,
              codec: s.codec_name,
              width: s.width,
              height: s.height,
              pixFmt: s.pix_fmt,
            }));

            const audioTracks = audioStreams.map((s, idx) => ({
              id: idx,
              streamIndex: s.index,
              language: s.tags?.language || undefined,
              label: s.tags?.title || s.tags?.language || `Track ${idx + 1}`,
              codec: s.codec_name,
            }));

            const subtitleTracks = subStreams.map((s, idx) => ({
              id: idx,
              streamIndex: s.index,
              language: s.tags?.language || undefined,
              label: s.tags?.title || s.tags?.language || `Subtitle ${idx + 1}`,
              codec: s.codec_name,
            }));

            const result = { duration, isRemuxed, audioTracks, subtitleTracks, videoTracks };
            if (duration || audioTracks.length > 0 || subtitleTracks.length > 0) {
              setStreamInfoCache(cacheKey, result);
            }
            resolve(result);
          } catch {
            resolve({ duration: undefined, isRemuxed, audioTracks: [], subtitleTracks: [], videoTracks: [] });
          }
        }
      );
    }).finally(() => {
      pendingStreamInfo.delete(cacheKey);
    });

    pendingStreamInfo.set(cacheKey, probePromise);
    return res.json(await probePromise);
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Probe error" });
  }
}

async function resolveFfmpegMediaInput(
  magnetUri: string,
  req: any,
  fileIndex: number | null | undefined,
  season: number | null | undefined,
  episode: number | null | undefined
): Promise<{ inputTarget: string; isDisk: boolean }> {
  const streamPort = config.PORT || process.env.PORT || 8080;
  if (magnetUri.startsWith("http://") || magnetUri.startsWith("https://")) {
    return { inputTarget: magnetUri, isDisk: false };
  }
  if (magnetUri.startsWith("/")) {
    const key = req.query?.key ? String(req.query.key) : "";
    const parts: string[] = [];
    // Only append raw=1 for /stream paths to avoid recursive loopback
    if (magnetUri.startsWith("/stream") && !magnetUri.includes("raw=1")) {
      parts.push("raw=1");
    }
    if (key && !magnetUri.includes("key=")) {
      parts.push(`key=${encodeURIComponent(key)}`);
    }
    const loopbackProto = config.SSL_KEY_FILE && config.SSL_CRT_FILE ? "https" : "http";
    const suffix = parts.length > 0 ? `${magnetUri.includes("?") ? "&" : "?"}${parts.join("&")}` : "";
    return { inputTarget: `${loopbackProto}://127.0.0.1:${streamPort}${magnetUri}${suffix}`, isDisk: false };
  }

  // Guard: if raw=1 already present, don't recurse
  if (magnetUri.includes("raw=1")) {
    return { inputTarget: magnetUri, isDisk: false };
  }

  const torrent = await getOrAddTorrent(magnetUri).catch(() => null);
  const targetFile = torrent ? resolveTargetVideoFile(torrent, req) : null;
  const diskPath =
    torrent && (targetFile as any)?.path
      ? path.join(torrent.path, (targetFile as any).path)
      : null;
  const isComplete = Boolean(
    torrent?.done ||
    ((targetFile as any)?.progress != null && (targetFile as any).progress >= 0.99)
  );
  if (isComplete && diskPath && fs.existsSync(diskPath)) {
    return { inputTarget: diskPath, isDisk: true };
  }

  const seasonEpParam = season != null && episode != null ? `&season=${season}&episode=${episode}` : "";
  const keyParam = req.query?.key ? `&key=${encodeURIComponent(String(req.query.key))}` : "";
  const loopbackProto = config.SSL_KEY_FILE && config.SSL_CRT_FILE ? "https" : "http";
  return {
    inputTarget: `${loopbackProto}://127.0.0.1:${streamPort}/stream?torrent=${encodeURIComponent(magnetUri)}${fileIndex != null ? `&fileIndex=${fileIndex}` : ""}${seasonEpParam}&raw=1${keyParam}`,
    isDisk: false,
  };
}

/**
 * GET /streamAudio?torrent=...&track=0&ss=0
 * Streams a discrete extracted audio track on-the-fly using ffmpeg in MP3 format for universal browser playback.
 */
export async function handleTorrentAudio(req: any, res: any) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");

  const magnetUri = extractMagnetFromRequest(req);
  if (!magnetUri) {
    return res.status(400).send("Missing torrent parameter");
  }

  const infoHash = extractInfoHash(magnetUri) || magnetUri;
  const clientIp = req.ip || req.socket?.remoteAddress || "unknown";

  // Per-client stream replacement: kill any stale FFmpeg from same client on same torrent
  killClientStream(clientIp, infoHash, "audio");

  const track = parseInt(req.query?.track || "0", 10);
  const ss = parseFloat(req.query?.ss || "0");
  const fileIndex = extractFileIndexFromRequest(req);
  const season = extractSeasonFromRequest(req);
  const episode = extractEpisodeFromRequest(req);
  const sEpKey = season != null && episode != null ? `_s${season}e${episode}` : "";
  const cacheKey = `${infoHash}${sEpKey}_file_${fileIndex != null ? fileIndex : "default"}_track_${track}`;

  const cached = audioTranscodeMap.get(cacheKey);

  // 1. If transcoded to disk (either fully complete, or has cached enough bytes for requested ss),
  // serve directly from disk with instant response and fast byte offset seek support!
  if (cached && fs.existsSync(cached.filePath)) {
    const stat = fs.statSync(cached.filePath);
    const fileSize = stat.size;
    const ssByteOffset = ss > 0 ? Math.floor(ss * 24000) : 0; // CBR 192kbps = 24,000 bytes/sec

    // Serve from disk if complete, or if background transcode is already at least 5s past ss
    if (cached.complete || fileSize > ssByteOffset + 120000) {
      const range = req.headers?.range;
      if (range) {
        const parts = range.replace(/bytes=/, "").split("-");
        const rawStart = parseInt(parts[0], 10);
        const start = Math.min(fileSize - 1, ssByteOffset + (isNaN(rawStart) ? 0 : rawStart));
        const end = parts[1] ? Math.min(fileSize - 1, ssByteOffset + parseInt(parts[1], 10)) : fileSize - 1;
        const chunkSize = Math.max(0, end - start + 1);
        res.writeHead(206, {
          "Content-Range": `bytes ${start - ssByteOffset}-${end - ssByteOffset}/${fileSize - ssByteOffset}`,
          "Accept-Ranges": "bytes",
          "Content-Length": chunkSize,
          "Content-Type": "audio/mpeg",
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
        });
        const stream = fs.createReadStream(cached.filePath, { start, end });
        stream.pipe(res);
        req.on("close", () => stream.destroy());
      } else {
        const start = Math.min(fileSize - 1, ssByteOffset);
        const end = fileSize - 1;
        const chunkSize = Math.max(0, end - start + 1);
        if (!canSpawnFfmpeg()) {
        return res.status(503).send("Server transcode capacity busy — retry in a moment.");
      }

      res.writeHead(200, {
          "Content-Length": chunkSize,
          "Content-Type": "audio/mpeg",
          "Accept-Ranges": "bytes",
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
        });
        const stream = fs.createReadStream(cached.filePath, { start, end });
        stream.pipe(res);
        req.on("close", () => stream.destroy());
      }
      return;
    }
  }

  // 2. Otherwise, stream live while caching in background
  res.setHeader("Content-Type", "audio/mpeg");
  res.setHeader("Cache-Control", "no-cache, no-store");
  res.setHeader("Accept-Ranges", "none");

  try {
    const { inputTarget, isDisk } = await resolveFfmpegMediaInput(
      magnetUri,
      req,
      fileIndex,
      season,
      episode
    );

    const args: string[] = [
      "-nostdin",
      "-v",
      "error",
      "-probesize",
      "5000000",
      "-analyzeduration",
      "5000000",
      "-fflags",
      isDisk ? "+fastseek" : "+nobuffer+fastseek",
      "-flush_packets",
      "1",
    ];
    if (ss > 0) {
      args.push("-ss", String(ss));
    }
    args.push("-i", inputTarget);
    args.push(
      "-vn",
      "-sn",
      "-dn",
      "-map",
      `0:a:${track}`,
      "-c:a",
      "libmp3lame",
      "-ac",
      "2",
      "-b:a",
      "192k",
      "-threads",
      String(config.FFMPEG_THREADS),
      "-f",
      "mp3",
      "pipe:1"
    );

    if (!canSpawnFfmpeg()) {
      return res.status(503).send("Server audio transcode capacity busy — retry in a moment.");
    }

    const ff = spawn(getFfmpegPath(), args);
    (ff as any).startTime = Date.now();
    (ff as any).__infoHash = String(infoHash || "").toLowerCase();
    activeStreamProcs.add(ff);
    // Register for per-client stream replacement
    registerClientStream(clientIp, infoHash, "audio", ff);

    let ffStderr = "";
    ff.stderr?.on("data", (chunk: any) => {
      if (ffStderr.length < 2048) {
        ffStderr += chunk.toString();
      }
    });

    // If starting from 0:00 and no background transcode is active, simultaneously save to cache file!
    let fileStream: fs.WriteStream | null = null;
    let cacheState: AudioCacheState | null = null;
    if (ss === 0 && !audioTranscodeMap.has(cacheKey)) {
      const filePath = path.join(AUDIO_CACHE_DIR, `${cacheKey}.mp3`);
      cacheState = { filePath, complete: false, process: ff };
      audioTranscodeMap.set(cacheKey, cacheState);
      fileStream = fs.createWriteStream(filePath);
      fileStream.on("error", (err) => {
        console.warn("[AudioCache WriteStream error]:", err?.message || err);
      });
      ff.stdout.pipe(fileStream);
    }

    ff.stdout.pipe(res);

    let cleaned = false;
    const waitForFileStreamClose = () => {
      if (!fileStream) return Promise.resolve();
      // If already closed/destroyed/ended, resolve immediately
      if (fileStream.closed || fileStream.destroyed || fileStream.writableEnded) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        const timeout = setTimeout(() => resolve(), 500); // fallback so ff.on("close") never hangs
        fileStream.once("close", () => {
          clearTimeout(timeout);
          resolve();
        });
        fileStream.once("error", () => {
          clearTimeout(timeout);
          resolve();
        });
      });
    };
    ff.on("close", async (code) => {
      activeStreamProcs.delete(ff);
      if (fileStream && cacheState) {
        await waitForFileStreamClose();
        if (code === 0 && fs.existsSync(cacheState.filePath)) {
          cacheState.complete = true;
          console.log(`[AudioCache] Track fully cached to disk: ${cacheKey}`);
        } else {
          audioTranscodeMap.delete(cacheKey);
          try {
            if (fs.existsSync(cacheState.filePath)) fs.unlinkSync(cacheState.filePath);
          } catch { }
        }
      }
      if (code !== 0 && code !== null && !cleaned) {
        const msg = ffStderr.trim().slice(-400);
        if (msg) {
          console.warn(`[TorrentAudio] track=${track} ss=${ss} ffmpeg exit ${code}: ${msg}`);
        }
      }
    });

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      activeStreamProcs.delete(ff);
      unregisterClientStream(clientIp, infoHash, "audio", ff);
      try { ff.stdout.unpipe(res); } catch { }
      if (fileStream) {
        try { ff.stdout.unpipe(fileStream); } catch { }
      }
      killFfmpegGracefully(ff);
      if (fileStream) {
        try { fileStream.destroy(); } catch { }
        // Delete partial cache file on abort
        try { fs.unlinkSync(cacheState!.filePath); } catch { }
        // Remove from map so it doesn't stay stuck as incomplete
        audioTranscodeMap.delete(cacheKey);
      }
    };
    req.on("close", cleanup);
    res.on("close", cleanup);
    res.on("error", cleanup);

    ff.on("error", (err) => {
      activeStreamProcs.delete(ff);
      console.warn("[TorrentAudio ffmpeg error]:", err?.message);
      if (!res.headersSent) res.status(500).end();
    });

  } catch (err: any) {
    console.error("[TorrentAudio handler error]:", err?.message);
    if (!res.headersSent) res.status(500).end();
  }
}

const SUBTITLE_VTT_CACHE_MAX = 20;
const subtitleVttCache = new Map<string, string>();
interface PendingSubtitleTask {
  promise: Promise<string | null>;
  waiters: number;
  cancelIfUnused: () => void;
}
const pendingSubtitleExtractions = new Map<string, PendingSubtitleTask>();

/**
 * GET /streamSubtitle?torrent=...&streamIndex=...
 * Extracts embedded subtitle tracks to WebVTT format with single-flight dedup and bounded cache.
 */
export async function handleTorrentSubtitle(req: any, res: any) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");

  const magnetUri = extractMagnetFromRequest(req);
  if (!magnetUri) {
    return res.status(400).send("Missing torrent parameter");
  }
  if (!magnetUri.startsWith("magnet:?") && !magnetUri.startsWith("/")) {
    return res.status(400).json({ error: "Only magnet links and local paths are accepted" });
  }

  res.setHeader("Content-Type", "text/vtt; charset=utf-8");

  const streamIndex = parseInt(req.query?.streamIndex || "0", 10);
  const fileIndex = extractFileIndexFromRequest(req);
  const season = extractSeasonFromRequest(req);
  const episode = extractEpisodeFromRequest(req);
  const infoHash = extractInfoHash(magnetUri) || magnetUri;
  const sEpKey = season != null && episode != null ? `_s${season}e${episode}` : "";
  const subCacheKey = `${infoHash}${sEpKey}_file_${fileIndex != null ? fileIndex : "default"}_sub_${streamIndex}`;

  const cachedVtt = subtitleVttCache.get(subCacheKey);
  if (cachedVtt) {
    // LRU refresh: move to end
    subtitleVttCache.delete(subCacheKey);
    subtitleVttCache.set(subCacheKey, cachedVtt);
    return res.status(200).send(cachedVtt);
  }

  try {
    let task = pendingSubtitleExtractions.get(subCacheKey);
    if (task) {
      task.waiters += 1;
    } else {
      let ffProc: ReturnType<typeof spawn> | null = null;
      let cancelled = false;
      let timeoutTimer: ReturnType<typeof setTimeout> | null = null;

      const newTask: PendingSubtitleTask = {
        waiters: 1,
        cancelIfUnused: () => {
          if (newTask.waiters <= 0 && !cancelled) {
            cancelled = true;
            if (timeoutTimer) {
              clearTimeout(timeoutTimer);
              timeoutTimer = null;
            }
            killFfmpegGracefully(ffProc);
          }
        },
        promise: Promise.resolve(null),
      };

      pendingSubtitleExtractions.set(subCacheKey, newTask);
      newTask.promise = (async (): Promise<string | null> => {
        try {
          const { inputTarget, isDisk } = await resolveFfmpegMediaInput(
            magnetUri,
            req,
            fileIndex,
            season,
            episode
          );
          if (cancelled || newTask.waiters <= 0) return null;

          return await new Promise<string | null>((resolve) => {
            const args: string[] = [
              "-nostdin",
              "-v",
              "error",
              "-probesize",
              "5000000",
              "-analyzeduration",
              "5000000",
              "-i",
              inputTarget,
              "-vn",
              "-an",
              "-dn",
              "-map",
              `0:${streamIndex}`,
              "-threads",
              String(config.FFMPEG_THREADS),
              "-f",
              "webvtt",
              "pipe:1",
            ];

            if (!canSpawnFfmpeg()) {
              resolve(null);
              return;
            }

            const ff = spawn(getFfmpegPath(), args);
            ffProc = ff;
            (ff as any).startTime = Date.now();
            (ff as any).__infoHash = String(infoHash || "").toLowerCase();
            activeStreamProcs.add(ff);

            const chunks: Buffer[] = [];
            let totalBytes = 0;
            const MAX_VTT_BYTES = 10 * 1024 * 1024;
            let ffStderr = "";
            let settled = false;
            const finish = (val: string | null) => {
              if (settled) return;
              settled = true;
              activeStreamProcs.delete(ff);
              if (timeoutTimer) {
                clearTimeout(timeoutTimer);
                timeoutTimer = null;
              }
              resolve(val);
            };

            // Configurable ffprobe timeout via env var (default 45s)
            const ffprobeTimeoutMs = Number(process.env.FFPROBE_TIMEOUT_MS || 45000);
            timeoutTimer = setTimeout(() => {
              cancelled = true;
              console.warn(`[TorrentSubtitle] Extraction timeout (${subCacheKey}), killing ffmpeg`);
              killFfmpegGracefully(ff);
              finish(null);
            }, isDisk ? ffprobeTimeoutMs : 90000);

            ff.stdout.on("data", (chunk: Buffer) => {
              totalBytes += chunk.length;
              if (totalBytes <= MAX_VTT_BYTES) {
                chunks.push(chunk);
              } else if (!cancelled) {
                cancelled = true;
                try { ff.kill("SIGKILL"); } catch { }
                finish(null);
              }
            });

            ff.stderr?.on("data", (chunk: any) => {
              if (ffStderr.length < 2048) {
                ffStderr += chunk.toString();
              }
            });

            ff.on("error", (err) => {
              console.warn("[TorrentSubtitle ffmpeg error]:", err?.message);
              finish(null);
            });

            ff.on("close", (code) => {
              if (cancelled) {
                finish(null);
                return;
              }
              const vttText = Buffer.concat(chunks).toString("utf8");
              if (code === 0 && vttText.trim().length > 0) {
                if (subtitleVttCache.size >= SUBTITLE_VTT_CACHE_MAX) {
                  const oldestKey = subtitleVttCache.keys().next().value;
                  if (oldestKey) subtitleVttCache.delete(oldestKey);
                }
                subtitleVttCache.set(subCacheKey, vttText);
                finish(vttText);
              } else {
                const msg = ffStderr.trim().slice(-300);
                if (msg) {
                  console.warn(`[TorrentSubtitle] stream=${streamIndex} exit=${code}: ${msg}`);
                }
                finish(null);
              }
            });
          });
        } finally {
          pendingSubtitleExtractions.delete(subCacheKey);
        }
      })();

      task = newTask;
    }

    let released = false;
    const releaseWaiter = () => {
      if (released) return;
      released = true;
      task!.waiters = Math.max(0, task!.waiters - 1);
      task!.cancelIfUnused();
    };
    req.on("close", releaseWaiter);

    const vtt = await task.promise;
    if (!released) {
      released = true;
      task.waiters = Math.max(0, task.waiters - 1);
    }
    req.removeListener("close", releaseWaiter);

    if (res.writableEnded || req.destroyed) return;
    if (vtt) {
      return res.status(200).send(vtt);
    }
    if (!res.headersSent) {
      return res.status(404).send("Subtitle track could not be extracted");
    }
  } catch (err: any) {
    console.error("[TorrentSubtitle handler error]:", err?.message);
    if (!res.headersSent) res.status(500).end();
  }
}
