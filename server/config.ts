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
  DATABASE_URL: "", // Optional, for permanent rooms and VBrowser management
  YOUTUBE_API_KEY: "", // Optional, provide one to enable searching YouTube
  NODE_ENV: "", // Usually, you should let process.env.NODE_ENV override this
  FIREBASE_ADMIN_SDK_CONFIG: "", // Optional, for features requiring sign-in/authentication
  FIREBASE_DATABASE_URL: "", // Optional (unused)
  STRIPE_SECRET_KEY: "", // Optional, for subscriptions
  VBROWSER_SESSION_SECONDS: 10800, // Number of seconds to allow vbrowsers to run for
  VBROWSER_SESSION_SECONDS_LARGE: 86400, // Number of seconds to allow large vbrowsers to run for
  VM_POOL_RAMP_DOWN_HOURS: "", // Comma separated start/end UTC hours of the ramp down period
  VM_POOL_RAMP_UP_HOURS: "", // Comma separated start/end UTC hours of the ramp up period
  VBROWSER_TAG: "", // Optional, tag to put on VBrowser VM instances
  DO_TOKEN: "", // Optional, for DigitalOcean VMs
  DO_GATEWAY: "", // Gateway handling SSL termination
  DO_IMAGE: "", // ID of DigitalOcean snapshot image to use for vbrowser
  DO_SSH_KEYS: "", // IDs of DigitalOcean SSH keys to access vbrowsers
  HETZNER_TOKEN: "", // Optional, for Hetzner VMs
  HETZNER_GATEWAY: "", // Gateway handling SSL termination
  HETZNER_SSH_KEYS: "", // IDs of Hetzner SSH keys to access vbrowsers
  HETZNER_IMAGE: "", // ID of Hetzner snapshot image to use for vbrowser
  VM_MANAGER_CONFIG: "", // Comma-separated list of the pools of VMs to run (provider:size:region:minSize:limitSize:hostname), e.g. Docker:large:US:0:1:localhost,Docker:standard:US:0:1:localhost
  SCW_SECRET_KEY: "", // Optional, for Scaleway VMs
  SCW_ORGANIZATION_ID: "", // Optional, for Scaleway VMs
  SCW_GATEWAY: "", // Gateway handling SSL termination
  SCW_IMAGE: "", // ID of Scaleway snapshot image to use for vbrowser
  DOCKER_VM_HOST: "localhost", // Optional, for Docker VMs
  DOCKER_VM_HOST_SSH_USER: "root", // Optional, username for Docker host
  DOCKER_VM_HOST_SSH_KEY_BASE64: "", // Optional, private SSH key for Docker host, or default to ~/.ssh/id_rsa content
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
  VM_MIN_UPTIME_MINUTES: 0, // Number of minutes of the hour VMs must exist for before being eligible for termination
  SHARD: undefined, // Shard ID of the web server (configure in ecosystem.config.js)
  FREE_ROOM_LIMIT: 1, // The maximum number of rooms a free user can have
  SUBSCRIBER_ROOM_LIMIT: 20, // The maximum number of rooms a subscriber can have
  VMWORKER_PORT: 3100, // Port to use for the vmWorker HTTP server
  VM_ASSIGNMENT_TIMEOUT: 75, // Number of seconds to wait for a VM before failing
  DISCORD_BOT_TOKEN: "", // Optional token for the Discord bot that creates room links
  DISCORD_ADMIN_BOT_TOKEN: "", // Optional, for Discord bot to set subscriber roles
  DISCORD_ADMIN_BOT_SERVER_ID: "", // Optional, ID of the Discord server
  DISCORD_ADMIN_BOT_SUB_ROLE_ID: "", // Optional, ID of subscriber role
  MEDIASOUP_SERVER: "", // Optional, URL of the MediaSoup server to broadcast to for larger screen/file shares
  TWITCH_PROXY_PATH: "", // Optional, URL of the server that can proxy twitch HLS stream playlists and segments
  VBROWSER_ADMIN_KEY: "", // Optional, the key to hit admin endpoints on the vbrowser
  OPENSUBTITLES_KEY: "", // Optional, key to OpenSubtitles API
  TMDB_API_KEY: "", // TMDB API key for Movie and TV series discovery (required, no default)
  ADMIN_USER_EMAILS: "", // Comma-separated list of admin emails allowed for server-side web streaming
  VMWORKER_SECRET: "", // Shared secret required by vmWorker control API
  STRIPE_PRICE_ID_PROD: "",
  STRIPE_PRICE_ID_DEV: "",
  EMPTY_ROOM_IDLE_MINUTES: 30,
  ZOMBIE_ROOM_IDLE_MINUTES: 240,
  TORRENT_IDLE_MINUTES: 15,
  TEMP_ROOM_EXPIRY_HOURS: 24,
  OWNED_ROOM_EXPIRY_DAYS: 30,
  ROOM_REDIS_TTL_SECONDS: 60 * 60 * 24 * 7,
  MAX_CONCURRENT_FFMPEG: 3,
  FFMPEG_THREADS: 2,
  MAX_ACTIVE_TORRENTS: 4,
  TORRENT_MAX_CONNS: 45,
  TORRENT_UPLOAD_KBPS: 64,
  SAVE_ROOMS_INTERVAL_MS: 5000,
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
};
