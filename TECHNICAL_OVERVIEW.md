# dipkri Watch-Party Platform — Technical Overview

*Read-only codebase analysis for external review | Branch: `main` | Date: 2026-11-29*

---

## 1. Architecture & Tech Stack

### High-Level Folder Structure

```
watchparty-master/
├── src/                          # React web app (shared by all platforms)
│   ├── components/
│   │   ├── App/                  # Core orchestration: player selection, sync, WebRTC
│   │   ├── Controls/             # Playback controls, settings menus
│   │   ├── VideoChat/            # Mesh WebRTC video/voice + floating bubbles
│   │   ├── PlayerSettings/       # Audio enhancer, quality, dual-audio
│   │   ├── Chat/                 # Chat, reactions, whispers, polls, intermission
│   │   ├── VBrowser/             # Remote browser (Neko WebRTC) client
│   │   └── Mobile/               # Mobile-specific enhancements
│   └── utils/                    # Shared utilities (URL detection, auth, transcoding)
├── server/                       # Node.js backend (TypeScript, run with --experimental-strip-types)
│   ├── room.ts                   # Socket.IO namespace per room; state machine
│   ├── server.ts                 # Express + Socket.IO; REST endpoints + torrent proxy
│   ├── torrent.ts                # WebTorrent server-side + FFmpeg remux/transcode
│   ├── movieService.ts           # TMDB search/discovery + Torrentio/Stremio magnet aggregation
│   ├── vm/                       # Cloud VM pool managers (Hetzner/DO/Scaleway/Docker)
│   └── utils/                    # Redis, Postgres, Stripe, Firebase, time-series
├── desktop/                      # Electron shell + local torrent sidecar
│   ├── main.js                   # Electron main: window, sidecar lifecycle, IPC
│   ├── preload.js                # Secure bridge: only exposes sidecar port/token
│   └── sidecar.mjs               # Local WebTorrent HTTP server (loopback-only)
├── android/                      # Plain WebView wrapper (Kotlin)
│   └── app/src/main/java/org/dipkri/app/MainActivity.kt
└── sql/                          # Postgres schema (rooms, vbrowser, users, links)
```

### Core Frameworks & Libraries

| Layer | Technology | Purpose |
|-------|------------|---------|
| **Frontend** | React 18, Vite 7, Mantine 8, TypeScript | SPA, components, styling |
| **Real-time** | Socket.IO 4 (WebSocket only) | Room signaling, sync, chat, WebRTC signaling |
| **WebRTC** | `RTCPeerConnection` (mesh) + `mediasoup-client` (optional SFU) | Video/voice calls, screen/file share |
| **Media Players** | HTML5 `<video>`, HLS.js, dashjs, YouTube IFrame API, third-party movie embeds via `postMessage` (`vidlink.pro`, `vidsrc.pm`, `2embed.cc`, `apiplayer.ru`), WebTorrent (browser) | Multi-source playback |
| **Transcoding** | FFmpeg (server), WebCodecs + `mediabunny` (client `clientTranscode.ts`) | MKV→MP4 remux, AC3/EAC3→AAC, audio track switching |
| **Torrent** | WebTorrent (Node + browser) | Magnet streaming, piece prioritization |
| **Build/Run** | `node --experimental-strip-types`, PM2, Vite, Docker, Render blueprint | TypeScript without build step |

### Code Sharing Across Platforms

- **Web**: Served from `build/` by Express static middleware.
- **Desktop (Electron)**: Loads `https://dipkri.duckdns.org` in a `BrowserWindow`; spawns a **local sidecar** (`sidecar.mjs` on 127.0.0.1:17891) that runs WebTorrent and streams via `http://127.0.0.1:17891/stream?torrent=...`. The web app detects the sidecar via `window.dipkriDesktop?.getSidecar?.()` and prefers local streams.
- **Android**: Plain `WebView` loading the same HTTPS URL. Exposes a minimal `@JavascriptInterface` bridge (`dipkriAndroid`) for Google Sign-In (Credential Manager), PiP, fullscreen orientation, and cache clearing. **No local torrent engine** — the deleted `LibtorrentEngine.kt` / `LocalHttpServer.kt` / `TorrentService.kt` were the native torrent stack; the current APK streams everything via the server `/stream` endpoints (admin-restricted on web).

---

## 2. Room Lifecycle & State Management

### Room Creation & Joining

- **POST `/createRoom`** (`server.ts:642`) → generates `/<adjective>-<noun>-<4hex>` room ID, creates `Room` instance (`server/room.ts`), persists to Postgres if configured, returns `{ name, hostToken }`.
- **POST `/terminateRoom`** (`server.ts:699`) → requires signed **host token** (HMAC-SHA256 bound to `roomId` + `creatorUid`, `server/security.ts:214`). Only creator can terminate.
- **Socket.IO namespace** per room: `io.of("/<roomId>")`. Handshake (`server.ts:92`) validates password (if set), capacity (`ROOM_CAPACITY` default 12), and **shard affinity** (`resolveShard(roomId)`). Rooms are recovered from Postgres on startup if the shard matches.

### Password Protection

- Set via `CMD:lock` (`room.ts:1899`) by room owner (validated against Postgres `owner` column). Password stored in `room.password`; checked in socket middleware (`room.ts:160`).

### Host Permissions & Transfer

- **Creator** (`creatorUid`) is the initial host. **Active host** tracked by `hostClientId` (clientId of the socket currently controlling playback).
- **Control modes** (`controlMode`, `room.ts:76`): `"host"` (only host), `"cohosts"` (host + cohosts set), `"everyone"`. Changed via `CMD:setControlMode` (host only).
- **Host transfer on disconnect** (`room.ts:2157`): if the disconnecting socket was host, the first remaining roster member becomes new `hostClientId` and `creatorUid`; persisted to Postgres `owner` column.

### Media Queue (Playlist)

- Server-side array `playlist: PlaylistVideo[]` (`room.ts:61`). Host adds via `CMD:playlistAdd` (YouTube metadata fetched via `fetchYoutubeVideo`), reorders (`playlistMove`), deletes (`playlistDelete`). `playlistNext` auto-advances on video end or explicit `CMD:playlistNext`.

### Persistence

- **Postgres**: rooms (state, owner, password, vanity, settings), vbrowser pool, subscribers, linked accounts.
- **Redis**: metrics, subtitle cache, vBrowser session timers, room rosters/counts (`server.ts:1581`).
- **In-memory**: active `Room` instances (`rooms` Map), torrent clients, WebRTC state. Saved every 1s (`saveRooms`), unloaded after 8h idle + empty.

---

## 3. Playback Sync & Media Pipeline

### Supported Media Sources

| Source | Detection (`utils.ts`) | Client Path | Server Path |
|--------|------------------------|-------------|-------------|
| **YouTube** | `isYouTube()` | YouTube IFrame API (`src/components/App/YouTube.ts`) | Search via `/youtube`, metadata via `movieService.ts` |
| **Direct MP4/WebM** | `isHttp()` + extension | HTML5 `<video>` | None (direct) |
| **HLS (.m3u8)** | `isHls()` | HLS.js (`App.tsx:1926`) | `/proxy` or `/stream-proxy` rewrite |
| **DASH (.mpd)** | `isDash()` | dashjs (`App.tsx:1916`) | None (direct) |
| **Magnet / Torrent** | `isMagnet()` | WebTorrent (browser) OR server `/stream?torrent=` | `server/torrent.ts` WebTorrent + FFmpeg remux |
| **Screen share** | `screenshare://<clientId>` | WebRTC mesh (`VideoChat.tsx`) | Signaling only |
| **File share** | `fileshare://<clientId>` | WebRTC mesh (`room.ts:1713`) | Signaling only |
| **VBrowser** | `vbrowser://<pass>@<host>` | Neko/WebRTC (`VBrowser.tsx` + `client.ts:15`) | Cloud VM pool |
| **Movie/TV (TMDB)** | `isMovie()` | `movie://` protocol → third-party iframe embed driven by `postMessage` (`Movie.ts`) | `/api/movies` (TMDB search + `/streams` via Torrentio/Stremio magnets) |

### Sync Mechanism (Host → All)

**Server authoritative clock**: `Room.videoTS` (seconds) + `playbackRate` + `paused` (`room.ts:46-50`). Updated **only by host** (`validateHost` at `room.ts:306`).

| Action | Client → Server (`CMD:*`) | Server → Clients (`REC:*`) | Key Fields |
|--------|---------------------------|----------------------------|------------|
| **Play** | `CMD:play { time? }` | `REC:play { video, time }` | `time` optional; if absent, uses host's `tsMap[host]` |
| **Pause** | `CMD:pause { time? }` | `REC:pause { time }` | Same |
| **Seek** | `CMD:seek { time, seekId? }` | `REC:seek { time, seekId }` | `seekId` generated server-side (`seek-${Date.now()}-${random}`) |
| **Rate** | `CMD:playbackRate <number>` | `REC:playbackRate <number>` | Clamped >0 |
| **Loop** | `CMD:loop <boolean>` | `REC:loop <boolean>` | |
| **Subtitle** | `CMD:subtitle <url>` | `REC:subtitle <url>` | |

**Throttling**: Client sends `CMD:ts` (local video time) **every ~1s** via `tsInterval` (`room.ts:138`). Server broadcasts `REC:tsMap` (all clients' timestamps) every 1s (`room.ts:149`).

**Drift correction (client)**: On `REC:play`/`REC:pause`/`REC:seek`, client compares `Player().getCurrentTime()` vs received `time`; if `|diff| > 0.15s` (play/pause) or `> 0.15s` (seek), it calls `localSeek(time)` and sets `isRemoteSyncing = true` for 500-600ms to suppress echo (`App.tsx:1342`, `1370`).

**Playback rate**: Applied directly to `Player().setPlaybackRate()` (`App.tsx:1384`, `HTML.ts:59`).

#### Exact Client-Side Sync Algorithm (from agent report)

**Timestamp reference**: No server time/NTP — "room clock" is host's `video.currentTime` propagated via socket events.

**Leader determination**: Participant with highest (or median) timestamp in `tsMap` (`App.tsx:4670-4696`):
```typescript
getLeaderTime = () => {
  const leaderId = this.getLeaderId();
  if (leaderId && Number.isFinite(this.state.tsMap[leaderId])) {
    return this.state.tsMap[leaderId];
  }
  // fallback: median (3+ users) or max (2 users) of tsMap values
  // further fallback: this.state.roomVideoTS (from host REC:host)
};
```

**Correction thresholds** (drift `delta = leaderTime - myTime`):

| Drift `|delta|` | Action |
|--------------|--------|
| `> 2.0 s` | **Hard seek** to leader's time (`localSeek(leader)`), `isRemoteSyncing=true` for 800ms |
| `0.4 s – 2.0 s` | **Rate nudge**: `playbackRate = baseRate * 1.05` (behind) or `* 0.95` (ahead) |
| `≤ 0.15 s` | **Lock to baseRate** (1.0 or room rate) |
| `0.15 s – 0.4 s` | **Hysteresis band** — preserve current rate, no change |

**Debounce intervals**: `CMD:ts` every 1000ms; auto-seek debounce 3500ms; remux-reload cooldown 7000ms.

### Late-Joiner Catch-Up

1. On socket connect, server emits `REC:host` with current `video`, `videoTS`, `paused`, `playbackRate`, `subtitle`, `loop`, `mediaVersion` (`room.ts:265`).
2. Client loads media via `REC:host` handler (`App.tsx:1401`). If `mediaVersion` unchanged and media already loaded, it **reconciles without teardown** (`App.tsx:1497`): applies subtitle, rate, play/pause, and seeks if `|currentTime - videoTS| > 0.15s`.
3. If media changed, full reload via `HTMLInterface.setSrcAndTime()` or YouTube `cueVideoById`.

### Reconnection & Backgrounding

- **Socket.IO**: `reconnectionDelay: 500`, `reconnectionDelayMax: 2500` (`App.tsx:1218`). `pingInterval: 25s`, `pingTimeout: 60s` (`server.ts:89`).
- **Reconnect overlay**: Shows after 2.5s disconnect (`App.tsx:830`). On `reconnect` event, clears overlay, shows "Reconnected!" toast.
- **Visibility change** (`App.tsx:869`): On `document.hidden`, calls `handleBeforeUnload` (saves playback time to `localStorage`). On `visible`, if socket disconnected, calls `socket.connect()`.
- **Mobile backgrounding**: Android WebView pauses JS; on resume, same visibility flow re-syncs. No Wake Lock used.

### Subtitles

- **Embedded (MKV)**: Server `streamInfo` (`torrent.ts:1325`) exposes `subtitleTracks`. Client auto-detects (`App.tsx:1563`), prefers English, fetches via `/streamSubtitle` → FFmpeg extracts to WebVTT.
- **External (OpenSubtitles)**: `/searchSubtitles` → Cinemeta (IMDb) → Stremio OpenSubtitles v3 or official API (`server.ts:374`). SRT→VTT conversion on download (`server.ts:348`).
- **Client sync offset**: `playerSettings.subtitleOffsetMs` applied in `HTML.ts:335` (mutates cue `startTime`/`endTime`). During screen/file share, `syncSubtitles(sharerTime)` adjusts cues by `localTime - sharerTime` (`HTML.ts:356`).

---

## 4. Real-Time Comms (WebRTC, Audio & Chat)

### Voice/Video Calls — Mesh Topology

- **Full mesh**: One `RTCPeerConnection` per remote participant (`VideoChat.tsx:511`). No SFU by default; `mediasoup-client` imported but only used if `data.mediasoup` flag on `CMD:joinScreenShare` (`room.ts:1705`) — then the screen share is broadcast via an external MediaSoup server (`MEDIASOUP_SERVER`).
- **Signaling**: Over Socket.IO `signal` (video chat) and `signalSS` (screen/file share) events (`room.ts:852`). Server relays `offer`/`answer`/`ice` to target `socketId` (`room.ts:2108`).
- **ICE servers** (`utils.ts:iceServers`): Google STUN (`stun.l.google.com:19302`, `stun1`–`stun4`). **No TURN configured** — mesh works only on networks with UDP hole-punching.
- **Track lifecycle**:
  - `setupWebRTC()` (`VideoChat.tsx:370`): `getUserMedia({ audio: {echoCancellation, noiseSuppression, autoGainControl}, video: {ideal: 480×360@18fps} })` → fallback to audio-only.
  - Local stream stored at `window.dipkri.ourStream`. On `ontrack`, remote stream stored at `window.dipkri.remoteStreams[id]` and attached to `<video ref>` (`VideoChat.tsx:537`).
  - Mute: `track.enabled = false` + `CMD:userMute` → roster `isMuted` broadcast.
  - Device switching: Not implemented (no `enumerateDevices` UI).
- **Floating webcam bubbles** (`FloatingWebcamBubbles.tsx`): Portal into `document.fullscreenElement` or `#leftVideoParent`. Draggable, persist position in `localStorage`. Shows up to all video-chat participants; **pinned friend** gets 1.25× size. Speaking ring (green) vs muted ring (red) via `isMuted` from roster.

### Audio Processing — `AudioEnhancerManager` (`audioEnhancer.ts:126`)

- **Web Audio graph**: `MediaElementSource` → `ChannelSplitter(2)` → routing → `ChannelMerger(2)` → `GainNode` → `destination`.
- **Boost**: `gainNode.gain.value = boost% / 100 * duckFactor` (100–300%). Applied only when boost > 100 or dual-audio active (avoids CORS taint on cross-origin streams).
- **Dual-audio (stereo split)**: `"left"` routes L→L+R, `"right"` routes R→L+R (`applyRouting` at `audioEnhancer.ts:414`). Used for multi-language MKVs.
- **Smart ducking** (`setDucking` at `audioEnhancer.ts:320`): When remote peers speak (detected via `AnalyserNode` vocal energy 300–3400 Hz), ramps movie volume to 65% over 150ms; restores over 300ms after silence.
- **Aux audio element** (`dipkriAuxAudio`): For server-side transcoded audio tracks (AC3/EAC3→AAC MP3 via `/streamAudio`), played in sync with video via `currentTime` tracking.

### Chat, Reactions & Notifications

- **Chat**: `CMD:chat` (legacy string) / `CMD:chatV2` (object with `replyToId`, `replyToTimestamp`). Stored in `Room.chat` (max 100 messages). Broadcast via `REC:chat`. Markdown not rendered; emoji via `emoji-mart`.
- **Reactions**: `CMD:reaction <emoji>` → `REC:reaction { emoji, senderId, ts }`. Floating animation via `MobileFloatingReactions`. **Hot moments**: ≥3 reactions within 5s → recorded with timestamp (`room.ts:580`).
- **Whispers (U3)**: `CMD:whisper { toId, text }` → delivered only to sender + recipient via `socket.to(targetSocketId)` (`room.ts:692`).
- **Polls / Intermission / Roulette**: Host-only commands, state in `Room` (`activePoll`, `intermission`, `roulettePool`), broadcast via `REC:pollUpdate`, `REC:intermission`, `REC:rouletteUpdate`.
- **System messages**: Room terminate, lock/unlock, kick, vBrowser timeout — injected as `system: true` chat messages.

---

## 5. Platform-Specific Differences & Edge Cases

### Capability Matrix

| Capability | Web (PWA) | Desktop (Electron) | Android (WebView) |
|------------|-----------|-------------------|-------------------|
| **Torrent streaming** | Server `/stream` (admin-restricted) | **Local sidecar** (127.0.0.1:17891) | Server `/stream` only |
| **Google Sign-In** | Firebase `signInWithPopup` | Firebase popup (allowed via `popup-policy`) | **Native Credential Manager** |
| **Fullscreen** | CSS/HTML5 `requestFullscreen` | Standard browser fullscreen | **Native `onShowCustomView`** → landscape + hides bars |
| **Hardware media keys** | — | Electron `globalShortcut` (not used) | `MODIFY_AUDIO_SETTINGS` declared, unused |
| **Keyboard shortcuts** | Standard web | Standard web | — |
| **On-screen keyboard** | `visualViewport` API (`App.tsx:888`) | Same | `windowSoftInputMode=adjustResize` + insets listener |
| **Safe-area / notches** | `env(safe-area-inset-*)` in CSS | Same CSS vars work | `LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS` |
| **Autoplay policy** | `testAutoplay()` probe | Same (Chrome UA spoofed) | `mediaPlaybackRequiresUserGesture=false` |
| **Backgrounding / Wake Lock** | Page Visibility API | `before-quit` stops sidecar | `WAKE_LOCK` declared, **unused** |
| **PiP** | Web `document.pictureInPicture` | Web PiP only | **Native PiP** via `dipkriAndroid.enterPictureInPicture()` |
| **Screen-share permissions** | `getDisplayMedia()` | `getDisplayMedia()` | WebView `onPermissionRequest` → grants camera/mic |
| **File pickers** | `<input type=file>` | Same | `ACTION_GET_CONTENT` with MIME mapping for subs |
| **Downloads** | `<a download>` / browser | Standard | **Not implemented** |
| **Local storage / cookies** | Standard | Standard (Electron session) | `CookieManager.setAcceptThirdPartyCookies(true)` |

### Android-Specific Details

**Deleted native torrent stack** (still in git history):
- `LibtorrentEngine.kt` — wrapped `libtorrent4j` (native `.so`), piece-priority streaming
- `LocalHttpServer.kt` — loopback HTTP server on `127.0.0.1:17891` mirroring desktop sidecar API
- `TorrentService.kt` — **Foreground Service** (notification "Streaming on this device"), kept torrent engine alive in background

**Current state**: `MainActivity.kt:442` comment: `// Server-side streaming mode: local Android torrent engine disabled.` The APK **does not bundle libtorrent4j**; torrent playback goes through the server like the web app.

**Native bridge** (`window.dipkriAndroid`):
| `@JavascriptInterface` | Capability |
|------------------------|------------|
| `startNativeGoogleSignIn()` | Launches Credential Manager → delivers `onNativeGoogleToken(idToken)` |
| `clearCache()` | `webView.clearCache(true)` |
| `setPipAllowed(boolean)` | Enables auto-enter PiP on `onUserLeaveHint` |
| `enterPictureInPicture()` | Programmatic PiP entry |
| `setFullscreenOrientation(boolean)` | Forces landscape, hides system bars |

**Web callbacks from Kotlin**: `onNativeGoogleToken`, `onNativeGoogleError`, `onNativePipChanged`, `onNativeBackPressed()`.

### Mobile UI/Layout Handling

- **Bottom tab bar** (`MobileTabBar`): Only rendered `@media (max-width: 600px)`; safe-area padding `calc(4px + env(safe-area-inset-bottom))`.
- **Gesture controls**: Left 35% vertical swipe → brightness; right 35% → volume; center tap → play/pause.
- **Viewport**: `100dvh` for emoji burst; CSS `--visual-viewport-height`, `--keyboard-height` from `visualViewport` API.
- **Reaction bar**: Landscape-only (`@media (orientation: portrait) { display: none }`).
- **Fullscreen video**: Android native `onShowCustomView` takes over entire `FrameLayout`, forces landscape.

### Known Edge Cases / Fragile Areas

| Location | Issue |
|----------|-------|
| `desktop/main.js:277-289` | **UA spoofing**: Regex on Chrome version — breaks if Electron Chromium version changes. |
| `desktop/sidecar.mjs:168-179` | **CORS**: `ALLOWED_ORIGINS` hardcoded to `APP_ORIGIN` + `localhost:5173`. |
| `desktop/sidecar.mjs:643-654` | **Windows cache cleanup**: `EPERM` retry loop (4×250ms) after `destroyStore`. |
| `src/index.tsx:34-83` | **`onNativeBackPressed`**: Queries DOM for Mantine internal class names (`.mantine-Modal-content`). |
| `android/MainActivity.kt:171` | **`mediaPlaybackRequiresUserGesture = false`**: Disables autoplay block globally. |
| `android/AndroidManifest.xml:6-10` | **Permissions declared but unused**: `ACCESS_NETWORK_STATE`, `MODIFY_AUDIO_SETTINGS`, `WAKE_LOCK`. |
| `src/utils/googleAuth.ts:103-162` | **Three sign-in paths** — Capacitor path is dead code (no Capacitor in project). |
| `src/utils/desktopStream.ts:14-25` | **`getDesktopBridge()`**: Explicitly returns `undefined` on Android — can never get local sidecar. |

---

## 6. Security & Known Constraints

### Input / URL Validation

- **SSRF protection** (`security.ts:23`): `isBlockedHost()` resolves hostname, blocks RFC1918, loopback, link-local, CGNAT, IPv6 ULA. Applied to `/proxy`, `/stream-proxy`, `/resolveRoom`, torrent magnet extraction.
- **Path traversal** (`security.ts:39`): `hasPathTraversal()` decodes and checks for `..`, `%2e%2e`.
- **Magnet-only** (`security.ts:178`): `isMagnet()` regex validates `xt=urn:btih:`; server torrent endpoints reject http(s) URLs.

### Authentication & Tokens

- **Firebase ID tokens** validated via `firebase-admin` (`server/utils/firebase.ts`). Used for `/createRoom`, `/streamKey`, subscriptions.
- **Host token** (room-scoped, 30-day TTL): HMAC-SHA256 over `{roomId, uid, exp}` (`security.ts:214`). Required for `/terminateRoom`, `CMD:lock`, `CMD:setRoomOwner`.
- **Stream key** (session-scoped, 12h TTL): HMAC-SHA256 over `{uid.exp}` (`security.ts:260`). **Currently disabled** (`STREAM_AUTH_ON = false`, `server.ts:937`) — guest playback never blocked.
- **Sidecar token** (per-launch, 24-byte hex): Passed via `x-dipkri-token` header + `token` query; validated with timing-safe compare (`sidecar.mjs:160`). Sidecar binds to `127.0.0.1` only (`hostIsLocal` at `sidecar.mjs:168`).

### CSP & Security Headers (`security.ts:82`)

- `script-src`: self, Firebase, Google, YouTube, Stripe, `'unsafe-inline'` (Mantine), `'unsafe-eval'` (dev only).
- `connect-src`: self, `https:`, `wss:`, `ws:`, `blob:` (WebTorrent/HLS).
- `frame-src`: YouTube, Firebase auth, Stripe.
- `Permissions-Policy`: camera/mic self only.

### Rate Limiting (`security.ts:146`)

- In-memory fixed-window (per-IP). Limits: global 1200/5min, stream 900/min, rooms 30/5min, subtitles 60/min. **Not distributed** — ineffective behind PM2 cluster without Redis store.

### Current Limitations / Fragile Areas

| Area | Constraint |
|------|------------|
| **Sharding** | `resolveShard(roomId)` = `roomId[0].charCodeAt(0) % numShards + 1` (`resolveShard.ts:9`) — first-character affinity, so a room lives on exactly one Node process and is recovered only by that shard. Cross-shard room access is not supported; distribution depends on the room-name generator's first letter. |
| **WebRTC mesh scaling** | O(N²) connections; practical limit ~8–10 video participants. MediaSoup client is wired for **screen/file share SFU** (`App.tsx:3194–3327`) when `MEDIASOUP_SERVER` is set, but not for video-chat calls (which remain full mesh). |
| **TURN absent** | Calls fail on symmetric NAT; no coturn deployment in repo (only `dev/coturn.sh`). |
| **Postgres optional** | Without DB: no persistent rooms, no vanity URLs, no password, no owner transfer, no subscriber limits. |
| **Redis optional** | Without Redis: subtitle cache in-memory (150 entries), no metrics, no distributed rate limiting, no vBrowser session timers. |
| **Client-side transcoding** | WebCodecs (`mediabunny`) only in desktop sidecar or explicit "Convert" toggle; Safari/iOS lacks WebCodecs → falls back to server remux. |
| **Mobile background audio** | No `AudioContext` keep-alive / Wake Lock; tab discard kills audio. |
| **Android file share** | WebView blocks `getDisplayMedia`; screen/file share unavailable on mobile. |
| **vBrowser cost** | No hard spend cap; relies on `VBROWSER_SESSION_SECONDS` + idle termination. |
| **Admin email list** | Hardcoded default `dipkp2909@gmail.com` in `config.ts:67` — must override in prod. |

---

## Summary for Reviewer

**dipkri** is a real-time watch-party platform with a React/TypeScript frontend, a Node.js/Socket.IO backend, and thin platform shells (Electron + local sidecar, Android WebView). The **core sync logic** lives in `server/room.ts` (authoritative clock, host control, playlist) and `src/components/App/App.tsx` (multi-player abstraction, drift correction, late-join reconciliation). **Media flexibility** is the standout feature: YouTube, HLS, DASH, direct MP4, WebTorrent (browser + server), screen/file share via WebRTC mesh, and Neko WebRTC remote browser (VBrowser) — all unified under a single `Player` interface. **Security posture** is solid for a hobby project: SSRF guards, signed host/stream tokens, strict CSP, magnet-only torrent acceptance — but operational gaps remain (no TURN, single-process rate limiting, optional DB/Redis, admin-gated torrent on web). The **desktop sidecar** architecture cleanly moves P2P bandwidth to the client machine; the **Android wrapper** is minimal and relies entirely on the server for media.

**Recommended focus areas for hardening**: deploy TURN, move rate limiting to Redis, add MediaSoup SFU for calls >8 people, implement Wake Lock / background audio on mobile, and enforce a vBrowser spend cap.