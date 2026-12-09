/** This regex searches for YouTube Video IDs from a YouTube URL */
/** example: */
/** YOUTUBE_VIDEO_ID_REGEX.exec('https://youtube.com/?v=14634524364) */
/** will return the id 14634524364 in the first exec group [1] */
export const YOUTUBE_VIDEO_ID_REGEX =
  /(?:youtube\.com\/(?:embed\/|v\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/;

/** These regexes allow us to find hours, minutes and seconds from a ISO 8601 time string */
export const PT_HOURS_REGEX = /(\d{1,2})H/;
export const PT_MINUTES_REGEX = /(\d{1,2})M/;
export const PT_SECONDS_REGEX = /(\d{1,2})S/;

/**
 * Unwraps nested proxy stream URLs (such as proxy.valhallastream.com/m3u8?url=... or cors proxies)
 * into their underlying direct playable media stream URLs.
 */
export function resolveMediaUrl(rawUrl: string): string {
  if (!rawUrl || typeof rawUrl !== "string") return rawUrl;
  let trimmed = rawUrl.trim();

  // Decode common HTML entity &amp; into &
  if (trimmed.includes("&amp;")) {
    trimmed = trimmed.replace(/&amp;/g, "&");
  }

  // Reject dangerous protocols that could lead to XSS
  const dangerousProtocols = ["javascript:", "data:", "vbscript:", "file:", "about:"];
  const lowerTrimmed = trimmed.toLowerCase();
  for (const proto of dangerousProtocols) {
    if (lowerTrimmed.startsWith(proto)) {
      console.warn("[resolveMediaUrl] Rejected dangerous protocol:", proto);
      return "";
    }
  }

  // If already magnet, youtube, or local relative stream, return as is
  if (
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
  } catch (err: any) {
    console.warn("[regex] resolveMediaUrl parse failed:", err?.message ?? err);
  }

  return trimmed;
}