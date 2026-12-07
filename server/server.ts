import config from "./config.ts";
import fs from "node:fs";
import express, { type Response } from "express";
import bodyParser from "body-parser";
import compression from "compression";
import cors from "cors";
import {
  apiErrorHandler,
  corsOrigin,
  isMagnet,
  securityHeaders,
  streamKeyGuard,
  mintStreamKey,
  mintHostToken,
  verifyHostToken,
  isBlockedHost,
  hasPathTraversal,
  validateSafeExternalUrl,
} from "./security.ts";
import { destroyTorrentClient, removeTorrent } from "./torrent.ts";
import { cleanupPostgres } from "./cleanup.ts";
import https from "node:https";
import http from "node:http";
import { pipeline } from "node:stream/promises";
import { Server } from "socket.io";
import { searchYoutube, youtubePlaylist } from "./utils/youtube.ts";
import { Room } from "./room.ts";
import { redis, redisCount } from "./utils/redis.ts";
import {
  getCustomerByUid,
  createSelfServicePortal,
  getIsSubscriberByUid,
  stripe,
} from "./utils/stripe.ts";
import { deleteUser, validateUserToken, verifyIdTokenOnly } from "./utils/firebase.ts";
import path from "node:path";
import { getStartOfDay } from "./utils/time.ts";
import { getSessionLimitSeconds } from "./vm/utils.ts";
import { postgres, insertObject, upsertObject } from "./utils/postgres.ts";
import axios, { isAxiosError } from "axios";
import crypto from "node:crypto";
import { gzipSync } from "node:zlib";
import { resolveShard } from "./utils/resolveShard.ts";
import { makeRoomName, makeUserName } from "./utils/moniker.ts";
import { getStats } from "./utils/getStats.ts";
import {
  handleTorrentData,
  handleTorrentProgress,
  handleTorrentStream,
  handleTorrentAudio,
  handleTorrentInfo,
  handleTorrentSubtitle,
} from "./torrent.ts";
import { movieRouter } from "./movieService.ts";

if (process.env.NODE_ENV === "development") {
  axios.interceptors.request.use(
    (config) => {
      // console.log(config);
      return config;
    },
    (error) => {
      console.error(error);
    },
  );
}

const releaseInterval = 5 * 60 * 1000;
const app = express();
let server = null as https.Server | http.Server | null;
if (config.SSL_KEY_FILE && config.SSL_CRT_FILE) {
  const key = fs.readFileSync(config.SSL_KEY_FILE);
  const cert = fs.readFileSync(config.SSL_CRT_FILE);
  server = https.createServer({ key: key, cert: cert }, app);
} else {
  server = new http.Server(app);
}
process.on("uncaughtException", (err) => {
  console.error("[UncaughtException Prevented Server Crash]:", err?.message || err);
});
process.on("unhandledRejection", (reason) => {
  console.warn("[UnhandledRejection Prevented Server Crash]:", reason);
});

server?.listen(config.PORT, config.HOST);

const io = new Server(server, {
  cors: {
    origin: corsOrigin,
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Host-Token", "X-Sidecar-Secret"],
    credentials: true,
  },
  transports: ["websocket"],
  pingInterval: 25000,
  pingTimeout: 60000,
  perMessageDeflate: false,
  maxHttpBufferSize: 1e6,
});
io.engine.use(async (req: any, res: Response, next: () => void) => {
  const roomId = req._query.roomId;
  if (!roomId) {
    return next();
  }
  // Attempt to ensure the room being connected to is loaded in memory
  // If it doesn't exist, we may fail later with "invalid namespace"
  const shard = resolveShard(roomId);
  const key = "/" + roomId;
  if (rooms.has(key)) {
    return next();
  }
  // Check to make sure this shard should load this room
  const isCorrectShard = !config.SHARD || shard === Number(config.SHARD);
  if (!isCorrectShard || rooms.size >= MAX_ROOMS) {
    return next();
  }
  // Get the room data from postgres (never let a DB hiccup hang the handshake)
  let persistedRoom: PersistentRoom | undefined;
  try {
    persistedRoom = (
      await postgres?.query<PersistentRoom>(
        `SELECT * from room where "roomId" = $1`,
        [key],
      )
    )?.rows?.[0];
  } catch (e: any) {
    console.warn("[WARNING]: room preload query failed: %s", e?.message ?? e);
  }
  // Only recover rooms that actually exist in Postgres (prevents bypassing /createRoom & MAX_ROOMS)
  if (!rooms.has(key) && persistedRoom) {
    const data = persistedRoom.data
      ? JSON.stringify(persistedRoom.data)
      : undefined;
    const room = new Room(io, key, data);
    room.onTerminate = () => terminateRoomInstance(key);
    rooms.set(key, room);
    console.log(
      "loading/recovering room %s into memory on shard %s",
      roomId,
      config.SHARD,
    );
  }
  next();
});

const rooms = new Map<string, Room>();
// Following functions iterate over in-memory rooms. They are async, and a
// rejected promise from a bare setInterval callback is an unhandled rejection
// (Node 22 exits the process), so always catch.
const runSafely = (fn: () => unknown, label: string) => {
  Promise.resolve()
    .then(fn)
    .catch((e: any) =>
      console.warn(`[WARNING]: ${label} failed: %s`, e?.message ?? e),
    );
};
setInterval(() => runSafely(minuteMetrics, "minuteMetrics"), 60 * 1000);
setInterval(() => runSafely(release, "release"), releaseInterval);
const scheduleSaveRooms = () => {
  setTimeout(async () => {
    try {
      await saveRooms();
    } catch (e: any) {
      console.warn("[WARNING]: saveRooms failed: %s", e?.message ?? e);
    } finally {
      scheduleSaveRooms();
    }
  }, config.SAVE_ROOMS_INTERVAL_MS);
};
scheduleSaveRooms();
if (!config.SHARD || Number(config.SHARD) === 1) {
  const schedulePostgresCleanup = () => {
    setTimeout(async () => {
      try {
        await cleanupPostgres();
      } catch (e: any) {
        console.warn("[WARNING]: cleanupPostgres failed: %s", e?.message ?? e);
      } finally {
        schedulePostgresCleanup();
      }
    }, 5 * 60 * 1000);
  };
  void cleanupPostgres().finally(schedulePostgresCleanup);
}
if (process.env.NODE_ENV === "development") {
  try {
    import("./vmWorker.ts");
    // import('./syncSubs.ts');
    // import('./timeSeries.ts');
  } catch (e) {
    console.error(e);
  }
}

app.set("trust proxy", "loopback"); // real client IP comes from our own nginx
app.disable("x-powered-by");
app.use(securityHeaders);
app.use(
  ["/stream", "/data", "/progress", "/streamInfo", "/streamAudio", "/streamSubtitle", "/stream-proxy"],
  cors({
    origin: "*",
    methods: ["GET", "HEAD", "OPTIONS"],
    allowedHeaders: "*",
    exposedHeaders: ["Content-Range", "Content-Length", "Accept-Ranges"],
  }),
);
app.use(
  cors({
    origin: corsOrigin,
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Host-Token", "X-Sidecar-Secret"],
    credentials: true,
  }),
);
app.use(bodyParser.json());
app.use(bodyParser.raw({ type: "text/plain", limit: 1000000 }));
app.use("/api/movies", movieRouter);

app.get("/ping", (_req, res) => {
  res.json("pong");
});

const isDirectLocalSidecar = (req: express.Request): boolean => {
  const sidecarSecret = process.env.SIDECAR_SECRET;
  if (sidecarSecret && req.headers["x-sidecar-secret"] === sidecarSecret) {
    return true;
  }
  // Behind nginx (trust proxy: loopback), proxied clients carry X-Forwarded-For / X-Real-IP
  // and req.ip is the real client IP. Never trust req.socket.remoteAddress alone.
  const hasProxyHeaders = Boolean(
    req.headers["x-forwarded-for"] || req.headers["x-real-ip"],
  );
  if (hasProxyHeaders) return false;
  const ip = req.ip || "";
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
};

// Localhost-only room sync diagnostic endpoint
app.get("/api/room-debug/:roomId", (req, res) => {
  if (!isDirectLocalSidecar(req)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  const key = "/" + String(req.params.roomId || "").replace(/^\//, "");
  const room = rooms.get(key) as any;
  if (!room) {
    res.status(404).json({ error: "Room not found" });
    return;
  }
  res.json({
    roomId: room.roomId,
    video: room.video,
    videoTS: room.videoTS,
    paused: room.paused,
    playbackRate: room.playbackRate,
    controller: room.controller,
    creatorUid: room.creatorUid,
    roster: room.getRosterForStats?.() || [],
    tsMap: room.tsMap || {},
  });
});

// Client-side error logger: React ErrorBoundary sends errors here via sendBeacon
app.post("/api/client-error", (req, res) => {
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    console.error("[ClientError]", JSON.stringify(body));
  } catch { }
  res.status(204).end();
});

// ICE servers endpoint: serves STUN + TURN configuration from server-side env
// Client fetches this on startup/room join to avoid exposing TURN credentials in Vite bundle
app.get("/api/ice-servers", (_req, res) => {
  const servers: RTCIceServer[] = [
    // Verified fast STUN servers
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
    { urls: "stun:global.stun.twilio.com:3478" },
    { urls: "stun:relay1.expressturn.com:3478" },
  ];

  // Optional JSON override: ICE_SERVERS_JSON=[{"urls":["turn:host:port?transport=udp"],"username":"...","credential":"..."}]
  if (process.env.ICE_SERVERS_JSON) {
    try {
      const parsed = JSON.parse(process.env.ICE_SERVERS_JSON);
      if (Array.isArray(parsed)) {
        for (const s of parsed) {
          if (s && s.urls) servers.push(s);
        }
      }
    } catch (e) {
      console.warn("[ice-servers] Failed to parse ICE_SERVERS_JSON:", e);
    }
  }

  // Add TURN servers from individual env vars: TURN_URL_1..10, TURN_USERNAME_i, TURN_CREDENTIAL_i
  for (let i = 1; i <= 10; i++) {
    const url = process.env[`TURN_URL_${i}`];
    if (!url) continue;
    const username = process.env[`TURN_USERNAME_${i}`];
    const credential = process.env[`TURN_CREDENTIAL_${i}`];
    const turnServer: RTCIceServer = { urls: url };
    if (username) turnServer.username = username;
    if (credential) turnServer.credential = credential;
    servers.push(turnServer);
  }

  res.json({ iceServers: servers });
});

// In-memory fallback cache for subtitles when Redis is not available.
// Bounded: every entry can be ~1 MB, and the box only has 1 GB of RAM.
const SUBTITLE_CACHE_MAX = Number(process.env.SUBTITLE_CACHE_MAX || 150);
const memorySubtitleCache = new Map<string, { buffer: Buffer; expiresAt: number }>();
const MAX_ROOMS = Number(process.env.MAX_ROOMS || 200);

function cacheSubtitle(hash: string, buffer: Buffer, ttlMs: number): void {
  memorySubtitleCache.delete(hash); // re-insert so Map order stays LRU-ish
  memorySubtitleCache.set(hash, { buffer, expiresAt: Date.now() + ttlMs });
  while (memorySubtitleCache.size > SUBTITLE_CACHE_MAX) {
    const oldest = memorySubtitleCache.keys().next().value;
    if (oldest === undefined) break;
    memorySubtitleCache.delete(oldest);
  }
}

function readSubtitle(hash: string): Buffer | undefined {
  const cached = memorySubtitleCache.get(hash);
  if (!cached) return undefined;
  if (cached.expiresAt <= Date.now()) {
    memorySubtitleCache.delete(hash);
    return undefined;
  }
  // True LRU: move to end on read
  memorySubtitleCache.delete(hash);
  memorySubtitleCache.set(hash, cached);
  return cached.buffer;
}

// Data's already compressed so go before the compression middleware
app.get("/subtitle/:hash", async (req, res) => {
  const hash = req.params.hash;
  const key = "subtitle:" + hash;
  let buf: Buffer | null | undefined;
  try {
    buf = await redis?.getBuffer(key);
  } catch { }
  if (!buf) {
    buf = readSubtitle(hash);
  }
  if (!buf) {
    res.status(404).end("not found");
    return;
  }
  try {
    await redis?.expire(key, 24 * 60 * 60);
  } catch { }
  res.setHeader("Content-Encoding", "gzip");
  res.setHeader("Content-Type", "text/vtt; charset=utf-8");
  res.end(buf);
});

app.use(
  compression({
    filter: (req, res) => {
      const p = req.path || "";
      if (
        p.startsWith("/stream") ||
        p.startsWith("/proxy") ||
        p.startsWith("/data")
      ) {
        return false;
      }
      const ct = String(res.getHeader("Content-Type") || "");
      if (
        ct.startsWith("video/") ||
        ct.startsWith("audio/") ||
        ct === "application/octet-stream"
      ) {
        return false;
      }
      return compression.filter(req, res);
    },
  }),
);

app.post("/subtitle", async (req, res) => {
  const data = req.body;
  if (!data || (typeof data !== "string" && !Buffer.isBuffer(data))) {
    res.status(400).json({ error: "invalid subtitle data" });
    return;
  }
  // calculate hash, gzip and save
  const hash = crypto
    .createHash("sha256")
    .update(typeof data === "string" ? Buffer.from(data, "utf8") : data)
    .digest()
    .toString("hex");
  let gzipData = gzipSync(data);
  // Enforce 1MB compressed size limit to prevent OOM
  const MAX_SUBTITLE_SIZE = 1024 * 1024; // 1MB
  if (gzipData.length > MAX_SUBTITLE_SIZE) {
    res.status(413).json({ error: "Subtitle too large (max 1MB compressed)" });
    return;
  }
  try {
    if (redis) {
      await redis.setex("subtitle:" + hash, 24 * 60 * 60, gzipData);
    } else {
      cacheSubtitle(hash, gzipData, 24 * 60 * 60 * 1000);
    }
  } catch {
    cacheSubtitle(hash, gzipData, 24 * 60 * 60 * 1000);
  }
  redisCount("subUploads");
  res.json({ hash });
});

app.get("/downloadSubtitles", async (req, res) => {
  try {
    const downloadUrl = (req.query.downloadUrl || req.query.url) ? String(req.query.downloadUrl || req.query.url) : "";
    const fileId = req.query.file_id ? String(req.query.file_id) : "";

    let directDownloadLink = downloadUrl;

    // If official OpenSubtitles file_id and key are available and no direct url
    if (!directDownloadLink && fileId && config.OPENSUBTITLES_KEY) {
      try {
        const urlResp = await axios<{ link: string }>({
          url: "https://api.opensubtitles.com/api/v1/download",
          method: "POST",
          headers: {
            "User-Agent": "dipkri v1",
            "Api-Key": config.OPENSUBTITLES_KEY,
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          data: { file_id: fileId },
          timeout: 6000,
        });
        directDownloadLink = urlResp.data?.link;
      } catch (err: any) {
        console.warn("Official OpenSubtitles download failed:", err.message);
      }
    }

    if (!directDownloadLink) {
      res.status(400).json({ error: "No download URL available" });
      return;
    }

    const safeTarget = await validateSafeExternalUrl(directDownloadLink);
    if (!safeTarget) {
      res.status(403).json({ error: "Blocked subtitle download URL" });
      return;
    }

    // Fetch subtitle text from directDownloadLink with strict redirect & size limits
    const subResp = await axios.get(safeTarget.url.toString(), {
      responseType: "arraybuffer",
      timeout: 10000,
      maxRedirects: 0,
      maxContentLength: 2 * 1024 * 1024,
      maxBodyLength: 2 * 1024 * 1024,
      httpAgent: safeTarget.httpAgent,
      httpsAgent: safeTarget.httpsAgent,
    });
    const rawBuffer = Buffer.from(subResp.data);
    if (rawBuffer.length > 2 * 1024 * 1024) {
      res.status(413).json({ error: "Subtitle too large" });
      return;
    }
    const rawText = rawBuffer.toString("utf8");

    // Convert standard SRT to WebVTT format so all HTML5 video players can parse it
    let vttText = rawText;
    if (!rawText.trim().startsWith("WEBVTT")) {
      vttText = "WEBVTT\n\n" + rawText.replace(/\r\n|\r/g, "\n").replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");
    }

    const gzipData = gzipSync(Buffer.from(vttText, "utf8"));
    if (gzipData.length > 1024 * 1024) {
      res.status(413).json({ error: "Subtitle too large" });
      return;
    }
    const hash = crypto
      .createHash("sha256")
      .update(gzipData)
      .digest()
      .toString("hex");

    try {
      if (redis) {
        await redis.setex("subtitle:" + hash, 24 * 60 * 60, gzipData);
      } else {
        cacheSubtitle(hash, gzipData, 24 * 60 * 60 * 1000);
      }
    } catch {
      cacheSubtitle(hash, gzipData, 24 * 60 * 60 * 1000);
    }

    redisCount("subDownloadsOS");
    res.json({ url: "/subtitle/" + hash, link: "/subtitle/" + hash });
  } catch (e: any) {
    if (isAxiosError(e)) {
      console.warn("downloadSubtitles error:", e.message);
    }
    res.status(500).json({ error: "Failed to download subtitle" });
  }
});

app.get("/searchSubtitles", async (req, res) => {
  try {
    let title = req.query.title
      ? String(req.query.title).trim()
      : req.query.query
        ? String(req.query.query).trim()
        : "";
    const url = req.query.url ? String(req.query.url).trim() : "";
    const seasonNum = Number(req.query.season) || 0;
    const episodeNum = Number(req.query.episode) || 0;
    const hasEpisode = seasonNum > 0 && episodeNum > 0;
    const reqLang = req.query.lang ? String(req.query.lang).trim() : "en";
    const subLangs = reqLang === "all" ? "en,hi,es" : reqLang === "hi" ? "hi,en" : reqLang;

    if (!title && url) {
      const dnMatch = url.match(/[?&]dn=([^&]+)/i);
      if (dnMatch) {
        try {
          title = decodeURIComponent(dnMatch[1].replace(/\+/g, " "));
        } catch { }
      }
      if (!title) {
        try {
          const u = new URL(url, "http://127.0.0.1");
          const p = u.pathname.split("/").filter(Boolean).pop();
          if (p && p !== "stream") {
            title = decodeURIComponent(p);
          }
        } catch { }
      }
    }

    // 1. Try official OpenSubtitles API if key configured
    if (config.OPENSUBTITLES_KEY) {
      try {
        let subUrl = "";
        if (url) {
          const safeTarget = await validateSafeExternalUrl(url);
          if (!safeTarget) {
            res.status(403).json({ error: "Blocked subtitle hash URL" });
            return;
          }
          const startResp = await axios({
            method: "get",
            url: safeTarget.url.toString(),
            headers: { Range: "bytes=0-65535" },
            responseType: "arraybuffer",
            timeout: 5000,
            maxRedirects: 0,
            maxContentLength: 128 * 1024,
            httpAgent: safeTarget.httpAgent,
            httpsAgent: safeTarget.httpsAgent,
          });
          const start = startResp.data;
          const size = Number(startResp.headers["content-range"]?.split("/")[1]);
          const endResp = await axios({
            method: "get",
            url: safeTarget.url.toString(),
            headers: { Range: `bytes=${size - 65536}-` },
            responseType: "arraybuffer",
            timeout: 5000,
            maxRedirects: 0,
            maxContentLength: 128 * 1024,
            httpAgent: safeTarget.httpAgent,
            httpsAgent: safeTarget.httpsAgent,
          });
          const end = endResp.data;
          let hash = computeOpenSubtitlesHash(start, end, size);
          subUrl = `https://api.opensubtitles.com/api/v1/subtitles?moviehash=${hash}&languages=${encodeURIComponent(subLangs)}`;
        } else if (title) {
          subUrl =
            `https://api.opensubtitles.com/api/v1/subtitles?query=${encodeURIComponent(title)}` +
            `&languages=${encodeURIComponent(subLangs)}` +
            (hasEpisode
              ? `&season_number=${seasonNum}&episode_number=${episodeNum}`
              : "");
        }
        if (subUrl) {
          const response = await axios.get(subUrl, {
            headers: {
              "User-Agent": "dipkri v1",
              "Api-Key": config.OPENSUBTITLES_KEY,
            },
            timeout: 5000,
          });
          if (response.data?.data && Array.isArray(response.data.data) && response.data.data.length > 0) {
            const mappedOfficial = response.data.data.map((item: any) => {
              const rel = item.attributes?.release || item.attributes?.files?.[0]?.file_name || "Subtitle Track";
              const lang = (item.attributes?.language || "EN").toUpperCase();
              const fid = item.attributes?.files?.[0]?.file_id;
              const directUrl = item.attributes?.downloadUrl || item.url || "";
              return {
                id: String(item.id || fid),
                type: "subtitle",
                name: rel,
                title: rel,
                release: rel,
                lang,
                language: lang,
                format: (item.attributes?.format || "SRT").toUpperCase(),
                file_id: fid,
                url: directUrl,
                downloadUrl: directUrl,
                attributes: {
                  ...item.attributes,
                  release: rel,
                  language: lang,
                  format: item.attributes?.format || "SRT",
                },
              };
            });
            redisCount("subSearchesOS");
            res.json(mappedOfficial);
            return;
          }
        }
      } catch (e: any) {
        console.warn("Official OpenSubtitles search error:", e.message);
      }
    }

    // 2. High-reliability fallback using Cinemeta + Stremio OpenSubtitles v3
    if (title) {
      let imdbId = "";
      try {
        let cleanTitle = title.replace(/\.(mp4|mkv|avi|webm|mov|flv|ts)$/i, "");
        // Strip pirate sites, domains, release group watermarks e.g. www.1TamilMV.capital, TamilBlasters, etc.
        // eslint-disable-next-line security/detect-unsafe-regex -- bounded: label <=63 chars, <=4 labels
        cleanTitle = cleanTitle.replace(/^(?:\[[^\]]{1,100}\]|\([^\)]{1,100}\)|(?:www\.)?[a-z0-9-]{1,63}(?:\.[a-z]{2,8}){1,4})\s*[-_–—:]*\s*/gi, "");
        cleanTitle = cleanTitle.replace(/\b(?:1TamilMV|TamilMV|TamilBlasters|TamilRockers|TamilYogi|Movierulz|Bolly4u|KatmovieHD|Vegamovies|YTS|YIFY|PSA|GalaxyRG|TGx|ETRG|RARBG|Extratorrent|TorrentCounter|Cinemavilla|Kuttymovies|Pagalworld|PaglaMovies|Isaimini|MadrasRockers|MalluMv|JioRockers|BalaRockers|1TamilBlasters|capital)\b\s*[-_–—:]*\s*/gi, "");
        cleanTitle = cleanTitle.replace(/[\._\-]/g, " ").replace(/\s+/g, " ").trim();

        const yearMatch = cleanTitle.match(/[\(\[]?\b(19\d\d|20\d\d)\b[\)\]]?/);
        if (yearMatch && typeof yearMatch.index === "number") {
          cleanTitle = cleanTitle.slice(0, yearMatch.index + yearMatch[0].length).trim();
        }

        // Episode requests must resolve a *series* id; searching movies first
        // returns the film with the same name and every subtitle lookup misses.
        const catalogOrder = hasEpisode ? ["series", "movie"] : ["movie", "series"];
        for (const kind of catalogOrder) {
          if (imdbId) break;
          try {
            const found = await axios.get(
              `https://v3-cinemeta.strem.io/catalog/${kind}/top/search=${encodeURIComponent(cleanTitle)}.json`,
              { timeout: 5000 }
            );
            imdbId = found.data?.metas?.[0]?.imdb_id || found.data?.metas?.[0]?.id || "";
          } catch (err: any) {
            console.warn(`Cinemeta ${kind} lookup error:`, err.message);
          }
        }
      } catch (err: any) {
        console.warn("Cinemeta lookup error:", err.message);
      }

      if (imdbId) {
        try {
          const subsUrl = hasEpisode
            ? `https://opensubtitles-v3.strem.io/subtitles/series/${imdbId}:${seasonNum}:${episodeNum}.json`
            : `https://opensubtitles-v3.strem.io/subtitles/movie/${imdbId}.json`;
          const subsResp = await axios.get(subsUrl, { timeout: 7000 });
          const list = subsResp.data?.subtitles || [];
          if (Array.isArray(list) && list.length > 0) {
            const sortedList = [...list].sort((a: any, b: any) => {
              if (reqLang === "all") return 0;
              const aLang = (a.lang || "").toLowerCase();
              const bLang = (b.lang || "").toLowerCase();
              const isMatch = (l: string) => {
                if (reqLang === "hi") return l === "hin" || l === "hi";
                if (reqLang === "es") return l === "spa" || l === "es";
                if (reqLang === "en") return l === "eng" || l === "en";
                return l === reqLang.toLowerCase();
              };
              const matchA = isMatch(aLang);
              const matchB = isMatch(bLang);
              if (matchA && !matchB) return -1;
              if (!matchA && matchB) return 1;
              return 0;
            });
            const mapped = sortedList.slice(0, 35).map((sub: any) => {
              const releaseName = sub.subtitleFileName || sub.movieReleaseName || "Subtitle Track";
              const langCode = (sub.lang || "en").toUpperCase();
              return {
                id: String(sub.id),
                type: "subtitle",
                name: releaseName,
                title: releaseName,
                release: releaseName,
                lang: langCode,
                language: langCode,
                format: "SRT",
                url: sub.url,
                downloadUrl: sub.url,
                attributes: {
                  release: releaseName,
                  language: langCode,
                  format: "SRT",
                  files: [{ file_id: String(sub.id), file_name: sub.subtitleFileName || releaseName }],
                  downloadUrl: sub.url,
                },
              };
            });
            redisCount("subSearchesOS");
            res.json(mapped);
            return;
          }
        } catch (subErr: any) {
          console.warn("Stremio OpenSubtitles error:", subErr.message);
        }
      }
    }

    res.json([]);
  } catch (e: any) {
    console.error("searchSubtitles error:", e.message);
    res.json([]);
  }
});

app.get("/stats", async (req, res) => {
  if (req.query.key && req.query.key === config.STATS_KEY) {
    const stats = await getStats();
    res.json(stats);
  } else {
    res.status(403).json({ error: "Access Denied" });
  }
});

app.get("/health/:metric", async (req, res) => {
  const vmManagerStats = (
    await axios.get("http://localhost:" + config.VMWORKER_PORT + "/stats")
  ).data;
  const result = vmManagerStats[req.params.metric]?.availableVBrowsers?.length;
  res.status(result ? 200 : 500).json(result);
});

app.get("/timeSeries", async (req, res) => {
  if (req.query.key && req.query.key === config.STATS_KEY && redis) {
    try {
      const timeSeriesData = await redis.lrange("timeSeries", 0, -1);
      const timeSeries = timeSeriesData.map((entry) => JSON.parse(entry));
      res.json(timeSeries);
    } catch {
      res.json([]);
    }
  } else {
    res.status(403).json({ error: "Access Denied" });
  }
});

app.get("/youtube", async (req, res) => {
  if (typeof req.query.q === "string") {
    try {
      redisCount("youtubeSearch");
      const items = await searchYoutube(req.query.q);
      res.json(items);
    } catch {
      res.status(500).json({ error: "youtube error" });
    }
  } else {
    res.status(500).json({ error: "query must be a string" });
  }
});

app.get("/youtubePlaylist/:playlistId", async (req, res) => {
  try {
    const items = await youtubePlaylist(req.params.playlistId);
    res.json(items);
  } catch {
    res.status(500).json({ error: "youtube error" });
  }
});

// Socket.IO has no public "remove namespace" API. Keep the private access in
// one guarded place so an upgrade fails soft instead of throwing mid-request.
function dropNamespace(key: string): void {
  try {
    const nsps = (io as any)._nsps;
    if (nsps && typeof nsps.delete === "function") nsps.delete(key);
  } catch (e) {
    console.warn("[namespace] could not drop", key, (e as Error)?.message);
  }
}

app.post("/createRoom", async (req, res) => {
  const genName = () => "/" + makeRoomName(config.SHARD);
  let name = genName();
  console.log("createRoom: ", name);

  // Validate before allocating: a Room starts a 1 s interval and a socket.io
  // namespace, so rejecting after construction leaked one per 401/503.
  const decodedEarly = await validateUserToken(req.body?.uid, req.body?.token);
  if (config.FIREBASE_ADMIN_SDK_CONFIG && !decodedEarly) {
    res.status(401).json({ error: "Please sign in to start a party." });
    return;
  }
  if (rooms.size >= MAX_ROOMS) {
    res.status(503).json({ error: "Server is at capacity, please try again in a minute." });
    return;
  }

  const newRoom = new Room(io, name);
  const initialPassword =
    typeof req.body?.password === "string" ? req.body.password.trim().slice(0, 100) : "";
  const hashedInitialPassword = initialPassword
    ? newRoom.setInitialPassword(initialPassword)
    : null;
  if (req.body?.isChatDisabled === true) {
    newRoom.isChatDisabled = true;
  }
  if (postgres) {
    const now = new Date();
    const roomObj: Record<string, unknown> = {
      roomId: newRoom.roomId,
      lastUpdateTime: now,
      creationTime: now,
    };
    if (hashedInitialPassword) {
      roomObj.password = hashedInitialPassword;
    }
    if (req.body?.isChatDisabled === true) {
      roomObj.isChatDisabled = true;
    }
    try {
      await insertObject(postgres, "room", roomObj);
    } catch (e) {
      redisCount("createRoomError");
      throw e;
    }
  }
  const decoded = decodedEarly;
  newRoom.creator = decoded?.email;
  newRoom.creatorUid = decoded?.uid;
  if (req.body?.isPrivate === true) {
    (newRoom as any).isPrivate = true;
    newRoom.controlMode = "host";
    newRoom.lock = decoded?.uid || "locked";
  }
  const preload = (req.body?.video || "").slice(0, 20000);
  if (preload) {
    redisCount("createRoomPreload");
    newRoom.video = preload;
    newRoom.paused = true;
    await newRoom.saveRoom();
  }
  const prePlaylist = Array.isArray(req.body?.playlist) && req.body?.playlist;
  if (prePlaylist) {
    for (let item of req.body.playlist) {
      newRoom.playlistAdd(null, item);
    }
  }
  const hostToken = mintHostToken(name, decoded?.uid || "");
  newRoom.onTerminate = () => terminateRoomInstance(name);
  rooms.set(name, newRoom);
  res.json({ name, hostToken });
});

async function terminateRoomInstance(key: string) {
  const room = rooms.get(key);
  if (!room) return;
  try {
    console.log("[TERMINATE_ROOM] Terminating room %s", key);
    try {
      io.of(key).emit("REC:chat", {
        id: "",
        system: true,
        msg: "This watch party has been terminated by the host.",
      });
      // Tell clients this is a room-end, not a network drop, so they navigate
      // home instead of showing a stuck "Disconnected from server" modal.
      io.of(key).emit("REC:roomTerminated", {
        reason: "The host ended this party.",
      });
    } catch { }
    const terminatedVideo = (room as any)?.video;
    room.destroy();
    rooms.delete(key);
    // Give clients a brief tick to receive REC:roomTerminated before tearing down sockets & namespace.
    setTimeout(() => {
      try {
        io.of(key).disconnectSockets(true);
      } catch { }
      dropNamespace(key);
    }, 150);
    // Purge any downloaded torrent chunks if no other active room is using the same video
    if (terminatedVideo) {
      const stillInUse = Array.from(rooms.values()).some(
        (r: any) => r?.video && r.video === terminatedVideo,
      );
      if (!stillInUse) {
        try {
          removeTorrent(terminatedVideo, `room ${key} terminated`);
        } catch { }
      }
    }
    // Clean up Redis keys for this room
    if (redis) {
      redis.del(`roomCounts:${key}`).catch(() => { });
      redis.del(`roomRosters:${key}`).catch(() => { });
    }
    if (postgres) {
      await postgres.query(`DELETE FROM room WHERE "roomId" = $1`, [key]).catch(() => { });
    }
  } catch (e) {
    console.warn("Failed to terminate room %s:", key, e);
  }
}

app.post("/terminateRoom", async (req, res) => {
  const roomId = req.body?.roomId;
  if (!roomId) {
    res.status(400).json({ error: "Missing roomId" });
    return;
  }
  const cleanId = String(roomId).replace(/^\//, "");
  const key = "/" + cleanId;
  const room = rooms.get(key);

  // Verify signed host token OR authenticated Firebase creator UID
  const providedToken = String(req.body?.hostToken || "");
  const verified = verifyHostToken(providedToken);
  const hasValidToken = Boolean(verified && verified.roomId === key);
  const decodedUser =
    req.body?.uid && req.body?.token
      ? await validateUserToken(String(req.body.uid), String(req.body.token)).catch(() => null)
      : null;
  const hasMatchingCreatorUid = Boolean(
    room &&
      decodedUser?.uid &&
      (decodedUser.uid === (room as any).creatorAuthUid ||
        decodedUser.uid === room.creatorUid),
  );

  if (!hasValidToken && !hasMatchingCreatorUid) {
    res.status(403).json({ error: "Invalid or mismatched host token" });
    return;
  }
  if (hasValidToken && verified) {
    if (room && (room as any).creatorAuthUid && verified.uid !== (room as any).creatorAuthUid) {
      res.status(403).json({ error: "Host token does not match room creator" });
      return;
    }
    if (room && !(room as any).creatorAuthUid && room.creatorUid && verified.uid && verified.uid !== room.creatorUid) {
      res.status(403).json({ error: "Host token does not match room creator" });
      return;
    }
  }
  if (room) {
    await terminateRoomInstance(key);
  }
  res.json({ success: true, terminated: cleanId });
});

app.post("/checkoutSub", async (req, res) => {
  const decoded = await validateUserToken(
    String(req.body?.uid),
    String(req.body?.token),
  );
  if (!decoded) {
    res.status(400).json({ error: "invalid user token" });
    return;
  }
  // Don't let a user subscribe twice
  if (postgres) {
    const { rows } = await postgres.query(
      "SELECT 1 FROM subscriber WHERE uid = $1 AND status = 'active'",
      [decoded.uid],
    );
    if (rows.length) {
      res.status(400).json({ error: "already subscribed" });
      return;
    }
  }
  // Reuse the existing customer for this user, or create one tagged with their UID
  // so we can find it later even if their email changes
  const customer =
    (await getCustomerByUid(decoded.uid)) ??
    (await stripe.customers.create({
      email: decoded.email,
      metadata: { firebaseUid: decoded.uid },
    }));

  // Validate return_url against allowlist to prevent open redirect
  const returnUrl = req.body.return_url;
  if (!returnUrl) {
    res.status(400).json({ error: "return_url is required" });
    return;
  }
  let returnUrlObj: URL;
  try {
    returnUrlObj = new URL(returnUrl);
  } catch {
    res.status(400).json({ error: "Invalid return_url format" });
    return;
  }
  const allowedReturnHosts = new Set([
    "dipkri.duckdns.org",
    "localhost",
    "127.0.0.1",
  ]);
  if (!allowedReturnHosts.has(returnUrlObj.hostname)) {
    res.status(400).json({ error: "return_url hostname not allowed" });
    return;
  }

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    client_reference_id: decoded.uid,
    customer: customer.id,
    line_items: [
      {
        price:
          config.NODE_ENV === "development"
            ? config.STRIPE_PRICE_ID_DEV || ""
            : config.STRIPE_PRICE_ID_PROD || "",
        quantity: 1,
      },
    ],
    success_url: returnUrl,
    cancel_url: returnUrl,
  });
  res.json({ url: session.url });
});

app.post("/manageSub", async (req, res) => {
  const decoded = await validateUserToken(
    String(req.body?.uid),
    String(req.body?.token),
  );
  if (!decoded) {
    res.status(400).json({ error: "invalid user token" });
    return;
  }
  const customer = await getCustomerByUid(decoded.uid);
  if (!customer) {
    res.status(400).json({ error: "customer not found" });
    return;
  }

  // Validate return_url against allowlist to prevent open redirect
  const returnUrl = req.body?.return_url;
  if (!returnUrl) {
    res.status(400).json({ error: "return_url is required" });
    return;
  }
  let returnUrlObj: URL;
  try {
    returnUrlObj = new URL(returnUrl);
  } catch {
    res.status(400).json({ error: "Invalid return_url format" });
    return;
  }
  const allowedReturnHosts = new Set([
    "dipkri.duckdns.org",
    "localhost",
    "127.0.0.1",
  ]);
  if (!allowedReturnHosts.has(returnUrlObj.hostname)) {
    res.status(400).json({ error: "return_url hostname not allowed" });
    return;
  }

  const session = await createSelfServicePortal(
    customer.id,
    returnUrl,
  );
  res.json(session);
});

app.delete("/deleteAccount", async (req, res) => {
  const bearer = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7).trim()
    : "";
  const decoded = await validateUserToken(
    req.body?.uid || String(req.query?.uid || ""),
    bearer || req.body?.token || String(req.query?.token || ""),
  );
  if (!decoded) {
    res.status(400).json({ error: "invalid user token" });
    return;
  }
  if (postgres) {
    // Delete rooms
    await postgres.query("DELETE FROM room WHERE owner = $1", [decoded.uid]);
    // Delete linked accounts
    await postgres.query("DELETE FROM link_account WHERE uid = $1", [
      decoded.uid,
    ]);
  }
  for (const room of rooms.values()) {
    if (room.creatorAuthUid === decoded.uid || room.creatorUid === decoded.uid) {
      room.creatorAuthUid = undefined;
      room.creatorUid = undefined;
    }
  }
  await deleteUser(decoded.uid);
  redisCount("deleteAccount");
  res.json({});
});

app.get("/metadata", async (req, res) => {
  const bearer = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7).trim()
    : "";
  const decoded = await validateUserToken(
    String(req.query?.uid || ""),
    bearer || String(req.query?.token || ""),
  );
  let isSubscriber = await getIsSubscriberByUid(decoded?.uid);
  // Has the user ever been a subscriber?
  // const customer = await getCustomerByUid(decoded.uid);
  const isFreePoolFull = false;
  const beta =
    decoded?.email != null &&
    Boolean(config.BETA_USER_EMAILS.split(",").includes(decoded?.email));
  const streamPath = config.STREAM_PATH || "";
  // log metrics but don't wait for it (an unhandled rejection would crash the process)
  if (postgres && decoded?.uid) {
    upsertObject(
      postgres,
      "active_user",
      { uid: decoded?.uid, lastActiveTime: new Date() },
      { uid: true },
    ).catch((e: any) =>
      console.warn("[WARNING]: active_user upsert failed: %s", e?.message ?? e),
    );
  }
  res.json({
    isSubscriber,
    isFreePoolFull,
    beta,
    streamPath,
  });
});

// Identity for the stream itself. Off until a Firebase admin key exists, so
// nothing changes for viewers in the meantime.
// Adding the admin key must not lock out guests on its own: enforcement is a
// deliberate flip (SEC_STREAM_AUTH=on) after the guest story is decided.
const STREAM_AUTH_CONFIGURED = Boolean(config.FIREBASE_ADMIN_SDK_CONFIG);
const STREAM_AUTH_ON =
  process.env.SEC_STREAM_AUTH === "on" ||
  (Boolean(config.ADMIN_USER_EMAILS) && process.env.SEC_STREAM_AUTH !== "off");

function isEmailAdmin(email?: string): boolean {
  if (!email) return false;
  const adminList = (config.ADMIN_USER_EMAILS || "")
    .split(",")
    .map((s: string) => s.trim().toLowerCase())
    .filter(Boolean);
  if (adminList.length === 0) return false;
  return adminList.includes(email.trim().toLowerCase());
}

app.post("/api/user-role", async (req, res) => {
  const token = String(req.body?.token || "");
  const decoded = await verifyIdTokenOnly(token);
  const email = decoded?.email;
  const isAdmin = isEmailAdmin(email);
  res.json({ isAdmin, email: email || null });
});

app.get("/.well-known/assetlinks.json", (_req, res) => {
  const defaultFp =
    "5B:CA:91:FE:85:46:65:6E:21:DD:E3:B2:A9:37:16:4D:0C:49:78:70:F8:56:9E:AD:00:E9:D0:12:70:80:48:F9";
  const extra = String(process.env.ANDROID_SHA256_FINGERPRINTS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const fingerprints = Array.from(new Set([defaultFp, ...extra]));
  res.setHeader("Content-Type", "application/json");
  res.json([
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: "org.dipkri.app",
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ]);
});

app.get("/download/android", async (req, res) => {
  const baseDir =
    typeof import.meta.dirname === "string"
      ? path.resolve(import.meta.dirname, "..")
      : process.cwd();
  const candidates = [
    path.resolve(process.cwd(), "android/app/build/outputs/apk/debug/app-debug.apk"),
    path.resolve(process.cwd(), "public/downloads/dipkri.apk"),
    path.resolve(baseDir, "android/app/build/outputs/apk/debug/app-debug.apk"),
    path.resolve(baseDir, "public/downloads/dipkri.apk"),
  ];

  for (const candidate of candidates) {
    try {
      await fs.promises.access(candidate);
      res.setHeader("Content-Type", "application/vnd.android.package-archive");
      return res.download(candidate, "Dipkri-WatchParty.apk");
    } catch { }
  }

  res.status(404).send(
    `<!DOCTYPE html><html><body style="font-family:sans-serif;background:#0f172a;color:#f8fafc;padding:40px;text-align:center;">
    <h2>Dipkri Android APK</h2>
    <p>The Android APK build file is being prepared. Run <code>cd android && ./gradlew assembleDebug</code> to generate the APK.</p>
    </body></html>`
  );
});

app.get("/download/desktop", async (req, res) => {
  const baseDir =
    typeof import.meta.dirname === "string"
      ? path.resolve(import.meta.dirname, "..")
      : process.cwd();
  const candidates = [
    path.resolve(process.cwd(), "desktop/dist/Dipkri-Setup.exe"),
    path.resolve(process.cwd(), "public/downloads/dipkri-desktop.exe"),
    path.resolve(baseDir, "desktop/dist/Dipkri-Setup.exe"),
    path.resolve(baseDir, "public/downloads/dipkri-desktop.exe"),
  ];

  for (const candidate of candidates) {
    try {
      await fs.promises.access(candidate);
      return res.download(candidate, "Dipkri-Desktop.exe");
    } catch { }
  }

  res.status(404).send(
    `<!DOCTYPE html><html><body style="font-family:sans-serif;background:#0f172a;color:#f8fafc;padding:40px;text-align:center;">
    <h2>Dipkri Desktop App</h2>
    <p>The Desktop installer is being packaged. Run <code>npm run dist:desktop</code> inside the desktop folder to build the installer.</p>
    </body></html>`
  );
});

app.post("/streamKey", async (req, res) => {
  const isLocalhost = isDirectLocalSidecar(req);
  const token = String(req.body?.token || "");
  const decoded = await verifyIdTokenOnly(token);
  const userEmail = decoded?.email;
  const userIsAdmin = isEmailAdmin(userEmail);

  // If user is admin or request is from local sidecar on 127.0.0.1
  if (userIsAdmin || isLocalhost) {
    const uid = decoded?.uid || "admin";
    res.json({ key: mintStreamKey(uid), required: true, configured: true, isAdmin: true, allowed: true });
    return;
  }

  if (!STREAM_AUTH_ON) {
    res.json({ key: "", required: false, configured: true, allowed: true });
    return;
  }

  // If ADMIN_USER_EMAILS is configured and user is NOT an admin, restrict server torrent streaming
  if (config.ADMIN_USER_EMAILS) {
    res.status(403).json({
      error: "Web torrent streaming is restricted to admin personal use. Please use Dipkri Android or Desktop app for direct P2P streaming.",
      key: "",
      required: true,
      configured: true,
      allowed: false,
      isAdmin: false,
    });
    return;
  }

  if (!STREAM_AUTH_CONFIGURED) {
    res.json({ key: "", required: false, configured: false, allowed: true });
    return;
  }
  if (!decoded) {
    res.status(401).json({ error: "sign in required" });
    return;
  }
  res.json({ key: mintStreamKey(decoded.uid), required: true, configured: true, allowed: true });
});

app.use(
  ["/data", "/stream", "/progress", "/streamAudio", "/streamInfo", "/streamSubtitle"],
  streamKeyGuard(STREAM_AUTH_ON),
);

app.get("/data", handleTorrentData);
app.get("/stream", handleTorrentStream);
app.get("/progress", handleTorrentProgress);
app.get("/streamAudio", handleTorrentAudio);
app.get("/streamInfo", handleTorrentInfo);
app.get("/streamSubtitle", handleTorrentSubtitle);

app.get("/resolveRoom/:vanity", async (req, res) => {
  const vanity = req.params.vanity;
  const result = await postgres?.query(
    `SELECT "roomId", vanity from room WHERE LOWER(vanity) = $1`,
    [vanity?.toLowerCase() ?? ""],
  );
  // console.log(vanity, result.rows);
  // We also use this for checking name availability, so just return null if it doesn't exist (http 200)
  res.json(result?.rows[0] ?? null);
});

app.get("/roomData/:roomId", (_req, res) => {
  res.status(410).json({ error: "Endpoint removed" });
});

app.get("/resolveShard/:roomId", async (req, res) => {
  const shardNum = resolveShard(req.params.roomId);
  res.send(String(config.SHARD ? shardNum : ""));
});

app.get("/linkAccount", async (req, res) => {
  const decoded = await validateUserToken(
    String(req.query?.uid),
    String(req.query?.token),
  );
  if (!decoded) {
    res.status(400).json({ error: "invalid user token" });
    return;
  }
  if (!postgres) {
    res.status(400).json({ error: "invalid database client" });
    return;
  }
  // Get the linked accounts for the user
  let linkAccounts: LinkAccount[] = [];
  if (decoded?.uid && postgres) {
    const { rows } = await postgres.query(
      "SELECT kind, accountid, accountname, discriminator FROM link_account WHERE uid = $1",
      [decoded?.uid],
    );
    linkAccounts = rows;
  }
  res.json(linkAccounts);
});

app.post("/linkAccount", async (req, res) => {
  const decoded = await validateUserToken(
    String(req.body?.uid),
    String(req.body?.token),
  );
  if (!decoded) {
    res.status(400).json({ error: "invalid user token" });
    return;
  }
  if (!postgres) {
    res.status(400).json({ error: "invalid database client" });
    return;
  }
  const kind = req.body?.kind;
  if (kind === "discord") {
    const tokenType = req.body?.tokenType;
    const accessToken = req.body.accessToken;
    // Get the token and verify the user
    const response = await axios.get("https://discord.com/api/users/@me", {
      headers: {
        authorization: `${tokenType} ${accessToken}`,
      },
    });
    const accountid = response.data.id;
    const accountname = response.data.username;
    const discriminator = response.data.discriminator;
    // Store the user id, username, discriminator
    await upsertObject(
      postgres,
      "link_account",
      {
        accountid: accountid,
        accountname: accountname,
        discriminator: discriminator,
        uid: decoded.uid,
        kind: kind,
      },
      { uid: true, kind: true },
    );
    res.json({});
  } else {
    res.status(400).json({ error: "unsupported kind" });
  }
});

app.delete("/linkAccount", async (req, res) => {
  const bearer = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7).trim()
    : "";
  const decoded = await validateUserToken(
    String(req.body?.uid || req.query?.uid || ""),
    bearer || String(req.body?.token || req.query?.token || ""),
  );
  if (!decoded) {
    res.status(400).json({ error: "invalid user token" });
    return;
  }
  if (!postgres) {
    res.status(400).json({ error: "invalid database client" });
    return;
  }
  const kind = req.body?.kind ?? req.query?.kind;
  await postgres.query(
    "DELETE FROM link_account WHERE uid = $1 AND kind = $2",
    [decoded.uid, kind],
  );
  res.json({});
});

app.get("/generateName", async (req, res) => {
  res.send(makeUserName());
});

// Proxy video segments
app.get("/proxy/*splat", async (req, res) => {
  redisCount("proxyReqs");
  try {
    const parsed = new URL("http://localhost" + req.url);
    const pathname = parsed.pathname.slice("/proxy".length);
    const host = parsed.searchParams.get("host");

    // Path traversal protection
    if (hasPathTraversal(pathname)) {
      res.status(400).send("Invalid path");
      return;
    }

    if (!host) {
      res.status(400).send("Missing host parameter");
      return;
    }

    // SSRF protection: validate URL, block internal/private IPs & pin DNS
    const safeTarget = await validateSafeExternalUrl("https://" + host + pathname);
    if (!safeTarget) {
      res.status(403).send("Blocked destination");
      return;
    }

    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "sandbox");

    if (pathname.endsWith("index-dvr.m3u8")) {
      const resp = await axios.get(safeTarget.url.toString(), {
        timeout: 15000,
        maxRedirects: 0,
        maxContentLength: 10 * 1024 * 1024,
        httpAgent: safeTarget.httpAgent,
        httpsAgent: safeTarget.httpsAgent,
      });
      const re2 = /([^\s]+\.ts)/g;
      let repl = String(resp.data || "").replaceAll(re2, `$1?host=${encodeURIComponent(host)}`);
      repl += "#EXT-X-ENDLIST";
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8");
      res.send(repl);
    } else if (pathname.endsWith(".m3u8")) {
      const resp = await axios.get(safeTarget.url.toString(), {
        timeout: 15000,
        maxRedirects: 0,
        maxContentLength: 10 * 1024 * 1024,
        httpAgent: safeTarget.httpAgent,
        httpsAgent: safeTarget.httpsAgent,
      });
      const repl = resp.data;
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.send(repl);
    } else if (pathname.endsWith(".ts")) {
      const abortCtrl = new AbortController();
      const onClose = () => abortCtrl.abort();
      req.on("close", onClose);
      try {
        const resp = await axios.get(safeTarget.url.toString(), {
          responseType: "stream",
          timeout: 15000,
          maxRedirects: 0,
          maxContentLength: 25 * 1024 * 1024,
          httpAgent: safeTarget.httpAgent,
          httpsAgent: safeTarget.httpsAgent,
          signal: abortCtrl.signal,
        });
        const headers: Record<string, string> = {
          "Content-Type": "application/octet-stream",
          "Accept-Ranges": "bytes",
        };
        if (resp.headers["content-length"]) {
          headers["Content-Length"] = String(resp.headers["content-length"]);
        }
        res.writeHead(200, headers);
        await pipeline(resp.data, res);
      } finally {
        req.off("close", onClose);
      }
    } else {
      res.status(404);
      res.end();
    }
  } catch (e) {
    console.log("proxy failed: %s", req.url);
    if (!res.headersSent) {
      res.status(502).end();
    }
  }
});

// Universal stream CORS proxy for external HLS/M3U8 streams requiring custom headers
app.get("/stream-proxy", async (req, res) => {
  try {
    const rawUrl = req.query.url ? String(req.query.url).trim() : "";
    if (!rawUrl || (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://"))) {
      res.status(400).send("Invalid target URL");
      return;
    }

    // SSRF protection: validate URL, block internal/private IPs & pin DNS
    const safeTarget = await validateSafeExternalUrl(rawUrl);
    if (!safeTarget) {
      res.status(403).send("Blocked destination");
      return;
    }

    const ALLOWED_PROXY_REQ_HEADERS = new Set([
      "referer",
      "origin",
      "user-agent",
      "accept",
      "accept-language",
    ]);
    const customHeaders: Record<string, string> = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    };

    if (req.query.headers) {
      try {
        const parsed = JSON.parse(String(req.query.headers));
        if (typeof parsed === "object" && parsed !== null) {
          for (const [k, v] of Object.entries(parsed)) {
            if (ALLOWED_PROXY_REQ_HEADERS.has(k.toLowerCase()) && typeof v === "string") {
              customHeaders[k] = v;
            }
          }
        }
      } catch { }
    }

    if (req.query.referer) {
      customHeaders["Referer"] = String(req.query.referer);
    }
    if (req.query.origin) {
      customHeaders["Origin"] = String(req.query.origin);
    }

    const forwardHeaders: Record<string, string> = { ...customHeaders };
    const rangeHeader = req.headers.range ? String(req.headers.range) : undefined;
    if (rangeHeader) {
      forwardHeaders["Range"] = rangeHeader;
    }

    const isLikelyHls = rawUrl.includes(".m3u8");
    const resp = await axios.get(safeTarget.url.toString(), {
      headers: forwardHeaders,
      responseType: isLikelyHls ? "arraybuffer" : "stream",
      timeout: 15000,
      maxRedirects: 0,
      maxContentLength: isLikelyHls ? 10 * 1024 * 1024 : undefined,
      validateStatus: () => true,
      httpAgent: safeTarget.httpAgent,
      httpsAgent: safeTarget.httpsAgent,
    });
    // Handle redirects safely with SSRF validation on Location
    if (resp.status >= 300 && resp.status < 400 && resp.headers.location) {
      const redirectUrl = new URL(String(resp.headers.location), rawUrl);
      if (
        (redirectUrl.protocol !== "http:" && redirectUrl.protocol !== "https:") ||
        (await isBlockedHost(redirectUrl.hostname))
      ) {
        res.status(403).send("Blocked redirect destination");
        return;
      }
      res.redirect(resp.status, `/stream-proxy?url=${encodeURIComponent(redirectUrl.toString())}`);
      return;
    }

    res.set("Access-Control-Allow-Origin", "*");
    res.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.set("Access-Control-Allow-Headers", "*");
    res.set("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Content-Security-Policy", "sandbox");

    const rawCt = String(resp.headers["content-type"] || "");
    const lowerCt = rawCt.toLowerCase();

    if (
      isLikelyHls &&
      (lowerCt.includes("mpegurl") ||
        rawUrl.includes(".m3u8") ||
        lowerCt.includes("text/plain"))
    ) {
      const text = Buffer.from(resp.data).toString("utf-8");
      if (text.trim().startsWith("#EXTM3U")) {
        const lines = text.split("\n");
        const encodedHeaders = encodeURIComponent(JSON.stringify(customHeaders));
        const rewritten = lines.map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;

          if (trimmed.startsWith("#")) {
            return line.replace(/URI="([^"]+)"/g, (_match, uriVal) => {
              const abs = new URL(uriVal, rawUrl).toString();
              const proxied = `/stream-proxy?url=${encodeURIComponent(abs)}&headers=${encodedHeaders}`;
              return `URI="${proxied}"`;
            });
          }

          const abs = new URL(trimmed, rawUrl).toString();
          return `/stream-proxy?url=${encodeURIComponent(abs)}&headers=${encodedHeaders}`;
        });

        res.set("Content-Type", "application/vnd.apple.mpegurl");
        res.send(rewritten.join("\n"));
        return;
      }
    }

    const SAFE_MEDIA_CT = /^(video\/|audio\/|application\/(?:vnd\.apple\.mpegurl|x-mpegurl|octet-stream|mp4|dash\+xml)|text\/vtt)/i;
    const safeContentType = SAFE_MEDIA_CT.test(lowerCt) ? rawCt : "application/octet-stream";

    res.status(resp.status || 200);
    res.set("Content-Type", safeContentType);
    if (resp.headers["content-range"]) res.set("Content-Range", resp.headers["content-range"]);
    if (resp.headers["content-length"]) res.set("Content-Length", resp.headers["content-length"]);
    res.set("Accept-Ranges", resp.headers["accept-ranges"] || "bytes");

    if (resp.data && typeof (resp.data as any).pipe === "function") {
      const upstream = resp.data as NodeJS.ReadableStream & { destroy?: () => void };
      upstream.on("error", () => {
        if (!res.headersSent) {
          res.status(502).end("Upstream stream error");
        } else {
          res.end();
        }
      });
      req.on("close", () => {
        try { upstream.destroy?.(); } catch { }
      });
      upstream.pipe(res);
    } else {
      res.send(resp.data);
    }
  } catch (err: any) {
    console.warn("stream-proxy error:", err?.message || err);
    if (!res.headersSent) {
      res.status(502).send("Upstream stream error");
    } else {
      res.end();
    }
  }
});

app.get("/favicon.ico", (_req, res) => {
  res.set("Cache-Control", "no-cache, must-revalidate");
  res.sendFile(
    path.resolve(
      import.meta.dirname + `/../${config.BUILD_DIRECTORY}/favicon.ico`,
    ),
  );
});
app.get("/favicon.svg", (_req, res) => {
  res.set("Cache-Control", "no-cache, must-revalidate");
  res.sendFile(
    path.resolve(
      import.meta.dirname + `/../${config.BUILD_DIRECTORY}/favicon.svg`,
    ),
  );
});

app.use(express.static(config.BUILD_DIRECTORY));
// Send index.html for all other requests (SPA) with no-cache so users always receive latest bundle
app.use("/*splat", (_req, res) => {
  res.set("Cache-Control", "no-cache, no-store, must-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  res.sendFile(
    path.resolve(
      import.meta.dirname + `/../${config.BUILD_DIRECTORY}/index.html`,
    ),
  );
});

async function saveRooms() {
  // Unload rooms that are empty and idle
  // Frees up some JS memory space when process is long-running
  // On reconnect, we'll attempt to reload the room
  let saveCount = 0;
  let skipCount = 0;
  const start = Date.now();
  const emptyIdleMs = config.EMPTY_ROOM_IDLE_MINUTES * 60 * 1000;
  const zombieIdleMs = config.ZOMBIE_ROOM_IDLE_MINUTES * 60 * 1000;
  const now = Date.now();
  await Promise.all(
    Array.from(rooms.entries()).map(async ([key, room]) => {
      if (
        room.roster.length === 0 &&
        room.vBrowser &&
        Number(room.lastUpdateTime) < now - emptyIdleMs
      ) {
        try {
          await room.stopVBrowserInternal();
        } catch (e: any) {
          console.warn("stopVBrowserInternal failed in saveRooms for %s:", key, e?.message ?? e);
        }
        if (room.vBrowser) {
          room.vBrowserReleaseAttempts += 1;
          if (room.vBrowserReleaseAttempts >= 3) {
            console.warn(
              "[VBROWSER] Force-clearing stuck vBrowser lock in empty room %s after %d failed attempts",
              key,
              room.vBrowserReleaseAttempts,
            );
            room.vBrowser = undefined;
            room.vBrowserQueue = undefined;
            room.vBrowserReleaseAttempts = 0;
          }
        }
      }

      if (
        room.roster.length === 0 &&
        !room.vBrowser &&
        Number(room.lastUpdateTime) < now - emptyIdleMs
      ) {
        console.log(
          "freeing room %s from memory on shard %s",
          key,
          config.SHARD,
        );
        await room.saveRoom();
        room.destroy();
        rooms.delete(key);
        saveCount += 1;
        // Unregister the namespace to avoid dupes on reload
        dropNamespace(key);
        // Clean up Redis keys for this room
        if (redis) {
          redis.del(`roomCounts:${key}`).catch(() => { });
          redis.del(`roomRosters:${key}`).catch(() => { });
        }
      } else if (
        room.roster.length > 0 &&
        (room.paused || !room.video) &&
        now - room.lastActivityTime > zombieIdleMs
      ) {
        console.log(
          "[ZOMBIE_ROOM] Closing inactive room %s after %d min idle",
          key,
          config.ZOMBIE_ROOM_IDLE_MINUTES,
        );
        try {
          io.of(key).emit("REC:chat", {
            id: "",
            system: true,
            msg: "Room closed due to inactivity.",
          });
          io.of(key).emit("errorMessage", "Room closed due to inactivity");
          io.of(key).emit("REC:roomTerminated", {
            reason: "Room closed due to inactivity.",
          });
          io.of(key).disconnectSockets(true);
        } catch { }
        const terminatedVideo = (room as any)?.video;
        if (room.vBrowser) {
          try {
            await room.stopVBrowserInternal();
          } catch {
            room.vBrowser = undefined;
          }
        }
        await room.saveRoom();
        room.destroy();
        rooms.delete(key);
        saveCount += 1;
        dropNamespace(key);
        if (terminatedVideo) {
          const stillInUse = Array.from(rooms.values()).some(
            (r: any) => r?.video && r.video === terminatedVideo,
          );
          if (!stillInUse) {
            try {
              removeTorrent(terminatedVideo, `zombie room ${key} closed`);
            } catch { }
          }
        }
        if (redis) {
          redis.del(`roomCounts:${key}`).catch(() => { });
          redis.del(`roomRosters:${key}`).catch(() => { });
        }
      } else if (room.roster.length) {
        if (!room.paused && Boolean(room.video)) {
          room.lastActivityTime = now;
        }
        if (room.isDirty) {
          room.lastUpdateTime = new Date();
          await room.saveRoom();
          saveCount += 1;
        } else {
          skipCount += 1;
        }
      } else {
        skipCount += 1;
      }
    }),
  );
  const end = Date.now();
  console.log(
    "[SAVEROOMS] %s saved in %sms, %s skipped",
    saveCount,
    end - start,
    skipCount,
  );
}

async function release() {
  // Reset VMs in rooms that are:
  // older than the session limit
  // assigned to a room with no users
  const roomArr = Array.from(rooms.values());
  console.log("[RELEASE] %s rooms in batch", roomArr.length);
  for (let room of roomArr) {
    if (room.vBrowser && room.vBrowser.assignTime) {
      const maxTime = getSessionLimitSeconds(room.vBrowser.large) * 1000;
      const elapsed = Date.now() - room.vBrowser.assignTime;
      const ttl = maxTime - elapsed;
      const isTimedOut = ttl && ttl < releaseInterval;
      const isAlmostTimedOut = ttl && ttl < releaseInterval * 2;
      const isRoomEmpty = room.roster.length === 0;
      const isRoomIdle =
        Date.now() - Number(room.lastUpdateTime) > 5 * 60 * 1000;
      if (isTimedOut || (isRoomEmpty && isRoomIdle)) {
        console.log("[RELEASE] VM in room:", room.roomId);
        try {
          await room.stopVBrowserInternal();
        } catch (e: any) {
          console.warn("[RELEASE] stopVBrowserInternal failed for %s:", room.roomId, e?.message ?? e);
        }
        if (room.vBrowser) {
          room.vBrowserReleaseAttempts += 1;
          if (room.vBrowserReleaseAttempts >= 3) {
            console.warn(
              "[RELEASE] Force-clearing stuck vBrowser lock for %s after %d attempts",
              room.roomId,
              room.vBrowserReleaseAttempts,
            );
            room.vBrowser = undefined;
            room.vBrowserQueue = undefined;
            room.vBrowserReleaseAttempts = 0;
          }
        }
        if (isTimedOut) {
          room.addChatMessage(null, {
            id: "",
            system: true,
            cmd: "vBrowserTimeout",
            msg: "",
          });
          redisCount("vBrowserTerminateTimeout");
        } else if (isRoomEmpty) {
          redisCount("vBrowserTerminateEmpty");
        }
      } else if (isAlmostTimedOut) {
        room.addChatMessage(null, {
          id: "",
          system: true,
          cmd: "vBrowserAlmostTimeout",
          msg: "",
        });
      }
    }
    // We want to spread out the jobs over about half the release interval
    // This gives other jobs some CPU time
    const waitTime = releaseInterval / 2 / roomArr.length;
    await new Promise((resolve) => setTimeout(resolve, waitTime));
  }
}

async function minuteMetrics() {
  const roomArr = Array.from(rooms.values());
  let vbWaiting = 0;
  for (let room of roomArr) {
    if (room.vBrowser && room.vBrowser.id) {
      // Update the heartbeat
      await postgres?.query(
        `UPDATE vbrowser SET "heartbeatTime" = NOW() WHERE "roomId" = $1 and vmid = $2`,
        [room.roomId, room.vBrowser.id],
      );

      const expireTime = getStartOfDay() / 1000 + 86400;
      if (room.vBrowser?.creatorClientID) {
        await redis?.zincrby(
          "vBrowserClientIDMinutes",
          1,
          room.vBrowser.creatorClientID,
        );
        await redis?.expireat("vBrowserClientIDMinutes", expireTime);
      }
      if (room.vBrowser?.creatorUID) {
        await redis?.zincrby(
          "vBrowserUIDMinutes",
          1,
          room.vBrowser?.creatorUID,
        );
        await redis?.expireat("vBrowserUIDMinutes", expireTime);
      }
    }
    const users = room.roster.length;
    if (users) {
      await redis?.setex(`roomCounts:${room.roomId}`, 120, users);
      await redis?.setex(
        `roomRosters:${room.roomId}`,
        120,
        JSON.stringify(room.getRosterForStats()),
      );
    }
    vbWaiting += room.vBrowserQueue ? 1 : 0;
  }
  // Report shard metrics
  const obj: ShardMetric = {
    uptime: process.uptime(),
    mem: process.memoryUsage().rss,
    roomCount: rooms.size,
    users: io.engine.clientsCount,
    vbWaiting,
  };
  await redis?.setex(
    `shardMetrics:${config.SHARD ?? 0}`,
    120,
    JSON.stringify(obj),
  );
}

function computeOpenSubtitlesHash(first: Buffer, last: Buffer, size: number) {
  // console.log(first.length, last.length, size);
  let temp = BigInt(size);
  process(first);
  process(last);

  temp = temp & BigInt("0xffffffffffffffff");
  return temp.toString(16).padStart(16, "0");

  function process(chunk: Buffer) {
    for (let i = 0; i < chunk.length; i += 8) {
      const long = chunk.readBigUInt64LE(i);
      temp += long;
    }
  }
}

app.use(apiErrorHandler);

// A deploy or `pm2 restart` kills every in-memory room. Say so before leaving
// instead of dropping sockets with no explanation.
let shuttingDown = false;

async function gracefulShutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] ${signal}: closing ${rooms.size} room(s)`);

  // Force exit safety timer if cleanup hangs
  const forceExitTimer = setTimeout(() => {
    console.warn("[shutdown] Force-exiting after 10s timeout");
    process.exit(1);
  }, 10000);
  forceExitTimer.unref();

  try {
    server?.close();
  } catch { }

  // Flush dirty rooms to Postgres before disconnecting
  const dirtyRooms = Array.from(rooms.values()).filter((r) => r.isDirty);
  if (dirtyRooms.length > 0) {
    await Promise.allSettled(dirtyRooms.map((r) => r.saveRoom()));
  }

  for (const [key, room] of rooms) {
    try {
      io.of(key).emit("REC:chat", {
        id: "",
        system: true,
        msg: "The server is restarting. The party will be back in a few seconds.",
      });
      io.of(key).disconnectSockets(true);
    } catch {
      // a broken namespace must not block the shutdown
    }
    try {
      room.destroy();
    } catch { }
  }
  rooms.clear();

  try {
    await new Promise<void>((resolve) => io.close(() => resolve()));
  } catch { }

  // Clean up WebTorrent client, ffmpeg processes, and cache sweepers
  destroyTorrentClient();

  try {
    await postgres?.end();
  } catch { }
  try {
    await redis?.quit();
  } catch { }

  clearTimeout(forceExitTimer);
  process.exit(0);
}

process.on("SIGTERM", () => void gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => void gracefulShutdown("SIGINT"));
