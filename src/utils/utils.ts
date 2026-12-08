//@ts-expect-error
import canAutoplay from "can-autoplay";
import { MD5 } from "./md5";
import firebase from "firebase/compat/app";
import config from "../config";
import { cyrb53 } from "./hash";
import { stripWebsiteWatermarks } from "./regex";
import React from "react";

export function formatTimestamp(input: any, zeroTime?: number): string {
  // Handle null, undefined, false, NaN, Infinity, -Infinity, and non-numeric strings
  if (
    input === null ||
    input === undefined ||
    input === false ||
    input === "" ||
    Number.isNaN(input) ||
    input === Infinity ||
    input === -Infinity
  ) {
    return "";
  }
  const num = Number(input);
  if (Number.isNaN(num) || !Number.isFinite(num)) {
    return "";
  }
  if (zeroTime) {
    return new Date((zeroTime + num) * 1000).toLocaleTimeString();
  }
  let hours = Math.abs(Math.trunc(num / 3600));
  let minutes = Math.abs(Math.trunc(num / 60) % 60)
    .toString()
    .padStart(2, "0");
  let seconds = Math.abs(Math.trunc(num % 60))
    .toString()
    .padStart(2, "0");
  return `${num < 0 ? "-" : ""}${hours ? `${hours}:` : ""}${minutes}:${seconds}`;
}

export function formatSpeed(input: number) {
  if (input >= 1000000) {
    return (input / 1000000).toFixed(2) + " MB/s";
  }
  if (input >= 1000) {
    return (input / 1000).toFixed(0) + " KB/s";
  }
  return input + " B/s";
}

export function formatSize(input: number) {
  if (input >= 1000000000) {
    return (input / 1000000000).toFixed(2) + " GB";
  }
  if (input >= 1000000) {
    return (input / 1000000).toFixed(2) + " MB";
  }
  if (input >= 1000) {
    return (input / 1000).toFixed(0) + " KB";
  }
  return input + " B";
}

const colorMappings: StringDict = {
  red: "B03060",
  orange: "FE9A76",
  yellow: "FFD700",
  olive: "32CD32",
  green: "016936",
  teal: "008080",
  blue: "0E6EB8",
  violet: "EE82EE",
  purple: "B413EC",
  pink: "FF1493",
  brown: "A52A2A",
  grey: "A0A0A0",
};

export const softWhite = "whitesmoke";

let colorCache: NumberDict = {};
function getColorForString(id: string) {
  let colors = Object.keys(colorMappings);
  if (colorCache[id]) {
    return colors[colorCache[id]];
  }
  colorCache[id] = Math.abs(cyrb53(id)) % colors.length;
  return colors[colorCache[id]];
}

export function getColorForStringHex(id: string) {
  return colorMappings[getColorForString(id)];
}

export const isYouTube = (input: string) => {
  return (
    input.startsWith("https://www.youtube.com/") ||
    input.startsWith("https://youtu.be/")
  );
};

export const isHttp = (input: string) => {
  return input.startsWith("http");
};

export const isMagnet = (input: string) => {
  return input.startsWith("magnet:");
};

// Direct links to video files, i.e. things the browser can fetch and play (or convert) as a plain media file.
// Excludes pages/streams that are resolved or played by dedicated players (YouTube, HLS, DASH, Reddit/Twitch
// links that the server resolves, etc.)
export const isDirectVideoUrl = (input: string) => {
  return (
    isHttp(input) &&
    !isYouTube(input) &&
    !isHls(input) &&
    !isDash(input) &&
    !isMpegTs(input) &&
    !input.includes("/stream?torrent=") &&
    !/^https?:\/\/(www\.|old\.)?(reddit|twitch)\.(com|tv)(\/|$)/.test(input)
  );
};

// Files smaller than this are assumed not to be the video we want (samples, subtitles, NFOs, etc.)
const MIN_VIDEO_FILE_BYTES = 10 * 1024 * 1024;

// If exactly one file in a multi-file source (e.g. a torrent) is big enough to plausibly be the video, return it
// so it can be played without asking the user to choose.
export const pickSingleLargeFile = <T extends { length: number }>(
  files: T[],
): T | undefined => {
  const large = files.filter((f) => f.length >= MIN_VIDEO_FILE_BYTES);
  return large.length === 1 ? large[0] : undefined;
};

export const isHls = (input: string) => {
  return input.includes(".m3u8");
};

export const isDash = (input: string) => {
  return input.includes(".mpd");
};

const isMpegTs = (input: string) => {
  return input.includes(".mpegts");
};

export const isScreenShare = (input: string) => {
  return input.startsWith("screenshare://");
};

export const isFileShare = (input: string) => {
  return input.startsWith("fileshare://");
};

export const isVBrowser = (input: string) => {
  return input.startsWith("vbrowser://");
};

export const isMovie = (input: string) => {
  return Boolean(input && typeof input === "string" && input.startsWith("movie://"));
};

export const isMovieStream = (input: string) => {
  return Boolean(
    input &&
      typeof input === "string" &&
      (input.includes("isMovie=1") || input.includes("movie=1"))
  );
};

export type MovieServer =
  | "vidlink"
  | "vidsrc_pm"
  | "twoembed"
  | "apiplayer";

export interface MovieDirectStream {
  id: number;
  label: string;
  quality: string;
  codec?: string;
  seeders: number;
  size: string;
  cleanTitle: string;
  infoHash: string;
  fileIdx?: number;
  magnet: string;
}

export interface MovieMediaInfo {
  tmdbId: string;
  type: "movie" | "tv";
  title: string;
  season?: number;
  episode?: number;
  server?: MovieServer;
}

export interface MovieSearchResult {
  id: number;
  title: string;
  originalTitle?: string;
  overview: string;
  poster: string | null;
  backdrop: string | null;
  type: "movie" | "tv";
  year: string;
  releaseDate?: string;
  rating: number;
  voteCount: number;
  popularity?: number;
}

export interface MovieSeasonEpisode {
  id: number;
  episodeNumber: number;
  seasonNumber: number;
  name: string;
  overview: string;
  still: string | null;
  airDate: string;
  rating: number;
}

export interface MovieDetails extends MovieSearchResult {
  genres: string[];
  tagline?: string;
  runtime?: number;
  status?: string;
  imdbId?: string | null;
  numberOfSeasons?: number;
  numberOfEpisodes?: number;
  seasons?: Array<{
    id: number;
    seasonNumber: number;
    name: string;
    episodeCount: number;
    poster: string | null;
    airDate: string;
  }>;
}

export function parseMovieUrl(url: string): MovieMediaInfo | null {
  if (!url || !url.startsWith("movie://")) return null;
  try {
    const raw = url.replace("movie://", "");
    const [idPart, queryPart] = raw.split("?");
    const params = new URLSearchParams(queryPart || "");
    return {
      tmdbId: idPart,
      type: (params.get("type") as "movie" | "tv") || "movie",
      title: decodeURIComponent(params.get("title") || "Movie"),
      season: params.get("season") ? Number(params.get("season")) : 1,
      episode: params.get("episode") ? Number(params.get("episode")) : 1,
      server: (params.get("server") as MovieServer) || "vidlink",
    };
  } catch {
    return null;
  }
}

export function createMovieProtocolUrl(info: MovieMediaInfo): string {
  const server = info.server || "vidlink";
  const season = info.season || 1;
  const episode = info.episode || 1;
  const params = new URLSearchParams();
  params.set("type", info.type);
  params.set("title", info.title);
  if (info.type === "tv") {
    params.set("season", String(season));
    params.set("episode", String(episode));
  }
  params.set("server", server);
  return `movie://${info.tmdbId}?${params.toString()}`;
}

export function buildMovieEmbedUrl(
  info: MovieMediaInfo | null,
  startAt?: number,
): string {
  if (!info || !info.tmdbId) return "";
  const server = info.server || "vidlink";
  const { tmdbId, type, season = 1, episode = 1 } = info;
  const startSec = startAt && startAt > 2 ? Math.floor(startAt) : undefined;
  const startParam = startSec ? `&startAt=${startSec}` : "";

  if (server === "vidlink") {
    // VidLink Pro (Fast HD, responsive embed, multi-subtitles, timestamp sync support)
    if (type === "tv") {
      return `https://vidlink.pro/tv/${tmdbId}/${season}/${episode}?autoplay=true${startParam}`;
    }
    return `https://vidlink.pro/movie/${tmdbId}?autoplay=true${startParam}`;
  }

  if (server === "vidsrc_pm") {
    // VidSrc PM
    const tParam = startSec ? `?t=${startSec}` : "";
    if (type === "tv") {
      return `https://vidsrc.pm/embed/tv/${tmdbId}/${season}/${episode}${tParam}`;
    }
    return `https://vidsrc.pm/embed/movie/${tmdbId}${tParam}`;
  }

  if (server === "twoembed") {
    // 2Embed Multi
    const tHash = startSec ? `#t=${startSec}` : "";
    if (type === "tv") {
      return `https://www.2embed.cc/embedtv/${tmdbId}&s=${season}&e=${episode}${tHash}`;
    }
    return `https://www.2embed.cc/embed/${tmdbId}${tHash}`;
  }

  if (server === "apiplayer") {
    // APIPlayer.ru
    const tParam = startSec ? `&t=${startSec}` : "";
    if (type === "tv") {
      return `https://apiplayer.ru/embed/tv/${tmdbId}/${season}/${episode}?autoplay=1&muted=0${tParam}`;
    }
    return `https://apiplayer.ru/embed/movie/${tmdbId}?autoplay=1&muted=0${tParam}`;
  }

  return `https://vidlink.pro/movie/${tmdbId}?autoplay=true${startParam}`;
}

/**
 * Unwraps nested proxy stream URLs (such as proxy.valhallastream.com/m3u8?url=... or cors proxies)
 * into their underlying direct playable media stream URLs.
 */
export function resolveMediaUrl(rawUrl: string): string {
  if (!rawUrl || typeof rawUrl !== "string") return rawUrl;
  let trimmed = rawUrl.trim();

  // Decode common HTML entities like &amp; into &
  if (trimmed.includes("&amp;")) {
    trimmed = trimmed.replace(/&amp;/g, "&");
  }

  // If already movie protocol, magnet, youtube, or local relative stream, return as is
  if (
    trimmed.startsWith("movie://") ||
    trimmed.startsWith("magnet:") ||
    trimmed.startsWith("/stream?") ||
    trimmed.startsWith("/stream-proxy?") ||
    trimmed.includes("youtube.com") ||
    trimmed.includes("youtu.be")
  ) {
    return trimmed;
  }

  // Check for embedded target stream URL in query parameters
  try {
    const parsed = new URL(trimmed);
    const headersParam =
      parsed.searchParams.get("headers") || parsed.searchParams.get("header");
    const refererParam =
      parsed.searchParams.get("referer") || parsed.searchParams.get("Referer");
    const originParam =
      parsed.searchParams.get("origin") || parsed.searchParams.get("Origin");

    const candidateKeys = [
      "url",
      "src",
      "stream",
      "stream_url",
      "file",
      "file_url",
      "link",
      "target",
      "m3u8",
      "video",
      "uri",
    ];

    for (const key of candidateKeys) {
      const val = parsed.searchParams.get(key);
      if (val) {
        let candidate = val.trim();
        if (candidate.includes("&amp;")) {
          candidate = candidate.replace(/&amp;/g, "&");
        }
        if (candidate.startsWith("http://") || candidate.startsWith("https://")) {
          // If custom headers exist or if it came from a proxy like valhallastream:
          // Wrap with our server's /stream-proxy so CORS and Referer/Origin headers succeed!
          if (
            headersParam ||
            refererParam ||
            originParam ||
            trimmed.includes("valhallastream") ||
            trimmed.includes("/m3u8?url=")
          ) {
            const proxyParams = new URLSearchParams();
            proxyParams.set("url", candidate);
            if (headersParam) proxyParams.set("headers", headersParam);
            if (refererParam) proxyParams.set("referer", refererParam);
            if (originParam) proxyParams.set("origin", originParam);
            return `/stream-proxy?${proxyParams.toString()}`;
          }
          return candidate;
        }
      }
    }
  } catch {}

  return trimmed;
}

export async function testAutoplay() {
  const result = await canAutoplay.video();
  return result.result;
}

export function decodeEntities(input: string) {
  const doc = new DOMParser().parseFromString(input, "text/html");
  return doc.documentElement.textContent;
}

export const debounce = (callback: Function, wait = 500) => {
  let timeoutId: any = null;
  return (...args: any[]) => {
    window.clearTimeout(timeoutId);
    timeoutId = window.setTimeout(() => {
      callback(...args);
    }, wait);
  };
};

export const getDefaultPicture = (name: string, background = "a0a0a0") => {
  return `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=${encodeURIComponent(background)}&size=256&color=ffffff`;
};

export const isMobile = () => {
  if (typeof window === "undefined") return false;
  const isMobileUA =
    typeof navigator !== "undefined" &&
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(
      navigator.userAgent,
    );
  const isSmallScreen =
    window.innerWidth <= 768 ||
    (typeof window.screen !== "undefined" && window.screen.width <= 768);
  const isLandscapePhone =
    typeof window.matchMedia !== "undefined" &&
    window.matchMedia("(max-width: 950px) and (max-height: 520px)").matches;
  return isSmallScreen || isLandscapePhone || Boolean(isMobileUA);
};

export const iceServers = (): RTCIceServer[] => {
  if (typeof window !== "undefined" && (window as any).dipkri_iceServers) {
    return (window as any).dipkri_iceServers;
  }
  const servers: RTCIceServer[] = [
    // Verified fast STUN servers (removed timed-out openrelay.metered.ca entries that stalled ICE gathering)
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
    { urls: "stun:global.stun.twilio.com:3478" },
    { urls: "stun:relay1.expressturn.com:3478" },
  ];

  return servers;
};

// Fetch ICE servers from the backend and cache them on window.dipkri_iceServers.
// Called on startup / before VideoChat creates PeerConnections, so TURN creds
// never have to live in the Vite bundle.
export async function fetchIceServers(): Promise<void> {
  if (typeof window === "undefined") return;
  if ((window as any).dipkri_iceServers) return; // already loaded
  try {
    const response = await fetch(serverPath + "/api/ice-servers");
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    // Defensive unwrap: accept both a raw array and a { iceServers: [...] } wrapper
    // so window.dipkri_iceServers is ALWAYS an RTCIceServer[] array.
    const servers = Array.isArray(data) ? data : data?.iceServers;
    if (Array.isArray(servers) && servers.length > 0) {
      (window as any).dipkri_iceServers = servers;
    }
  } catch (e) {
    // Silent fallback: iceServers() returns the built-in STUN list
    console.warn("[ice-servers] fetch failed, using built-in STUN list:", e);
  }
}


/** Production backend used by the Android APK shell. */
const NATIVE_SERVER_HOST = "https://bluemoon.duckdns.org";

/**
 * True inside the Android APK shell. The shell adds its own user-agent token and
 * exposes the `dipkriAndroid` bridge, so detection never depends on load order.
 */
export const isNativeAndroidShell: boolean =
  typeof window !== "undefined" &&
  (Boolean((window as any).dipkriAndroidChannel) ||
    Boolean((window as any).dipkriAndroid) ||
    /dipkriNative/i.test(navigator.userAgent || ""));

/**
 * Posts an action payload to the Android WebView bridge (`dipkriAndroidChannel`
 * via WebViewCompat.addWebMessageListener), falling back to legacy `dipkriAndroid`
 * if present. Returns true if a native bridge handled the call.
 */
export function postAndroidBridgeMessage(
  action: string,
  params: Record<string, unknown> = {},
): boolean {
  if (typeof window === "undefined") return false;
  const win = window as any;
  if (typeof win.dipkriAndroidChannel?.postMessage === "function") {
    try {
      win.dipkriAndroidChannel.postMessage(JSON.stringify({ action, ...params }));
      return true;
    } catch {
      return false;
    }
  }
  const legacy = win.dipkriAndroid;
  if (legacy && typeof legacy[action] === "function") {
    try {
      const argValues = Object.values(params);
      legacy[action](...argValues);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export const serverPath =
  (isNativeAndroidShell ? NATIVE_SERVER_HOST : config.VITE_SERVER_HOST) ||
  `${window.location.protocol}//${
    config.NODE_ENV === "development"
      ? `${window.location.hostname}:8080`
      : window.location.host
  }`;

export async function getMediaPathResults(
  mediaPath: string,
  query: string,
): Promise<SearchResult[]> {
  let results: SearchResult[] = [];
  // if (mediaPath.includes('s3.')) {
  //   const response = await fetch(mediaPath);
  //   // S3-style buckets return data in XML
  //   const xml = await response.text();
  //   const parser = new XMLParser();
  //   const data = parser.parse(xml);
  //   let filtered = data.ListBucketResult.Contents.filter(
  //     // Exclude subdirectories
  //     (file: any) => !file.Key.includes('/'),
  //   );
  //   results = filtered.map((file: any) => ({
  //     url: mediaPath + '/' + file.Key,
  //     name: mediaPath + '/' + file.Key,
  //   }));
  // } else
  if (mediaPath.startsWith("https://www.youtube.com/playlist?list=")) {
    // https://www.youtube.com/playlist?list=<playlist ID>
    const playlistID = mediaPath.split(
      "https://www.youtube.com/playlist?list=",
    )[1];
    const response = await fetch(serverPath + "/youtubePlaylist/" + playlistID);
    results = await response.json();
  } else {
    // Assume it's a text list of URLs
    const response = await fetch(mediaPath);
    const text = await response.text();
    results = text
      .split("\n")
      .map((line) => ({ url: line, name: line, duration: 0, type: "file" }));
  }
  return results.filter((res) => res.url);
}

export async function getStreamPathResults(
  streamPath: string,
  query: string,
): Promise<SearchResult[]> {
  const response = await fetch(
    streamPath + `/${query ? "search" : "top"}?q=` + encodeURIComponent(query),
  );
  const data = await response.json();
  return data.map((d: any, i: number) => ({
    ...d,
    url: d.magnet ?? String(i),
  }));
}

export async function getYouTubeResults(
  query: string,
): Promise<SearchResult[]> {
  const response = await fetch(
    serverPath + "/youtube?q=" + encodeURIComponent(query),
  );
  const data = await response.json();
  return data.map((d: any) => ({ ...d, type: "youtube" }));
}

export async function openFileSelector(accept?: string) {
  return new Promise<File[] | null>((resolve) => {
    const inputElement = document.createElement("input");
    inputElement.type = "file";
    if (accept) {
      inputElement.accept = accept;
    }

    let settled = false;
    let focusTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      inputElement.removeEventListener("change", onChange);
      inputElement.removeEventListener("cancel", onCancel);
      window.removeEventListener("focus", onWindowFocus);
      if (focusTimer) {
        clearTimeout(focusTimer);
        focusTimer = null;
      }
    };

    const finish = (files: FileList | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      const picked = files && files.length > 0 ? Array.from(files) : null;
      try {
        inputElement.value = "";
      } catch {}
      resolve(picked);
    };

    const onChange = () => {
      const selected = inputElement.files && inputElement.files.length > 0 ? inputElement.files : null;
      finish(selected);
    };

    const onCancel = () => {
      finish(null);
    };

    const onWindowFocus = () => {
      if (focusTimer) clearTimeout(focusTimer);
      focusTimer = setTimeout(() => {
        if (!settled) {
          finish(inputElement.files && inputElement.files.length > 0 ? inputElement.files : null);
        }
      }, 400);
    };

    inputElement.addEventListener("change", onChange);
    inputElement.addEventListener("cancel", onCancel);
    window.addEventListener("focus", onWindowFocus);

    inputElement.dispatchEvent(new MouseEvent("click"));
  });
}

export function getOrCreateClientId() {
  let clientId = window.localStorage.getItem("dipkri-clientid");
  if (!clientId) {
    // Generate a new clientID and save it
    // This requires https, so fallback to JS implementation if needed
    clientId = createUuid();
    window.localStorage.setItem("dipkri-clientid", clientId);
  }
  return clientId;
}

export function getOrCreateSessionId() {
  let sessionId = window.localStorage.getItem("dipkri-sessionid");
  if (!sessionId) {
    // Generate a new sessionID and save it
    // This requires https, so fallback to JS implementation if needed
    sessionId = createUuid();
    window.localStorage.setItem("dipkri-sessionid", sessionId);
  }
  return sessionId;
}

export function addAndSavePassword(roomId: string, password: string) {
  const newPasswords = {
    ...getSavedPasswords(),
    [roomId]: password,
  };
  window.localStorage.setItem(
    "dipkri-passwords",
    JSON.stringify(newPasswords),
  );
}

export function getSavedPasswords(): Record<string, string> {
  try {
    const savedPasswordsString =
      window.localStorage.getItem("dipkri-passwords") ?? "{}";
    const savedPasswords = JSON.parse(savedPasswordsString);
    return savedPasswords;
  } catch (e) {
    console.warn("[ALERT] Could not parse saved passwords");
  }
  return {};
}

function createUuid() {
  return crypto.randomUUID ? crypto.randomUUID() : uuidv4();
}

export function calculateMedian(array: number[]): number {
  // Check If Data Exists
  if (array.length >= 1) {
    // Sort Array
    array = array.sort((a: number, b: number) => {
      return a - b;
    });

    // Array Length: Even
    if (array.length % 2 === 0) {
      // Average Of Two Middle Numbers
      return (array[array.length / 2 - 1] + array[array.length / 2]) / 2;
    }
    // Array Length: Odd
    else {
      // Middle Number
      return array[(array.length - 1) / 2];
    }
  }
  return 0;
}

export async function getUserImage(
  user: firebase.User,
): Promise<string | null> {
  const hash = user.email ? MD5.hash(user.email) : "";
  if (user.email) {
    try {
      const gravatar = `https://www.gravatar.com/avatar/${hash}?d=404&s=256`;
      const response = await fetch(gravatar);
      if (response.ok) {
        return gravatar;
      }
    } catch {
      // Offline / Gravatar blocked — fall back to photoURL or identicon
    }
  }
  if (user.photoURL) {
    const sep = user.photoURL.includes("?") ? "&" : "?";
    return `${user.photoURL}${sep}height=256&width=256`;
  }
  return `https://www.gravatar.com/avatar/${hash}?d=identicon`;
}

/**
 * Parses a raw media URL, magnet link, or filename into a clean `{ title, meta }` pair.
 */
export function cleanMovieTitle(raw: string): { title: string; meta: string } {
  if (!raw) return { title: "", meta: "" };
  let name = raw;
  const dnMatch = name.match(/[?&]dn=([^&]+)/i);
  if (dnMatch) {
    try {
      name = decodeURIComponent(dnMatch[1].replace(/\+/g, " "));
      if (name.includes("%")) {
        try {
          name = decodeURIComponent(name);
        } catch {}
      }
    } catch {}
  } else if (name.startsWith("magnet:")) {
    const match = name.match(/dn=([^&]+)/i);
    if (match) {
      try {
        name = decodeURIComponent(match[1].replace(/\+/g, " "));
      } catch {}
    }
  } else if (
    name.startsWith("http://") ||
    name.startsWith("https://") ||
    name.startsWith("/")
  ) {
    try {
      const u = new URL(
        name,
        typeof window !== "undefined" ? window.location.origin : "http://localhost",
      );
      const torrentParam = u.searchParams.get("torrent");
      if (torrentParam) {
        const tDn = torrentParam.match(/[?&]dn=([^&]+)/i);
        if (tDn) {
          name = decodeURIComponent(tDn[1].replace(/\+/g, " "));
        }
      } else {
        const last = u.pathname.split("/").filter(Boolean).pop();
        if (last && last !== "stream") {
          name = decodeURIComponent(last);
        }
      }
    } catch {}
  }
  name = name.replace(/\.(mkv|mp4|webm|avi|mov|flv|m4v|ts|srt|vtt|ass)$/i, "");
  name = stripWebsiteWatermarks(name);
  name = name.replace(/[._-]/g, " ").replace(/\s+/g, " ").trim();

  const yearMatch = name.match(/[([\s]?\b(19\d\d|20\d\d)\b[)\]\s]?/);
  if (yearMatch && typeof yearMatch.index === "number") {
    const endIdx = yearMatch.index + yearMatch[0].length;
    const titlePart = name.slice(0, endIdx).trim();
    const metaPart = name.slice(endIdx).replace(/^[)\]\s\-_.]+/, "").trim();
    return { title: titlePart, meta: metaPart };
  }
  return { title: name.trim(), meta: "" };
}

/**
 * Returns a concise human-readable title string from a raw media/subtitle name.
 */
export function cleanMediaTitle(raw?: string): string {
  if (!raw) return "";
  const { title, meta } = cleanMovieTitle(raw);
  return (title || meta || raw).trim();
}

export const isEmojiString = (input?: string): boolean => {
  if (!input || !input.trim()) return false;
  const trimmed = input.trim();
  try {
    const emojiRegex = /^(\p{Extended_Pictographic}|\p{Emoji_Presentation}|[\u2000-\u3300]|\uFE0F|\uFE0E|\u200D|\u20E3)+$/u;
    return emojiRegex.test(trimmed);
  } catch {
    return /^(\u00a9|\u00ae|[\u2000-\u3300]|\ud83c[\ud000-\udfff]|\ud83d[\ud000-\udfff]|\ud83e[\ud000-\udfff]|[\ufe00-\ufe0f]|\u200d)+$/g.test(
      trimmed,
    );
  }
};

function uuidv4() {
  return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (
      +c ^
      (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))
    ).toString(16),
  );
}

// Subtract header, URL row, button row, 3 gaps, controls
export const VIDEO_MAX_HEIGHT_CSS =
  "calc(100vh - 64px - 36px - 36px - 4px - 4px - 4px - 32px)";
