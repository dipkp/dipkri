import crypto from "node:crypto";
import { lookup } from "node:dns/promises";
import type { NextFunction, Request, Response } from "express";

const BLOCKED_IP_RANGES = [
  /^0\./,                      // 0.0.0.0/8 ("this network")
  /^127\./,                    // Loopback
  /^10\./,                     // RFC1918 Class A
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // CGNAT 100.64.0.0/10
  /^172\.(1[6-9]|2[0-9]|3[0-1])\./,  // RFC1918 Class B
  /^192\.168\./,               // RFC1918 Class C
  /^169\.254\./,               // Link-local (metadata services)
  /^::1$/,                     // IPv6 loopback
  /^::$/,                      // IPv6 unspecified
  /^::ffff:127\./i,            // IPv4-mapped IPv6 loopback
  /^::ffff:10\./i,             // IPv4-mapped IPv6 RFC1918
  /^::ffff:169\.254\./i,       // IPv4-mapped IPv6 link-local
  /^::ffff:192\.168\./i,       // IPv4-mapped IPv6 RFC1918
  /^fe[89ab][0-9a-f]:/i,       // IPv6 link-local fe80::/10
  /^f[cd][0-9a-f]{2}:/i,       // IPv6 ULA fc00::/7
];

export async function isBlockedHost(hostname: string): Promise<boolean> {
  try {
    const cleanHost = hostname.replace(/^\[|\]$/g, "");
    if (BLOCKED_IP_RANGES.some((re) => re.test(cleanHost))) {
      return true;
    }
    const results = await lookup(cleanHost, { all: true });
    if (!results || results.length === 0) return true;
    return results.some((r) =>
      BLOCKED_IP_RANGES.some((re) => re.test(r.address)),
    );
  } catch {
    return true; // Fail closed on DNS error
  }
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
];

function allowedOrigins(): Set<string> {
  const extra = String(process.env.SEC_ALLOWED_ORIGINS || "")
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
  callback(null, ORIGINS.has(origin.replace(/\/$/, "")));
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
    // script-src: Firebase, Google, YouTube, Stripe, Mantine (unsafe-inline for dev/prod)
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
    // manifest-src
    "manifest-src 'self'",
  ].join("; ");

  res.setHeader("Content-Security-Policy", csp);
  res.removeHeader("X-Powered-By");
  next();
}

type Bucket = { count: number; resetAt: number };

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
  process.env.SEC_HOST_TOKEN_SECRET || crypto.randomBytes(32).toString("hex");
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

export function verifyStreamKey(value: unknown): string | null {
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
