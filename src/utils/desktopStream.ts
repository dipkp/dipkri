/**
 * Desktop shell helpers.
 *
 * The Electron app runs a local torrent sidecar, so the same web build can
 * stream from 127.0.0.1 instead of the server. Everything here is a pure
 * function so it can be tested without Electron.
 */

export interface DesktopBridge {
  isDesktop?: boolean;
  getSidecar?: () => Promise<{ url: string; token: string; ready: boolean }>;
  onSidecarPort?: (cb: (port: number) => void) => () => void;
}

/**
 * Waits for the Electron sidecar to become ready, listening for `onSidecarPort`
 * if an early magnet click happens before the sidecar port finishes binding.
 */
export async function waitForDesktopSidecar(
  bridge: DesktopBridge | undefined,
  timeoutMs = 5000,
): Promise<{ url: string; token: string; ready: boolean } | null> {
  if (!bridge?.getSidecar) return null;
  const initial = await bridge.getSidecar().catch(() => null);
  if (initial?.ready) return initial;
  if (!bridge.onSidecarPort) return initial;

  return new Promise((resolve) => {
    let settled = false;
    let unsubscribe: (() => void) | undefined;
    const finish = (val: { url: string; token: string; ready: boolean } | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        unsubscribe?.();
      } catch {}
      resolve(val);
    };
    const timer = setTimeout(() => finish(initial), timeoutMs);
    unsubscribe = bridge.onSidecarPort!(() => {
      void bridge
        .getSidecar!()
        .then((next) => finish(next))
        .catch(() => finish(initial));
    });
  });
}

export function getDesktopBridge(): DesktopBridge | undefined {
  // Mobile Android APK always streams torrents via server (never local device sidecar)
  if (
    typeof window !== "undefined" &&
    (Boolean((window as any).dipkriAndroidChannel) ||
      Boolean((window as any).dipkriAndroid) ||
      /dipkriNative/i.test(navigator?.userAgent || ""))
  ) {
    return undefined;
  }
  const candidate = (globalThis as any)?.dipkriDesktop;
  return candidate && typeof candidate.getSidecar === "function" ? candidate : undefined;
}

/** Pulls the magnet and file index out of whatever the room stored. */
function parseTorrentSource(src: string): { magnet: string; fileIndex?: string } | null {
  const value = String(src || "");
  if (value.startsWith("magnet:")) return { magnet: value };

  const marker = "/stream?torrent=";
  const at = value.indexOf(marker);
  if (at === -1) return null;

  const rest = value.slice(at + marker.length);
  const [rawMagnet, ...params] = rest.split("&");
  let magnet = rawMagnet;
  try {
    magnet = decodeURIComponent(rawMagnet);
  } catch {
    return null;
  }
  if (!magnet.startsWith("magnet:")) return null;

  const indexParam = params.find((p) => p.startsWith("fileIndex="));
  return {
    magnet,
    fileIndex: indexParam ? indexParam.slice("fileIndex=".length) : undefined,
  };
}

/** Builds the local sidecar URL, or null when the source is not a torrent. */
export function buildLocalStreamUrl(
  src: string,
  sidecar: { url: string; token: string },
): string | null {
  if (!sidecar?.url) return null;
  const parsed = parseTorrentSource(src);
  if (!parsed) return null;

  const query = new URLSearchParams({ torrent: parsed.magnet, token: sidecar.token });
  if (parsed.fileIndex) query.set("fileIndex", parsed.fileIndex);
  return `${sidecar.url}/stream?${query.toString()}`;
}

export function desktopRoomEnd(roomId?: string): void {
  const bridge = getDesktopBridge();
  if (!bridge?.getSidecar) return;
  void bridge
    .getSidecar()
    .then(({ url, token }) => {
      if (!url) return;
      return fetch(`${url}/room-end`, {
        method: "POST",
        headers: { "x-dipkri-token": token, "Content-Type": "application/json" },
        body: JSON.stringify({ roomId }),
      });
    })
    .catch(() => {});
}
