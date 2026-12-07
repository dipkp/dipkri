import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { lookup } from "node:dns/promises";
import type { NextFunction, Request, Response } from "express";

function parseIpv4(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    num = ((num << 8) | n) >>> 0;
  }
  return num;
}

function isBlockedIpv4Num(num: number): boolean {
  const a = (num >>> 24) & 0xff;
  const b = (num >>> 16) & 0xff;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && ((num >>> 8) & 0xff) === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && ((num >>> 8) & 0xff) === 2) return true; // 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && ((num >>> 8) & 0xff) === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && ((num >>> 8) & 0xff) === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

function expandIpv6(ip: string): number[] | null {
  const zoneIdx = ip.indexOf("%");
  const clean = zoneIdx !== -1 ? ip.slice(0, zoneIdx) : ip;
  const halves = clean.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4(tok);
        if (v4 === null) return null;
        out.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  const left = parseSide(halves[0]);
  const right = halves.length === 2 ? parseSide(halves[1]) : [];
  if (!left || !right) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isBlockedIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, "");
  const ipVer = net.isIP(clean);
  if (ipVer === 4) {
    const num = parseIpv4(clean);
    return num === null || isBlockedIpv4Num(num);
  }
  if (ipVer === 6) {
    const words = expandIpv6(clean);
    if (!words) return true;
    const isAllZero = words.every((w) => w === 0);
    if (isAllZero) return true; // ::
    const isLoopback = words.slice(0, 7).every((w) => w === 0) && words[7] === 1;
    if (isLoopback) return true; // ::1
    // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::0:0/96
    const isV4Mapped = words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff;
    const isV4Compat = words.slice(0, 6).every((w) => w === 0);
    if (isV4Mapped || isV4Compat) {
      const v4 = ((words[6] << 16) | words[7]) >>> 0;
      return isBlockedIpv4Num(v4);
    }
    // NAT64 64:ff9b::/96
    if (words[0] === 0x0064 && words[1] === 0xff9b && words[2] === 0 && words[3] === 0 && words[4] === 0 && words[5] === 0) {
      const v4 = ((words[6] << 16) | words[7]) >>> 0;
      return isBlockedIpv4Num(v4);
    }
    if ((words[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((words[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((words[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (words[0] === 0x2001 && words[1] === 0x0db8) return true; // 2001:db8::/32
    return false;
  }
  return false;
}

export async function isBlockedHost(hostname: string): Promise<boolean> {
  try {
    const cleanHost = hostname.replace(/^\[|\]$/g, "").trim();
    if (!cleanHost || cleanHost.toLowerCase() === "localhost" || cleanHost.toLowerCase().endsWith(".localhost")) {
      return true;
    }
    if (net.isIP(cleanHost)) {
      return isBlockedIp(cleanHost);
    }
    const results = await lookup(cleanHost, { all: true });
    if (!results || results.length === 0) return true;
    return results.some((r) => isBlockedIp(r.address));
  } catch {
    return true; // Fail closed on DNS error
  }
}

/**
 * Validates that a URL uses http/https and resolves only to non-blocked public IPs.
 * Returns the parsed URL and pinned HTTP/HTTPS agents to prevent DNS rebinding TOCTOU.
 */
export async function validateSafeExternalUrl(rawUrl: string): Promise<{
  url: URL;
  httpAgent: http.Agent;
  httpsAgent: https.Agent;
} | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  const cleanHost = parsed.hostname.replace(/^\[|\]$/g, "");
  let pinnedIp: string;
  let pinnedFamily: 4 | 6;
  if (net.isIP(cleanHost)) {
    if (isBlockedIp(cleanHost)) return null;
    pinnedIp = cleanHost;
    pinnedFamily = net.isIPv6(cleanHost) ? 6 : 4;
  } else {
    if (cleanHost.toLowerCase() === "localhost" || cleanHost.toLowerCase().endsWith(".localhost")) {
      return null;
    }
    let results: { address: string; family: number }[];
    try {
      results = await lookup(cleanHost, { all: true });
    } catch {
      return null;
    }
    if (!results || results.length === 0) return null;
    if (results.some((r) => isBlockedIp(r.address))) return null;
    pinnedIp = results[0].address;
    pinnedFamily = results[0].family === 6 ? 6 : 4;
  }

  const pinnedLookup = (
    _hostname: string,
    opts: any,
    cb?: (err: NodeJS.ErrnoException | null, address: any, family?: number) => void,
  ) => {
    const callback = typeof opts === "function" ? opts : cb;
    if (!callback) return;
    if (typeof opts === "object" && opts?.all) {
      callback(null, [{ address: pinnedIp, family: pinnedFamily }]);
    } else {
      callback(null, pinnedIp, pinnedFamily);
    }
  };

  return {
    url: parsed,
    httpAgent: new http.Agent({ lookup: pinnedLookup as any }),
    httpsAgent: new https.Agent({ lookup: pinnedLookup as any }),
  };
}

export function hasPathTraversal(pathname: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return true; // Block malformed URI encoding
  }
  return decoded.includes("..") || decoded.includes("%2e%2e") || decoded.includes("%2E%2E");
}

/**
 * Dependency-free API hardening.
 *
 * Everything here works with `node --experimental-strip-types` and needs no new
 * npm package, so it can be deployed without touching node_modules.
 */

const DEFAULT_ORIGINS = [
  "https://dipkri.duckdns.org",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:8080",
  "http://127.0.0.1:8080",
];

function allowedOrigins(): Set<string> {
  const extra = [
    process.env.SEC_ALLOWED_ORIGINS || "",
    process.env.CLIENT_HOST || "",
  ]
    .join(",")
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter(Boolean);
  return new Set([...DEFAULT_ORIGINS, ...extra]);
}

const ORIGINS = allowedOrigins();

/** Only our own site may call the API from a browser. */
export function corsOrigin(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
): void {
  if (!origin) return callback(null, true); // curl, native clients, same-origin
  const normalized = origin.replace(/\/$/, "");
  if (ORIGINS.has(normalized)) {
    return callback(null, true);
  }
  if (process.env.NODE_ENV !== "production") {
    try {
      const u = new URL(normalized);
      if (
        (u.protocol === "http:" || u.protocol === "https:") &&
        (u.hostname === "localhost" || u.hostname === "127.0.0.1")
      ) {
        return callback(null, true);
      }
    } catch { }
  }
  callback(null, false);
}

/** CSP and security headers for Firebase, YouTube, WebRTC, HLS/DASH/WebTorrent streaming. */
export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  const isDev = process.env.NODE_ENV !== "production";

  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  // Permissions-Policy: allow camera/mic on same origin for WebRTC
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()");
  // COOP: "same-origin-allow-popups" allows Firebase/Google auth popups to communicate with opener
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");

  // CSP: allow Firebase/Google auth, YouTube, Stripe, WebRTC, HLS/DASH/WebTorrent streaming
  const csp = [
    "default-src 'self'",
    // script-src: Firebase, Google, YouTube, Stripe, Mantine
    `script-src 'self' 'unsafe-inline' ${isDev ? "'unsafe-eval'" : ""} https://apis.google.com https://accounts.google.com https://www.gstatic.com https://www.youtube.com https://s.ytimg.com https://js.stripe.com`,
    // style-src: Mantine needs unsafe-inline, Google Fonts
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    // font-src: Google Fonts
    "font-src 'self' https://fonts.gstatic.com https://fonts.googleapis.com",
    // img-src: data:, blob: for user uploads, https: for external images
    "img-src 'self' data: blob: https:",
    // media-src: HLS/DASH/WebTorrent streaming from blob:, data:, https:, http:
    "media-src 'self' blob: data: https: http:",
    // worker-src: WebCodecs/WebAssembly workers
    "worker-src 'self' blob:",
    // connect-src: Firebase, Google, Stripe, WebTorrent, WebSocket, blob: for media
    "connect-src 'self' https: wss: ws: blob:",
    // frame-src: YouTube, Firebase auth, Stripe
    "frame-src 'self' https://accounts.google.com https://www.youtube.com https://www.youtube-nocookie.com https://*.firebaseapp.com https://js.stripe.com",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'",
    // manifest-src
    "manifest-src 'self'",
  ].join("; ");

  res.setHeader("Content-Security-Policy", csp);
  if (!isDev) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  res.removeHeader("X-Powered-By");
  next();
}

type Bucket = { count: number; resetAt: number };

const MAX_BUCKETS = 10_000;
const buckets = new Map<string, Bucket>();

const sweeper = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}, 60_000);
sweeper.unref?.();

// Redis client for distributed rate limiting (the project uses ioredis)
let redisClient: any = null;
let redisReady = false;

export function initRateLimitRedis(client: any): void {
  redisClient = client;
  redisReady = true;
}

/**
 * True only when the ioredis connection is actually usable right now.
 * ioredis exposes `.status` ("ready" | "connecting" | "reconnecting" | ...).
 * Calling EVAL while not ready throws per request, so we gate on this.
 */
function redisIsUsable(): boolean {
  if (!redisReady || !redisClient) return false;
  const status = redisClient.status;
  if (typeof status === "string") return status === "ready";
  // Fallback for node-redis style clients
  return Boolean(redisClient.isReady);
}

interface RateLimitOptions {
  /** Window length in milliseconds. */
  windowMs: number;
  /** Allowed requests per key per window. */
  limit: number;
  /** Bucket name, so different routes do not share a counter. */
  name: string;
}

/**
 * Fixed-window limiter with Redis backend for distributed deployments.
 * Falls back to in-memory Map if Redis is not available.
 */
export function rateLimit({ windowMs, limit, name }: RateLimitOptions) {
  return async function limiter(req: Request, res: Response, next: NextFunction): Promise<void> {
    if (req.method === "OPTIONS") return next();

    const ip = req.ip || req.socket?.remoteAddress || "unknown";
    const key = `ratelimit:${name}:${ip}`;
    const now = Date.now();

    if (redisIsUsable()) {
      try {
        const luaScript = `
          local current = redis.call("GET", KEYS[1])
          if current == false then
            redis.call("SET", KEYS[1], 1, "PX", ARGV[1])
            return {1, ARGV[2] - 1}
          end
          local count = tonumber(current)
          if count >= tonumber(ARGV[2]) then
            local ttl = redis.call("PTTL", KEYS[1])
            return {0, math.max(0, ARGV[2] - count), ttl}
          end
          local newCount = redis.call("INCR", KEYS[1])
          if newCount == 1 then
            redis.call("PEXPIRE", KEYS[1], ARGV[1])
          end
          return {1, ARGV[2] - newCount}
        `;
        const result = await redisClient.eval(
          luaScript,
          1,
          key,
          String(windowMs),
          String(limit),
        );

        const allowed = result[0] === 1;
        const remaining = result[1];
        const ttl = result[2] || windowMs;

        res.setHeader("X-RateLimit-Limit", String(limit));
        res.setHeader("X-RateLimit-Remaining", String(remaining));
        res.setHeader("X-RateLimit-Reset", String(Math.ceil((now + ttl) / 1000)));

        if (!allowed) {
          res.setHeader("Retry-After", String(Math.ceil(ttl / 1000)));
          res.status(429).json({ error: "too many requests", retryAfter: Math.ceil(ttl / 1000) });
          return;
        }
        return next();
      } catch (err) {
        console.warn("[rateLimit] Redis error, falling back to in-memory:", err);
        // Fall through to in-memory
      }
    }

    // Fallback: in-memory fixed window
    const bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= Date.now()) {
      if (buckets.size >= MAX_BUCKETS) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }
      buckets.set(key, { count: 1, resetAt: Date.now() + windowMs });
      res.setHeader("X-RateLimit-Limit", String(limit));
      res.setHeader("X-RateLimit-Remaining", String(limit - 1));
      return next();
    }

    bucket.count += 1;
    const remaining = Math.max(0, limit - bucket.count);
    res.setHeader("X-RateLimit-Limit", String(limit));
    res.setHeader("X-RateLimit-Remaining", String(remaining));

    if (bucket.count > limit) {
      const retryAfter = Math.ceil((bucket.resetAt - Date.now()) / 1000);
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({ error: "too many requests", retryAfter });
      return;
    }

    next();
  };
}

const MAGNET_RE = /^magnet:\?[^#\s]*xt=urn:btih:[a-z0-9]{32,40}/i;

/** WebTorrent also accepts http(s) URLs and file paths; only magnets may pass. */
export function isMagnet(value: unknown): boolean {
  return typeof value === "string" && MAGNET_RE.test(value.trim());
}

/** Never leak stack traces to clients. */
export function apiErrorHandler(
  err: any,
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (res.headersSent) return next(err);
  const status = Number(err?.status || err?.statusCode || 500);
  if (status >= 500) console.error("[api] unhandled:", err?.message || err);
  res.status(status >= 400 && status < 600 ? status : 500).json({
    error: status >= 500 ? "internal error" : err?.message || "bad request",
  });
}

export const RATE_LIMITS = {
  global: { name: "global", limit: 1200, windowMs: 5 * 60_000 },
  stream: { name: "stream", limit: 900, windowMs: 60_000 },
  rooms: { name: "rooms", limit: 30, windowMs: 5 * 60_000 },
  subtitles: { name: "subtitles", limit: 60, windowMs: 60_000 },
} satisfies Record<string, RateLimitOptions>;

// --- host token (room-scoped, signed) -----------------------------------------
// Used by /terminateRoom to verify the caller is the room creator.
// Payload is JSON-encoded to avoid issues with dots in room IDs.
const HOST_TOKEN_SECRET =
  process.env.SEC_HOST_TOKEN_SECRET ||
  process.env.SEC_STREAM_SECRET ||
  crypto.randomBytes(32).toString("hex");
const HOST_TOKEN_TTL_MS = Number(process.env.SEC_HOST_TOKEN_TTL_MS || 30 * 24 * 3600_000); // 30 days

export function mintHostToken(roomId: string, uid: string): string {
  const payload = JSON.stringify({ roomId, uid, exp: Date.now() + HOST_TOKEN_TTL_MS });
  const sig = crypto.createHmac("sha256", HOST_TOKEN_SECRET).update(payload).digest("base64url");
  return `${Buffer.from(payload).toString("base64url")}.${sig}`;
}

export function verifyHostToken(value: unknown): { roomId: string; uid: string } | null {
  const raw = String(value || "");
  const [body, sig] = raw.split(".");
  if (!body || !sig) return null;

  let payload: string;
  try {
    payload = Buffer.from(body, "base64url").toString("utf8");
  } catch {
    return null;
  }

  const expected = crypto.createHmac("sha256", HOST_TOKEN_SECRET).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  let parsed: { roomId: string; uid: string; exp: number };
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  // Allow empty uid (anonymous room creator), reject only if uid is undefined/missing
  if (!parsed.roomId || parsed.uid === undefined || !Number(parsed.exp) || Number(parsed.exp) < Date.now()) {
    return null;
  }
  return { roomId: parsed.roomId, uid: parsed.uid };
}

// --- stream keys -------------------------------------------------------------
// A Firebase ID token lives one hour, which is shorter than a film. Instead the
// player proves who it is once and gets a signed key for the session.

if (!process.env.SEC_STREAM_SECRET) {
  throw new Error("SEC_STREAM_SECRET environment variable is required. Generate with: openssl rand -hex 32");
}
const STREAM_SECRET = process.env.SEC_STREAM_SECRET;
const STREAM_KEY_TTL_MS = Number(process.env.SEC_STREAM_KEY_TTL_MS || 12 * 3600_000);

export function mintStreamKey(uid: string): string {
  const payload = `${uid}.${Date.now() + STREAM_KEY_TTL_MS}`;
  const sig = crypto.createHmac("sha256", STREAM_SECRET).update(payload).digest("base64url");
  return `${Buffer.from(payload).toString("base64url")}.${sig}`;
}

function verifyStreamKey(value: unknown): string | null {
  const raw = String(value || "");
  const [body, sig] = raw.split(".");
  if (!body || !sig) return null;

  let payload: string;
  try {
    payload = Buffer.from(body, "base64url").toString("utf8");
  } catch {
    return null;
  }

  const expected = crypto.createHmac("sha256", STREAM_SECRET).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  const [uid, exp] = payload.split(".");
  if (!uid || !Number(exp) || Number(exp) < Date.now()) return null;
  return uid;
}

/** No-op while no identity provider is configured, so playback never breaks. */
export function streamKeyGuard(enabled: boolean) {
  return function guard(req: Request, res: Response, next: NextFunction): void {
    if (!enabled) return next();
    const value = (req.query?.key as string) || req.headers["x-stream-key"];
    if (verifyStreamKey(value)) return next();
    res.status(401).json({ error: "stream key required" });
  };
}
