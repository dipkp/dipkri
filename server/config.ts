import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";

// Only load .env if the file exists on disk (local development).
// In production (Render, Docker, etc.), environment variables are passed directly via process.env.
if (existsSync(".env")) {
  try {
    loadEnvFile();
  } catch {}
}

const defaults = {
  REDIS_URL: "", // Optional, for metrics
  DATABASE_URL: "", // Optional, for permanent rooms
  YOUTUBE_API_KEY: "", // Optional, provide one to enable searching YouTube
  NODE_ENV: "", // Usually, you should let process.env.NODE_ENV override this
  FIREBASE_ADMIN_SDK_CONFIG: "", // Optional, for features requiring sign-in/authentication
  FIREBASE_DATABASE_URL: "", // Optional (unused)
  SSL_KEY_FILE: "", // Optional, Filename of SSL key (to use https)
  SSL_CRT_FILE: "", // Optional, Filename of SSL cert (to use https)
  PORT: 8080, // Port to use for server
  HOST: "127.0.0.1", // Loopback only: nginx is the public entry point
  STATS_KEY: "", // Secret string to validate viewing stats
  BETA_USER_EMAILS: "", // Comma-delimited list of user emails to include in the beta
  CUSTOM_SETTINGS_HOSTNAME: "", // Hostname to send different config settings to client
  STREAM_PATH: "", // Path of server that supports additional video streams
  ROOM_CAPACITY: 0, // Maximum capacity of a standard room. Set to 0 for unlimited.
  ROOM_CAPACITY_SUB: 0, // Maximum capacity of a sub room. Set to 0 for unlimited.
  BUILD_DIRECTORY: "build", // Name of the directory where the built React UI is served from
  SHARD: undefined, // Shard ID of the web server (single-node deployment)
  FREE_ROOM_LIMIT: 1, // The maximum number of rooms a free user can have
  SUBSCRIBER_ROOM_LIMIT: 20, // The maximum number of rooms a subscriber can have
  OPENSUBTITLES_KEY: "", // Optional, key to OpenSubtitles API
  TMDB_API_KEY: "", // TMDB API key for Movie and TV series discovery (required, no default)
  ADMIN_USER_EMAILS: "", // No hardcoded admin emails; secrets live strictly in .env
  EMPTY_ROOM_IDLE_MINUTES: 30,
  ZOMBIE_ROOM_IDLE_MINUTES: 240,
  TORRENT_IDLE_MINUTES: 10,
  TEMP_ROOM_EXPIRY_HOURS: 24,
  OWNED_ROOM_EXPIRY_DAYS: 30,
  ROOM_REDIS_TTL_SECONDS: 60 * 60 * 24 * 7,
  MAX_CONCURRENT_FFMPEG: 6,
  FFMPEG_THREADS: 2,
  MAX_ACTIVE_TORRENTS: 8,
  TORRENT_MAX_CONNS: 45,
  TORRENT_UPLOAD_KBPS: 64,
  SAVE_ROOMS_INTERVAL_MS: 5000,
  MEDIA_RATE_LIMIT_WINDOW_MS: 60 * 1000, // 1 minute window for per-IP media rate limiting
  MEDIA_RATE_LIMIT_MAX: 400, // Max media requests per IP per window
  TORRENT_MIN_FREE_GB: 3, // Minimum free disk space (GB) before refusing/evicting torrents
};

function numConfig(key: keyof typeof defaults, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export default {
  ...defaults,
  ...process.env,
  TMDB_API_KEY: (process.env.TMDB_API_KEY && process.env.TMDB_API_KEY.trim()) || "",
  EMPTY_ROOM_IDLE_MINUTES: numConfig("EMPTY_ROOM_IDLE_MINUTES", defaults.EMPTY_ROOM_IDLE_MINUTES),
  ZOMBIE_ROOM_IDLE_MINUTES: numConfig("ZOMBIE_ROOM_IDLE_MINUTES", defaults.ZOMBIE_ROOM_IDLE_MINUTES),
  TORRENT_IDLE_MINUTES: numConfig("TORRENT_IDLE_MINUTES", defaults.TORRENT_IDLE_MINUTES),
  TEMP_ROOM_EXPIRY_HOURS: numConfig("TEMP_ROOM_EXPIRY_HOURS", defaults.TEMP_ROOM_EXPIRY_HOURS),
  OWNED_ROOM_EXPIRY_DAYS: numConfig("OWNED_ROOM_EXPIRY_DAYS", defaults.OWNED_ROOM_EXPIRY_DAYS),
  ROOM_REDIS_TTL_SECONDS: numConfig("ROOM_REDIS_TTL_SECONDS", defaults.ROOM_REDIS_TTL_SECONDS),
  MAX_CONCURRENT_FFMPEG: numConfig("MAX_CONCURRENT_FFMPEG", defaults.MAX_CONCURRENT_FFMPEG),
  FFMPEG_THREADS: numConfig("FFMPEG_THREADS", defaults.FFMPEG_THREADS),
  MAX_ACTIVE_TORRENTS: numConfig("MAX_ACTIVE_TORRENTS", defaults.MAX_ACTIVE_TORRENTS),
  TORRENT_MAX_CONNS: numConfig("TORRENT_MAX_CONNS", defaults.TORRENT_MAX_CONNS),
  TORRENT_UPLOAD_KBPS: numConfig("TORRENT_UPLOAD_KBPS", defaults.TORRENT_UPLOAD_KBPS),
  SAVE_ROOMS_INTERVAL_MS: numConfig("SAVE_ROOMS_INTERVAL_MS", defaults.SAVE_ROOMS_INTERVAL_MS),
  MEDIA_RATE_LIMIT_WINDOW_MS: numConfig("MEDIA_RATE_LIMIT_WINDOW_MS", defaults.MEDIA_RATE_LIMIT_WINDOW_MS),
  MEDIA_RATE_LIMIT_MAX: numConfig("MEDIA_RATE_LIMIT_MAX", defaults.MEDIA_RATE_LIMIT_MAX),
  TORRENT_MIN_FREE_GB: numConfig("TORRENT_MIN_FREE_GB", defaults.TORRENT_MIN_FREE_GB),
};
