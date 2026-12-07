import type MediasoupClient from "mediasoup-client";
import React from "react";
const VBrowser = React.lazy(() =>
  import("../VBrowser/VBrowser").then((m) => ({ default: m.VBrowser })),
);
import { Alert, Loader, Menu, Overlay, Select, Title, Modal } from "@mantine/core";
import io, { Socket } from "socket.io-client";
import {
  formatSpeed,
  iceServers,
  isMobile,
  serverPath,
  testAutoplay,
  openFileSelector,
  getOrCreateClientId,
  getOrCreateSessionId,
  calculateMedian,
  getUserImage,
  isYouTube,
  isMagnet,
  isHttp,
  isHls,
  isScreenShare,
  isFileShare,
  isDirectVideoUrl,
  pickSingleLargeFile,
  isVBrowser,
  isDash,
  isMovie,
  isMovieStream,
  parseMovieUrl,
  buildMovieEmbedUrl,
  createMovieProtocolUrl,
  type MovieServer,
  resolveMediaUrl,
  VIDEO_MAX_HEIGHT_CSS,
  softWhite,
  getSavedPasswords,
  fetchIceServers,
  isNativeAndroidShell,
  postAndroidBridgeMessage,
  cleanMediaTitle,
} from "../../utils/utils";
import { generateName } from "../../utils/generateName";
import { Chat } from "../Chat/Chat";
import { TopBar } from "../TopBar/TopBar";
import { VideoChat } from "../VideoChat/VideoChat";
import { FloatingWebcamBubbles } from "../VideoChat/FloatingWebcamBubbles";
import { RemoteAudioRenderer } from "../VideoChat/RemoteAudioRenderer";
import { getCurrentSettings } from "../Settings/LocalSettings";
import { MultiStreamModal } from "../Modal/MultiStreamModal";
import { ComboBox } from "../ComboBox/ComboBox";
import { SearchComponent } from "../SearchComponent/SearchComponent";
import { Controls } from "../Controls/Controls";
import { MovieModal } from "../MovieModal/MovieModal";
import { AppDownloadModal } from "../AppDownloadModal/AppDownloadModal";
import { SettingsModal } from "../Settings/SettingsModal";
import { ErrorModal } from "../Modal/ErrorModal";
import { PasswordModal } from "../Modal/PasswordModal";
import { ScreenShareModal } from "../Modal/ScreenShareModal";
import { FileShareModal } from "../Modal/FileShareModal";
import {
  ClientTranscoder,
  isClientTranscodeSupported,
} from "../../utils/clientTranscode";
import firebase from "firebase/compat/app";
import { withStreamKey, refreshStreamKey } from "../../utils/streamAuth";
import { desktopRoomEnd } from "../../utils/desktopStream";
import { buildLocalStreamUrl, getDesktopBridge, waitForDesktopSidecar } from "../../utils/desktopStream";
import { SubtitleModal, parseMediaQuery } from "../Modal/SubtitleModal";
import { HTML } from "./HTML";
import { YouTube } from "./YouTube";
import { Movie } from "./Movie";
import styles from "./App.module.css";
import config from "../../config";
import { MetadataContext } from "../../MetadataContext";
import ChatVideoCard from "../ChatVideoCard/ChatVideoCard";
import {
  ActionIcon,
  Badge,
  TextInput,
  Button,
  Switch,
  Tooltip,
} from "@mantine/core";
import {
  WPIconSignal,
  WPIconChevronLeft,
  WPIconChevronRight,
  WPIconFile,
  WPIconKeyboard,
  WPIconPlaylist,
  WPIconScreenshare,
  WPIconSettings,
  WPIconUser,
  WPIconMonitor,
  WPIconPeople,
  WPIconVolumeOn,
  WPIconVolumeOff,
  WPIconClose,
  WPIconChat,
  WPIconLock,
  WPIconMovie,
  WPIconPlay,
  WPIconPause,
  WPIconVideo,
  WPIconTrash,
  WPIconArrowUp,
  DipkriLogo,
} from "../Icons/CustomIcons";
import {
  MobileFloatingReactions,
} from "../Mobile/MobileEnhancements";
import { LiveCaptions } from "../LiveCaptions/LiveCaptions";
import { audioEnhancer } from "../PlayerSettings/audioEnhancer";
import { getPlayerSettings, setPlayerSettings } from "../PlayerSettings/playerSettings";
import { InviteButton } from "../InviteButton/InviteButton";
import { ensureLoudspeaker } from "../VideoChat/SpeakerHelper";
import type WebTorrent from "webtorrent";
import type Hls from "hls.js";
import { type MediaPlayerClass } from "dashjs";
import { type Torrent } from "webtorrent";

declare global {
  interface Window {
    onYouTubeIframeAPIReady: any;
    YT: YT.JsApi;
    dipkri: DipkriWindow;
  }
}

window.dipkri = {
  ourStream: undefined,
  videoRefs: {},
  videoPCs: {},
  remoteStreams: {},
};

const clientId = getOrCreateClientId();

interface AppProps {
  vanity?: string;
  urlRoomId?: string;
}

interface AppState {
  state: "starting" | "connected";
  roomMedia: string;
  detectedMediaName?: string;
  roomVideoTS?: number;
  roomSubtitle: string;
  roomPaused: boolean;
  roomLoop: boolean;
  participants: User[];
  rosterUpdateTS: Number;
  chat: ChatMessage[];
  playlist: PlaylistVideo[];
  tsMap: NumberDict;
  nameMap: StringDict;
  pictureMap: StringDict;
  myName: string;
  myPicture: string;
  loading: boolean;
  scrollTimestamp: number;
  unreadCount: number;
  fullScreen: boolean;
  controlsTimestamp: number;
  watchOptions: SearchResult[];
  isVBrowser: boolean;
  isAutoPlayable: boolean;
  downloaded: number;
  total: number;
  speed: number;
  connections: number;
  fileProgress: number;
  videoDecodeIssue: boolean;
  videoAspectRatio?: number;
  fileSelection: {
    name: string;
    url: string;
    length: number;
    playFn?: () => void;
  }[];
  overlayMsg: string;
  isErrorAuth: boolean;
  settings: Settings;
  vBrowserResolution: string;
  vBrowserQuality: string;
  isVBrowserLarge: boolean;
  nonPlayableMedia: boolean;
  currentTab: string;
  isScreenShareModalOpen: boolean;
  isFileShareModalOpen: boolean;
  isSubtitleModalOpen: boolean;
  isMultiSelectModalOpen: boolean;
  roomLock: string;
  controller?: string;
  savedPasswords: StringDict;
  roomId: string;
  errorMessage: string;
  successMessage: string;
  warningMessage: string;
  // Stream error fallback UI
  streamError: { message: string; isYouTube?: boolean; originalUrl?: string } | null;
  // Reconnection overlay state
  isReconnecting: boolean;
  reconnectReason?: string;
  isNativePip: boolean;
  isChatDisabled: boolean;
  showChatColumn: boolean;
  showPeopleColumn: boolean;
  owner: string | undefined;
  vanity: string | undefined;
  password: string | undefined;
  inviteLink: string;
  roomTitle: string | undefined;
  roomDescription: string | undefined;
  roomTitleColor: string | undefined;
  mediaPath: string | undefined;
  roomPlaybackRate: number;
  basePlaybackRate: number;
  isLiveStream: boolean;
  settingsModalOpen: boolean;
  convertProgress: number | undefined;
  convertEnabled: boolean;
  isMobileView: boolean;
  isLandscape: boolean;
  isKeyboardOpen: boolean;
  isTyping: boolean;
  viewMode: "chat" | "movie";
  showMovieStartedPill: boolean;
  incomingReaction: { emoji: string; ts: number; senderId?: string } | null;
  desktopSidebarTab?: "chat" | "people" | "playlist" | "settings";
  audioBoost: number;
  copiedLink: boolean;
  quickQueueUrl: string;
  isMovieModalOpen: boolean;
  isAppDownloadModalOpen: boolean;
  isEndPartyModalOpen: boolean;
  nonPlayableTorrentWeb: boolean;
  isScreenLocked: boolean;
  autoplayBlocked: boolean;
  startupStage: string | null;
  bufferingUsers: string[];
  resumePrompt: { time: number; media: string } | null;
  codecIssueBanner: string | null;
  controlMode: "host" | "cohosts" | "everyone";
  cohosts: string[];
  hostClientId: string;
  // Authoritative role pushed by the server (REC:role). undefined until the
  // first role message arrives.
  roleIsHost?: boolean;
  roleIsCohost?: boolean;
  roleCanControl?: boolean;
  intermission: {
    active: boolean;
    endsAt: number;
    durationSec: number;
    readyIds: string[];
    startedBy: string;
  } | null;
  intermissionSecondsLeft: number;
  hotMoments: Array<{ timestamp: number; topEmoji: string; count: number }>;
  roulettePool: Array<{
    id: string;
    clientId: string;
    userName: string;
    title: string;
    url: string;
  }>;
  rouletteSpin: {
    active: boolean;
    spinning: boolean;
    displayIndex: number;
    winnerIndex: number;
    pool: Array<{
      id: string;
      clientId: string;
      userName: string;
      title: string;
      url: string;
    }>;
  } | null;
  isRecapModalOpen: boolean;
  recapCopied: boolean;
  recapData: {
    title: string;
    watchSeconds: number;
    topEmoji: string;
    reactionCount: number;
    hotMomentsCount: number;
    participantsCount: number;
  } | null;
}

const checkIsMobileDevice = () => {
  if (typeof window === "undefined") return false;
  try {
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get("view") === "mobile") return true;
    if (urlParams.get("view") === "desktop") return false;

    const isMobileUA =
      typeof navigator !== "undefined" &&
      /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(
        navigator.userAgent,
      );
    const isLandscapePhone = window.matchMedia(
      "(max-width: 950px) and (max-height: 520px)",
    ).matches;
    return (
      window.innerWidth <= 768 ||
      (typeof window.screen !== "undefined" && window.screen.width <= 768) ||
      isLandscapePhone ||
      isMobile() ||
      Boolean(isMobileUA)
    );
  } catch {
    return window.innerWidth <= 768 || isMobile();
  }
};

export class App extends React.Component<AppProps, AppState> {
  static contextType = MetadataContext;
  declare context: React.ContextType<typeof MetadataContext>;
  state: AppState = {
    state: "starting",
    isMobileView: checkIsMobileDevice(),
    isLandscape: typeof window !== "undefined" ? window.innerWidth > window.innerHeight : false,
    isKeyboardOpen: false,
    isTyping: false,
    viewMode: "chat",
    showMovieStartedPill: false,
    desktopSidebarTab: "chat",
    roomMedia: "",
    detectedMediaName: "",
    roomVideoTS: 0,
    roomPaused: false,
    roomSubtitle: "",
    roomLoop: false,
    participants: [],
    rosterUpdateTS: Date.now(),
    chat: [],
    playlist: [],
    quickQueueUrl: "",
    tsMap: {},
    nameMap: {},
    pictureMap: {},
    myName: window.localStorage.getItem("dipkri-username") ?? "",
    myPicture: "",
    loading: true,
    scrollTimestamp: 0,
    unreadCount: 0,
    fullScreen: false,
    controlsTimestamp: 0,
    watchOptions: [],
    isVBrowser: false,
    isAutoPlayable: true,
    downloaded: 0,
    total: 0,
    speed: 0,
    connections: 0,
    fileProgress: 0,
    videoDecodeIssue: false,
    fileSelection: [],
    overlayMsg: "",
    isErrorAuth: false,
    settings: {},
    vBrowserResolution: "1280x720@30",
    vBrowserQuality: "1",
    isVBrowserLarge: false,
    nonPlayableMedia: false,
    currentTab:
      new URLSearchParams(window.location.search).get("tab") ?? "chat",
    isScreenShareModalOpen: false,
    isFileShareModalOpen: false,
    isSubtitleModalOpen: false,
    isMultiSelectModalOpen: false,
    isMovieModalOpen: false,
    isAppDownloadModalOpen: false,
    isEndPartyModalOpen: false,
    nonPlayableTorrentWeb: false,
    roomLock: "",
    controller: "",
    roomId: "",
    savedPasswords: {},
    errorMessage: "",
    successMessage: "",
    warningMessage: "",
    isChatDisabled: false,
    showChatColumn: isMobile()
      ? true
      : Boolean(
        Number(
          window.localStorage.getItem("dipkri-showchatcolumn") ?? "1",
        ),
      ),
    showPeopleColumn: false,
    // Boolean(
    //       Number(
    //         window.localStorage.getItem('dipkri-showpeoplecolumn') ?? '0',
    //       ),
    //     ),
    owner: undefined,
    vanity: undefined,
    password: undefined,
    inviteLink: "",
    roomTitle: "",
    roomDescription: "",
    roomTitleColor: "",
    mediaPath: undefined,
    roomPlaybackRate: 0,
    basePlaybackRate: 0,
    isLiveStream: false,
    settingsModalOpen: false,
    convertProgress: undefined,
    convertEnabled: window.localStorage.getItem("dipkri-convert") === "1",
    incomingReaction: null,
    audioBoost: getPlayerSettings().audioBoost || 100,
    copiedLink: false,
    streamError: null,
    isReconnecting: false,
    isNativePip: false,
    isScreenLocked: false,
    autoplayBlocked: false,
    startupStage: null,
    bufferingUsers: [],
    resumePrompt: null,
    codecIssueBanner: null,
    controlMode: "everyone",
    cohosts: [],
    hostClientId: "",
    roleIsHost: undefined,
    roleIsCohost: undefined,
    roleCanControl: undefined,
    intermission: null,
    intermissionSecondsLeft: 0,
    hotMoments: [],
    roulettePool: [],
    rouletteSpin: null,
    isRecapModalOpen: false,
    recapCopied: false,
    recapData: null,
  };
  private intermissionCountdownTimer: ReturnType<typeof setInterval> | null = null;
  private rouletteAnimTimer: ReturnType<typeof setInterval> | null = null;
  private sessionStartedAt = Date.now();
  private sessionReactionCounts: Record<string, number> = {};
  private sessionReactionTotal = 0;
  private sessionMaxParticipants = 1;
  private mediaLoadGen = 0;
  socket: Socket = null!;
  videoChatRef = React.createRef<VideoChat>();
  mobileVideoChatRef = React.createRef<VideoChat>();

  getActiveVideoChat = (): VideoChat | null => {
    return this.videoChatRef.current || this.mobileVideoChatRef.current || null;
  };
  mediasoupPubSocket: Socket | null = null;
  mediasoupSubSocket: Socket | null = null;
  private mediasoupProducerTransport?: MediasoupClient.types.Transport;
  private mediasoupConsumerTransport?: MediasoupClient.types.Transport;
  ytDebounce = true;
  localStreamToPublish?: MediaStream;
  isLocalStreamAFile = false;
  transcoder?: ClientTranscoder;
  publisherConns: PCDict = {};
  consumerConn?: RTCPeerConnection;
  progressUpdater?: number;
  heartbeat: number | undefined = undefined;
  tsInterval: number | undefined = undefined;
  reconnectOverlayTimer?: ReturnType<typeof setTimeout>;
  pendingReconnectReason?: string;
  authUnsubscribe?: () => void;
  movieCurrentTime = 0;
  lastMediaVersion = -1;
  bufferingEmitTimer?: ReturnType<typeof setTimeout>;
  stallFallbackTimer?: ReturnType<typeof setTimeout>;
  isLocalBuffering = false;
  lastResumeSavedAt = 0;
  // True while a remote seek is being applied; the iframe's echo must not be
  // sent back as CMD:seek or the room ping-pongs forever.
  isRemoteSyncing = false;
  private remoteSyncTimer?: ReturnType<typeof setTimeout>;
  private userMuted = false;
  private isUnmounted = false;
  private setRemoteSyncing = (ms: number) => {
    if (this.remoteSyncTimer) {
      clearTimeout(this.remoteSyncTimer);
    }
    this.isRemoteSyncing = true;
    this.remoteSyncTimer = setTimeout(() => {
      this.isRemoteSyncing = false;
      this.remoteSyncTimer = undefined;
    }, ms);
  };
  lastAutoSeekAt = 0;
  lastLocalRemuxReloadAt = 0;
  // Track the last seekId we sent to the server to ignore the echo
  lastSentSeekId: string | null = null;
  movieStartAt = 0;
  movieSyncKey = 0;
  streamIsRemuxed = false;
  private videoDecodeZeroSince = 0;
  private isSwitchingAudioTrack = false;

  private buildTorrentStreamUrl = (
    rawMedia: string,
    opts: { ss?: number; audioTrack?: number; forceMp4?: boolean; originOverride?: string } = {},
  ): string => {
    const origin =
      opts.originOverride ||
      (typeof window !== "undefined" ? window.location.origin : "http://localhost");
    let fullUrl = rawMedia;
    if (isMagnet(rawMedia)) {
      const base = opts.originOverride || serverPath;
      fullUrl = `${base}/stream?torrent=${encodeURIComponent(rawMedia)}`;
    } else if (rawMedia.startsWith("/")) {
      const base = opts.originOverride || serverPath;
      fullUrl = `${base}${rawMedia}`;
    }
    try {
      const u = new URL(fullUrl, origin);
      if (opts.originOverride) {
        const ov = new URL(opts.originOverride);
        u.protocol = ov.protocol;
        u.host = ov.host;
      }
      u.searchParams.delete("ss");
      u.searchParams.delete("audioTrack");
      u.searchParams.delete("key");
      u.searchParams.delete("raw");
      const trackIdx = opts.audioTrack ?? 0;
      if (trackIdx > 0 || opts.forceMp4) {
        u.searchParams.set("format", "mp4");
      }
      if (trackIdx > 0) {
        u.searchParams.set("audioTrack", String(trackIdx));
      }
      if (typeof opts.ss === "number" && opts.ss > 0) {
        u.searchParams.set("ss", String(Math.floor(opts.ss)));
      }
      return !fullUrl.startsWith("http") && u.pathname.startsWith("/")
        ? `${u.pathname}${u.search}`
        : u.toString();
    } catch {
      return fullUrl;
    }
  };

  private handleSwitchStreamAudio = async (ev: Event) => {
    const customEv = ev as CustomEvent<{ trackIndex?: number; forceRemux?: boolean }>;
    const trackIndex = Math.max(0, customEv?.detail?.trackIndex ?? 0);
    const forceRemux = Boolean(customEv?.detail?.forceRemux);
    const curMedia = this.state.roomMedia || "";
    if (!curMedia || (!isMagnet(curMedia) && !curMedia.includes("/stream?torrent="))) {
      return;
    }

    const leftVideo = this.HTMLInterface.getVideoEl();
    const curSrc = leftVideo?.currentSrc || leftVideo?.src || "";
    let originOverride: string | undefined;
    if (
      (curSrc.startsWith("http://127.0.0.1:") || curSrc.startsWith("http://localhost:")) &&
      typeof window !== "undefined" &&
      window.location.hostname !== "localhost" &&
      window.location.hostname !== "127.0.0.1"
    ) {
      try {
        originOverride = new URL(curSrc).origin;
      } catch {}
    }

    const wasPlaying = Boolean(leftVideo && !leftVideo.paused) || !this.state.roomPaused;
    const curTime = Math.max(0, Math.floor(this.Player().getCurrentTime() || 0));
    const prevDuration = this.HTMLInterface.getKnownDuration();

    this.isSwitchingAudioTrack = true;
    this.videoDecodeZeroSince = 0;
    this.stopConvert();
    this.streamIsRemuxed =
      forceRemux ||
      trackIndex > 0 ||
      /\.(mkv|avi|ts|flv|mov)\b/i.test(curMedia) ||
      curMedia.includes("format=mp4");
    // Show subtle top pill without throwing the full-screen blocking "Loading stream..." overlay
    this.setState({
      startupStage: `Switching audio track ${trackIndex + 1}...`,
      videoDecodeIssue: false,
      codecIssueBanner: null,
    });

    try {
      const nextUrl = this.buildTorrentStreamUrl(curMedia, {
        ss: curTime > 1 ? curTime : undefined,
        audioTrack: trackIndex,
        forceMp4: forceRemux || trackIndex > 0,
        originOverride,
      });
      const absNext = nextUrl.startsWith("/") ? `${serverPath}${nextUrl}` : nextUrl;
      const signedUrl = originOverride ? absNext : await withStreamKey(absNext);
      if (this.state.roomMedia !== curMedia) {
        this.isSwitchingAudioTrack = false;
        return;
      }

      const myGen = this.mediaLoadGen;
      await this.HTMLInterface.setSrcAndTime(signedUrl, curTime, true);
      if (prevDuration > 0) {
        this.HTMLInterface.setKnownDuration(prevDuration);
      }

      let done = false;
      const onReady = () => {
        if (done || myGen !== this.mediaLoadGen) return;
        done = true;
        leftVideo?.removeEventListener("canplay", onReady);
        leftVideo?.removeEventListener("loadeddata", onReady);
        this.isSwitchingAudioTrack = false;
        this.setLoadingFalse();
        this.setState({ nonPlayableMedia: false, startupStage: null, videoDecodeIssue: false });
        if (this.state.roomPlaybackRate) {
          this.Player().setPlaybackRate(this.state.roomPlaybackRate);
        }
        if (wasPlaying && !this.state.roomPaused) {
          void this.localPlay();
        }
      };

      if (leftVideo && leftVideo.readyState >= 2) {
        onReady();
      } else {
        leftVideo?.addEventListener("canplay", onReady, { once: true });
        leftVideo?.addEventListener("loadeddata", onReady, { once: true });
        window.setTimeout(() => {
          if (!done && myGen === this.mediaLoadGen) {
            this.isSwitchingAudioTrack = false;
            this.setLoadingFalse();
            this.setState({ startupStage: null });
          }
        }, 12000);
      }
    } catch (err) {
      console.warn("[SwitchStreamAudio notice]:", err);
      this.isSwitchingAudioTrack = false;
      this.setLoadingFalse();
      this.setState({ startupStage: null });
    }
  };
  YouTubeInterface: YouTube = new YouTube(null);
  HTMLInterface: HTML = new HTML("leftVideo");
  MovieInterface: Movie = new Movie("leftMovie", (target) => {
    this.syncMovieToTime(target);
  });
  Player = () => {
    if (this.usingYoutube()) {
      return this.YouTubeInterface;
    } else if (this.usingMovie()) {
      return this.MovieInterface;
    } else {
      return this.HTMLInterface;
    }
  };

  chatRef = React.createRef<Chat>();

  private hashMediaKey = (input: string): string => {
    let h1 = 0xdeadbeef ^ input.length;
    let h2 = 0x41c6ce57 ^ input.length;
    for (let i = 0; i < input.length; i++) {
      const ch = input.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  };

  savePlaybackTime = (
    roomId: string,
    media: string,
    time: number,
    paused: boolean,
  ) => {
    if (!roomId || !media || typeof time !== "number" || time <= 0) return;
    try {
      const cleanRoomId = roomId.replace(/^\//, "");
      const payload = JSON.stringify({
        media,
        time,
        paused,
        updatedAt: Date.now(),
      });
      sessionStorage.setItem(`wp_playback_${cleanRoomId}`, payload);
      localStorage.setItem(`wp_playback_${cleanRoomId}`, payload);
      localStorage.setItem("wp_last_room", cleanRoomId);

      let mediaTitle = this.state.roomTitle || "";
      if (!mediaTitle && media) {
        if (media.startsWith("magnet:")) {
          const dnMatch = media.match(/[?&]dn=([^&]+)/);
          if (dnMatch) {
            mediaTitle = decodeURIComponent(dnMatch[1].replace(/\+/g, " "));
          }
        } else if (media.includes("youtube.com") || media.includes("youtu.be")) {
          mediaTitle = "YouTube Video";
        } else {
          try {
            const urlObj = new URL(media);
            const pathParts = urlObj.pathname.split("/").filter(Boolean);
            if (pathParts.length > 0) {
              mediaTitle = decodeURIComponent(pathParts[pathParts.length - 1]);
            }
          } catch { }
        }
      }

      const activeParty = {
        roomId: cleanRoomId,
        roomTitle: this.state.roomTitle || undefined,
        mediaTitle: mediaTitle || undefined,
        savedTime: Math.floor(time || 0),
        paused: Boolean(paused),
        updatedAt: Date.now(),
      };
      localStorage.setItem("wp_active_party", JSON.stringify(activeParty));

      // H3: Persist dipkri_resume_<mediaKey> (capped at last 50 items)
      const now = Date.now();
      if (now - this.lastResumeSavedAt >= 10_000) {
        this.lastResumeSavedAt = now;
        const cleanKey = media.replace(/([?&])(ss|key)=[^&]+/g, "");
        const resumeKey = `dipkri_resume_${this.hashMediaKey(cleanKey)}`;
        const dur = this.Player().getDuration?.() || 0;
        localStorage.setItem(
          resumeKey,
          JSON.stringify({ time: Math.floor(time), duration: Math.floor(dur), updatedAt: now }),
        );
        const indexRaw = localStorage.getItem("dipkri_resume_index");
        const indexList: string[] = indexRaw ? JSON.parse(indexRaw) : [];
        const nextIndex = [resumeKey, ...indexList.filter((k) => k !== resumeKey)];
        while (nextIndex.length > 50) {
          const evicted = nextIndex.pop();
          if (evicted) localStorage.removeItem(evicted);
        }
        localStorage.setItem("dipkri_resume_index", JSON.stringify(nextIndex));
      }
    } catch { }
  };

  getMediaResumeTime = (media: string): number => {
    if (!media) return 0;
    try {
      const cleanKey = media.replace(/([?&])(ss|key)=[^&]+/g, "");
      const resumeKey = `dipkri_resume_${this.hashMediaKey(cleanKey)}`;
      const raw = localStorage.getItem(resumeKey);
      if (!raw) return 0;
      const parsed = JSON.parse(raw);
      const t = Number(parsed?.time || 0);
      const dur = Number(parsed?.duration || 0);
      if (t > 15 && (dur <= 0 || t < dur - 15)) {
        return t;
      }
    } catch { }
    return 0;
  };

  getSavedPlaybackTime = (roomId: string, media?: string): number => {
    if (!roomId) return 0;
    try {
      const cleanRoomId = roomId.replace(/^\//, "");
      const raw =
        sessionStorage.getItem(`wp_playback_${cleanRoomId}`) ||
        localStorage.getItem(`wp_playback_${cleanRoomId}`);
      if (!raw) return 0;
      const data = JSON.parse(raw);
      if (media && data.media && data.media !== media) {
        return 0;
      }
      if (typeof data.time === "number" && data.time > 0) {
        if (!data.updatedAt || Date.now() - data.updatedAt < 48 * 60 * 60 * 1000) {
          return data.time;
        }
      }
    } catch { }
    return 0;
  };

  getServerDownloadPercent = () => {
    return this.state.fileProgress > 0
      ? Math.min(this.state.fileProgress * 100, 100)
      : this.state.total > 0
        ? Math.min((this.state.downloaded / this.state.total) * 100, 100)
        : 0;
  };

  getPlayerBufferStats = () => {
    const videoEl = this.HTMLInterface.getVideoEl();
    const totalDur = this.Player().getDuration();
    if (!videoEl || !Number.isFinite(totalDur) || totalDur <= 0) {
      return { percent: 0, bufferedSeconds: 0 };
    }
    const buffered = videoEl.buffered;
    if (!buffered || buffered.length === 0) {
      return { percent: 0, bufferedSeconds: 0 };
    }
    let bufferedSeconds = 0;
    for (let i = 0; i < buffered.length; i++) {
      const span = buffered.end(i) - buffered.start(i);
      if (span > 0) {
        bufferedSeconds += span;
      }
    }
    const percent = Math.max(0, Math.min((bufferedSeconds / totalDur) * 100, 100));
    return { percent, bufferedSeconds };
  };

  getDownloadPercent = () => {
    return this.getPlayerBufferStats().percent;
  };

  formatDownloadPercent = (pct = this.getDownloadPercent()) => {
    return pct > 0 && pct < 1 ? pct.toFixed(1) : pct.toFixed(0);
  };

  handleBeforeUnload = () => {
    if (this.state.roomMedia && this.state.roomId) {
      const curTime = this.Player().getCurrentTime();
      if (curTime > 0) {
        this.savePlaybackTime(
          this.state.roomId,
          this.state.roomMedia,
          curTime,
          this.state.roomPaused,
        );
      }
    }
  };

  handleFirstInteraction = () => {
    // Clicks before any media exists (home screen, modals) must not consume the
    // unlocking gesture — otherwise the film starts muted with no way back.
    if (!this.state.roomMedia) return;
    try {
      audioEnhancer.getAudioContext()?.resume();
    } catch { }
    // Unmute regardless of what testAutoplay() reported: some browsers mute the
    // element even when the probe succeeds, which looks exactly like "no audio".
    if (this.Player().isMuted()) {
      this.localSetMute(false);
    }
    this.setState({ isAutoPlayable: true });
    // Unlocked once: stop listening so a manual mute is never overridden.
    document.removeEventListener("pointerdown", this.handleFirstInteraction, true);
  };

  handleNativePipChanged = (active: boolean) => {
    this.setState({ isNativePip: Boolean(active) });
  };

  syncNativePipAllowed = (hasMedia: boolean, paused: boolean) => {
    try {
      postAndroidBridgeMessage("setPipAllowed", { allowed: Boolean(hasMedia && !paused) });
    } catch { }
  };

  scheduleReconnectOverlay = (reason: string, immediate = false) => {
    this.pendingReconnectReason = reason;
    if (immediate || this.state.isReconnecting) {
      if (this.reconnectOverlayTimer) {
        clearTimeout(this.reconnectOverlayTimer);
        this.reconnectOverlayTimer = undefined;
      }
      this.setState({
        isReconnecting: true,
        reconnectReason: reason,
      });
      return;
    }
    if (!this.reconnectOverlayTimer) {
      this.reconnectOverlayTimer = setTimeout(() => {
        this.reconnectOverlayTimer = undefined;
        if (this.socket && !this.socket.connected) {
          this.setState({
            isReconnecting: true,
            reconnectReason:
              this.pendingReconnectReason ||
              "Connection lost, attempting to reconnect...",
          });
        }
      }, 2500);
    }
  };

  clearReconnectOverlay = () => {
    this.pendingReconnectReason = undefined;
    this.isUnmounted = true;
    if (this.remoteSyncTimer) {
      clearTimeout(this.remoteSyncTimer);
      this.remoteSyncTimer = undefined;
    }
    if (typeof window !== "undefined") {
      window.onYouTubeIframeAPIReady = undefined;
    }
    if (this.reconnectOverlayTimer) {
      clearTimeout(this.reconnectOverlayTimer);
      this.reconnectOverlayTimer = undefined;
    }
    if (this.state.isReconnecting || this.state.reconnectReason) {
      this.setState({ isReconnecting: false, reconnectReason: undefined });
    }
  };

  handleVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      this.handleBeforeUnload();
    } else if (document.visibilityState === "visible") {
      if (this.socket && !this.socket.connected) {
        try {
          this.socket.connect();
        } catch (e) {
          console.warn("[App] Visibility reconnect warning:", e);
        }
      }
    }
  };

  maxPortraitHeight = typeof window !== "undefined" ? window.innerHeight : 800;
  maxLandscapeHeight = typeof window !== "undefined" ? window.innerHeight : 450;
  lastKeyboardHeightDiff = 0;
  keyboardBlurTimer?: ReturnType<typeof setTimeout>;

  updateViewportMetrics = () => {
    if (typeof window === "undefined") return;
    const vv = window.visualViewport;
    const height = vv ? vv.height : window.innerHeight;
    const width = vv ? vv.width : window.innerWidth;
    const isLandscape = width > height;
    const activeTag = document.activeElement?.tagName;
    const hasInputFocus = activeTag === "INPUT" || activeTag === "TEXTAREA";

    // Update baseline height when keyboard isn't active or viewport grows back
    if (isLandscape) {
      if (height > this.maxLandscapeHeight || !hasInputFocus) {
        this.maxLandscapeHeight = Math.max(this.maxLandscapeHeight, height);
      }
    } else {
      if (height > this.maxPortraitHeight || !hasInputFocus) {
        this.maxPortraitHeight = Math.max(this.maxPortraitHeight, height);
      }
    }

    const baseHeight = isLandscape ? this.maxLandscapeHeight : this.maxPortraitHeight;
    const heightDiff = Math.max(0, baseHeight - height);
    const wasPhysicalKeyboardOpen = this.lastKeyboardHeightDiff > 120;
    const isPhysicalKeyboardOpen = heightDiff > 120;
    this.lastKeyboardHeightDiff = heightDiff;

    if (isPhysicalKeyboardOpen && this.keyboardBlurTimer) {
      clearTimeout(this.keyboardBlurTimer);
      this.keyboardBlurTimer = undefined;
    }

    // Keyboard may have closed by system Back/hide button, OR is transiently resizing
    // (e.g. switching to Android emoji panel). Debounce before blurring so emoji mode never closes.
    if (wasPhysicalKeyboardOpen && !isPhysicalKeyboardOpen) {
      document.documentElement.style.setProperty("--visual-viewport-height", `${height}px`);
      document.documentElement.style.setProperty("--keyboard-height", "0px");
      if (window.scrollY !== 0) window.scrollTo(0, 0);
      if (this.keyboardBlurTimer) {
        clearTimeout(this.keyboardBlurTimer);
      }
      const blurredTarget = document.activeElement;
      this.keyboardBlurTimer = setTimeout(() => {
        this.keyboardBlurTimer = undefined;
        if (this.lastKeyboardHeightDiff <= 120) {
          const curTag = document.activeElement?.tagName;
          if (
            (curTag === "INPUT" || curTag === "TEXTAREA") &&
            document.activeElement === blurredTarget
          ) {
            try {
              (document.activeElement as HTMLElement)?.blur?.();
            } catch { }
          }
          if (this.state.isTyping || this.state.isKeyboardOpen) {
            this.setState({ isTyping: false, isKeyboardOpen: false });
          }
        }
      }, 250);
      if (this.state.isLandscape !== isLandscape) {
        this.setState({ isLandscape });
      }
      return;
    }

    // If neither physical keyboard nor an input focus exists, ensure typing flag clears
    const effectiveTyping = this.state.isTyping && hasInputFocus;
    const isKeyboardOpen = isPhysicalKeyboardOpen || effectiveTyping;
    const keyboardHeight = Math.max(0, heightDiff);

    document.documentElement.style.setProperty(
      "--visual-viewport-height",
      `${height}px`,
    );
    document.documentElement.style.setProperty(
      "--keyboard-height",
      `${keyboardHeight}px`,
    );

    // Force scroll position to 0 on mobile to guarantee video never leaves frame
    if (window.scrollY !== 0) {
      window.scrollTo(0, 0);
    }

    const rotatedBackToPortraitChat =
      this.state.isLandscape &&
      !isLandscape &&
      !this.state.fullScreen &&
      this.state.isMobileView &&
      this.state.currentTab === "chat" &&
      this.state.unreadCount > 0;

    if (
      this.state.isKeyboardOpen !== isKeyboardOpen ||
      this.state.isTyping !== effectiveTyping ||
      this.state.isLandscape !== isLandscape ||
      rotatedBackToPortraitChat
    ) {
      this.setState({
        isKeyboardOpen,
        isTyping: effectiveTyping,
        isLandscape,
        unreadCount: rotatedBackToPortraitChat ? 0 : this.state.unreadCount,
      });
      if (rotatedBackToPortraitChat) {
        this.socket?.emit("CMD:chatSeen");
        setTimeout(() => this.chatRef.current?.scrollToBottom(), 80);
      }
    }
  };

  onWindowScroll = () => {
    if (this.state.isMobileView && window.scrollY !== 0) {
      window.scrollTo(0, 0);
    }
  };

  async componentDidMount() {
    (window as any).__dipkriLeavingRoom = false;
    // Load STUN/TURN config before VideoChat creates any PeerConnection.
    void fetchIceServers();
    (window as any).__dipkriHandleBack = () => this.handleRoomBackPress();
    document.onfullscreenchange = this.onFullScreenChange;
    // Android Chrome / WebView uses webkit-prefixed fullscreen events
    (document as any).onwebkitfullscreenchange = this.onFullScreenChange;
    document.onkeydown = this.onKeydown;
    window.addEventListener("resize", this.handleResize);
    window.addEventListener("orientationchange", this.handleResize);
    window.addEventListener("popstate", this.handlePopState);
    window.addEventListener("dipkri-exit-fullscreen", this.handleNativeBackExitFullscreen);
    window.addEventListener("dipkri-switch-stream-audio", this.handleSwitchStreamAudio);
    if (
      typeof window !== "undefined" &&
      !window.history.state?.wp_room_guard &&
      !window.history.state?.wp_fullscreen
    ) {
      try {
        window.history.pushState({ wp_room_guard: true }, "");
      } catch (_) { }
    }

    this.updateViewportMetrics();
    if (typeof window !== "undefined") {
      if (window.visualViewport) {
        window.visualViewport.addEventListener("resize", this.updateViewportMetrics);
        window.visualViewport.addEventListener("scroll", this.updateViewportMetrics);
      }
      window.addEventListener("scroll", this.onWindowScroll);
    }

    // Send heartbeat to the server
    this.heartbeat = window.setInterval(
      () => {
        fetch(serverPath + "/ping");
      },
      10 * 60 * 1000,
    );

    window.addEventListener("beforeunload", this.handleBeforeUnload);
    window.addEventListener("pagehide", this.handleBeforeUnload);
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
    // Browsers block audio until a user gesture. Instead of a blocking overlay,
    // unmute once on the first interaction anywhere on the page.
    document.addEventListener("pointerdown", this.handleFirstInteraction, {
      capture: true,
    });
    document.addEventListener("pointerdown", this.ensureRoomHistoryGuard, {
      capture: true,
      passive: true,
    });
    window.addEventListener("message", this.handleMovieMessage);
    if (typeof window !== "undefined") {
      (window as any).onNativePipChanged = this.handleNativePipChanged;
    }

    const canAutoplay = await testAutoplay();
    this.setState({ isAutoPlayable: canAutoplay });
    this.loadSettings();
    this.loadYouTube();
    this.init();
    if (config.VITE_FIREBASE_CONFIG) {
      this.authUnsubscribe = firebase.auth().onAuthStateChanged(async (user: firebase.User | null) => {
        if (user) {
          this.loadSignInData(user);
        }
      });
    }
  }

  componentWillUnmount() {
    (window as any).__dipkriLeavingRoom = true;
    delete (window as any).__dipkriHandleBack;
    if (this.intermissionCountdownTimer) {
      clearInterval(this.intermissionCountdownTimer);
      this.intermissionCountdownTimer = null;
    }
    if (this.rouletteAnimTimer) {
      clearInterval(this.rouletteAnimTimer);
      this.rouletteAnimTimer = null;
    }
    // Leaving the room must not leave gigabytes of torrent chunks behind, and the
    // phone must fall back to portrait like any other app screen.
    this.getActiveVideoChat()?.stopWebRTC();
    this.nativeResetCache();
    this.nativeFullscreenOrientation(false);
    // Never leave the Android wake lock held after the room screen is gone.
    try {
      postAndroidBridgeMessage("setVideoPlaying", { playing: false });
    } catch { }
    try {
      this.authUnsubscribe?.();
    } catch (e) {
      console.warn("[App] Auth unsubscribe warning:", e);
    }
    this.authUnsubscribe = undefined;
    document.removeEventListener("pointerdown", this.handleFirstInteraction, {
      capture: true,
    });
    window.removeEventListener("beforeunload", this.handleBeforeUnload);
    window.removeEventListener("pagehide", this.handleBeforeUnload);
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    window.removeEventListener("message", this.handleMovieMessage);
    // Assigned as document properties in componentDidMount, so
    // removeEventListener() never removed them (they kept firing after unmount).
    document.onfullscreenchange = null;
    (document as any).onwebkitfullscreenchange = null;
    document.onkeydown = null;
    window.removeEventListener("resize", this.handleResize);
    window.removeEventListener("orientationchange", this.handleResize);
    window.removeEventListener("popstate", this.handlePopState);
    window.removeEventListener("dipkri-exit-fullscreen", this.handleNativeBackExitFullscreen);
    window.removeEventListener("dipkri-switch-stream-audio", this.handleSwitchStreamAudio);
    document.removeEventListener("pointerdown", this.ensureRoomHistoryGuard, {
      capture: true,
    });
    if (typeof window !== "undefined") {
      if (window.visualViewport) {
        window.visualViewport.removeEventListener("resize", this.updateViewportMetrics);
        window.visualViewport.removeEventListener("scroll", this.updateViewportMetrics);
      }
      window.removeEventListener("scroll", this.onWindowScroll);
    }
    window.clearInterval(this.heartbeat);
    window.clearInterval(this.tsInterval);
    window.clearInterval(this.progressUpdater);
    this.isUnmounted = true;
    if (this.remoteSyncTimer) {
      clearTimeout(this.remoteSyncTimer);
      this.remoteSyncTimer = undefined;
    }
    if (typeof window !== "undefined") {
      window.onYouTubeIframeAPIReady = undefined;
    }
    if (this.reconnectOverlayTimer) {
      clearTimeout(this.reconnectOverlayTimer);
      this.reconnectOverlayTimer = undefined;
    }
    this.syncNativePipAllowed(false, true);
    if (typeof window !== "undefined" && (window as any).onNativePipChanged === this.handleNativePipChanged) {
      delete (window as any).onNativePipChanged;
    }
    if (this.keyboardBlurTimer) {
      clearTimeout(this.keyboardBlurTimer);
      this.keyboardBlurTimer = undefined;
    }
    if (this.bufferingEmitTimer) {
      clearTimeout(this.bufferingEmitTimer);
      this.bufferingEmitTimer = undefined;
    }
    if (this.stallFallbackTimer) {
      clearTimeout(this.stallFallbackTimer);
      this.stallFallbackTimer = undefined;
    }
    // Clean up screen/file share WebRTC connections
    this.stopPublishingLocalStream();
    try {
      (this.socket?.io as any)?.removeAllListeners?.();
      this.socket?.removeAllListeners();
      this.socket?.disconnect();
    } catch { }
  }

  componentDidUpdate(_prevProps: AppProps, prevState: AppState) {
    if (
      prevState.roomMedia !== this.state.roomMedia ||
      prevState.roomPaused !== this.state.roomPaused
    ) {
      this.syncNativePipAllowed(Boolean(this.state.roomMedia), this.state.roomPaused);
    }
  }

  handleResize = () => {
    const isMobileView = checkIsMobileDevice();
    if (isMobileView !== this.state.isMobileView) {
      this.setState({ isMobileView });
    }
    this.updateViewportMetrics();
  };

  init = async () => {
    let roomId = "/" + this.props.urlRoomId;
    // if a vanity name, resolve the url to a room id
    if (this.props.vanity) {
      const resp = await fetch(
        serverPath + "/resolveRoom/" + this.props.vanity,
      );
      if (!resp.ok) {
        this.setState({ overlayMsg: "Couldn't load this room." });
        return;
      }
      const data = await resp.json();
      if (!data?.roomId) {
        this.setState({ overlayMsg: "Couldn't load this room." });
        return;
      }
      roomId = data.roomId;
    }
    const cleanRoomId = roomId.replace(/^\//, "");
    if (cleanRoomId) {
      try {
        localStorage.setItem("wp_last_room", cleanRoomId);
      } catch { }
    }
    this.setState({ roomId }, () => {
      this.join(roomId);
    });
  };

  join = async (roomId: string) => {
    const password = getSavedPasswords()[roomId] ?? "";
    let shard: number | string = "";
    try {
      const response = await fetch(serverPath + "/resolveShard" + roomId);
      if (!response.ok) {
        throw new Error(`Shard lookup failed (${response.status})`);
      }
      shard = Number(await response.text()) || "";
    } catch (err) {
      console.warn("[App] resolveShard failed:", err);
      this.setState({
        overlayMsg: "Couldn't reach room server. Check your connection and retry.",
      });
      return;
    }
    const socket = io(serverPath + roomId, {
      transports: ["websocket"],
      reconnectionDelay: 500,
      reconnectionDelayMax: 2500,
      query: {
        clientId,
        password,
        shard,
        roomId: roomId.slice(1),
      },
      auth: {
        sessionId: getOrCreateSessionId(),
        hostToken: (() => {
          try {
            return localStorage.getItem(`wp_host_${roomId.slice(1)}`) || "";
          } catch {
            return "";
          }
        })(),
      },
    });
    this.socket = socket;
    (window as any).dipkri = (window as any).dipkri || {};
    (window as any).dipkri.socket = socket;
    (window as any).dipkri.app = this;

    // Clear any existing intervals from previous connections
    if (this.tsInterval) window.clearInterval(this.tsInterval);
    if (this.progressUpdater) window.clearInterval(this.progressUpdater);
    if (this.reconnectOverlayTimer) {
      window.clearTimeout(this.reconnectOverlayTimer);
      this.reconnectOverlayTimer = undefined;
    }
    if (this.bufferingEmitTimer) {
      window.clearTimeout(this.bufferingEmitTimer);
      this.bufferingEmitTimer = undefined;
    }
    if (this.stallFallbackTimer) {
      window.clearTimeout(this.stallFallbackTimer);
      this.stallFallbackTimer = undefined;
    }

    socket.on("connect", async () => {
      this.clearReconnectOverlay();
      this.setState({
        state: "connected",
        overlayMsg: "",
        errorMessage: "",
        successMessage: "",
        warningMessage: "",
        // Socket.IO v4: reconnect events fire on socket.io, not socket;
        // so ensure we clear reconnect state on successful connect
        isReconnecting: false,
        reconnectReason: undefined,
      });
      // Use the Google user name, custom name, or generated name
      const googleName =
        this.context.user?.displayName ||
        this.context.user?.email?.split("@")[0];
      const customName =
        typeof window !== "undefined"
          ? window.localStorage.getItem("dipkri-custom-name")
          : null;
      const initialName =
        customName || googleName || this.state.myName || (await generateName());
      this.updateName(initialName);
      this.loadSignInData(this.context.user);
      // Re-join video chat if we were in it before the reconnection
      if (window.dipkri.ourStream) {
        socket.emit("CMD:joinVideo");
      }
      // Re-announce active local file/screen share if socket reconnected (e.g. after Android file picker)
      if (this.localStreamToPublish) {
        socket.emit("CMD:joinScreenShare", {
          file: this.isLocalStreamAFile,
          mediasoup: Boolean(this.mediasoupPubSocket),
        });
      }
    });
    socket.on("connect_error", async (err: any) => {
      console.warn("Socket connect_error (will retry):", err);
      if (err?.message === "Invalid namespace") {
        // /createRoom ignores the roomId it is given, so the old "recreate and
        // reconnect" path looped forever against a namespace that cannot come
        // back (rooms are in memory). Say so, clear auto-resume state, and stop retrying.
        try {
          localStorage.removeItem("wp_last_room");
          localStorage.removeItem("wp_active_party");
        } catch { }
        this.clearReconnectOverlay();
        (window as any).__dipkriLeavingRoom = true;
        this.setState({
          overlayMsg: "This room is no longer active. Returning home...",
        });
        this.socket?.disconnect();
        // Do not leave the user parked on a dead room URL.
        window.setTimeout(() => {
          try {
            window.location.replace("/");
          } catch { }
        }, 1200);
      } else if (err?.message === "password") {
        this.setState({ isErrorAuth: true });
      } else {
        // Use the single non-blocking Reconnecting pill instead of a duplicate yellow alert box
        this.scheduleReconnectOverlay("Connecting to server...", false);
      }
    });
    socket.on("REC:roomTerminated", (payload?: { reason?: string }) => {
      // Host pressed "End party" or server closed inactive room: drop sockets & return home.
      const hostInitiated = Boolean((window as any).__dipkriLeavingRoom);
      this.clearReconnectOverlay();
      this.setState({ overlayMsg: "", isReconnecting: false, reconnectReason: undefined });
      try {
        localStorage.removeItem("wp_last_room");
        localStorage.removeItem("wp_active_party");
      } catch { }
      try {
        this.getActiveVideoChat()?.stopWebRTC();
      } catch { }
      if (hostInitiated) return;
      (window as any).__dipkriLeavingRoom = true;
      const reasonMsg =
        typeof payload?.reason === "string" && payload.reason.trim()
          ? payload.reason.trim()
          : "The host ended this party.";
      this.setState({ warningMessage: reasonMsg });
      window.setTimeout(() => {
        try {
          this.socket?.disconnect();
        } catch { }
        window.location.replace("/");
      }, 1200);
    });
    socket.on("disconnect", (reason) => {
      // Leaving, ending the party or being kicked: never show a reconnect overlay.
      if ((window as any).__dipkriLeavingRoom) {
        this.clearReconnectOverlay();
        return;
      }
      if (reason === "io server disconnect") {
        // Socket.IO does not auto-reconnect after a server-side disconnect, so a
        // stuck "Disconnected" modal is what used to strand users in a dead room.
        // Reconnect once; if the room is really gone, connect_error handles it.
        this.clearReconnectOverlay();
        this.scheduleReconnectOverlay("Reconnecting to room...", false);
        window.setTimeout(() => {
          try {
            this.socket?.connect();
          } catch { }
        }, 700);
        return;
      }
      // Brief backgrounding/app-switch reconnects silently within 2.5s before showing the overlay
      this.scheduleReconnectOverlay("Connection lost, attempting to reconnect...", false);
    });
    // Socket.IO v4: reconnect events fire on the Manager (socket.io), not the socket
    socket.io.on("reconnect", () => {
      const wasOverlayShown = this.state.isReconnecting;
      this.clearReconnectOverlay();
      if (wasOverlayShown) {
        this.setState({ warningMessage: "Reconnected!" });
        setTimeout(() => this.setState({ warningMessage: "" }), 2000);
      } else {
        this.setState({ warningMessage: "" });
      }
    });
    socket.io.on("reconnect_attempt", (attemptNumber) => {
      this.scheduleReconnectOverlay(`Reconnecting... (attempt ${attemptNumber})`, false);
    });
    socket.io.on("reconnect_failed", () => {
      this.scheduleReconnectOverlay("Reconnection failed. Please refresh the page.", true);
    });
    socket.on("errorMessage", (err: string) => {
      if (this.errorMsgTimer) clearTimeout(this.errorMsgTimer);
      this.setState({ errorMessage: err });
      this.errorMsgTimer = window.setTimeout(() => {
        this.errorMsgTimer = undefined;
        this.setState({ errorMessage: "" });
      }, 3000);
    });
    socket.on("successMessage", (success: string) => {
      if (this.successMsgTimer) clearTimeout(this.successMsgTimer);
      this.setState({ successMessage: success });
      this.successMsgTimer = window.setTimeout(() => {
        this.successMsgTimer = undefined;
        this.setState({ successMessage: "" });
      }, 3000);
    });
    socket.on("kicked", (reason?: string) => {
      (window as any).__dipkriLeavingRoom = true;
      this.showError(reason || "You were kicked from the room by the host.");
      setTimeout(() => {
        window.location.assign("/");
      }, 900);
    });
    socket.on("REC:play", (data?: { video?: string; time?: number } | string) => {
      const time =
        data && typeof data === "object" && typeof data.time === "number" && Number.isFinite(data.time)
          ? data.time
          : undefined;
      if (time !== undefined && Math.abs(this.Player().getCurrentTime() - time) > 0.15) {
        this.setRemoteSyncing(500);
        this.localSeek(time);
      }
      this.localPlay();
    });
    socket.on("REC:pause", (data?: { time?: number }) => {
      this.localPause();
      const time =
        data && typeof data === "object" && typeof data.time === "number" && Number.isFinite(data.time)
          ? data.time
          : undefined;
      if (time !== undefined && Math.abs(this.Player().getCurrentTime() - time) > 0.15) {
        this.setRemoteSyncing(500);
        this.localSeek(time);
      }
    });
    socket.on("REC:seek", (data: { time: number; seekId?: string } | number) => {
      const time = typeof data === "number" ? data : data.time;
      const seekId = typeof data === "object" ? data.seekId : undefined;
      // Ignore the echo of our own seek
      if (seekId && seekId === this.lastSentSeekId) {
        this.lastSentSeekId = null;
        return;
      }
      this.setRemoteSyncing(600);
      this.localSeek(time);
    });
    socket.on("REC:playbackRate", (data: number) => {
      this.setState({ roomPlaybackRate: data, basePlaybackRate: data });
      if (data > 0) {
        this.Player().setPlaybackRate(data);
      }
    });
    socket.on("REC:subtitle", (data: string) => {
      this.setState({ roomSubtitle: data }, () => {
        this.Player().loadSubtitles(data);
      });
    });
    socket.on("REC:loop", (data: boolean) => {
      this.setState({ roomLoop: data });
    });
    socket.on("REC:changeController", (data: string) => {
      this.setState({ controller: data });
    });
    socket.on("REC:host", async (data: HostState) => {
      let currentMedia = resolveMediaUrl(data.video || "");
      const incomingVersion = typeof data.mediaVersion === "number" ? data.mediaVersion : -1;
      const mediaVersionChanged =
        incomingVersion !== -1 && incomingVersion !== this.lastMediaVersion;
      if (incomingVersion !== -1) {
        this.lastMediaVersion = incomingVersion;
      }
      if (this.playingScreenShare() && !isScreenShare(currentMedia)) {
        this.stopPublishingLocalStream();
      }
      if (this.playingFileShare() && !isFileShare(currentMedia)) {
        this.stopPublishingLocalStream();
      }
      if (this.playingVBrowser() && !isVBrowser(currentMedia)) {
        this.stopVBrowser();
      }
      if (this.playingScreenShare() && isScreenShare(currentMedia) && !mediaVersionChanged) {
        // Ignore, it's probably a reconnection
        return;
      }
      if (this.playingFileShare() && isFileShare(currentMedia) && !mediaVersionChanged) {
        // Ignore, it's probably a reconnection
        return;
      }
      if (
        this.playingVBrowser() &&
        this.getVBrowserHost() &&
        isVBrowser(currentMedia)
      ) {
        // Ignore, it's probably a reconnection
        return;
      }
      const prevRoomMedia = this.state.roomMedia;
      const mediaChanged = prevRoomMedia !== currentMedia || mediaVersionChanged;
      let nextViewMode = this.state.viewMode;
      if (!this.hasInitializedViewMode) {
        this.hasInitializedViewMode = true;
        const cleanRoom = (this.state.roomId || "").replace(/^\//, "");
        let savedMode: string | null = null;
        try {
          if (cleanRoom) {
            savedMode = window.sessionStorage.getItem(`wp_view_mode_${cleanRoom}`);
          }
        } catch { }
        if (savedMode === "chat" || savedMode === "movie") {
          nextViewMode = savedMode;
        } else {
          nextViewMode = currentMedia ? "movie" : "chat";
        }
      }
      const startedFromEmpty =
        this.hasInitializedViewMode &&
        !prevRoomMedia &&
        Boolean(currentMedia) &&
        nextViewMode === "chat";
      const nextShowMovieStartedPill = !currentMedia
        ? false
        : startedFromEmpty
          ? true
          : this.state.showMovieStartedPill;
      const mediaGen = ++this.mediaLoadGen;
      if (mediaChanged) {
        this.movieStartAt = 0;
        this.movieCurrentTime = 0;
        const stripSs = (u: string) =>
          u
            .replace(/([?&])ss=[\d.]+&?/g, "$1")
            .replace(/[?&]$/, "");
        if (stripSs(this.state.roomMedia || "") !== stripSs(currentMedia || "")) {
          this.streamIsRemuxed = false;
        }
        // Host switched source: free the old torrent payload on every device.
        this.nativeResetCache();
      }
      this.isLocalBuffering = false;
      if (this.bufferingEmitTimer) {
        clearTimeout(this.bufferingEmitTimer);
        this.bufferingEmitTimer = undefined;
      }
      if (this.stallFallbackTimer) {
        clearTimeout(this.stallFallbackTimer);
        this.stallFallbackTimer = undefined;
      }
      this.setState(
        {
          roomMedia: currentMedia,
          detectedMediaName: mediaChanged ? "" : this.state.detectedMediaName,
          roomVideoTS: data.videoTS ?? 0,
          roomPaused: data.paused,
          roomSubtitle: data.subtitle || "",
          roomLoop: data.loop,
          roomPlaybackRate: data.playbackRate,
          basePlaybackRate: data.playbackRate,
          loading: mediaChanged ? Boolean(data.video) : false,
          nonPlayableMedia: false,
          autoplayBlocked: false,
          resumePrompt: mediaChanged ? null : this.state.resumePrompt,
          codecIssueBanner: null,
          videoDecodeIssue: false,
          startupStage: mediaChanged && data.video ? "Resolving source..." : null,
          isVBrowserLarge: data.isVBrowserLarge,
          vBrowserResolution: "1280x720@30",
          vBrowserQuality: "1",
          controller: data.controller,
          hostClientId: data.hostClientId || this.state.hostClientId,
          isLiveStream: false,
          viewMode: nextViewMode,
          showMovieStartedPill: nextShowMovieStartedPill,
        },
        async () => {
          if (mediaGen !== this.mediaLoadGen) return;
          if (currentMedia && (currentMedia.includes("youtube.com") || currentMedia.includes("youtu.be"))) {
            fetch(`https://noembed.com/embed?url=${encodeURIComponent(currentMedia)}`)
              .then((r) => r.json())
              .then((d) => {
                if (d?.title && this.state.roomMedia === currentMedia) {
                  this.setState({ detectedMediaName: d.title });
                }
              })
              .catch(() => { });
          }
          const displayName = this.getMediaDisplayName(currentMedia);
          audioEnhancer.setMediaName(displayName || currentMedia, currentMedia);
          const leftVideo = this.HTMLInterface.getVideoEl();

          // P1-1: On silent reconnect (!mediaChanged) when active player still has matching media loaded,
          // reconcile state without tearing down active playback.
          const alreadyLoaded =
            !mediaChanged &&
            Boolean(currentMedia) &&
            (this.usingYoutube() ||
              this.usingMovie() ||
              Boolean(leftVideo && !leftVideo.error && (leftVideo.currentSrc || leftVideo.src || leftVideo.srcObject)));
          if (alreadyLoaded) {
            if (data.subtitle) {
              this.setState({ roomSubtitle: data.subtitle });
              this.Player().loadSubtitles(data.subtitle);
            }
            if (data.playbackRate) {
              this.Player().setPlaybackRate(data.playbackRate);
            }
            if (data.paused) {
              this.localPause();
            } else if (leftVideo?.paused) {
              this.localPlay();
            }
            this.setLoadingFalse();
            return;
          }

          // Stop all players
          // Unless the user is sharing a file, or we already mounted an incoming WebRTC stream via signalSS
          const hasActiveWebRTCStream =
            (isScreenShare(currentMedia) ||
              isFileShare(currentMedia) ||
              isVBrowser(currentMedia)) &&
            Boolean(leftVideo?.srcObject);
          if (!this.isLocalStreamAFile && !hasActiveWebRTCStream) {
            this.stopConvert();
            this.HTMLInterface.pauseVideo();
          }
          this.YouTubeInterface.stopVideo();

          if (!this.isLocalStreamAFile && !hasActiveWebRTCStream) {
            const prevDuration = !mediaChanged || !this.streamIsRemuxed
              ? 0
              : this.HTMLInterface.getKnownDuration();
            this.Player().clearState();
            this.HTMLInterface.clearState();
            if (prevDuration > 0 && this.streamIsRemuxed) {
              this.HTMLInterface.setKnownDuration(prevDuration);
            }
          }
          if (!currentMedia) {
            // Room media cleared: drop the wake lock, there is nothing playing.
            try {
              postAndroidBridgeMessage("setVideoPlaying", { playing: false });
            } catch { }
            this.setLoadingFalse();
            this.setState({ startupStage: null });
            return;
          }
          if (data.subtitle) {
            this.setState({ roomSubtitle: data.subtitle });
            this.Player().loadSubtitles(data.subtitle);
            if (this.Player() !== this.HTMLInterface) {
              this.HTMLInterface.loadSubtitles(data.subtitle);
            }
          } else {
            this.setState({ roomSubtitle: "" });
            this.HTMLInterface.loadSubtitles("");
          }

          if (
            currentMedia &&
            !data.subtitle &&
            (currentMedia.includes("/stream?torrent=") || currentMedia.startsWith("magnet:"))
          ) {
            // Auto-detect and attach subtitle files / OpenSubtitles for torrent streams
            const detectTorrentSubtitles = async () => {
              if (this.state.roomSubtitle || this.state.roomMedia !== currentMedia) return;
              const dataUrl = currentMedia.includes("/stream?")
                ? await withStreamKey(currentMedia.replace("/stream?", "/data?"))
                : await withStreamKey(`${serverPath}/data?torrent=${encodeURIComponent(currentMedia)}`);

              let cleanTorrent = currentMedia;
              let fileIndexParam = "";
              let seasonEpParam = "";
              if (currentMedia.includes("/stream?")) {
                try {
                  const parsedUrl = new URL(currentMedia, window.location.origin);
                  cleanTorrent = parsedUrl.searchParams.get("torrent") || currentMedia;
                  const fIdx = parsedUrl.searchParams.get("fileIndex");
                  if (fIdx !== null && fIdx !== "") {
                    fileIndexParam = `&fileIndex=${encodeURIComponent(fIdx)}`;
                  }
                  const sParam = parsedUrl.searchParams.get("season");
                  const eParam = parsedUrl.searchParams.get("episode");
                  if (sParam !== null && eParam !== null && sParam !== "" && eParam !== "") {
                    seasonEpParam = `&season=${encodeURIComponent(sParam)}&episode=${encodeURIComponent(eParam)}`;
                  }
                } catch { }
              }

              const attachSubtitle = (url: string) => {
                if (this.state.roomSubtitle || this.state.roomMedia !== currentMedia) return false;
                this.setState({ roomSubtitle: url });
                this.Player().loadSubtitles(url);
                return true;
              };

              const tryEmbeddedSubtitle = async (): Promise<boolean> => {
                try {
                  const infoUrl = await withStreamKey(
                    `${serverPath}/streamInfo?torrent=${encodeURIComponent(cleanTorrent)}${fileIndexParam}${seasonEpParam}`
                  );
                  const infoRes = await fetch(infoUrl);
                  if (this.state.roomMedia !== currentMedia || !infoRes.ok) return false;
                  const infoData = await infoRes.json();
                  if (this.state.roomMedia !== currentMedia) return false;
                  const tracks = Array.isArray(infoData?.subtitleTracks) ? infoData.subtitleTracks : [];
                  // Skip bitmap subtitle codecs (PGS/DVD/VobSub) that cannot convert to WebVTT text
                  const textTracks = tracks.filter(
                    (t: any) => !/(pgs|dvd|dvb|vobsub|xsub)/i.test(t.codec || "")
                  );
                  if (textTracks.length > 0) {
                    const chosenSub =
                      textTracks.find((t: any) => /english|eng|\ben\b/i.test(t.label || t.language || "")) ||
                      textTracks[0];
                    if (chosenSub) {
                      const subUrl = await withStreamKey(
                        `${serverPath}/streamSubtitle?torrent=${encodeURIComponent(cleanTorrent)}&streamIndex=${chosenSub.streamIndex}${fileIndexParam}${seasonEpParam}`
                      );
                      return attachSubtitle(subUrl);
                    }
                  }
                } catch (subErr) {
                  console.warn("[Embedded Subtitle notice]:", subErr);
                }
                return false;
              };

              const tryOpenSubtitles = async (metaName?: string): Promise<boolean> => {
                try {
                  const rawTitle = metaName || this.getMediaDisplayName(currentMedia);
                  const parsed = parseMediaQuery(rawTitle);
                  const searchQuery = (parsed.title || cleanMediaTitle(rawTitle) || "").trim();
                  // eslint-disable-next-line security/detect-unsafe-regex -- safe: anchored, no nested quantifiers
                  if (!searchQuery || /^torrent(\s+stream)?$/i.test(searchQuery)) return false;

                  const searchParams = new URLSearchParams({ query: searchQuery, lang: "en" });
                  if (parsed.season > 0 && parsed.episode > 0) {
                    searchParams.set("season", String(parsed.season));
                    searchParams.set("episode", String(parsed.episode));
                  }
                  const osRes = await fetch(`${serverPath}/searchSubtitles?${searchParams.toString()}`);
                  if (this.state.roomMedia !== currentMedia || !osRes.ok) return false;
                  const osList = await osRes.json();
                  if (this.state.roomMedia !== currentMedia) return false;
                  if (Array.isArray(osList) && osList.length > 0) {
                    const firstSub = osList[0];
                    const fileId = firstSub.attributes?.files?.[0]?.file_id;
                    const downloadUrl = firstSub.attributes?.downloadUrl || "";
                    if (fileId || downloadUrl) {
                      const dlParams = new URLSearchParams();
                      if (downloadUrl) dlParams.set("downloadUrl", downloadUrl);
                      if (fileId) dlParams.set("file_id", fileId);
                      const dlResp = await fetch(`${serverPath}/downloadSubtitles?${dlParams.toString()}`);
                      if (this.state.roomMedia !== currentMedia || !dlResp.ok) return false;
                      const dlData = await dlResp.json();
                      if (this.state.roomMedia !== currentMedia) return false;
                      if (dlData?.link) {
                        return attachSubtitle(serverPath + dlData.link);
                      }
                    }
                  }
                } catch (osErr) {
                  console.warn("[OpenSubtitles Automation notice]:", osErr);
                }
                return false;
              };

              let triedOpenSub = false;
              for (let attempt = 0; attempt < 5; attempt++) {
                if (this.state.roomSubtitle || this.state.roomMedia !== currentMedia) return;
                try {
                  const resp = await fetch(dataUrl);
                  if (this.state.roomMedia !== currentMedia) return;
                  if (resp.ok) {
                    const meta = await resp.json();
                    if (this.state.roomMedia !== currentMedia) return;
                    if (meta?.name) {
                      this.setState({ detectedMediaName: meta.name });
                      audioEnhancer.setMediaName(meta.name, currentMedia);
                    }
                    // 1. Instant external .srt/.vtt file inside torrent
                    if (meta?.files && Array.isArray(meta.files)) {
                      const subFile = meta.files.find((f: any) =>
                        f.name?.toLowerCase().endsWith(".srt") || f.name?.toLowerCase().endsWith(".vtt")
                      );
                      if (subFile) {
                        let subUrl = currentMedia;
                        if (currentMedia.includes("/stream?")) {
                          try {
                            const u = new URL(currentMedia, window.location.origin);
                            u.searchParams.set("fileIndex", String(subFile.index));
                            subUrl = u.pathname + u.search;
                          } catch {
                            subUrl = `${currentMedia.split("&fileIndex=")[0]}&fileIndex=${subFile.index}`;
                          }
                        } else {
                          subUrl = `${serverPath}/stream?torrent=${encodeURIComponent(cleanTorrent)}&fileIndex=${subFile.index}`;
                        }
                        if (attachSubtitle(await withStreamKey(subUrl))) return;
                      }
                    }

                    // 2. While streaming, prefer OpenSubtitles first (<1s) so we don't scan gigabytes over HTTP.
                    // Once downloaded (>=98%), local embedded MKV subtitle extraction is fast.
                    const isTorrentDownloaded = Number(meta?.fileProgress ?? meta?.progress ?? 0) >= 0.98;
                    if (isTorrentDownloaded) {
                      if (await tryEmbeddedSubtitle()) return;
                      if (!triedOpenSub && meta?.name) {
                        triedOpenSub = true;
                        if (await tryOpenSubtitles(meta.name)) return;
                      }
                    } else if (!triedOpenSub && (meta?.name || this.getMediaDisplayName(currentMedia))) {
                      triedOpenSub = true;
                      if (await tryOpenSubtitles(meta?.name)) return;
                    }

                    if (meta?.name) break;
                  }
                } catch { }
                await new Promise((r) => setTimeout(r, 1200));
              }
            };
            detectTorrentSubtitles();
          }
          if (data.playbackRate) {
            this.Player().setPlaybackRate(data.playbackRate);
          }

          if (this.usingMovie()) {
            window.clearInterval(this.progressUpdater);
            this.MovieInterface.isPaused = Boolean(data.paused);
            this.setLoadingFalse();
            this.setState({ nonPlayableMedia: false, startupStage: null });
            return;
          }

          if (
            this.playingScreenShare() ||
            this.playingFileShare() ||
            this.playingVBrowser()
          ) {
            if (!(this.playingVBrowser() && !this.getVBrowserHost())) {
              // Remove the loader unless we're waiting for a vbrowser
              this.setLoadingFalse();
            }
            if (this.playingScreenShare() || this.playingFileShare()) {
              this.setupRTCConnections();
            }
            return;
          }
          if (
            !this.playingScreenShare() &&
            !this.playingFileShare() &&
            this.consumerConn
          ) {
            try {
              this.consumerConn.close();
            } catch { }
            this.consumerConn = undefined;
            const leftVideo = this.HTMLInterface.getVideoEl();
            if (leftVideo && leftVideo.srcObject) {
              leftVideo.srcObject = null;
            }
          }
          if (this.usingYoutube() && !this.YouTubeInterface.isReady()) {
            return;
          }
          const src = resolveMediaUrl(data.video);
          let time = data.videoTS ?? 0;
          if (time <= 0 && src && this.amIHost() && this.state.participants.length <= 1) {
            const savedTime = this.getSavedPlaybackTime(this.state.roomId, src);
            if (savedTime > 0) {
              time = savedTime;
              try {
                this.socket.emit("CMD:seek", this.getRoomTSToSet(savedTime));
              } catch { }
            }
          }

          // Clean up any lingering Hls/Dash instances from previous stream
          if (window.dipkri?.hls) {
            try {
              window.dipkri.hls.destroy();
            } catch { }
            window.dipkri.hls = undefined;
          }
          if (window.dipkri?.dash) {
            try {
              window.dipkri.dash.destroy();
            } catch { }
            window.dipkri.dash = undefined;
          }

          if (isMagnet(src) || src.includes("/stream?torrent=")) {
            const bridge = getDesktopBridge();
            const isApp = Boolean(bridge?.getSidecar);
            const isAllowed = isApp || this.canStreamTorrent();

            if (!isAllowed) {
              // Non-admin visitor on web browser: suppress server torrent requests to maintain 0% server video load.
              this.setLoadingFalse();
              this.setState({
                nonPlayableTorrentWeb: true,
                isAppDownloadModalOpen: true,
              });
              return;
            }
            this.setState({ nonPlayableTorrentWeb: false });

            // Direct streaming via server endpoint (supports public BitTorrent swarms, UDP trackers, and DHT)
            const activeAudioTrack = audioEnhancer.getCurrentTrackIndex();
            const ssMatch = String(src).match(/[?&]ss=([\d.]+)/);
            const parsedSs = ssMatch ? parseFloat(ssMatch[1]) : undefined;
            let streamUrl = this.buildTorrentStreamUrl(src, {
              ss: parsedSs,
              audioTrack: activeAudioTrack > 0 ? activeAudioTrack : undefined,
              forceMp4: activeAudioTrack > 0,
            });
            if (streamUrl.startsWith("/")) {
              streamUrl = `${serverPath}${streamUrl}`;
            }
            this.setState({ startupStage: "Starting stream..." });
            try {
              streamUrl = await withStreamKey(streamUrl);
            } catch { }
            if (mediaGen !== this.mediaLoadGen) return;

            // Desktop app: the torrent runs on this machine, so the bytes come
            // from 127.0.0.1 and the server only keeps the room in sync.
            if (bridge?.getSidecar) {
              try {
                const sidecar = await waitForDesktopSidecar(bridge);
                if (mediaGen !== this.mediaLoadGen) return;
                if (sidecar?.ready) {
                  const local = buildLocalStreamUrl(src, sidecar);
                  if (local) streamUrl = local;
                }
              } catch { }
            }
            const leftVideo = this.HTMLInterface.getVideoEl();
            const isLocalSidecar =
              streamUrl.startsWith("http://127.0.0.1") ||
              streamUrl.startsWith("http://localhost");
            const isKnownMkv =
              src.toLowerCase().includes(".mkv") ||
              streamUrl.toLowerCase().includes(".mkv") ||
              this.state.convertEnabled;
            // Only use client-side WebCodecs transcoder proactively for local desktop sidecar
            // or explicit Convert toggle; server /stream already remuxes MKV -> H.264/AAC MP4!
            const shouldTryTranscode =
              isClientTranscodeSupported() &&
              ((isLocalSidecar && isKnownMkv) || this.state.convertEnabled) &&
              !this.streamIsRemuxed;

            // Always probe server streamInfo for total duration & remux status (independent of subtitles)
            if (!isLocalSidecar) {
              const myGen = this.mediaLoadGen;
              const probeDurationAndRemux = async (attempt = 1) => {
                if (this.state.roomMedia !== currentMedia) return;
                if (myGen !== this.mediaLoadGen) return;
                try {
                  let fileIndexParam = "";
                  const fIdxMatch = currentMedia.match(/[?&]fileIndex=(\d+)/i) || currentMedia.match(/%26fileIndex%3D(\d+)/i);
                  if (fIdxMatch) fileIndexParam = `&fileIndex=${fIdxMatch[1]}`;
                  let cleanTorrent = currentMedia.replace(/^.*\/stream\?torrent=/, "");
                  cleanTorrent = cleanTorrent
                    .replace(/[&?](?:fileIndex=\d+|ss=[\d.]+|format=[a-z0-9]+|audioTrack=\d+|raw=1)/gi, "")
                    .replace(/%26(?:fileIndex%3D\d+|ss%3D[\d.]+|format%3D[a-z0-9]+|audioTrack%3D\d+|raw%3D1)/gi, "");
                  try { cleanTorrent = decodeURIComponent(cleanTorrent); } catch { }
                  const infoUrl = await withStreamKey(
                    `${serverPath}/streamInfo?torrent=${encodeURIComponent(cleanTorrent)}${fileIndexParam}`,
                  );
                  const infoRes = await fetch(infoUrl);
                  if (!infoRes.ok || this.state.roomMedia !== currentMedia) return;
                  const infoData = await infoRes.json();
                  if (this.state.roomMedia !== currentMedia) return;
                  if (typeof infoData?.isRemuxed === "boolean") {
                    this.streamIsRemuxed = infoData.isRemuxed;
                  }
                  if (typeof infoData?.duration === "number" && Number.isFinite(infoData.duration) && infoData.duration > 0) {
                    this.HTMLInterface.setKnownDuration(infoData.duration);
                    this.setState({ controlsTimestamp: Date.now() });
                  } else if (attempt < 3) {
                    setTimeout(() => { void probeDurationAndRemux(attempt + 1); }, 2500);
                  }
                } catch {
                  if (attempt < 3) {
                    setTimeout(() => { void probeDurationAndRemux(attempt + 1); }, 2500);
                  }
                }
              };
              void probeDurationAndRemux(1);
            }

            if (shouldTryTranscode) {
              const rawConvertUrl = !isLocalSidecar
                ? `${streamUrl}${streamUrl.includes("?") ? "&" : "?"}raw=1`
                : streamUrl;
              await this.convertAndPlay(rawConvertUrl, time);
            } else {
              if (leftVideo) {
                const onStreamError = () => {
                  if (this.state.convertEnabled && isClientTranscodeSupported()) {
                    const rawFallbackUrl = !isLocalSidecar
                      ? `${streamUrl}${streamUrl.includes("?") ? "&" : "?"}raw=1`
                      : streamUrl;
                    void this.convertAndPlay(rawFallbackUrl, time);
                  } else {
                    void this.explainStreamFailure(streamUrl);
                  }
                };
                leftVideo.addEventListener("error", onStreamError, { once: true });
              }
              await this.Player().setSrcAndTime(streamUrl, time, mediaChanged);
              if (mediaGen !== this.mediaLoadGen) return;
              this.setState({ startupStage: "Buffering..." });
              if (leftVideo && leftVideo.error && this.state.convertEnabled && isClientTranscodeSupported()) {
                const rawFallbackUrl = !isLocalSidecar
                  ? `${streamUrl}${streamUrl.includes("?") ? "&" : "?"}raw=1`
                  : streamUrl;
                void this.convertAndPlay(rawFallbackUrl, time);
              }
            }
          } else if (isDash(src)) {
            const Dash = await import("dashjs");
            if (mediaGen !== this.mediaLoadGen) return;
            window.dipkri.dash = Dash.MediaPlayer().create();
            window.dipkri.dash.on("streamInitialized", (_e: any) => {
              const isLiveStream = this.Player().getDuration() >= Infinity;
              this.setState({
                isLiveStream,
              });
            });
            window.dipkri.dash.initialize(leftVideo, src);
          } else if (isHls(src) && window.MediaSource) {
            // Prefer using hls.js if MediaSource Extensions are supported
            const Hls = (await import("hls.js")).default;
            if (mediaGen !== this.mediaLoadGen) return;
            if (Hls.isSupported()) {
              if (leftVideo) {
                leftVideo.removeAttribute("src");
                leftVideo.src = "";
                leftVideo.load();
              }
              const hls = new Hls({
                enableWorker: true,
                lowLatencyMode: true,
              });
              window.dipkri.hls = hls;

              hls.on(Hls.Events.ERROR, (_e: any, hlsData: any) => {
                if (hlsData.fatal) {
                  switch (hlsData.type) {
                    case Hls.ErrorTypes.NETWORK_ERROR:
                      console.warn("[HLS] Network error, recovering...", hlsData);
                      hls.startLoad();
                      break;
                    case Hls.ErrorTypes.MEDIA_ERROR:
                      console.warn("[HLS] Media error, recovering...", hlsData);
                      hls.recoverMediaError();
                      break;
                    default:
                      console.warn("[HLS] Fatal error, destroying instance:", hlsData);
                      hls.destroy();
                      window.dipkri.hls = undefined;
                      if (leftVideo && leftVideo.canPlayType("application/vnd.apple.mpegurl")) {
                        leftVideo.src = src;
                      } else {
                        if (leftVideo) {
                          leftVideo.src = src;
                        }
                        this.setLoadingFalse();
                      }
                      break;
                  }
                }
              });

              hls.on(Hls.Events.MANIFEST_PARSED, () => {
                // MANIFEST_PARSED fires once per manifest; live status can be determined from the manifest
                // but HLS.js doesn't expose lvlData here. We'll set isLiveStream on first LEVEL_LOADED instead.
                this.setLoadingFalse();
                this.setState({ nonPlayableMedia: false });
                if (time > 0 && leftVideo) {
                  try {
                    leftVideo.currentTime = time;
                  } catch { }
                }
                if (!data.paused) {
                  this.localPlay();
                }
              });

              hls.on(Hls.Events.LEVEL_LOADED, (_, lvlData: any) => {
                if (lvlData?.details?.live === true && !this.state.isLiveStream) {
                  this.setState({ isLiveStream: true });
                }
              });

              hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
                window.dispatchEvent(new CustomEvent("dipkri-audio-tracks-updated"));
              });

              hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_: any, data: any) => {
                if (typeof data?.id === "number") {
                  setPlayerSettings({ audioTrack: data.id });
                }
              });

              hls.loadSource(src);
              hls.attachMedia(leftVideo);
            } else if (leftVideo && leftVideo.canPlayType("application/vnd.apple.mpegurl")) {
              await this.Player().setSrcAndTime(src, time);
            }
          } else if (
            this.state.convertEnabled &&
            isClientTranscodeSupported() &&
            isDirectVideoUrl(src)
          ) {
            await this.convertAndPlay(src, time);
          } else {
            this.setState({ startupStage: "Buffering..." });
            await this.Player().setSrcAndTime(src, time, mediaChanged);
          }

          // Listen for canplay or loadeddata to safely finalize time and playback state once
          let finalized = false;
          const finalizePlayback = () => {
            if (finalized || mediaGen !== this.mediaLoadGen) return;
            finalized = true;
            leftVideo?.removeEventListener("canplay", finalizePlayback);
            leftVideo?.removeEventListener("loadeddata", finalizePlayback);
            this.setLoadingFalse();
            this.setState({ nonPlayableMedia: false, startupStage: null });

            // Restore playback position on refresh or load
            let ts = typeof time === "number" && time > 0 ? time : undefined;
            if (ts === undefined) {
              const savedTime = this.getSavedPlaybackTime(this.state.roomId, src);
              if (savedTime > 0) {
                ts = savedTime;
              }
            }
            const leader = this.getLeaderTime();
            if (leader > 0) {
              ts = leader;
            }
            if (ts !== undefined && ts > 0) {
              this.localSeek(ts);
            }
            if (data.playbackRate) {
              this.Player().setPlaybackRate(data.playbackRate);
            }
            if (!data.paused && leftVideo && leftVideo.paused) {
              this.localPlay();
            }
            // H3: Offer 1-tap Resume from MM:SS when reopening a movie near 00:00
            if (currentMedia && (ts === undefined || ts < 2)) {
              const resumeSec = this.getMediaResumeTime(currentMedia);
              if (resumeSec > 15) {
                this.setState({ resumePrompt: { time: resumeSec, media: currentMedia } });
                window.setTimeout(() => {
                  if (this.state.resumePrompt?.media === currentMedia) {
                    this.setState({ resumePrompt: null });
                  }
                }, 10_000);
              }
            }
          };

          if (leftVideo && leftVideo.readyState >= 2) {
            finalizePlayback();
          } else {
            leftVideo?.addEventListener("canplay", finalizePlayback, { once: true });
            leftVideo?.addEventListener("loadeddata", finalizePlayback, { once: true });
          }

          // Safety timeout: ensure loading overlay never gets permanently stuck
          window.setTimeout(() => {
            if (this.state.roomMedia === currentMedia && (this.state.loading || this.state.startupStage)) {
              this.setLoadingFalse();
              this.setState({ startupStage: null });
            }
          }, 3500);

          // Progress updater
          window.clearInterval(this.progressUpdater);
          this.setState({ downloaded: 0, total: 0, speed: 0, connections: 0, fileProgress: 0 });
          if (currentMedia.includes("/stream?torrent=") || isMagnet(currentMedia)) {
            const baseProgressUrl = currentMedia.includes("/stream")
              ? (currentMedia.startsWith("http") ? currentMedia.replace("/stream", "/progress") : `${serverPath}${currentMedia.replace("/stream", "/progress")}`)
              : `${serverPath}/progress?torrent=${encodeURIComponent(currentMedia)}`;
            let progressUrl = await withStreamKey(baseProgressUrl);
            this.progressUpdater = window.setInterval(async () => {
              try {
                let response = await fetch(progressUrl);
                if (response.status === 401 || response.status === 403) {
                  await refreshStreamKey();
                  progressUrl = await withStreamKey(baseProgressUrl);
                  response = await fetch(progressUrl);
                }
                if (!response.ok) return;
                const data = await response.json();
                this.setState({
                  downloaded: data.downloaded,
                  total: data.total,
                  speed: data.speed,
                  connections: data.connections,
                  fileProgress:
                    typeof data.fileProgress === "number" ? data.fileProgress : 0,
                });

                // A stream can have full metadata (duration, audio, subtitles)
                // and still render black when the browser cannot decode its
                // video codec (typically HEVC/x265 or 10-bit). Require sustained
                // playback (readyState >= 2, not seeking/loading) for 3s so transient
                // seek or audio-switch reloads never flash a false codec error.
                const mediaEl = this.HTMLInterface.getVideoEl();
                if (mediaEl) {
                  const looksZeroWidth =
                    !this.state.loading &&
                    !this.isSwitchingAudioTrack &&
                    !mediaEl.paused &&
                    !mediaEl.seeking &&
                    mediaEl.readyState >= 2 &&
                    mediaEl.duration > 0 &&
                    mediaEl.currentTime > 1 &&
                    mediaEl.videoWidth === 0;
                  if (looksZeroWidth) {
                    if (!this.videoDecodeZeroSince) {
                      this.videoDecodeZeroSince = Date.now();
                    }
                    const stuck = Date.now() - this.videoDecodeZeroSince >= 3000;
                    if (stuck && !this.state.videoDecodeIssue) {
                      this.setState({ videoDecodeIssue: true });
                    }
                  } else {
                    this.videoDecodeZeroSince = 0;
                    if (this.state.videoDecodeIssue) {
                      this.setState({ videoDecodeIssue: false });
                    }
                  }
                  if (mediaEl.videoWidth > 0 && mediaEl.videoHeight > 0) {
                    const ratio = Math.min(2.45, Math.max(1.33, mediaEl.videoWidth / mediaEl.videoHeight));
                    if (Math.abs((this.state.videoAspectRatio || 0) - ratio) > 0.03) {
                      this.setState({ videoAspectRatio: ratio });
                    }
                  }
                }
              } catch {
                // ignore
              }
            }, 1000);
          }
        },
      );
    });
    socket.on("REC:chat", (data: ChatMessage) => {
      if (
        !getCurrentSettings().disableChatSound &&
        !data.system &&
        ((document.visibilityState && document.visibilityState !== "visible") ||
          this.state.currentTab !== "chat")
      ) {
        new Audio("/clearly.mp3").play().catch(() => { });
      }
      const nextChat = [...this.state.chat, data].slice(-100);

      const isChatVisible = this.isChatActuallyVisible();
      const selfId = getOrCreateClientId();
      const isIncomingUnread = !data.system && !data.cmd && data.id !== selfId;

      if (isChatVisible) {
        socket.emit("CMD:chatSeen");
      }

      this.setState({
        chat: nextChat,
        scrollTimestamp: Date.now(),
        unreadCount: isChatVisible
          ? 0
          : isIncomingUnread
            ? this.state.unreadCount + 1
            : this.state.unreadCount,
      });
    });
    socket.on("REC:chatSeen", ({ seenBy }: { seenBy: string }) => {
      let updated = false;
      const newChat = this.state.chat.map((msg) => {
        if (msg.id !== seenBy) {
          const seen = msg.seenBy || [];
          if (!seen.includes(seenBy)) {
            updated = true;
            return { ...msg, seenBy: [...seen, seenBy] };
          }
        }
        return msg;
      });
      if (updated) {
        this.setState({ chat: newChat });
      }
    });
    socket.on("REC:pollUpdate", (poll: RoomPollData | null) => {
      if (!poll?.id) return;
      let updated = false;
      const newChat = this.state.chat.map((msg) => {
        if (msg.poll?.id === poll.id) {
          updated = true;
          return { ...msg, poll };
        }
        return msg;
      });
      if (updated) {
        this.setState({ chat: newChat });
      }
    });
    socket.on("REC:reaction", (data: { emoji: string; senderId?: string; ts?: number }) => {
      if (data?.emoji) {
        this.sessionReactionTotal += 1;
        this.sessionReactionCounts[data.emoji] =
          (this.sessionReactionCounts[data.emoji] || 0) + 1;
      }
      if (data.senderId && data.senderId === getOrCreateClientId()) {
        return;
      }
      this.setState({
        incomingReaction: {
          emoji: data.emoji,
          ts: data.ts || Date.now(),
          senderId: data.senderId,
        },
      });
    });
    socket.on("REC:addReaction", (data: Reaction) => {
      const { chat } = this.state;
      const msgIndex = chat.findIndex(
        (m) => m.id === data.msgId && m.timestamp === data.msgTimestamp,
      );
      if (msgIndex === -1) {
        return;
      }
      const nextChat = chat.map((m, idx) => {
        if (idx !== msgIndex) return m;
        const prevReactions = m.reactions || {};
        const prevUsers = prevReactions[data.value] || [];
        if (prevUsers.includes(data.user)) return m;
        return {
          ...m,
          reactions: {
            ...prevReactions,
            [data.value]: [...prevUsers, data.user],
          },
        };
      });
      this.setState({ chat: nextChat }, () => {
        if (
          msgIndex === chat.length - 1 &&
          this.chatRef.current?.state.isNearBottom
        ) {
          this.chatRef.current?.scrollToBottom();
        }
      });
    });
    socket.on("REC:removeReaction", (data: Reaction) => {
      const { chat } = this.state;
      const msgIndex = chat.findIndex(
        (m) => m.id === data.msgId && m.timestamp === data.msgTimestamp,
      );
      if (msgIndex === -1 || !chat[msgIndex].reactions?.[data.value]) {
        return;
      }
      const nextChat = chat.map((m, idx) => {
        if (idx !== msgIndex) return m;
        const prevReactions = m.reactions || {};
        return {
          ...m,
          reactions: {
            ...prevReactions,
            [data.value]: (prevReactions[data.value] || []).filter(
              (id) => id !== data.user,
            ),
          },
        };
      });
      this.setState({ chat: nextChat });
    });
    socket.on("REC:buffering", (data: { users?: string[] }) => {
      this.setState({ bufferingUsers: Array.isArray(data?.users) ? data.users : [] });
    });
    socket.on(
      "REC:intermission",
      (data: {
        active: boolean;
        endsAt: number;
        durationSec: number;
        readyIds: string[];
        startedBy: string;
      }) => {
        if (this.intermissionCountdownTimer) {
          clearInterval(this.intermissionCountdownTimer);
          this.intermissionCountdownTimer = null;
        }
        if (!data?.active) {
          this.setState({ intermission: null, intermissionSecondsLeft: 0 });
          return;
        }
        const updateLeft = () => {
          const left = Math.max(0, Math.ceil((data.endsAt - Date.now()) / 1000));
          this.setState({ intermissionSecondsLeft: left });
        };
        this.setState({ intermission: data }, updateLeft);
        this.intermissionCountdownTimer = setInterval(updateLeft, 1000);
      },
    );
    socket.on(
      "REC:hotMoments",
      (moments: Array<{ timestamp: number; topEmoji: string; count: number }>) => {
        if (Array.isArray(moments)) {
          this.setState({ hotMoments: moments });
        }
      },
    );
    socket.on(
      "REC:rouletteUpdate",
      (data: {
        pool: Array<{
          id: string;
          clientId: string;
          userName: string;
          title: string;
          url: string;
        }>;
        spinning?: boolean;
        winnerIndex?: number;
        seed?: number;
      }) => {
        const pool = Array.isArray(data?.pool) ? data.pool : [];
        if (data?.spinning && typeof data.winnerIndex === "number" && pool.length > 0) {
          if (this.rouletteAnimTimer) {
            clearInterval(this.rouletteAnimTimer);
            this.rouletteAnimTimer = null;
          }
          const winnerIdx = data.winnerIndex % pool.length;
          let step = (data.seed || 0) % pool.length;
          const startAt = Date.now();
          this.setState({
            roulettePool: pool,
            rouletteSpin: {
              active: true,
              spinning: true,
              displayIndex: step,
              winnerIndex: winnerIdx,
              pool,
            },
          });
          this.rouletteAnimTimer = setInterval(() => {
            const elapsed = Date.now() - startAt;
            if (elapsed >= 3000) {
              if (this.rouletteAnimTimer) {
                clearInterval(this.rouletteAnimTimer);
                this.rouletteAnimTimer = null;
              }
              this.setState({
                rouletteSpin: {
                  active: true,
                  spinning: false,
                  displayIndex: winnerIdx,
                  winnerIndex: winnerIdx,
                  pool,
                },
              });
              return;
            }
            step = (step + 1) % pool.length;
            this.setState((prev: AppState) =>
              prev.rouletteSpin
                ? { rouletteSpin: { ...prev.rouletteSpin, displayIndex: step } }
                : null,
            );
          }, 110);
        } else {
          this.setState({ roulettePool: pool });
        }
      },
    );
    socket.on("REC:tsMap", (data: NumberDict) => {
      this.setState({ tsMap: data }, () => {
        // Dynamic drift correction & auto-catchup based on live timestamps
        // Disabled for live streams / WebRTC / paused state / active loading or seeking
        if (
          !this.state.roomPaused &&
          !this.state.isLiveStream &&
          this.hasDuration() &&
          !this.state.loading &&
          !this.isRemoteSyncing &&
          (!this.usingMovie() || this.movieCurrentTime > 0)
        ) {
          const baseRate =
            this.state.basePlaybackRate > 0 ? this.state.basePlaybackRate : 1;
          const isNativePlayer = this.usingNative();
          const videoEl = this.Player().getVideoEl?.();
          const isPlaying = isNativePlayer
            ? Boolean(videoEl && !videoEl.paused && !videoEl.seeking)
            : Boolean(!this.state.roomPaused);
          const hasBuffer = isNativePlayer
            ? Boolean(videoEl && videoEl.readyState >= 2)
            : true;
          const leaderId = this.getLeaderId();
          const isSelfLeader = leaderId === clientId;

          if (isPlaying && hasBuffer) {
            if (isSelfLeader) {
              const currentPbr = this.Player().getPlaybackRate();
              if (Math.abs(currentPbr - baseRate) >= 0.01) {
                this.Player().setPlaybackRate(baseRate);
              }
            } else {
              const leader = this.getLeaderTime();
              const myLiveTime = this.Player().getCurrentTime();
              if (
                Number.isFinite(leader) &&
                leader > 0.5 &&
                Number.isFinite(myLiveTime)
              ) {
                const delta = leader - myLiveTime;
                if (
                  Math.abs(delta) > 2.0 &&
                  Date.now() - this.lastAutoSeekAt > 3500
                ) {
                  // Check if stream is remuxed (Accept-Ranges: none) and target is outside seekable range
                  const streamOffset = this.HTMLInterface.getStreamOffset();
                  const relTarget = leader - streamOffset;
                  let seekableEnd = 0;
                  try {
                    if (videoEl.seekable && videoEl.seekable.length > 0) {
                      seekableEnd = videoEl.seekable.end(videoEl.seekable.length - 1);
                    }
                  } catch { }
                  const needsLocalRemuxReload =
                    this.streamIsRemuxed &&
                    !this.transcoder &&
                    this.state.roomMedia &&
                    (relTarget < -0.5 || relTarget > seekableEnd + 2);

                  if (needsLocalRemuxReload) {
                    if (
                      Math.abs(delta) > 4 &&
                      Date.now() - this.lastLocalRemuxReloadAt > 7000
                    ) {
                      this.lastLocalRemuxReloadAt = Date.now();
                      this.lastAutoSeekAt = Date.now();
                      const leadTarget = Math.max(0, Math.floor(leader + 1.5));
                      const activeTrack = audioEnhancer.getCurrentTrackIndex();
                      const rawBuilt = this.buildTorrentStreamUrl(this.state.roomMedia, {
                        ss: leadTarget,
                        audioTrack: activeTrack > 0 ? activeTrack : undefined,
                        forceMp4: activeTrack > 0,
                      });
                      const baseUrl = rawBuilt.startsWith("/") ? `${serverPath}${rawBuilt}` : rawBuilt;
                      const reloadGen = this.mediaLoadGen;
                      const reloadMedia = this.state.roomMedia;
                      this.setRemoteSyncing(1500);
                      void withStreamKey(baseUrl).then((localUrl) => {
                        if (reloadGen !== this.mediaLoadGen || this.state.roomMedia !== reloadMedia) {
                          return;
                        }
                        return this.HTMLInterface.setSrcAndTime(localUrl, leadTarget).then(() => {
                          if (reloadGen !== this.mediaLoadGen || this.state.roomMedia !== reloadMedia) {
                            return;
                          }
                          this.Player().setPlaybackRate(baseRate);
                          if (!this.state.roomPaused) {
                            void this.localPlay();
                          }
                        });
                      }).catch(() => {});
                    }
                  } else {
                    // Direct seek within buffered/range-supported stream
                    this.lastAutoSeekAt = Date.now();
                    this.Player().setPlaybackRate(baseRate);
                    this.setRemoteSyncing(800);
                    this.localSeek(leader);
                  }
                } else {
                  const absDrift = Math.abs(delta);
                  const trueBaseRate = this.state.basePlaybackRate > 0 ? this.state.basePlaybackRate : 1;
                  let pbr = baseRate;
                  if (absDrift >= 0.4 && absDrift <= 2.0) {
                    // H1: Smooth 1.05x catchup (behind) or 0.95x slowdown (ahead)
                    // Always nudge relative to true base rate to avoid compounding
                    pbr = delta > 0 ? trueBaseRate * 1.05 : trueBaseRate * 0.95;
                  } else if (absDrift <= 0.15) {
                    pbr = trueBaseRate;
                  } else {
                    // Preserve current rate between 0.15s and 0.4s hysteresis band
                    pbr = this.Player().getPlaybackRate();
                  }
                  const currentPbr = this.Player().getPlaybackRate();
                  if (Math.abs(currentPbr - pbr) >= 0.01) {
                    this.Player().setPlaybackRate(pbr);
                  }
                }
              }
            }
          }
        }
        if (this.state.roomSubtitle) {
          const sharer = this.state.participants.find((p) => p.isScreenShare);
          if (sharer && sharer.id !== clientId) {
            // Sync only if someone is sharing and it's not us
            const sharerTime = this.state.tsMap[sharer.id];
            this.Player().syncSubtitles(sharerTime);
          }
        }
      });
    });
    socket.on("REC:nameMap", (data: StringDict) => {
      this.setState({ nameMap: data });
    });
    socket.on("REC:pictureMap", (data: StringDict) => {
      this.setState({ pictureMap: data });
    });
    socket.on("REC:lock", (data: string) => {
      this.setState({ roomLock: data });
    });
    socket.on("REC:controlMode", (mode: "host" | "cohosts" | "everyone") => {
      if (mode === "host" || mode === "cohosts" || mode === "everyone") {
        this.setState({ controlMode: mode });
      }
    });
    socket.on("REC:cohosts", (ids: string[]) => {
      this.setState({ cohosts: Array.isArray(ids) ? ids : [] });
    });
    // Server-authoritative role: decides whether this client may control
    // playback and whether the host-only settings (co-host picker) are shown.
    socket.on(
      "REC:role",
      (role: {
        isHost?: boolean;
        isCohost?: boolean;
        canControl?: boolean;
        controlMode?: "host" | "cohosts" | "everyone";
        cohosts?: string[];
        hostId?: string;
        hostClientId?: string;
      }) => {
        if (!role || typeof role !== "object") return;
        const next: Partial<AppState> = {
          roleIsHost: Boolean(role.isHost),
          roleIsCohost: Boolean(role.isCohost),
        };
        if (typeof role.canControl === "boolean") {
          next.roleCanControl = role.canControl;
        }
        if (
          role.controlMode === "host" ||
          role.controlMode === "cohosts" ||
          role.controlMode === "everyone"
        ) {
          next.controlMode = role.controlMode;
        }
        if (Array.isArray(role.cohosts)) {
          next.cohosts = role.cohosts;
        }
        const resolvedHostId =
          typeof role.hostId === "string"
            ? role.hostId
            : typeof role.hostClientId === "string"
              ? role.hostClientId
              : undefined;
        if (typeof resolvedHostId === "string") {
          next.hostClientId = resolvedHostId;
        }
        this.setState(next as AppState);
      },
    );
    socket.on("roster", (data: User[]) => {
      if (Array.isArray(data)) {
        this.sessionMaxParticipants = Math.max(
          this.sessionMaxParticipants,
          data.length,
        );
      }
      this.setState({ participants: data, rosterUpdateTS: Date.now() }, () => {
        this.setupRTCConnections();
      });
    });
    socket.on("chatinit", (data: ChatMessage[]) => {
      const isChatVisible = this.isChatActuallyVisible();
      this.setState({ chat: data, scrollTimestamp: Date.now() });
      if (isChatVisible && data && data.length > 0) {
        socket.emit("CMD:chatSeen");
      }
    });
    socket.on("playlist", (data: PlaylistVideo[]) => {
      this.setState({ playlist: data });
    });
    socket.on(
      "signalSS",
      async (data: {
        msg: { ice: any; sdp: any };
        from: string;
        sharer: boolean;
      }) => {
        config.NODE_ENV === "development" && console.log("signalSS:", data);
        const msg = data.msg;
        const from = data.from;
        const selfId = getOrCreateClientId();
        if (from === selfId) return; // Prevent self-signaling loopback

        // Determine whether the message came from the sharer or the sharee
        let pc = (
          data.sharer ? this.consumerConn : this.publisherConns[from]
        ) as RTCPeerConnection | undefined;

        // If the sharer contacted us (watcher) but consumerConn wasn't created yet, create it on-demand
        if (data.sharer && !pc) {
          pc = new RTCPeerConnection({ iceServers: iceServers() });
          this.consumerConn = pc;
          pc.onicecandidate = (event) => {
            if (event.candidate) {
              this.sendSignalSS(from, { ice: event.candidate });
            }
          };
          pc.ontrack = (event: RTCTrackEvent) => {
            const leftVideo = this.HTMLInterface.getVideoEl();
            if (leftVideo) {
              const stream = (event.streams && event.streams[0]) ? event.streams[0] : new MediaStream([event.track]);
              if (leftVideo.srcObject !== stream) {
                leftVideo.removeAttribute("src");
                leftVideo.src = "";
                leftVideo.srcObject = stream;
                leftVideo.playsInline = true;
                leftVideo.muted = true;
                leftVideo.play().then(() => {
                  leftVideo.muted = false;
                  if (leftVideo.paused) {
                    leftVideo.muted = true;
                    leftVideo.play().catch(() => { });
                  }
                }).catch(() => { });
              }
              this.setLoadingFalse();
              this.setState({ nonPlayableMedia: false });
            }
          };
        }

        if (!pc) {
          console.warn("No peer connection ready for signalSS from", from);
          return;
        }

        if (msg.ice !== undefined) {
          try {
            if (pc.remoteDescription && pc.remoteDescription.type) {
              await pc.addIceCandidate(new RTCIceCandidate(msg.ice));
            } else {
              if (!(pc as any)._iceQueue) (pc as any)._iceQueue = [];
              (pc as any)._iceQueue.push(msg.ice);
            }
          } catch (err) {
            console.warn("addIceCandidate failed in signalSS:", err);
          }
        } else if (msg.sdp && msg.sdp.type === "offer") {
          try {
            const _sdp = msg.sdp.sdp
              .split("\n")
              .filter((line: string) => {
                return line.trim() !== "a=extmap-allow-mixed";
              })
              .join("\n");
            msg.sdp.sdp = _sdp;
            await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));

            // Flush any buffered ICE candidates
            if ((pc as any)._iceQueue) {
              for (const cand of (pc as any)._iceQueue) {
                try {
                  await pc.addIceCandidate(new RTCIceCandidate(cand));
                } catch (e) { }
              }
              delete (pc as any)._iceQueue;
            }

            const answer = await pc.createAnswer();
            if (answer.sdp) {
              answer.sdp = this.boostVideoSdpBitrate(
                answer.sdp.replace(
                  "useinbandfec=1",
                  "useinbandfec=1; stereo=1; maxaveragebitrate=510000",
                ),
              );
            }
            await pc.setLocalDescription(answer);
            this.sendSignalSS(from, { sdp: pc.localDescription }, !data.sharer);
          } catch (err) {
            console.error("Error handling offer in signalSS:", err);
          }
        } else if (msg.sdp && msg.sdp.type === "answer") {
          try {
            await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            if ((pc as any)._iceQueue) {
              for (const cand of (pc as any)._iceQueue) {
                try {
                  await pc.addIceCandidate(new RTCIceCandidate(cand));
                } catch (e) { }
              }
              delete (pc as any)._iceQueue;
            }
          } catch (err) {
            console.error("Error handling answer in signalSS:", err);
          }
        }
      },
    );
    socket.on("REC:getRoomState", this.handleRoomState);
    if (this.tsInterval) {
      window.clearInterval(this.tsInterval);
    }
    this.tsInterval = window.setInterval(() => {
      if (this.state.roomMedia && !this.state.loading && !this.isRemoteSyncing) {
        const videoEl = this.Player().getVideoEl?.();
        if (!this.usingMovie() && videoEl && (videoEl.seeking || videoEl.readyState < 1)) {
          return;
        }
        const curTime = this.usingMovie()
          ? (this.movieCurrentTime || 0)
          : this.Player().getCurrentTime();
        const toSend = this.getRoomTSToSet(curTime);
        this.socket.emit("CMD:ts", toSend);
        if (curTime > 0 && this.state.roomId) {
          this.savePlaybackTime(
            this.state.roomId,
            this.state.roomMedia,
            curTime,
            this.state.roomPaused,
          );
        }
      }
    }, 1000);
  };

  setFileSelection = (
    data: { name: string; url: string; length: number; playFn?: () => void }[],
  ) => {
    this.setState({ fileSelection: data });
  };

  setMultiSelectModal = (isMultiSelectModalOpen: boolean) => {
    this.setState({ isMultiSelectModalOpen });
  };

  resetMultiSelect = () => {
    this.setState({ isMultiSelectModalOpen: false, fileSelection: [] });
  };

  loadSettings = async () => {
    // Load settings from localstorage
    let settings = getCurrentSettings();
    this.setState({ settings });
  };

  loadSignInData = async (user: firebase.User | undefined) => {
    if (user && this.socket) {
      const googleName = user.displayName || user.email?.split("@")[0];
      const customName =
        typeof window !== "undefined"
          ? window.localStorage.getItem("dipkri-custom-name")
          : null;
      const activeName = customName || googleName;
      if (activeName) {
        this.updateName(activeName);
      }
      const userImage = await getUserImage(user);
      if (userImage) {
        this.updatePicture(userImage);
      }
      this.updateUid(user);
    }
  };

  loadYouTube = () => {
    // This code loads the IFrame Player API code asynchronously.
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    document.body.append(tag);
    window.onYouTubeIframeAPIReady = () => {
      if (this.isUnmounted || !document.getElementById("leftYt")) return;
      // Note: this fails silently if the element is not available
      const ytPlayer = new window.YT.Player("leftYt", {
        events: {
          onReady: () => {
            if (this.isUnmounted) return;
            this.YouTubeInterface = new YouTube(ytPlayer);
            this.setState({ loading: false, startupStage: null });
            // Flush any pending seek time that was set before player was ready
            const pending = (this.YouTubeInterface as any).pendingTime;
            if (typeof pending === "number" && pending > 0) {
              this.YouTubeInterface.seekVideo(pending);
              (this.YouTubeInterface as any).pendingTime = undefined;
            }
            // We might have failed to play YT originally, ask for the current video again
            if (this.usingYoutube()) {
              this.socket.emit("CMD:askHost");
            }
          },
          onError: (e: any) => {
            const code = e?.data;
            // YouTube Player API error codes:
            // 2: Invalid parameter, 5: HTML5 player error, 100: Video not found,
            // 101: Video doesn't allow embedding, 150: Same as 101
            const errorMessages: Record<number, string> = {
              2: "Invalid YouTube URL or parameters.",
              5: "YouTube HTML5 player error. Try a different browser or video.",
              100: "Video not found or has been removed.",
              101: "This video blocks embedding. Open on YouTube or pick another.",
              150: "This video blocks embedding. Open on YouTube or pick another.",
            };
            const message = errorMessages[code] || `YouTube error (${code}). Please try a different video.`;
            this.setState({
              loading: false,
              startupStage: null,
              streamError: { message, isYouTube: true, originalUrl: this.state.roomMedia },
            });
          },
          onStateChange: (e) => {
            if (
              this.usingYoutube() &&
              e.data === window.YT?.PlayerState?.CUED
            ) {
              this.setState({ loading: false, startupStage: null });
              const pending = (this.YouTubeInterface as any).pendingTime;
              const leader = this.getLeaderTime();
              const target =
                typeof pending === "number" && pending > 0
                  ? pending
                  : leader > 0
                    ? leader
                    : 0;
              if (target > 0) {
                this.YouTubeInterface.seekVideo(target);
              }
              if (!this.state.roomPaused) {
                this.YouTubeInterface.playVideo();
              }
            }
            if (
              this.usingYoutube() &&
              e.data === window.YT?.PlayerState?.PLAYING
            ) {
              if (this.state.loading || this.state.startupStage) {
                this.setState({ loading: false, startupStage: null });
              }
              const pending = (this.YouTubeInterface as any).pendingTime;
              if (typeof pending === "number" && pending > 0) {
                const cur = this.YouTubeInterface.getCurrentTime();
                if (Math.abs(cur - pending) > 2) {
                  this.YouTubeInterface.seekVideo(pending);
                }
                (this.YouTubeInterface as any).pendingTime = undefined;
              }
            }
            if (
              this.usingYoutube() &&
              e.data === window.YT?.PlayerState?.ENDED
            ) {
              this.onVideoEnded(e.target.getVideoUrl());
            }
            if (
              this.ytDebounce &&
              !this.isRemoteSyncing &&
              ((e.data === window.YT?.PlayerState?.PLAYING &&
                this.state.roomPaused) ||
                (e.data === window.YT?.PlayerState?.PAUSED &&
                  !this.state.roomPaused))
            ) {
              if (this.haveLock()) {
                this.ytDebounce = false;
                if (e.data === window.YT?.PlayerState?.PLAYING) {
                  this.socket.emit("CMD:play");
                  this.localPlay();
                } else {
                  this.socket.emit("CMD:pause");
                  this.localPause();
                }
                window.setTimeout(() => (this.ytDebounce = true), 500);
              } else {
                // Guest clicked/tapped inside YouTube iframe: immediately resync to room state.
                this.isRemoteSyncing = true;
                if (this.state.roomPaused) {
                  this.YouTubeInterface.pauseVideo();
                } else {
                  this.YouTubeInterface.seekVideo(this.getLeaderTime());
                  this.YouTubeInterface.playVideo();
                }
                this.showThrottledControlHint();
                window.setTimeout(() => {
                  this.isRemoteSyncing = false;
                }, 400);
              }
            }
          },
        },
      });
    };
  };

  // Functions for managing room settings
  getInviteLink = (vanity: string) => {
    if (vanity) {
      return `${window.location.origin}/r/${vanity}`;
    }
    return `${window.location.origin}/watch${this.state.roomId}`;
  };

  handleRoomState = (data: any) => {
    this.setOwner(data.owner);
    this.setVanity(data.vanity);
    if (data.password !== undefined) {
      this.setPassword(data.password);
    }
    this.setInviteLink(this.getInviteLink(data.vanity));
    this.setState({ isChatDisabled: Boolean(data.isChatDisabled) });
    this.setRoomTitle(data.roomTitle);
    this.setRoomDescription(data.roomDescription);
    this.setRoomTitleColor(data.roomTitleColor);
    this.setMediaPath(data.mediaPath);
    window.history.replaceState("", "", this.getInviteLink(data.vanity));
  };

  saveRoomSettings = () => {
    this.socket?.emit("CMD:setRoomState", {
      password: this.state.password,
      vanity: this.state.vanity,
      isChatDisabled: Boolean(this.state.isChatDisabled),
      roomTitle: this.state.roomTitle,
      roomDescription: this.state.roomDescription,
      roomTitleColor: this.state.roomTitleColor,
      mediaPath: this.state.mediaPath,
    });
  };

  setOwner = (owner: string) => {
    this.setState({ owner });
  };
  setVanity = (vanity: string | undefined) => {
    this.setState({ vanity });
  };
  setPassword = (password: string | undefined) => {
    this.setState({ password });
  };
  setInviteLink = (inviteLink: string) => {
    this.setState({ inviteLink });
  };
  setRoomTitle = (roomTitle: string | undefined) => {
    this.setState({ roomTitle });
  };
  setRoomDescription = (roomDescription: string | undefined) => {
    this.setState({ roomDescription });
  };
  setRoomTitleColor = (roomTitleColor: string | undefined) => {
    this.setState({ roomTitleColor });
  };
  setMediaPath = (mediaPath: string | undefined) => {
    this.setState({ mediaPath });
  };

  setRoomLock = async (locked: boolean) => {
    this.socket.emit("CMD:lock", { locked });
  };

  haveLock = () => {
    // Backward-compatible: still checks both lock and control mode
    // For new code, prefer havePlaybackLock() or haveOwnerLock()
    return this.havePlaybackLock();
  };

  // Authoritative host flag from the server. Falls back to the old owner /
  // hostClientId heuristic only for servers that never send REC:role.
  amIHost = (): boolean => {
    if (typeof this.state.roleIsHost === "boolean") {
      return this.state.roleIsHost;
    }
    if (this.state.owner) {
      if (this.context.user?.uid === this.state.owner) return true;
      if (clientId === this.state.owner) return true;
      return Boolean(this.state.hostClientId) && clientId === this.state.hostClientId;
    }
    return !this.state.hostClientId || clientId === this.state.hostClientId;
  };

  havePlaybackLock = () => {
    if (typeof this.state.roleCanControl === "boolean") {
      return this.state.roleCanControl;
    }
    const isHost = this.amIHost();
    if (this.state.controlMode === "host") {
      return isHost;
    }
    if (this.state.controlMode === "cohosts") {
      return isHost || this.state.cohosts.includes(clientId);
    }
    // controlMode === "everyone": anyone can control playback
    return true;
  };

  haveOwnerLock = () => {
    // Host-only moderation actions (room settings, kick, clear chat, lock/controlMode)
    if (this.state.owner && this.context.user?.uid) {
      return this.context.user.uid === this.state.owner;
    }
    return this.amIHost();
  };

  private lastControlHintAt = 0;

  showThrottledControlHint = () => {
    const now = Date.now();
    if (now - this.lastControlHintAt < 2500) return;
    this.lastControlHintAt = now;
    const msg =
      this.state.controlMode === "cohosts"
        ? "Only the host or co-hosts can control playback"
        : "Only the host can control playback";
    this.showError(msg);
  };

  private errorMsgTimer: number | undefined;
  private successMsgTimer: number | undefined;

  setIsChatDisabled = (val: boolean) => {
    this.setState({ isChatDisabled: val });
    this.socket?.emit("CMD:setRoomState", { isChatDisabled: Boolean(val) });
  };

  clearChat = async () => {
    this.socket.emit("CMD:deleteChatMessages", {});
  };

  showError = (message: string) => {
    this.setState({ errorMessage: message });
    setTimeout(() => {
      this.setState({ errorMessage: "" });
    }, 3000);
  };

  // Stops client-side conversion (if running) and releases its resources
  stopConvert = () => {
    this.transcoder?.stop();
    this.transcoder = undefined;
    if (this.state.convertProgress !== undefined) {
      this.setState({ convertProgress: undefined });
    }
  };

  // Maps the API's refusal (400/404/429/507) to a sentence the viewer can act on.
  explainStreamFailure = async (streamUrl: string) => {
    try {
      const res = await fetch(streamUrl, { method: "HEAD", cache: "no-store" });
      if (res.ok) return;

      const message =
        res.status === 401
          ? "Please sign in with Google to watch this party."
          : res.status === 429
            ? "The server is busy right now — please try again in a minute."
            : res.status === 503
              ? "Server is busy transcoding other streams. Please retry in a moment."
              : res.status === 507
                ? "The server's storage is full, so this stream cannot start. Try another title or come back later."
                : res.status === 404
                  ? "No playable video file was found in this torrent."
                  : res.status === 400
                    ? "This stream link is not valid."
                    : res.status >= 500
                      ? "This torrent couldn't start (no active seeders responded). Please try another stream."
                      : "";
      if (message) {
        this.setState({
          loading: false,
          startupStage: null,
          streamError: { message, isYouTube: false, originalUrl: streamUrl },
        });
      }
    } catch {
      // offline / aborted: the player already shows its own error state
    }
  };

  createTranscoder = (
    source: File | string,
    video: HTMLMediaElement,
    startTime: number,
    onError: (err: Error) => void,
  ) => {
    const transcoder = new ClientTranscoder({
      source,
      video,
      startTime,
      onProgress: (fraction) => {
        if (this.transcoder === transcoder) {
          this.setState({ convertProgress: fraction });
        }
      },
      onError,
    });
    this.transcoder = transcoder;
    this.setState({ convertProgress: 0 });
    return transcoder;
  };

  // Plays a media URL in this browser after converting it with WebCodecs (see clientTranscode.ts), for formats the
  // browser can't play natively. Only affects this client: the room's media URL is unchanged.
  convertAndPlay = async (src: string, time: number) => {
    const video = this.HTMLInterface.getVideoEl();
    const transcoder = this.createTranscoder(src, video, time, (err) => {
      // Conversion failed while playing. Carry on without it.
      this.showError(
        `Conversion failed: ${err.message}. Playing without conversion.`,
      );
      this.stopConvert();
      this.Player().setSrcAndTime(src, video.currentTime);
    });
    try {
      await transcoder.start();
    } catch (err) {
      console.error(err);
      if (this.transcoder === transcoder) {
        // Typically a CORS restriction or a link that isn't a media file
        this.stopConvert();
        const reason =
          err instanceof Error ? err.message : "Unable to convert this video";
        this.showError(`${reason}. Playing without conversion.`);
        await this.Player().setSrcAndTime(src, time);
      }
    }
  };

  // Shares a file from this device. With convert, the file is first transcoded in this browser using WebCodecs
  // into a format browsers can play (see clientTranscode.ts), then shared the same way as an unconverted file.
  startFileShare = async (
    useMediaSoup: boolean,
    options?: { convert?: boolean },
  ) => {
    const files = await openFileSelector();
    if (!files) {
      return;
    }
    const file = files[0];
    if (options?.convert && !isClientTranscodeSupported()) {
      this.showError("Your browser doesn't support converting videos");
      return;
    }
    this.stopConvert();
    this.Player().clearState();
    const leftVideo = this.HTMLInterface.getVideoEl();
    if (options?.convert) {
      const transcoder = this.createTranscoder(file, leftVideo, 0, (err) => {
        // Conversion failed mid-share
        this.showError(`Conversion failed: ${err.message}`);
        this.stopPublishingLocalStream();
      });
      try {
        await transcoder.start();
      } catch (err) {
        console.error(err);
        if (this.transcoder === transcoder) {
          this.stopConvert();
          this.showError(
            err instanceof Error ? err.message : "Unable to convert this file",
          );
        }
        return;
      }
      if (this.transcoder !== transcoder) {
        // Cancelled while starting up
        return;
      }
    } else {
      this.HTMLInterface.resetMediaElement();
      const blobUrl = URL.createObjectURL(file);
      this.HTMLInterface.setMediaBlobUrl(blobUrl);
      leftVideo.src = blobUrl;
      leftVideo.load();
    }
    if (leftVideo) {
      audioEnhancer.attachToElement(leftVideo);
      const s = getPlayerSettings();
      if (s.audioBoost) {
        audioEnhancer.setBoost(s.audioBoost);
      }
    }
    leftVideo.play().catch(() => { });

    // Wait for media metadata/data so captureStream() returns populated audio/video tracks
    if (leftVideo && leftVideo.readyState < 1) {
      await new Promise<void>((resolve) => {
        const done = () => {
          leftVideo.removeEventListener("loadeddata", done);
          leftVideo.removeEventListener("loadedmetadata", done);
          leftVideo.removeEventListener("error", done);
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, 3000);
        leftVideo.addEventListener("loadeddata", done, { once: true });
        leftVideo.addEventListener("loadedmetadata", done, { once: true });
        leftVideo.addEventListener("error", done, { once: true });
      });
    }

    if (leftVideo?.error) {
      this.showError("This video format couldn't play directly. Try turning ON Hardware Transcode.");
      this.isLocalStreamAFile = false;
      return;
    }

    const captureStreamFn =
      (leftVideo as any)?.captureStream ||
      (leftVideo as any)?.mozCaptureStream;
    if (captureStreamFn) {
      let captured: MediaStream;
      try {
        captured = captureStreamFn.call(leftVideo, 30);
      } catch {
        captured = captureStreamFn.call(leftVideo);
      }
      this.localStreamToPublish = captured;
      // Forward any tracks added slightly after initial capture (e.g. audio track)
      captured.addEventListener("addtrack", (ev: MediaStreamTrackEvent) => {
        Object.values(this.publisherConns).forEach((pc) => {
          if (pc.signalingState === "closed") return;
          const alreadyAdded = pc.getSenders().some((s) => s.track === ev.track);
          if (!alreadyAdded) {
            try {
              pc.addTrack(ev.track, captured);
              this.boostVideoSenderQuality(pc);
            } catch { }
          }
        });
      });

      // When a local video finishes and is replayed, captureStream tracks may have entered
      // readyState === "ended". Re-capture and replaceTrack on active WebRTC senders.
      if ((this as any)._fileShareRefreshHandler && leftVideo) {
        leftVideo.removeEventListener("playing", (this as any)._fileShareRefreshHandler);
        leftVideo.removeEventListener("seeked", (this as any)._fileShareRefreshHandler);
      }
      const refreshFileShareTracks = () => {
        if (!this.isLocalStreamAFile || !leftVideo) return;
        const hasEndedTrack = this.localStreamToPublish
          ?.getTracks()
          .some((t) => t.readyState === "ended");
        if (!hasEndedTrack) return;
        try {
          let freshStream: MediaStream;
          try {
            freshStream = captureStreamFn.call(leftVideo, 30);
          } catch {
            freshStream = captureStreamFn.call(leftVideo);
          }
          if (!freshStream.getTracks().some((t) => t.readyState === "live")) {
            return;
          }
          this.localStreamToPublish = freshStream;
          Object.values(this.publisherConns).forEach((pc) => {
            if (pc.signalingState === "closed") return;
            pc.getSenders().forEach((sender) => {
              const kind = sender.track?.kind;
              if (!kind) return;
              const replacement = freshStream
                .getTracks()
                .find((t) => t.kind === kind && t.readyState === "live");
              if (replacement) {
                sender.replaceTrack(replacement).then(() => {
                  this.boostVideoSenderQuality(pc);
                }).catch(() => { });
              }
            });
          });
        } catch { }
      };
      (this as any)._fileShareRefreshHandler = refreshFileShareTracks;
      leftVideo?.addEventListener("playing", refreshFileShareTracks);
      leftVideo?.addEventListener("seeked", refreshFileShareTracks);
    }
    this.isLocalStreamAFile = true;
    if (this.localStreamToPublish) {
      const emitJoinShare = () => {
        this.socket.emit("CMD:joinScreenShare", {
          file: true,
          mediasoup: useMediaSoup,
        });
      };
      if (this.socket?.connected) {
        emitJoinShare();
      } else if (this.socket) {
        this.socket.once("connect", emitJoinShare);
        try {
          this.socket.connect();
        } catch (e) {
          console.warn("[App] File share socket reconnect warning:", e);
        }
      }
    } else {
      this.setState({
        errorMessage:
          "Your browser does not support capturing local video streams directly. Please use Chrome, Edge, or Firefox.",
      });
      setTimeout(() => this.setState({ errorMessage: "" }), 5000);
    }
  };

  startScreenShare = async (useMediaSoup: boolean) => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      this.setState({
        errorMessage:
          "Screen sharing is supported on desktop browsers. Mobile devices (Android & iOS) do not allow web browsers to record phone screens.",
      });
      setTimeout(() => this.setState({ errorMessage: "" }), 5000);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        //@ts-expect-error
        video: { height: 720, logicalSurface: true },
        audio: {
          autoGainControl: false,
          channelCount: 2,
          echoCancellation: false,
          noiseSuppression: false,
          sampleRate: 48000,
          sampleSize: 16,
        },
      });
      this.localStreamToPublish = stream;
      this.isLocalStreamAFile = false;
      // Immediately preview local screen stream in leftVideo for the host
      const leftVideo = this.HTMLInterface.getVideoEl();
      if (leftVideo) {
        leftVideo.src = "";
        leftVideo.srcObject = stream;
        leftVideo.playsInline = true;
        leftVideo.muted = true;
        leftVideo.play().catch(() => { });
        this.setLoadingFalse();
      }
      this.socket.emit("CMD:joinScreenShare", {
        file: false,
        mediasoup: useMediaSoup,
      });
    } catch (err: any) {
      console.warn("Screen share cancelled or failed:", err);
      if (err?.name !== "NotAllowedError" && err?.name !== "AbortError") {
        this.setState({
          errorMessage:
            "Screen sharing failed or is unsupported on this mobile browser. For sharing videos on mobile, use File Share or paste video URLs.",
        });
        setTimeout(() => this.setState({ errorMessage: "" }), 5000);
      }
    }
  };

  // Share the video to mediasoup
  publishMediasoup = async (mediasoupURL: string) => {
    const localStream = this.localStreamToPublish;
    let device: MediasoupClient.types.Device = null as any;
    let producerTransport: MediasoupClient.types.Transport = null as any;

    // =========== socket.io ==========
    const connectSocket = (mediasoupURL: string) => {
      return new Promise<void>((resolve, reject) => {
        this.mediasoupPubSocket = io(mediasoupURL, {
          transports: ["websocket"],
        });

        const socket = this.mediasoupPubSocket;
        const timeoutId = window.setTimeout(() => {
          reject(new Error("MediaSoup publish socket connection timeout"));
        }, 10000);
        socket?.on("connect", function () {
          window.clearTimeout(timeoutId);
          resolve();
        });
        socket?.on("connect_error", function (err) {
          window.clearTimeout(timeoutId);
          console.error("PUBLISH: socket.io connect_error:", err);
          reject(err);
        });
        socket?.on("error", function (err) {
          window.clearTimeout(timeoutId);
          console.error("PUBLISH: socket.io ERROR:", err);
          reject(err);
        });
      });
    };

    const sendRequest = (type: string, data: any) => {
      return new Promise<any>((resolve, reject) => {
        const socket = this.mediasoupPubSocket;
        socket?.emit(type, data, (err: any, response: any) => {
          if (!err) {
            // Success response, so pass the mediasoup response to the local Room.
            resolve(response);
          } else {
            reject(err);
          }
        });
      });
    };

    const publish = async () => {
      // --- get transport info ---
      const params = await sendRequest("createProducerTransport", {});
      producerTransport = device.createSendTransport(params);
      this.mediasoupProducerTransport = producerTransport;

      // --- join & start publish --
      producerTransport.on(
        "connect",
        async (
          {
            dtlsParameters,
          }: { dtlsParameters: MediasoupClient.types.DtlsParameters },
          callback: () => void,
          errback: (error: Error) => void,
        ) => {
          sendRequest("connectProducerTransport", {
            dtlsParameters: dtlsParameters,
          })
            .then(callback)
            .catch(errback);
        },
      );

      producerTransport.on(
        "produce",
        async (
          {
            kind,
            rtpParameters,
          }: {
            kind: string;
            rtpParameters: MediasoupClient.types.RtpParameters;
          },
          callback: ({ id }: { id: string }) => void,
          errback: (error: Error) => void,
        ) => {
          try {
            const { id } = await sendRequest("produce", {
              transportId: producerTransport.id,
              kind,
              rtpParameters,
            });
            callback({ id });
          } catch (err: any) {
            errback(err);
          }
        },
      );

      // producerTransport.on('connectionstatechange', (state: string) => {
      //   switch (state) {
      //     case 'connecting':
      //       console.log('PUBLISH: connecting');
      //       break;

      //     case 'connected':
      //       console.log('PUBLISH: connected');
      //       break;

      //     case 'failed':
      //       console.log('PUBLISH: failed');
      //       producerTransport.close();
      //       break;

      //     default:
      //       break;
      //   }
      // });

      const videoTrack = localStream?.getVideoTracks()[0];
      if (videoTrack) {
        const trackParams = { track: videoTrack };
        await producerTransport.produce(trackParams);
      }
      const audioTrack = localStream?.getAudioTracks()[0];
      if (audioTrack) {
        const trackParams = { track: audioTrack };
        await producerTransport.produce(trackParams);
      }
    }

    async function loadDevice(
      routerRtpCapabilities: MediasoupClient.types.RtpCapabilities,
    ) {
      const { Device } = await import("mediasoup-client");
      device = new Device();
      await device.load({ routerRtpCapabilities });
    }

    await connectSocket(mediasoupURL);
    // --- get capabilities --
    const data = await sendRequest("getRouterRtpCapabilities", {});
    await loadDevice(data);
    await publish();
  };

  // Play the video from MediaSoup
  subscribeMediasoup = async (mediaSoupURL: string) => {
    let device: MediasoupClient.types.Device = null as any;
    let consumerTransport: MediasoupClient.types.Transport = null as any;
    // =========== socket.io ==========

    const connectSocket = () => {
      return new Promise<void>((resolve, reject) => {
        this.mediasoupSubSocket = io(mediaSoupURL, {
          transports: ["websocket"],
        });
        const socket = this.mediasoupSubSocket;
        const timeoutId = window.setTimeout(() => {
          reject(new Error("MediaSoup subscribe socket connection timeout"));
        }, 10000);
        socket?.on("connect", function () {
          window.clearTimeout(timeoutId);
          resolve();
        });
        socket?.on("connect_error", function (err) {
          window.clearTimeout(timeoutId);
          console.error("SUBSCRIBE: socket.io connect_error:", err);
          reject(err);
        });
        socket?.on("error", function (err) {
          window.clearTimeout(timeoutId);
          console.error("SUBSCRIBE: socket.io ERROR:", err);
          reject(err);
        });
        socket?.on("newProducer", async function (message) {
          if (consumerTransport) {
            // start consume
            if (message.kind === "video") {
              await consumeAndResume(message.kind);
            } else if (message.kind === "audio") {
              await consumeAndResume(message.kind);
            }
          }
        });

        // socket?.on('producerClosed', function (message) {
        //   console.log('socket.io producerClosed:', message);
        //   const localId = message.localId;
        //   const remoteId = message.remoteId;
        //   const kind = message.kind;
        //   if (kind === 'video') {
        //     if (videoConsumer) {
        //       videoConsumer.close();
        //       videoConsumer = null;
        //     }
        //   } else if (kind === 'audio') {
        //     if (audioConsumer) {
        //       audioConsumer.close();
        //       audioConsumer = null;
        //     }
        //   }
        // });
      });
    };

    const sendRequest = (type: string, data: any) => {
      return new Promise<any>((resolve, reject) => {
        const socket = this.mediasoupSubSocket;
        socket?.emit(type, data, (err: Error, response: any) => {
          if (!err) {
            // Success response, so pass the mediasoup response to the local Room.
            resolve(response);
          } else {
            reject(err);
          }
        });
      });
    };

    // =========== media handling ==========
    const addRemoteTrack = (track: MediaStreamTrack) => {
      let video = this.HTMLInterface.getVideoEl();
      if (video.srcObject) {
        // Track already exists, add it
        (video.srcObject as MediaStream).addTrack(track);
      } else {
        const mediaStream = new MediaStream();
        mediaStream.addTrack(track);
        video.srcObject = mediaStream;
      }
      this.localPlay();
    };

    async function consumeAndResume(kind: string) {
      const consumer = await consume(consumerTransport, kind);
      if (consumer) {
        if (kind === "video") {
          sendRequest("resume", { kind: kind })
            .then(() => consumer)
            .catch((err) => {
              console.error("SUBSCRIBE: resume ERROR:", err);
              return consumer;
            });
        }
      } else {
        return null;
      }
    }

    async function loadDevice(
      routerRtpCapabilities: MediasoupClient.types.RtpCapabilities,
    ) {
      try {
        const { Device } = await import("mediasoup-client");
        device = new Device();
        await device.load({ routerRtpCapabilities });
      } catch (error: any) {
        if (error.name === "UnsupportedError") {
          console.error("browser not supported");
        }
      }
    }

    async function consume(
      transport: MediasoupClient.types.Transport,
      trackKind: string,
    ) {
      const { rtpCapabilities } = device;
      const data = await sendRequest("consume", {
        rtpCapabilities: rtpCapabilities,
        kind: trackKind,
      }).catch((err) => {
        console.error("SUBSCRIBE: ERROR:", err);
      });
      const { producerId, id, kind, rtpParameters } = data;

      if (producerId) {
        let codecOptions = {};
        const consumer = await transport.consume({
          id,
          producerId,
          kind,
          rtpParameters,
          //@ts-expect-error
          codecOptions,
        });

        addRemoteTrack(consumer.track);
        return consumer;
      } else {
        console.warn("SUBSCRIBE: ---remote producer NOT READY");
        return null;
      }
    }

    async function subscribe() {
      const params = await sendRequest("createConsumerTransport", {});
      consumerTransport = device.createRecvTransport(params);

      // --- join & start watching
      consumerTransport.on(
        "connect",
        async (
          {
            dtlsParameters,
          }: { dtlsParameters: MediasoupClient.types.DtlsParameters },
          callback: () => void,
          errback: (err: Error) => void,
        ) => {
          sendRequest("connectConsumerTransport", {
            dtlsParameters: dtlsParameters,
          })
            .then(callback)
            .catch(errback);
        },
      );

      // consumerTransport.on('connectionstatechange', (state: string) => {
      //   switch (state) {
      //     case 'connecting':
      //       console.log('SUBSCRIBE: connecting');
      //       break;

      //     case 'connected':
      //       console.log('SUBSCRIBE: connected');
      //       break;

      //     case 'failed':
      //       console.log('SUBSCRIBE: failed');
      //       consumerTransport.close();
      //       break;

      //     default:
      //       break;
      //   }
      // });

      await consumeAndResume("video");
      await consumeAndResume("audio");
    }

    // Clear the srcobject so we load our stream when received
    const leftVideo = this.HTMLInterface.getVideoEl();
    leftVideo.srcObject = null;
    await connectSocket();
    // --- get capabilities --
    const data = await sendRequest("getRouterRtpCapabilities", {});
    await loadDevice(data);
    await subscribe();
  };

  stopPublishingLocalStream = async () => {
    this.stopConvert();
    const leftVideo = this.HTMLInterface.getVideoEl();
    if (leftVideo && (this as any)._fileShareRefreshHandler) {
      leftVideo.removeEventListener("playing", (this as any)._fileShareRefreshHandler);
      leftVideo.removeEventListener("seeked", (this as any)._fileShareRefreshHandler);
      (this as any)._fileShareRefreshHandler = null;
    }
    if (this.localStreamToPublish) {
      this.socket.emit("CMD:leaveScreenShare");
      // We don't actually need to unmute if it's a fileshare but this is fine
      this.localSetMute(false);
    }
    this.localStreamToPublish &&
      this.localStreamToPublish.getTracks().forEach((track) => {
        track.stop();
      });
    this.localStreamToPublish = undefined;
    if (this.consumerConn) {
      this.consumerConn.close();
      this.consumerConn = undefined;
    }
    Object.values(this.publisherConns).forEach((pc) => {
      pc.close();
    });
    this.publisherConns = {};
    this.isLocalStreamAFile = false;
    if (this.mediasoupProducerTransport) {
      try {
        this.mediasoupProducerTransport.close();
      } catch {}
      this.mediasoupProducerTransport = undefined;
    }
    if (this.mediasoupConsumerTransport) {
      try {
        this.mediasoupConsumerTransport.close();
      } catch {}
      this.mediasoupConsumerTransport = undefined;
    }
    if (this.mediasoupPubSocket) {
      this.mediasoupPubSocket.removeAllListeners();
      this.mediasoupPubSocket.close();
      this.mediasoupPubSocket = null;
    }
    if (this.mediasoupSubSocket) {
      this.mediasoupSubSocket.removeAllListeners();
      this.mediasoupSubSocket.close();
      this.mediasoupSubSocket = null;
    }
  };

  boostVideoSdpBitrate = (sdp: string): string => {
    if (!sdp) return sdp;
    // Set b=AS:6000 under m=video if not already present, and raise start/max bitrate hints
    const lines = sdp.split("\r\n");
    const out: string[] = [];
    let inVideo = false;
    let hasBLine = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith("m=video ")) {
        inVideo = true;
        hasBLine = false;
      } else if (line.startsWith("m=")) {
        inVideo = false;
      }
      if (inVideo && line.startsWith("b=AS:")) {
        hasBLine = true;
        out.push("b=AS:6000");
        continue;
      }
      out.push(line);
      if (inVideo && line.startsWith("c=IN ") && !hasBLine) {
        out.push("b=AS:6000");
        hasBLine = true;
      }
    }
    return out.join("\r\n");
  };

  boostVideoSenderQuality = async (pc: RTCPeerConnection) => {
    try {
      const senders = pc.getSenders();
      for (const sender of senders) {
        if (sender.track?.kind !== "video") continue;
        try {
          if ("contentHint" in sender.track) {
            sender.track.contentHint = "motion";
          }
        } catch { }
        try {
          const params = sender.getParameters();
          if (!params.encodings || params.encodings.length === 0) {
            params.encodings = [{}];
          }
          params.degradationPreference = "maintain-resolution";
          params.encodings[0].maxBitrate = 6_000_000;
          params.encodings[0].maxFramerate = 30;
          params.encodings[0].scaleResolutionDownBy = 1;
          await sender.setParameters(params);
        } catch { }
      }
    } catch { }
  };

  setupRTCConnections = async () => {
    if (!this.playingScreenShare() && !this.playingFileShare()) {
      return;
    }
    const sharer = this.state.participants.find((p) => p.isScreenShare);
    const selfId = getOrCreateClientId();
    const localTrack = this.localStreamToPublish?.getVideoTracks()[0];
    if (localTrack && !localTrack.onended && !this.isLocalStreamAFile) {
      // Stop screen sharing if the OS/browser "Stop sharing" button ends the track
      localTrack.onended = () => this.stopPublishingLocalStream();
    }
    if (this.state.roomMedia.includes("@")) {
      let prefix = "screenshare://";
      if (this.playingFileShare()) {
        prefix = "fileshare://";
      }
      const unprefixed = this.state.roomMedia.replace(prefix, "");
      const mediasoupURL = unprefixed.split("@")[1];
      if (sharer?.id === selfId && this.mediasoupPubSocket == null) {
        await this.publishMediasoup(mediasoupURL);
      }
      // If we're not sharing a file, also start watching
      // avoid duplicate watching if the socket already exists
      if (!this.isLocalStreamAFile && this.mediasoupSubSocket == null) {
        await this.subscribeMediasoup(mediasoupURL);
      }
      return;
    }

    // We're the sharer, create a connection to each other member
    if (sharer?.id === selfId) {
      // For desktop screenshare, preview local stream immediately on the host player
      if (!this.isLocalStreamAFile && this.localStreamToPublish) {
        const leftVideo = this.HTMLInterface.getVideoEl();
        if (leftVideo && leftVideo.srcObject !== this.localStreamToPublish) {
          leftVideo.src = "";
          leftVideo.srcObject = this.localStreamToPublish;
          leftVideo.playsInline = true;
          leftVideo.muted = true;
          leftVideo.play().catch(() => { });
          this.setLoadingFalse();
        }
      }

      // Delete and close any connections that aren't in the current member list (maybe someone disconnected)
      // This allows them to rejoin later
      const clientIds = new Set(this.state.participants.map((p) => p.id));
      Object.entries(this.publisherConns).forEach(([key, value]) => {
        if (!clientIds.has(key)) {
          value.close();
          delete this.publisherConns[key];
        }
      });

      this.state.participants.forEach((user) => {
        const id = user.id;
        if (id === selfId) {
          // Never establish publisher WebRTC connection to self
          return;
        }
        if (!this.publisherConns[id]) {
          // Set up the RTCPeerConnection for sharing media to each member
          const pc = new RTCPeerConnection({ iceServers: iceServers() });
          this.publisherConns[id] = pc;
          pc.onicecandidate = (event) => {
            // We generated an ICE candidate, send it to peer
            if (event.candidate) {
              this.sendSignalSS(id, { ice: event.candidate }, true);
            }
          };
          let makingOffer = false;
          const createAndSendOffer = async () => {
            if (makingOffer) return;
            try {
              if (pc.signalingState === "closed") return;
              makingOffer = true;
              const offer = await pc.createOffer();
              if (offer.sdp) {
                offer.sdp = this.boostVideoSdpBitrate(offer.sdp);
              }
              if (pc.signalingState !== "stable") return;
              await pc.setLocalDescription(offer);
              this.sendSignalSS(id, { sdp: pc.localDescription }, true);
            } catch (err) {
              console.warn("Failed to create offer for peer:", id, err);
            } finally {
              makingOffer = false;
            }
          };
          pc.onnegotiationneeded = createAndSendOffer;
          this.localStreamToPublish?.getTracks().forEach((track) => {
            if (this.localStreamToPublish != null) {
              pc.addTrack(track, this.localStreamToPublish);
            }
          });
          this.boostVideoSenderQuality(pc);
          // Trigger offer creation if tracks were already present and negotiation didn't auto-fire
          if ((this.localStreamToPublish?.getTracks().length ?? 0) > 0) {
            createAndSendOffer();
          }
        }
      });
    }
    // We're a watcher, establish connection to sharer
    // Only if we are not the sharer ourselves and not sharing local file
    if (sharer && sharer.id !== selfId && !this.consumerConn && !this.isLocalStreamAFile) {
      const pc = new RTCPeerConnection({ iceServers: iceServers() });
      this.consumerConn = pc;
      pc.onicecandidate = (event) => {
        // We generated an ICE candidate, send it to sharer
        if (event.candidate) {
          this.sendSignalSS(sharer.id, { ice: event.candidate });
        }
      };
      pc.ontrack = (event: RTCTrackEvent) => {
        // Mount the stream from sharer
        const leftVideo = this.HTMLInterface.getVideoEl();
        if (leftVideo) {
          const stream = (event.streams && event.streams[0]) ? event.streams[0] : new MediaStream([event.track]);
          if (leftVideo.srcObject !== stream) {
            leftVideo.removeAttribute("src");
            leftVideo.src = "";
            leftVideo.srcObject = stream;
            leftVideo.playsInline = true;
            // Auto-mute initially to satisfy browser autoplay requirements, then unmute
            leftVideo.muted = true;
            leftVideo.play().then(() => {
              leftVideo.muted = false;
              if (leftVideo.paused) {
                leftVideo.muted = true;
                leftVideo.play().catch(() => { });
              }
            }).catch((err) => {
              console.warn("Autoplay with sound failed, staying muted:", err);
            });
          }
          this.setLoadingFalse();
          this.setState({ nonPlayableMedia: false });
        }
      };
    }
  };

  startVBrowser = async (options: { size: string }) => {
    this.socket.emit("CMD:startVBrowser", { options });
  };

  stopVBrowser = async () => {
    this.socket.emit("CMD:stopVBrowser");
  };

  changeController = async (value: string | null) => {
    // console.log(data);
    this.socket.emit("CMD:changeController", value);
  };

  sendSignalSS = async (to: string, data: any, sharer?: boolean) => {
    // console.log('sendSS', to, data);
    this.socket.emit("signalSS", { to, msg: data, sharer });
  };

  usingYoutube = () => {
    return isYouTube(this.state.roomMedia);
  };

  usingMovie = () => {
    return isMovie(this.state.roomMedia);
  };

  isAnyMovie = () => {
    return this.usingMovie() || isMovieStream(this.state.roomMedia);
  };

  usingNative = () => {
    // Anything that uses HTML Video (e.g. not YouTube, Movie iframe, or other embedded JS player)
    return !this.usingYoutube() && !this.usingMovie();
  };

  getMovieUrl = () => {
    const info = parseMovieUrl(this.state.roomMedia);
    const startAt =
      this.movieStartAt > 0
        ? this.movieStartAt
        : typeof this.state.roomVideoTS === "number" && this.state.roomVideoTS > 5
          ? this.state.roomVideoTS
          : undefined;
    return buildMovieEmbedUrl(info, startAt);
  };

  syncMovieToTime = (targetTime: number) => {
    if (!Number.isFinite(targetTime) || targetTime < 0) return;
    this.movieStartAt = Math.floor(targetTime);
    this.movieCurrentTime = targetTime;
    this.movieSyncKey = (this.movieSyncKey || 0) + 1;
    this.setState({ roomVideoTS: targetTime });
  };

  handleMovieMessage = (event: MessageEvent) => {
    if (!this.usingMovie()) return;
    const iframe = this.MovieInterface.getIframe();
    if (!iframe || event.source !== iframe.contentWindow) return;
    try {
      const expectedOrigin = new URL(iframe.src).origin;
      if (event.origin !== expectedOrigin) return;
    } catch {
      return;
    }
    try {
      let data = event.data;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch { }
      }
      if (!data || typeof data !== "object") return;

      const evType = data.event || data.type;
      const curTime =
        typeof data.currentTime === "number"
          ? data.currentTime
          : typeof data.data?.currentTime === "number"
            ? data.data.currentTime
            : undefined;

      const dur =
        typeof data.duration === "number"
          ? data.duration
          : typeof data.data?.duration === "number"
            ? data.data.duration
            : undefined;

      if (typeof dur === "number" && dur > 0) {
        this.MovieInterface.duration = dur;
      }

      if (typeof curTime === "number" && !isNaN(curTime) && curTime >= 0) {
        this.movieCurrentTime = curTime;
        this.MovieInterface.currentTime = curTime;
      }

      if (evType === "pause") {
        if (this.haveLock()) {
          this.MovieInterface.isPaused = true;
          if (!this.state.roomPaused) {
            this.socket.emit("CMD:pause");
            this.setState({ roomPaused: true });
          }
        } else if (!this.state.roomPaused) {
          this.MovieInterface.playVideo();
          this.showThrottledControlHint();
        }
      } else if (evType === "play") {
        if (this.haveLock()) {
          this.MovieInterface.isPaused = false;
          if (this.state.roomPaused) {
            this.socket.emit("CMD:play");
            this.setState({ roomPaused: false });
          }
        } else if (this.state.roomPaused) {
          this.MovieInterface.pauseVideo();
          this.showThrottledControlHint();
        }
      } else if (evType === "seeked" && typeof curTime === "number") {
        // A seek we applied from the host is not a user action.
        if (this.isRemoteSyncing) {
          this.isRemoteSyncing = false;
          return;
        }
        if (this.haveLock()) {
          this.socket.emit("CMD:seek", curTime);
        } else {
          this.isRemoteSyncing = true;
          this.MovieInterface.seekVideo(this.getLeaderTime());
          this.showThrottledControlHint();
          window.setTimeout(() => {
            this.isRemoteSyncing = false;
          }, 400);
        }
      }
    } catch { }
  };

  openMovieModal = () => {
    this.setState({ isMovieModalOpen: true });
  };

  pasteLinkFromClipboard = async () => {
    // Reads the clipboard; if it holds a playable link, start it immediately.
    // Otherwise focus the media input so the user can paste manually.
    const focusSearch = () => {
      const input = document.querySelector<HTMLInputElement>(
        'input[placeholder*="Enter video file URL"]',
      );
      if (input) {
        input.focus();
        input.select();
      }
    };
    try {
      const text = (await navigator.clipboard.readText())?.trim();
      if (
        text &&
        (isHttp(text) || isMagnet(text) || text.startsWith("movie://"))
      ) {
        this.roomSetMedia(text);
        return;
      }
    } catch { }
    focusSearch();
  };

  closeMovieModal = () => {
    this.setState({ isMovieModalOpen: false });
  };

  switchMovieServer = (newServer: MovieServer) => {
    const info = parseMovieUrl(this.state.roomMedia);
    if (!info) return;
    info.server = newServer;
    const newUrl = createMovieProtocolUrl(info);
    this.roomSetMedia(newUrl);
  };

  cycleNextMovieServer = () => {
    const servers: MovieServer[] = [
      "vidlink",
      "vidsrc_pm",
      "twoembed",
      "apiplayer",
    ];
    const info = parseMovieUrl(this.state.roomMedia);
    if (!info) return;
    const currentServer = info.server || "vidlink";
    const curIdx = servers.indexOf(currentServer);
    const nextServer = servers[(curIdx + 1) % servers.length];
    this.switchMovieServer(nextServer);
  };

  hasDuration = () => {
    // Youtube, link, magnet, or movie stream. Has a defined runtime (not WebRTC)
    return (
      isHttp(this.state.roomMedia) ||
      isMagnet(this.state.roomMedia) ||
      isMovie(this.state.roomMedia)
    );
  };

  playingScreenShare = () => {
    return isScreenShare(this.state.roomMedia);
  };

  playingFileShare = () => {
    return isFileShare(this.state.roomMedia);
  };

  playingVBrowser = () => {
    return isVBrowser(this.state.roomMedia);
  };

  getVBrowserPass = () => {
    return this.state.roomMedia.replace("vbrowser://", "").split("@")[0];
  };

  getVBrowserHost = () => {
    return this.state.roomMedia.replace("vbrowser://", "").split("@")[1];
  };

  isPauseDisabled = () => {
    return this.playingScreenShare() || this.playingVBrowser();
  };

  localSeek = (customTime?: number) => {
    // Jump to the leader's position, or a custom one
    let target = customTime ?? this.getLeaderTime();
    // For live this is the offset from the leading edge (negative)
    if (this.state.isLiveStream) {
      target = this.Player().getDuration() + (customTime ?? 0);
    }
    if (this.usingMovie()) {
      this.syncMovieToTime(target);
      return;
    }
    if (target >= 0 && target < Infinity) {
      this.Player().seekVideo(target);
    }
  };

  localPlay = async () => {
    if (!this.state.roomMedia) {
      return;
    }
    const canAutoplay = this.state.isAutoPlayable || (await testAutoplay());
    this.setState(
      { roomPaused: false, isAutoPlayable: canAutoplay },
      async () => {
        if (
          !this.state.isAutoPlayable ||
          (this.localStreamToPublish && !this.isLocalStreamAFile)
        ) {
          this.localSetMute(true, true);
        } else if (!this.userMuted) {
          this.localSetMute(false, true);
        }
        try {
          await this.Player().playVideo();
          if (this.state.autoplayBlocked) {
            this.setState({ autoplayBlocked: false });
          }
        } catch (e: any) {
          console.warn("playVideo notice:", e?.name, e?.message);
          if (e?.name === "NotAllowedError") {
            // Autoplay with sound was blocked by browser policy; mute and retry, and offer 1-tap unmute/sync
            this.localSetMute(true, true);
            this.setState({ autoplayBlocked: true });
            try {
              await this.Player().playVideo();
            } catch {
              this.setState({ autoplayBlocked: true });
            }
          }
        }
        // On Android Chrome, WebRTC shifts audio to earpiece — force back to
        // the loudspeaker as soon as the user has already interacted with the
        // page (required for setSinkId to succeed).
        const video = this.HTMLInterface.getVideoEl();
        if (video) {
          ensureLoudspeaker(video).catch(() => { });
        }
      },
    );
    try {
      postAndroidBridgeMessage("setVideoPlaying", { playing: true });
    } catch { }
  };

  localPause = () => {
    this.setState({ roomPaused: true }, async () => {
      this.Player().pauseVideo();
    });
    try {
      postAndroidBridgeMessage("setVideoPlaying", { playing: false });
    } catch { }
  };

  localSetMute = (muted: boolean, isAuto = false) => {
    if (!isAuto) {
      this.userMuted = muted;
    }
    this.Player().setMute(muted);
    this.refreshControls();
  };

  localSetVolume = (volume: number) => {
    this.Player().setVolume(volume);
    this.refreshControls();
  };

  localSubtitleModal = () => {
    // Native player uses subtitle modal.
    if (this.usingNative()) {
      this.setState({ isSubtitleModalOpen: true });
    }
  };

  roomSetPlaybackRate = (rate: number) => {
    if (!this.haveLock()) {
      this.showThrottledControlHint();
      return;
    }
    this.socket.emit("CMD:playbackRate", rate);
  };

  roomSetLoop = (loop: boolean) => {
    if (!this.haveLock()) {
      this.showThrottledControlHint();
      return;
    }
    this.socket.emit("CMD:loop", loop);
  };

  roomTogglePlay = () => {
    if (!this.haveLock()) {
      this.showThrottledControlHint();
      return;
    }
    if (this.isPauseDisabled()) {
      return;
    }
    const shouldPlay = this.Player().shouldPlay();
    const curTime = this.Player().getCurrentTime();
    if (shouldPlay) {
      this.socket.emit("CMD:play", { time: curTime });
      this.localPlay();
    } else {
      this.socket.emit("CMD:pause", { time: curTime });
      this.localPause();
      if (this.state.roomMedia && this.state.roomId) {
        this.savePlaybackTime(
          this.state.roomId,
          this.state.roomMedia,
          curTime,
          true,
        );
      }
    }
  };

  roomSeek = (time: number) => {
    if (!this.haveLock()) {
      // The server rejects CMD:seek without control permission; a local seek would desync us.
      this.showThrottledControlHint();
      return;
    }
    let target = time;
    target = Math.max(target, 0);

    // For remuxed streams (MKV -> MP4 with format=mp4 or server-remuxed containers),
    // seek directly in-memory when the target is already buffered/seekable; only reload
    // the stream with ?ss= when jumping outside the currently buffered range.
    const isRemuxed =
      this.state.roomMedia &&
      (this.state.roomMedia.includes("format=mp4") || this.streamIsRemuxed);
    let canSeekInMemory = false;
    if (isRemuxed && !this.transcoder) {
      const videoEl = this.HTMLInterface.getVideoEl();
      const streamOffset = this.HTMLInterface.getStreamOffset();
      const relTarget = target - streamOffset;
      try {
        if (videoEl && videoEl.seekable && videoEl.seekable.length > 0) {
          const seekableEnd = videoEl.seekable.end(videoEl.seekable.length - 1);
          if (relTarget >= 0 && relTarget <= seekableEnd - 1) {
            canSeekInMemory = true;
          }
        }
      } catch { }
    }
    if (isRemuxed && !canSeekInMemory) {
      const baseMedia = this.state.roomMedia
        .replace(/([?&])ss=[\d.]+&?/g, "$1")
        .replace(/[?&]$/, "");
      const separator = baseMedia.includes("?") ? "&" : "?";
      const newStreamUrl = `${baseMedia}${separator}ss=${Math.floor(target)}`;

      // Emit CMD:host to server, which will broadcast REC:host to all clients
      // The REC:host handler will reload the stream with the new ss parameter
      this.socket.emit("CMD:host", newStreamUrl);
      // Don't call localSeek here - REC:host handler will handle seeking after reload
    } else {
      // Direct seek (native stream or already-buffered range of remuxed stream)
      this.Player().seekVideo(target);
      const seekId = this.generateSeekId();
      this.lastSentSeekId = seekId;
      const toSend = { time: this.getRoomTSToSet(target), seekId };
      this.socket.emit("CMD:seek", toSend);
      if (this.state.roomMedia && this.state.roomId) {
        this.savePlaybackTime(
          this.state.roomId,
          this.state.roomMedia,
          target,
          this.state.roomPaused,
        );
      }
    }
  };

  getRoomTSToSet = (time: number) => {
    let target = time;
    // In live case, can't just send video time because clients may have different durations
    // Take the passed time and compute the offset from the end time (negative)
    // Each client should use this value to compute the time to set when starting playback
    if (this.state.isLiveStream) {
      target = time - this.Player().getDuration();
    }
    // Otherwise just return the time
    return target;
  };

  // Generate a unique seekId for tracking seek requests
  private generateSeekId = () => `seek-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  onFullScreenChange = () => {
    // Check both standard and webkit-prefixed (Android Chrome/WebView)
    const fs = Boolean(document.fullscreenElement || (document as any).webkitFullscreenElement);
    if (!fs) {
      try {
        (window.screen.orientation as any)?.unlock?.();
      } catch (_) { }
      if (window.history.state?.wp_fullscreen && !this.ignoreNextPopState) {
        this.ignoreNextPopState = true;
        window.history.back();
      }
    }
    this.setState({ fullScreen: fs });
    // Keep the device orientation in sync when fullscreen ends from outside.
    this.nativeFullscreenOrientation(fs);
    setTimeout(() => this.chatRef.current?.scrollToBottom(), 100);
  };

  onKeydown = (e: any) => {
    if (!document.activeElement || document.activeElement.tagName === "BODY") {
      const key = String(e.key || "");
      const lower = key.toLowerCase();
      if (key === " " || lower === "k") {
        e.preventDefault();
        if (!this.haveLock()) {
          this.showThrottledControlHint();
          return;
        }
        this.roomTogglePlay();
      } else if (key === "ArrowRight" || lower === "l") {
        e.preventDefault();
        if (!this.haveLock()) {
          this.showThrottledControlHint();
          return;
        }
        this.roomSeek(this.Player().getCurrentTime() + 10);
      } else if (key === "ArrowLeft" || lower === "j") {
        e.preventDefault();
        if (!this.haveLock()) {
          this.showThrottledControlHint();
          return;
        }
        this.roomSeek(this.Player().getCurrentTime() - 10);
      } else if (key === "<" || key === ">") {
        if (!this.haveLock()) {
          this.showThrottledControlHint();
          return;
        }
        const curRate = this.Player().getPlaybackRate() || 1;
        const nextRate = key === ">" ? Math.min(2, curRate + 0.25) : Math.max(0.5, curRate - 0.25);
        this.roomSetPlaybackRate(nextRate);
      } else if (key === "ArrowUp") {
        e.preventDefault();
        this.localSetVolume(Math.min(1, (this.Player().getVolume() ?? 1) + 0.05));
      } else if (key === "ArrowDown") {
        e.preventDefault();
        this.localSetVolume(Math.max(0, (this.Player().getVolume() ?? 1) - 0.05));
      } else if (lower === "t") {
        this.localFullScreen(false);
      } else if (lower === "f") {
        this.localFullScreen(true);
      } else if (lower === "m") {
        this.localToggleMute();
      }
    }
  };

  private hasInitializedViewMode = false;

  setViewMode = (mode: "chat" | "movie") => {
    if (mode === "chat" && this.state.fullScreen) {
      this.exitFullScreen();
    }
    const cleanRoom = (this.state.roomId || "").replace(/^\//, "");
    try {
      if (cleanRoom) {
        window.sessionStorage.setItem(`wp_view_mode_${cleanRoom}`, mode);
      }
    } catch { }
    if (mode === "chat") {
      this.setState({
        viewMode: "chat",
        currentTab: "chat",
        unreadCount: 0,
        desktopSidebarTab: "chat",
      });
      this.socket?.emit("CMD:chatSeen");
    } else {
      this.setState({
        viewMode: "movie",
        showMovieStartedPill: false,
      });
    }
  };

  renderMovieStartedPill = () => {
    if (
      this.state.viewMode !== "chat" ||
      !this.state.showMovieStartedPill ||
      !this.state.roomMedia
    ) {
      return null;
    }
    return (
      <div className={styles.movieStartedPill} role="status">
        <button
          type="button"
          className={styles.movieStartedBtn}
          onClick={() => this.setViewMode("movie")}
        >
          <span className={styles.miniPlayerDotPlaying} />
          <span>Movie started • Switch to Movie</span>
        </button>
        <button
          type="button"
          className={styles.movieStartedDismiss}
          onClick={() => this.setState({ showMovieStartedPill: false })}
          title="Dismiss"
          aria-label="Dismiss movie notification"
        >
          <WPIconClose size={12} />
        </button>
      </div>
    );
  };

  renderMiniPlayerBar = () => {
    if (this.state.viewMode !== "chat" || !this.state.roomMedia) {
      return null;
    }
    const title =
      this.state.detectedMediaName ||
      this.getMediaDisplayName(this.state.roomMedia) ||
      "Playing media";
    const isMuted = Boolean(this.Player()?.isMuted());
    const isPlaying = !this.state.roomPaused;
    return (
      <div className={styles.miniPlayerBar} data-testid="mini-player-bar">
        <div className={styles.miniPlayerLeft}>
          <span
            className={
              isPlaying
                ? styles.miniPlayerDotPlaying
                : styles.miniPlayerDotPaused
            }
            title={isPlaying ? "Playing" : "Paused"}
          />
          <span className={styles.miniPlayerTitle} title={title}>
            {title}
          </span>
        </div>
        <div className={styles.miniPlayerActions}>
          {this.haveLock() && (
            <button
              type="button"
              className={styles.miniPlayerIconBtn}
              onClick={this.roomTogglePlay}
              title={isPlaying ? "Pause" : "Play"}
              aria-label={isPlaying ? "Pause" : "Play"}
            >
              {isPlaying ? <WPIconPause size={14} /> : <WPIconPlay size={14} />}
            </button>
          )}
          <button
            type="button"
            className={styles.miniPlayerIconBtn}
            onClick={this.localToggleMute}
            title={isMuted ? "Unmute" : "Mute"}
            aria-label={isMuted ? "Unmute" : "Mute"}
          >
            {isMuted ? (
              <WPIconVolumeOff size={14} />
            ) : (
              <WPIconVolumeOn size={14} />
            )}
          </button>
          <button
            type="button"
            className={styles.miniPlayerExpandBtn}
            onClick={() => this.setViewMode("movie")}
            title="Switch to Movie mode"
          >
            <WPIconVideo size={13} />
            <span>Movie</span>
          </button>
        </div>
      </div>
    );
  };

  isChatActuallyVisible = (): boolean => {
    if (this.state.fullScreen) return false;
    if (this.state.isMobileView) {
      const isLand =
        typeof window !== "undefined"
          ? window.innerWidth > window.innerHeight
          : this.state.isLandscape;
      if (isLand && this.state.viewMode === "movie") return false;
      return this.state.currentTab === "chat";
    }
    if (this.state.viewMode === "chat") {
      return (this.state.desktopSidebarTab ?? "chat") === "chat";
    }
    return Boolean(
      this.state.showChatColumn &&
      (this.state.desktopSidebarTab ?? "chat") === "chat",
    );
  };

  ignoreNextPopState = false;
  private lastBackPressAt = 0;

  ensureRoomHistoryGuard = () => {
    if (
      typeof window !== "undefined" &&
      !window.history.state?.wp_room_guard &&
      !window.history.state?.wp_fullscreen
    ) {
      try {
        window.history.pushState({ wp_room_guard: true }, "");
      } catch (_) { }
    }
  };

  handleNativeBackExitFullscreen = () => {
    if (this.state.fullScreen) {
      this.exitFullScreen(true);
    }
  };

  /**
   * Layered Back handler inside an active WatchParty room.
   * Steps back inside Movie Finder / drawers / modals / tabs before
   * preventing accidental room exit on mobile back / gesture swipe.
   */
  handleRoomBackPress = (): "handled" | "stay-in-room" => {
    if (this.state.fullScreen) {
      this.exitFullScreen(true);
      return "handled";
    }

    const backEvent = new CustomEvent("dipkri-back", { cancelable: true });
    window.dispatchEvent(backEvent);
    if (backEvent.defaultPrevented) {
      return "handled";
    }

    if (this.state.isEndPartyModalOpen) {
      this.setState({ isEndPartyModalOpen: false });
      return "handled";
    }
    if (this.state.isAppDownloadModalOpen) {
      this.setState({ isAppDownloadModalOpen: false });
      return "handled";
    }
    if (this.state.isSubtitleModalOpen) {
      this.setState({ isSubtitleModalOpen: false });
      return "handled";
    }
    if (this.state.isFileShareModalOpen) {
      this.setState({ isFileShareModalOpen: false });
      return "handled";
    }
    if (this.state.isScreenShareModalOpen) {
      this.setState({ isScreenShareModalOpen: false });
      return "handled";
    }
    if (this.state.isMultiSelectModalOpen) {
      this.setState({ isMultiSelectModalOpen: false });
      return "handled";
    }
    if (this.state.settingsModalOpen) {
      this.setState({ settingsModalOpen: false });
      return "handled";
    }

    if (this.state.isMobileView && !this.state.isLandscape && this.state.currentTab !== "chat") {
      this.setState({ currentTab: "chat", unreadCount: 0 });
      this.socket?.emit("CMD:chatSeen");
      setTimeout(() => this.chatRef.current?.scrollToBottom(), 80);
      return "handled";
    }

    const activeTag = document.activeElement?.tagName;
    if (this.state.isKeyboardOpen || this.state.isTyping || activeTag === "INPUT" || activeTag === "TEXTAREA") {
      try {
        (document.activeElement as HTMLElement)?.blur?.();
      } catch { }
      this.setState({ isKeyboardOpen: false, isTyping: false });
      return "handled";
    }

    return "stay-in-room";
  };

  handlePopState = (e?: PopStateEvent) => {
    if (this.ignoreNextPopState) {
      this.ignoreNextPopState = false;
      return;
    }
    if (this.state.fullScreen) {
      this.exitFullScreen(false);
      return;
    }
    const res = this.handleRoomBackPress();
    if (res === "handled") {
      if (!e?.state?.wp_room_guard) {
        try {
          window.history.pushState({ wp_room_guard: true }, "");
        } catch (_) { }
      }
      return;
    }
    const now = Date.now();
    if (now - this.lastBackPressAt > 2500) {
      this.lastBackPressAt = now;
      this.setState({ warningMessage: "Press Back again to leave the room." });
      if (!e?.state?.wp_room_guard) {
        try {
          window.history.pushState({ wp_room_guard: true }, "");
        } catch (_) { }
      }
      return;
    }
    (window as any).__dipkriLeavingRoom = true;
    window.location.assign("/?home=1");
  };

  exitFullScreen = (handleHistory: boolean = true) => {
    this.nativeFullscreenOrientation(false);
    const hadNativeFs = Boolean(
      document.fullscreenElement || (document as any).webkitFullscreenElement,
    );
    try {
      if (hadNativeFs) {
        const exit =
          document.exitFullscreen?.bind(document) ||
          (document as any).webkitExitFullscreen?.bind(document);
        exit?.()?.catch(() => { });
      }
    } catch (_) { }
    try {
      (window.screen.orientation as any)?.unlock?.();
    } catch (_) { }
    if (handleHistory && !hadNativeFs && window.history.state?.wp_fullscreen) {
      this.ignoreNextPopState = true;
      window.history.back();
    }
    this.setState({ fullScreen: false });
  };

  enterFullScreen = (bVideoOnly: boolean = true) => {
    const videoParent = document.getElementById("leftVideoParent");
    const container = bVideoOnly ? (videoParent || document.body) : document.body;

    this.setState({ fullScreen: true });
    this.nativeFullscreenOrientation(true);

    if (this.state.isMobileView) {
      try {
        window.history.pushState({ wp_fullscreen: true }, "");
      } catch (_) { }
      try {
        (window.screen.orientation as any)?.lock?.("landscape").catch(() => { });
      } catch (_) { }
    }

    try {
      const req =
        (container as any).requestFullscreen?.bind(container) ||
        (container as any).webkitRequestFullscreen?.bind(container);
      Promise.resolve(req?.())
        .then(() => {
          if (this.state.isMobileView) {
            try {
              (window.screen.orientation as any)?.lock?.("landscape").catch(() => { });
            } catch (_) { }
          }
        })
        .catch((err: any) => {
          console.warn("Fullscreen request handled with CSS fallback:", err);
        });
    } catch (err) {
      console.warn("enterFullScreen threw:", err);
    }
  };

  localFullScreen = (bVideoOnlyOrFs?: boolean) => {
    const isCurrentlyFs = Boolean(
      this.state.fullScreen ||
      document.fullscreenElement ||
      (document as any).webkitFullscreenElement
    );

    if (isCurrentlyFs) {
      this.exitFullScreen();
    } else {
      const bVideoOnly = bVideoOnlyOrFs !== false;
      this.enterFullScreen(bVideoOnly);
    }
  };

  localToggleMute = () => {
    this.localSetMute(!this.Player().isMuted());
  };

  terminateRoom = () => {
    this.setState({ isEndPartyModalOpen: true });
  };

  executeTerminateRoom = () => {
    (window as any).__dipkriLeavingRoom = true;
    // Drop any reconnect UI so it cannot stack on top of the recap card.
    this.clearReconnectOverlay();
    this.setState({ overlayMsg: "", errorMessage: "" });
    const watchSeconds = Math.max(
      1,
      Math.round((Date.now() - this.sessionStartedAt) / 1000),
    );
    let topEmoji = "🔥";
    let topCount = 0;
    Object.entries(this.sessionReactionCounts).forEach(([emoji, cnt]) => {
      if (cnt > topCount) {
        topCount = cnt;
        topEmoji = emoji;
      }
    });
    const recapData = {
      title: this.getMediaDisplayName(this.state.roomMedia) || "Watch Party",
      watchSeconds,
      topEmoji: topCount > 0 ? topEmoji : "—",
      reactionCount: this.sessionReactionTotal,
      hotMomentsCount: this.state.hotMoments.length,
      participantsCount: Math.max(
        this.sessionMaxParticipants,
        this.state.participants.length,
        1,
      ),
    };
    this.setState({
      isEndPartyModalOpen: false,
      isRecapModalOpen: true,
      recapCopied: false,
      recapData,
    });
    this.getActiveVideoChat()?.stopWebRTC();
    this.nativeFullscreenOrientation(false);
    this.nativeResetCache();
    const cleanId = this.state.roomId?.replace(/^\//, "");
    try {
      this.socket?.emit("CMD:terminateRoom");
      const uid = this.context.user?.uid;
      Promise.resolve(this.context.user?.getIdToken?.())
        .catch(() => undefined)
        .then((token) =>
          fetch(`${serverPath}/terminateRoom`, {
            method: "POST",
            keepalive: true,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              roomId: cleanId,
              hostToken: cleanId ? localStorage.getItem(`wp_host_${cleanId}`) || "" : "",
              uid,
              token,
            }),
          }),
        )
        .catch(() => { });
      desktopRoomEnd(cleanId);
      localStorage.removeItem("wp_last_room");
      localStorage.removeItem("wp_active_party");
      if (cleanId) localStorage.removeItem(`wp_playback_${cleanId}`);
    } catch { }
  };

  canStreamTorrent = (): boolean => {
    return true;
  };

  roomSetMedia = (value: string) => {
    if (!this.haveLock()) {
      this.showThrottledControlHint();
      return;
    }
    const resolved = resolveMediaUrl(value);
    if (
      (isMagnet(resolved) || resolved.includes("/stream?torrent=")) &&
      !this.canStreamTorrent()
    ) {
      this.setState({ isAppDownloadModalOpen: true });
      return;
    }
    // New media: the previous torrent's chunks are dead weight on the device.
    this.nativeResetCache();
    this.socket.emit("CMD:host", resolved);
  };

  /** APK shell only: drop downloaded torrent chunks so the cache stays small. */
  nativeResetCache = () => {
    try {
      postAndroidBridgeMessage("clearCache");
    } catch (e) {
      // web build: nothing to clean
    }
  };

  /** APK shell only: fullscreen really rotates the phone, like a video app. */
  nativeFullscreenOrientation = (fullscreen: boolean) => {
    try {
      postAndroidBridgeMessage("setFullscreenOrientation", { fullscreen });
    } catch (e) {
      // web build: orientation is the browser's business
    }
  };

  setConvertEnabled = (convertEnabled: boolean) => {
    window.localStorage.setItem(
      "dipkri-convert",
      convertEnabled ? "1" : "0",
    );
    this.setState({ convertEnabled });
  };

  roomPlaylistPlay = (index: number) => {
    if (!this.haveLock()) {
      this.showThrottledControlHint();
      return;
    }
    this.roomSetMedia(this.state.playlist[index]?.url);
    this.roomPlaylistDelete(index);
  };

  roomPlaylistAdd = (value: string) => {
    if (!this.haveLock()) {
      this.showThrottledControlHint();
      return;
    }
    this.socket.emit("CMD:playlistAdd", value);
  };

  roomPlaylistMove = (index: number, toIndex: number) => {
    if (!this.haveLock()) {
      this.showThrottledControlHint();
      return;
    }
    this.socket.emit("CMD:playlistMove", { index, toIndex });
  };

  roomPlaylistDelete = (index: number) => {
    if (!this.haveLock()) {
      this.showThrottledControlHint();
      return;
    }
    this.socket.emit("CMD:playlistDelete", index);
  };

  private nameEmitTimer?: ReturnType<typeof setTimeout>;

  updateName = (name: string) => {
    this.setState({ myName: name });
    window.localStorage.setItem("dipkri-username", name);
    if (this.nameEmitTimer) clearTimeout(this.nameEmitTimer);
    this.nameEmitTimer = setTimeout(() => {
      this.socket?.emit("CMD:name", name);
      this.nameEmitTimer = undefined;
    }, 250);
  };

  updatePicture = (url: string) => {
    this.setState({ myPicture: url });
    this.socket.emit("CMD:picture", url);
  };

  updateUid = async (user: firebase.User) => {
    const uid = user.uid;
    const token = await user.getIdToken();
    this.socket.emit("CMD:uid", { uid, token });
  };

  getMediaDisplayName = (input?: string) => {
    if (!input) {
      return "";
    }
    if (isMovie(input)) {
      const info = parseMovieUrl(input);
      if (info) {
        if (info.type === "tv" && info.season && info.episode) {
          return `📺 ${info.title} (S${info.season} E${info.episode})`;
        }
        return `🎬 ${info.title}`;
      }
      return "🎬 Movie Stream";
    }
    // If input is YouTube, return YouTube video title if detected or input
    if (this.usingYoutube() || input.includes("youtube.com") || input.includes("youtu.be")) {
      const ytData = this.YouTubeInterface.getVideoData?.();
      if (ytData?.title) {
        return ytData.title;
      }
      if (
        this.state?.detectedMediaName &&
        !this.state.detectedMediaName.includes("720p") &&
        !this.state.detectedMediaName.includes("1080p") &&
        !this.state.detectedMediaName.includes("BluRay")
      ) {
        return this.state.detectedMediaName;
      }
      return input;
    }
    // Only return detectedMediaName if input is actually the torrent stream
    if (this.state?.detectedMediaName && (input.includes("/stream?torrent=") || isMagnet(input))) {
      return this.state.detectedMediaName;
    }
    if (input.startsWith("screenshare://")) {
      const sharer = this.state.participants.find((user) => user.isScreenShare);
      return this.state.nameMap[sharer?.id ?? ""] + "'s screen";
    }
    if (input.startsWith("fileshare://")) {
      const sharer = this.state.participants.find((user) => user.isScreenShare);
      return this.state.nameMap[sharer?.id ?? ""] + "'s file";
    }
    if (input.startsWith("vbrowser://")) {
      return "Virtual Browser" + (this.state.isVBrowserLarge ? "+" : "");
    }
    const dnMatch = input.match(/[?&]dn=([^&]+)/i);
    if (dnMatch) {
      try {
        let name = decodeURIComponent(dnMatch[1].replace(/\+/g, " "));
        if (name.includes("%")) {
          try { name = decodeURIComponent(name); } catch { }
        }
        if (/s\d+e\d+/i.test(name)) {
          return `📺 ${name}`;
        }
        return `🎬 ${name}`;
      } catch { }
    }
    if (isMagnet(input)) {
      const magnetParsed = new URLSearchParams(input.replace(/^magnet:\?/, ""));
      const dn = magnetParsed.get("dn");
      const index = magnetParsed.get("fileIndex");
      return (
        (dn ? decodeURIComponent(dn.replace(/\+/g, " ")) : "Torrent") +
        (index != null ? ` (file ${index})` : "")
      );
    }
    if (input.includes("/stream?torrent=")) {
      try {
        const search = new URL(
          input,
          typeof window !== "undefined" ? window.location.origin : "http://localhost",
        ).search;
        const searchParsed = new URLSearchParams(search);
        const magnetUrl = searchParsed.get("torrent") ?? "";
        const magnetParsed = new URLSearchParams(magnetUrl.replace(/^magnet:\?/, ""));
        const dn = magnetParsed.get("dn") ?? searchParsed.get("dn");
        const index = searchParsed.get("fileIndex");
        if (dn) {
          return decodeURIComponent(dn.replace(/\+/g, " ")) + (index != null ? ` (file ${index})` : "");
        }
      } catch { }
    }
    if (input.includes("/proxy") || input.includes("displayName=")) {
      try {
        const urlParsed = new URL(input, window.location.origin);
        const displayName = urlParsed.searchParams.get("displayName");
        if (displayName) {
          return displayName;
        }
      } catch {}
    }
    return input;
  };

  setLoadingFalse = () => {
    this.setState({ loading: false, startupStage: null });
  };

  getLeaderId = (): string | undefined => {
    if (
      this.state.controller &&
      Number.isFinite(this.state.tsMap[this.state.controller])
    ) {
      return this.state.controller;
    }
    if (
      this.state.hostClientId &&
      Number.isFinite(this.state.tsMap[this.state.hostClientId])
    ) {
      return this.state.hostClientId;
    }
    const sharer = this.state.participants.find(
      (p) => p.isScreenShare && Number.isFinite(this.state.tsMap[p.id]),
    );
    if (sharer) {
      return sharer.id;
    }
    if (this.state.participants.length <= 2) {
      const hostParticipant = this.state.participants.find((p) =>
        Number.isFinite(this.state.tsMap[p.id]),
      );
      if (hostParticipant) {
        return hostParticipant.id;
      }
    }
    return undefined;
  };

  getLeaderTime = () => {
    const leaderId = this.getLeaderId();
    if (leaderId && Number.isFinite(this.state.tsMap[leaderId])) {
      return this.state.tsMap[leaderId];
    }
    const values = Object.values(this.state.tsMap).filter(Number.isFinite);
    if (!values.length) {
      if (
        typeof this.state.roomVideoTS === "number" &&
        this.state.roomVideoTS > 0
      ) {
        return this.state.roomVideoTS;
      }
      const saved = this.getSavedPlaybackTime(
        this.state.roomId,
        this.state.roomMedia,
      );
      if (saved > 0) {
        return saved;
      }
      return 0;
    }
    if (this.state.participants.length > 2) {
      return calculateMedian(values);
    }
    return Math.max(...values);
  };

  onVideoEnded = (url: string) => {
    try {
      postAndroidBridgeMessage("setVideoPlaying", { playing: false });
    } catch { }
    this.localPause();
    // check if looping is on, if so set time back to 0 and restart
    if (this.state.roomLoop) {
      this.localSeek(0);
      this.localPlay();
      return;
    }
    if (this.state.playlist.length) {
      // Pass the url of the video at the time this video was started
      this.socket.emit("CMD:playlistNext", url);
      return;
    }
    // Play next fileIndex
    const re = /&fileIndex=(\d+)$/;
    const match = re.exec(this.state.roomMedia);
    if (match) {
      const fileIndex = match[1];
      const nextNum = Number(fileIndex) + 1;
      const nextUrl = this.state.roomMedia.replace(
        /&fileIndex=(\d+)$/,
        `&fileIndex=${nextNum}`,
      );
      this.roomSetMedia(nextUrl);
    }
  };

  refreshControls = () => {
    this.setState({ controlsTimestamp: Date.now() });
  };

  setSettingsModalOpen = (settingsModalOpen: boolean) => {
    this.setState({ settingsModalOpen });
  };

  cycleAudioBoost = () => {
    const current = this.state.audioBoost || 100;
    const next = current === 100 ? 150 : current === 150 ? 200 : 100;
    this.setState({ audioBoost: next });
    setPlayerSettings({ audioBoost: next });
    audioEnhancer.setBoost(next);
  };

  copyRoomLink = () => {
    if (typeof window !== "undefined") {
      navigator.clipboard
        ?.writeText(window.location.href)
        .then(() => {
          this.setState({ copiedLink: true });
          setTimeout(() => this.setState({ copiedLink: false }), 2000);
        })
        .catch(() => {});
    }
  };

  render() {
    const sharer = this.state.participants.find((p) => p.isScreenShare);
    const playlist = this.state.playlist;
    const currentVideoTime = this.usingMovie()
      ? (this.movieCurrentTime || 0)
      : this.Player().getCurrentTime();
    const isBehind =
      !this.state.isLiveStream &&
      !this.playingScreenShare() &&
      !this.playingFileShare() &&
      Boolean(this.getLeaderTime()) &&
      Number.isFinite(this.getLeaderTime()) &&
      this.getLeaderTime() > 0 &&
      this.getLeaderTime() - currentVideoTime > 10;
    const onSyncAction = () => {
      if (this.state.isLiveStream) {
        this.roomSeek(this.Player().getDuration());
      } else {
        this.localSeek();
      }
    };
    const isReloadedLocalFileShare =
      this.playingFileShare() &&
      !this.localStreamToPublish &&
      Boolean(this.state.roomMedia?.includes(clientId));
    const hasFatalError = Boolean(
      this.state.streamError ||
        this.state.nonPlayableMedia ||
        this.state.nonPlayableTorrentWeb ||
        isReloadedLocalFileShare,
    );
    const isAutoplayBlocked = Boolean(
      this.state.roomMedia && this.state.autoplayBlocked && !hasFatalError,
    );
    const isTorrentWaiting = Boolean(
      this.state.roomMedia &&
        !this.state.nonPlayableMedia &&
        (isMagnet(this.state.roomMedia) ||
          this.state.roomMedia.includes("torrent=")) &&
        !this.state.isLiveStream &&
        !this.state.roomPaused &&
        this.Player().getDuration() === 0,
    );
    const isUnifiedBuffering = Boolean(
      !hasFatalError &&
        !isAutoplayBlocked &&
        !this.state.isLiveStream &&
        !this.usingMovie() &&
        (this.state.loading ||
          Boolean(this.state.startupStage) ||
          isTorrentWaiting),
    );
    const isIntermissionActive = Boolean(
      this.state.roomMedia &&
        this.state.intermission?.active &&
        !hasFatalError &&
        !isAutoplayBlocked &&
        !isUnifiedBuffering,
    );
    const isEmptyMedia = Boolean(
      !this.state.roomMedia && !hasFatalError && !isUnifiedBuffering,
    );
    const hideCenterControls = Boolean(
      hasFatalError ||
        isAutoplayBlocked ||
        isUnifiedBuffering ||
        isIntermissionActive ||
        !this.state.roomMedia,
    );
    const unifiedBufferingText = !this.state.roomMedia
      ? "Loading..."
      : this.state.total > 0
        ? `Buffering ${this.formatDownloadPercent()}%`
        : this.state.startupStage
          ? this.state.startupStage
          : isMovieStream(this.state.roomMedia)
            ? "Connecting to stream..."
            : this.playingVBrowser()
              ? "Launching virtual browser..."
              : isTorrentWaiting
                ? "Loading stream…"
                : "Loading stream...";

    const controls = this.state.isNativePip ? null : (
      <Controls
        key={this.state.roomMedia || "controls"}
        hideCenterControls={hideCenterControls}
        video={this.state.roomMedia}
        paused={this.state.roomPaused}
        roomPlaybackRate={this.state.roomPlaybackRate}
        isLiveStream={this.state.isLiveStream}
        muted={this.Player().isMuted()}
        volume={this.Player().getVolume()}
        subtitled={this.Player().isSubtitled()}
        currentTime={this.Player().getCurrentTime()}
        duration={this.Player().getDuration()}
        disabled={!this.haveLock()}
        onDisabledControlAttempt={this.showThrottledControlHint}
        leaderTime={this.hasDuration() ? this.getLeaderTime() : undefined}
        isPauseDisabled={this.isPauseDisabled()}
        playbackRate={this.Player().getPlaybackRate()}
        isYouTube={this.usingYoutube()}
        timeRanges={this.Player().getTimeRanges()}
        loop={this.state.roomLoop}
        roomSetLoop={this.roomSetLoop}
        roomTogglePlay={this.roomTogglePlay}
        roomSeek={this.roomSeek}
        roomSetPlaybackRate={this.roomSetPlaybackRate}
        isFullScreen={this.state.fullScreen}
        localFullScreen={this.localFullScreen}
        localToggleMute={this.localToggleMute}
        localSubtitleModal={this.localSubtitleModal}
        localSetVolume={this.localSetVolume}
        localSeek={this.localSeek}
        localSetSubtitleMode={(
          mode?: TextTrackMode,
          trackIndexOrLang?: number | string,
          trackIndex?: number,
        ) => {
          this.Player().setSubtitleMode(
            mode,
            trackIndex ?? trackIndexOrLang,
          );
          this.setState({ controlsTimestamp: Date.now() });
        }}
        roomPlaylistPlay={this.roomPlaylistPlay}
        playlist={this.state.playlist}
        chat={this.state.chat}
        nameMap={this.state.nameMap}
        pictureMap={this.state.pictureMap}
        socket={this.socket}
        getMediaDisplayName={this.getMediaDisplayName}
        isChatDisabled={this.state.isChatDisabled}
        owner={this.state.owner}
        roomLock={this.state.roomLock}
        chatRef={this.chatRef}
        onOpenSettings={() => this.setState({ settingsModalOpen: true })}
        showChatColumn={this.state.showChatColumn}
        isMobileView={this.state.isMobileView}
        currentTab={this.state.currentTab}
        clientId={clientId}
        myName={this.state.myName}
        roomSubtitle={this.state.roomSubtitle}
        unreadCount={this.state.unreadCount}
        onClearUnread={() => this.setState({ unreadCount: 0 })}
        participants={this.state.participants}
        onJoinVideo={() => this.getActiveVideoChat()?.setupWebRTC()}
        onLeaveVideo={() => this.getActiveVideoChat()?.stopWebRTC()}
        onToggleVideo={() => this.getActiveVideoChat()?.toggleVideoWebRTC()}
        onToggleAudio={() => this.getActiveVideoChat()?.toggleAudioWebRTC()}
        isVideoMuted={!this.getActiveVideoChat()?.getVideoWebRTC()}
        isAudioMuted={!this.getActiveVideoChat()?.getAudioWebRTC()}
        downloaded={this.state.downloaded}
        total={this.state.total}
        speed={this.state.speed}
        connections={this.state.connections}
        downloadPercent={this.getDownloadPercent()}
        bufferedSeconds={this.getPlayerBufferStats().bufferedSeconds}
        serverPercent={this.getServerDownloadPercent()}
        convertProgress={this.state.convertProgress}
        isMovie={this.isAnyMovie()}
        movieServer={parseMovieUrl(this.state.roomMedia)?.server || "vidlink"}
        hotMoments={this.state.hotMoments}
        onStartIntermission={(dur) =>
          this.socket?.emit("CMD:intermission", {
            action: "start",
            durationSec: dur,
          })
        }
        onSelectMovieServer={this.switchMovieServer}
        onOpenMovieModal={this.openMovieModal}
        onScreenLockChange={(locked) => this.setState({ isScreenLocked: locked })}
      />
    );
    const renderPlayerBox = (isMobileLayout: boolean) => (
      <div
        className={`${styles.playerContainer} ${this.state.fullScreen ? styles.playerContainerFullscreen : ""
          }`}
        id="leftVideoParent"
        style={
          this.state.isNativePip
            ? {
                position: "fixed",
                inset: 0,
                zIndex: 99999,
                width: "100vw",
                height: "100dvh",
                minHeight: "100dvh",
                maxHeight: "100dvh",
                borderRadius: 0,
                background: "#000",
              }
            : this.state.fullScreen
              ? { width: "100vw", height: "100dvh", minHeight: "100dvh", maxHeight: "100dvh", borderRadius: 0 }
              : isMobileLayout
                ? { minHeight: "100%", height: "100%", borderRadius: 0 }
                : undefined
        }
      >
        {(isUnifiedBuffering ||
          (this.state.nonPlayableMedia && !this.state.streamError) ||
          isEmptyMedia) &&
          !this.state.isLiveStream &&
          !this.usingMovie() && (
            <div
              id="loader"
              className={`${styles.videoContent} ${styles.flexCenter}`}
            >
              {this.state.nonPlayableMedia && !this.state.streamError ? (
                <Alert
                  color="gray"
                  title="It doesn't look like this is a media file!"
                >
                  Maybe you meant to launch a VBrowser if you're
                  trying to visit a web page?
                </Alert>
              ) : isUnifiedBuffering ? (
                <div className={styles.bufferingOverlay}>
                  <Loader size={14} color="gray" />
                  <span className={styles.bufferingTitle}>
                    {unifiedBufferingText}
                  </span>
                </div>
              ) : isEmptyMedia ? (
                <Alert
                  color="gray"
                  variant="light"
                  title="You're not watching anything!"
                  styles={{
                    root: {
                      background: "rgba(18, 18, 23, 0.92)",
                      border: "1px solid rgba(255, 255, 255, 0.16)",
                      backdropFilter: "blur(12px)",
                    },
                    title: {
                      color: "#f4f4f5",
                    },
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <Button
                        size="compact-sm"
                        color="gray"
                        leftSection={<WPIconPlay size={14} />}
                        onClick={() => this.openMovieModal()}
                      >
                        Select Movie
                      </Button>
                      <Button
                        size="compact-sm"
                        variant="light"
                        color="gray"
                        leftSection={<WPIconFile size={14} />}
                        onClick={this.pasteLinkFromClipboard}
                      >
                        Paste Link
                      </Button>
                    </div>
                  </div>
                </Alert>
              ) : null}
            </div>
          )}
        <iframe
          style={{
            display:
              this.usingYoutube() && !this.state.loading
                ? "block"
                : "none",
          }}
          title="YouTube"
          id="leftYt"
          className={styles.videoContent}
          allowFullScreen
          frameBorder="0"
          allow="autoplay; encrypted-media"
          src="https://www.youtube.com/embed/?enablejsapi=1&controls=0&rel=0"
        />
        {this.playingVBrowser() && this.getVBrowserHost() && (
          <React.Suspense fallback={null}>
            <VBrowser
              username={this.state.nameMap[getOrCreateClientId()] || getOrCreateClientId()}
              password={this.getVBrowserPass()}
              hostname={this.getVBrowserHost()}
              controlling={this.haveLock()}
              resolution={this.state.vBrowserResolution}
              setResolution={(res) => this.setState({ vBrowserResolution: res })}
              quality={this.state.vBrowserQuality}
              setQuality={(q) => this.setState({ vBrowserQuality: q })}
              doPlay={this.localPlay}
              isMobile={isMobileLayout}
            />
          </React.Suspense>
        )}
        {this.usingMovie() && (
          <div
            style={{
              position: "relative",
              width: "100%",
              height: "100%",
              minHeight: isMobileLayout ? "260px" : "480px",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <iframe
              id="leftMovie"
              key={`${this.state.roomMedia}_${this.movieSyncKey}`}
              title="Movie Player"
              style={{
                width: "100%",
                height: "100%",
                flex: 1,
                minHeight: isMobileLayout ? "260px" : "480px",
                border: "none",
                borderRadius: isMobileLayout ? "0" : "12px",
                backgroundColor: "#000",
              }}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
              allowFullScreen
              src={this.getMovieUrl()}
              onLoad={() => {
                this.setLoadingFalse();
                this.setState({ nonPlayableMedia: false });
              }}
            />
            {/* Audio Autoplay Unmute Helper for Web Iframes */}
            <div
              style={{
                position: "absolute",
                top: 10,
                left: 10,
                zIndex: 20,
                background: "rgba(15, 23, 42, 0.85)",
                backdropFilter: "blur(10px)",
                border: "1px solid rgba(255, 255, 255, 0.16)",
                borderRadius: 20,
                padding: "4px 12px",
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11,
                color: "#cbd5e1",
                pointerEvents: "none",
                userSelect: "none",
              }}
            >
              <span>🔊</span>
              <span>Click player to unmute if silent</span>
            </div>
            {/* Playback Paused Overlay */}
            {this.state.roomPaused && (
              <div
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  height: "100%",
                  background: "rgba(10, 12, 22, 0.35)",
                  backdropFilter: "blur(2px)",
                  WebkitBackdropFilter: "blur(2px)",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  zIndex: 15,
                  pointerEvents: "none",
                }}
              >
                <div
                  style={{
                    background: "rgba(15, 23, 42, 0.88)",
                    backdropFilter: "blur(12px)",
                    WebkitBackdropFilter: "blur(12px)",
                    border: "1px solid rgba(255, 255, 255, 0.18)",
                    borderRadius: 20,
                    padding: "16px 24px",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    boxShadow: "0 12px 36px rgba(0, 0, 0, 0.7)",
                    cursor: this.haveLock() ? "pointer" : "default",
                    pointerEvents: this.haveLock() ? "auto" : "none",
                  }}
                  onClick={this.roomTogglePlay}
                >
                  <div
                    style={{
                      width: 54,
                      height: 54,
                      borderRadius: "50%",
                      background:
                        "#27272a, rgba(255, 255, 255, 0.24))",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      boxShadow: "0 0 25px rgba(255, 255, 255, 0.24)",
                      marginBottom: 10,
                    }}
                  >
                    <WPIconPlay size={28} color="#fff" />
                  </div>
                  <div
                    style={{
                      color: "#fff",
                      fontSize: 16,
                      fontWeight: 700,
                      letterSpacing: "-0.3px",
                    }}
                  >
                    Playback Paused
                  </div>
                  <div style={{ color: "#94a3b8", fontSize: 12, marginTop: 4, textAlign: "center" }}>
                    {this.haveLock()
                      ? "Tap here to Resume room or touch player directly"
                      : "Host paused the movie"}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
        <video
          style={{
            display: this.usingNative() ? "block" : "none",
            width: "100%",
            maxHeight: isMobileLayout ? "100%" : VIDEO_MAX_HEIGHT_CSS,
          }}
          id="leftVideo"
          crossOrigin="anonymous"
          preload="auto"
          poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
          onPlay={(e) => {
            this.setLoadingFalse();
            this.setState({ nonPlayableMedia: false });
            audioEnhancer.attachToElement(e.currentTarget);
            const s = getPlayerSettings();
            if (s.audioBoost) {
              audioEnhancer.setBoost(s.audioBoost);
            }
          }}
          onCanPlay={() => {
            this.videoDecodeZeroSince = 0;
            this.setLoadingFalse();
            this.setState({ nonPlayableMedia: false, videoDecodeIssue: false, codecIssueBanner: null });
            if (this.bufferingEmitTimer) {
              clearTimeout(this.bufferingEmitTimer);
              this.bufferingEmitTimer = undefined;
            }
            if (this.stallFallbackTimer) {
              clearTimeout(this.stallFallbackTimer);
              this.stallFallbackTimer = undefined;
            }
            if (this.isLocalBuffering) {
              this.isLocalBuffering = false;
              this.socket?.emit("CMD:buffering", { isBuffering: false });
            }
          }}
          onPlaying={() => {
            this.videoDecodeZeroSince = 0;
            this.setLoadingFalse();
            this.setState({ nonPlayableMedia: false, videoDecodeIssue: false, codecIssueBanner: null });
            if (this.bufferingEmitTimer) {
              clearTimeout(this.bufferingEmitTimer);
              this.bufferingEmitTimer = undefined;
            }
            if (this.stallFallbackTimer) {
              clearTimeout(this.stallFallbackTimer);
              this.stallFallbackTimer = undefined;
            }
            if (this.isLocalBuffering) {
              this.isLocalBuffering = false;
              this.socket?.emit("CMD:buffering", { isBuffering: false });
            }
          }}
          onWaiting={() => {
            if (!this.state.roomMedia || this.state.roomPaused || this.isSwitchingAudioTrack) return;
            if (!this.bufferingEmitTimer) {
              this.bufferingEmitTimer = setTimeout(() => {
                this.bufferingEmitTimer = undefined;
                const el = this.HTMLInterface.getVideoEl();
                if (el && !el.paused && !el.seeking && el.readyState < 3 && !this.isLocalBuffering && !this.isSwitchingAudioTrack) {
                  this.isLocalBuffering = true;
                  this.socket?.emit("CMD:buffering", {
                    isBuffering: true,
                    name: this.state.myName || "Viewer",
                  });
                }
              }, 1500);
            }
            if (!this.stallFallbackTimer) {
              this.stallFallbackTimer = setTimeout(() => {
                this.stallFallbackTimer = undefined;
                const el = this.HTMLInterface.getVideoEl();
                if (el && !el.paused && !el.seeking && el.readyState < 3 && !this.isSwitchingAudioTrack) {
                  this.setState({
                    codecIssueBanner: "Stream buffering slowly — check connection or tap to switch stream.",
                  });
                }
              }, 10000);
            }
          }}
          onLoadedData={() => {
            this.setLoadingFalse();
            this.setState({ nonPlayableMedia: false });
          }}
          onLoadedMetadata={() => {
            this.setLoadingFalse();
            this.setState({ nonPlayableMedia: false });
          }}
          onEnded={(e) => this.onVideoEnded(e.currentTarget.src)}
          playsInline
          onClick={this.roomTogglePlay}
        ></video>
        {this.playingFileShare() &&
          !this.localStreamToPublish &&
          Boolean(this.state.roomMedia?.includes(clientId)) && (
            <div className={styles.torrentWebNoticeOverlay}>
              <div className={styles.torrentWebNoticeBox}>
                <div style={{ fontSize: 28, marginBottom: 8 }}>📁</div>
                <h3 style={{ margin: "0 0 8px", color: "#f4f4f5", fontSize: 16 }}>
                  Local Video Session Ended on Reload
                </h3>
                <p style={{ margin: "0 0 16px", color: "#a1a1aa", fontSize: 13, lineHeight: 1.5 }}>
                  Browsers clear local file access when a page reloads. Re-select your video file to resume sharing.
                </p>
                <button
                  type="button"
                  onClick={() => this.setState({ isFileShareModalOpen: true })}
                  style={{
                    background: "#27272a",
                    color: "#ffffff",
                    border: "none",
                    borderRadius: 10,
                    padding: "10px 20px",
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Re-select Video
                </button>
              </div>
            </div>
          )}
        {this.state.nonPlayableTorrentWeb && (
          <div className={styles.torrentWebNoticeOverlay}>
            <div className={styles.torrentWebNoticeBox}>
              <div style={{ fontSize: 32, marginBottom: 8 }}>🧲</div>
              <h3
                style={{
                  margin: "0 0 8px 0",
                  color: "#f8fafc",
                  fontSize: 18,
                  fontWeight: 700,
                }}
              >
                P2P Swarm Stream Active
              </h3>
              <p
                style={{
                  margin: "0 0 16px 0",
                  color: "#94a3b8",
                  fontSize: 13,
                  lineHeight: 1.5,
                  maxWidth: 380,
                }}
              >
                High-speed torrent streaming runs directly on your device via P2P swarm.
                Download the Dipkri Android APK or Desktop App for instant zero-buffer 4K playback.
              </p>
              <button
                type="button"
                onClick={() => this.setState({ isAppDownloadModalOpen: true })}
                style={{
                  background:
                    "#27272a",
                  color: "#ffffff",
                  border: "none",
                  borderRadius: 10,
                  padding: "10px 20px",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                  boxShadow: "0 4px 14px rgba(255, 255, 255, 0.18)",
                }}
              >
                Get Dipkri App
              </button>
            </div>
          </div>
        )}
        {(Boolean(this.state.detectedMediaName) ||
          (Boolean(
            this.state.total ||
            this.state.convertProgress !== undefined ||
            (this.state.roomMedia && (isMagnet(this.state.roomMedia) || this.state.roomMedia.includes("torrent=")))
          ) && getPlayerSettings().showStatsOverlay !== false)) && (
            <div className={styles.topLeftOverlayStack}>
              {/* Video Title Overlay */}
              {this.state.detectedMediaName && (
                <div className={styles.videoTitleOverlay}>
                  <div className={styles.videoTitleMain}>
                    {cleanMediaTitle(this.state.detectedMediaName) || this.state.detectedMediaName}
                  </div>
                </div>
              )}
              {/* Magnet + AAC Pill (ultra-compact, below title) */}
              {Boolean(
                this.state.total ||
                this.state.convertProgress !== undefined ||
                (this.state.roomMedia && (isMagnet(this.state.roomMedia) || this.state.roomMedia.includes("torrent=")))
              ) &&
                getPlayerSettings().showStatsOverlay !== false && (
                  <div className={styles.magnetStatusPill}>
                    <span>
                      {this.state.total || this.state.fileProgress > 0
                        ? `🧲 ${this.formatDownloadPercent()}%`
                        : this.state.convertProgress !== undefined
                          ? "🧲 Preparing…"
                          : "🧲 Finding peers…"}
                    </span>
                    {(() => {
                      const audioStatus = audioEnhancer.getAudioDecodingStatus(this.HTMLInterface.getVideoEl());
                      if (!audioStatus.hasAudio) return null;
                      const isDecoded = audioStatus.isDecoded;
                      const shortStatus = isDecoded
                        ? (audioStatus.isTranscoding ? `AAC ${audioStatus.decodePercent}%` : 'AAC ✓')
                        : `AAC ${audioStatus.decodePercent || 0}%`;
                      return (
                        <>
                          <span>•</span>
                          <span>{shortStatus}</span>
                        </>
                      );
                    })()}
                  </div>
                )}
            </div>
          )}
        {this.state.roomMedia &&
          this.state.videoDecodeIssue &&
          !this.state.roomPaused &&
          !hasFatalError &&
          !isUnifiedBuffering &&
          !isIntermissionActive && (
          <div
            style={{
              position: "absolute",
              top: 52,
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 60,
              background: "#121217",
              border: "1px solid #d4d4d8",
              color: "#FAFAFA",
              borderRadius: 9999,
              padding: "6px 14px",
              fontSize: 12,
              fontWeight: 600,
              maxWidth: "calc(100% - 24px)",
              textAlign: "center",
            }}
          >
            Video codec not supported — switching or try another stream
          </div>
        )}
        {this.state.roomMedia && this.state.bufferingUsers.length > 0 && (
          <div
            style={{
              position: "absolute",
              top: 14,
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 60,
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "center",
              alignItems: "center",
              gap: 10,
              maxWidth: "calc(100% - 24px)",
              background: "#121217",
              border: "1px solid #202026",
              color: "#FAFAFA",
              borderRadius: 9999,
              padding: "6px 14px",
              fontSize: 12.5,
              fontWeight: 500,
            }}
          >
            <span>
              Waiting for {this.state.bufferingUsers.join(", ")} to buffer…
            </span>
            {this.haveLock() && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  this.socket?.emit("CMD:forceResume");
                }}
                style={{
                  background: "#27272a",
                  color: "#FAFAFA",
                  border: "none",
                  borderRadius: 9999,
                  padding: "4px 10px",
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Force Resume
              </button>
            )}
          </div>
        )}
        {/* U2: Snack / Intermission Break Overlay */}
        {isIntermissionActive && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              zIndex: 75,
              background: "rgba(9, 9, 11, 0.88)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 20,
            }}
          >
            <div
              style={{
                background: "#121217",
                border: "1px solid #202026",
                borderRadius: 14,
                padding: "20px 24px",
                maxWidth: 380,
                width: "100%",
                display: "flex",
                flexDirection: "column",
                gap: 14,
                color: "#FAFAFA",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 15, fontWeight: 700 }}>Snack / Intermission</span>
                <span
                  style={{
                    fontFamily: "monospace",
                    fontSize: 18,
                    fontWeight: 700,
                    color: "#d4d4d8",
                  }}
                >
                  {`${Math.floor(this.state.intermissionSecondsLeft / 60)}:${String(
                    this.state.intermissionSecondsLeft % 60,
                  ).padStart(2, "0")}`}
                </span>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {this.state.participants.map((p) => {
                  const ready = this.state.intermission!.readyIds.includes(p.id);
                  const name = this.state.nameMap[p.id] || "Guest";
                  return (
                    <span
                      key={p.id}
                      style={{
                        padding: "3px 9px",
                        borderRadius: 999,
                        fontSize: 11.5,
                        fontWeight: 600,
                        background: ready ? "#d4d4d8" : "#202026",
                        color: ready ? "#FAFAFA" : "#A1A1AA",
                      }}
                    >
                      {name} {ready ? "✓" : ""}
                    </span>
                  );
                })}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                {!this.state.intermission?.readyIds.includes(getOrCreateClientId()) && (
                  <button
                    type="button"
                    onClick={() => this.socket?.emit("CMD:intermissionReady")}
                    style={{
                      flex: 1,
                      background: "#27272a",
                      color: "#FAFAFA",
                      border: "none",
                      borderRadius: 8,
                      padding: "9px 14px",
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    I'm Back
                  </button>
                )}
                {this.haveLock() && (
                  <button
                    type="button"
                    onClick={() =>
                      this.socket?.emit("CMD:intermission", { action: "resume" })
                    }
                    style={{
                      flex: 1,
                      background: "#202026",
                      color: "#FAFAFA",
                      border: "1px solid #2E2E38",
                      borderRadius: 8,
                      padding: "9px 14px",
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    Resume Now
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        {this.state.roomMedia &&
          this.state.resumePrompt &&
          !hasFatalError &&
          !isAutoplayBlocked &&
          !isUnifiedBuffering &&
          !isIntermissionActive && (
          <div
            style={{
              position: "absolute",
              bottom: 74,
              right: 16,
              zIndex: 60,
            }}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const target = this.state.resumePrompt?.time || 0;
                this.setState({ resumePrompt: null });
                if (target > 0) this.localSeek(target);
              }}
              style={{
                background: "#121217",
                color: "#FAFAFA",
                border: "1px solid #d4d4d8",
                borderRadius: 9999,
                padding: "8px 14px",
                fontSize: 12.5,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Resume from {Math.floor(this.state.resumePrompt.time / 60)}:
              {String(Math.floor(this.state.resumePrompt.time % 60)).padStart(2, "0")}
            </button>
          </div>
        )}
        {this.state.roomMedia &&
          this.state.codecIssueBanner &&
          !hasFatalError &&
          !isIntermissionActive && (
          <div
            style={{
              position: "absolute",
              bottom: 120,
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 60,
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "center",
              alignItems: "center",
              gap: 10,
              maxWidth: "calc(100% - 24px)",
              background: "#121217",
              border: "1px solid #202026",
              color: "#FAFAFA",
              borderRadius: 10,
              padding: "8px 14px",
              fontSize: 12.5,
            }}
          >
            <span>{this.state.codecIssueBanner}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                this.setState({ codecIssueBanner: null });
                this.openMovieModal();
              }}
              style={{
                background: "#27272a",
                color: "#FAFAFA",
                border: "none",
                borderRadius: 6,
                padding: "4px 10px",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Switch Stream
            </button>
          </div>
        )}
        {isAutoplayBlocked && (
          <div
            style={{
              position: "absolute",
              bottom: 74,
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 60,
              pointerEvents: "auto",
            }}
          >
            <button
              type="button"
              onClick={async (e) => {
                e.stopPropagation();
                this.localSetMute(false);
                this.setState({ autoplayBlocked: false, isAutoPlayable: true });
                const leader = this.getLeaderTime();
                if (leader > 0) {
                  this.localSeek(leader);
                }
                try {
                  await this.Player().playVideo();
                } catch { }
              }}
              style={{
                background: "#27272a",
                color: "#FAFAFA",
                border: "1px solid #202026",
                borderRadius: 9999,
                padding: "10px 18px",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Tap to Sync &amp; Play
            </button>
          </div>
        )}
        {this.state.roomMedia && controls}
        <LiveCaptions
          paused={this.state.roomPaused}
          videoEl={this.HTMLInterface.getVideoEl()}
          isYouTube={this.usingYoutube()}
          roomSubtitle={this.state.roomSubtitle}
          roomMedia={this.state.roomMedia}
          isSubtitled={this.Player().isSubtitled()}
          getYoutubeTime={() => this.YouTubeInterface.getCurrentTime()}
          socket={this.socket}
        />
        <MobileFloatingReactions
          hide={Boolean(this.state.settingsModalOpen)}
          hideReactions={!this.state.fullScreen && !this.state.isLandscape}
          isScreenLocked={Boolean(this.state.isScreenLocked)}
          onSendReaction={(emoji: string) => {
            this.socket?.emit("CMD:reaction", emoji);
          }}
          incomingReaction={this.state.incomingReaction}
          isBehind={isBehind}
          onSync={onSyncAction}
        />
      </div>
    );
    return (
      <React.Fragment>
        {this.state.isMultiSelectModalOpen && (
          <MultiStreamModal
            streams={this.state.fileSelection}
            setMedia={this.roomSetMedia}
            playlistAdd={this.roomPlaylistAdd}
            resetMultiSelect={this.resetMultiSelect}
          />
        )}
        {this.state.isScreenShareModalOpen && (
          <ScreenShareModal
            closeModal={() => this.setState({ isScreenShareModalOpen: false })}
            startScreenShare={this.startScreenShare}
          />
        )}
        {this.state.isFileShareModalOpen && (
          <FileShareModal
            closeModal={() => this.setState({ isFileShareModalOpen: false })}
            startFileShare={this.startFileShare}
          />
        )}
        {this.state.isSubtitleModalOpen && (
          <SubtitleModal
            closeModal={() => this.setState({ isSubtitleModalOpen: false })}
            socket={this.socket}
            roomSubtitle={this.state.roomSubtitle}
            roomMedia={this.state.roomMedia}
            haveLock={this.haveLock}
            getMediaDisplayName={this.getMediaDisplayName}
            setSubtitleMode={this.Player().setSubtitleMode}
            getSubtitleMode={this.Player().getSubtitleMode}
          />
        )}
        <MovieModal
          isOpen={this.state.isMovieModalOpen}
          onClose={this.closeMovieModal}
          onPlay={this.roomSetMedia}
          onQueue={this.roomPlaylistAdd}
          canControl={this.haveLock()}
          onAddToRoulette={(title, url) =>
            this.socket?.emit("CMD:rouletteAdd", { title, url })
          }
          roulettePool={this.state.roulettePool}
          canSpinRoulette={this.haveLock()}
          onSpinRoulette={() => this.socket?.emit("CMD:rouletteSpin")}
          onClearRoulette={() => this.socket?.emit("CMD:rouletteClear")}
        />
        {/* U4: Watch Roulette Synchronized Reveal Modal */}
        <Modal
          opened={Boolean(this.state.rouletteSpin?.active)}
          onClose={() => this.setState({ rouletteSpin: null })}
          title={
            <span style={{ fontWeight: 700, fontSize: 15, color: "#FAFAFA" }}>
              🎲 Watch Roulette
            </span>
          }
          centered
          styles={{
            content: {
              backgroundColor: "#121217",
              color: "#FAFAFA",
              border: "1px solid #202026",
              borderRadius: 14,
            },
            header: {
              backgroundColor: "#121217",
              borderBottom: "1px solid #202026",
            },
          }}
        >
          {this.state.rouletteSpin && this.state.rouletteSpin.pool.length > 0 && (() => {
            const rs = this.state.rouletteSpin!;
            const current = rs.pool[rs.displayIndex] || rs.pool[0];
            return (
              <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingTop: 6 }}>
                <div
                  style={{
                    background: "#09090B",
                    border: `1px solid ${rs.spinning ? "#202026" : "#d4d4d8"}`,
                    borderRadius: 10,
                    padding: "16px 14px",
                    textAlign: "center",
                  }}
                >
                  <div style={{ fontSize: 11.5, color: "#A1A1AA", marginBottom: 4 }}>
                    {rs.spinning ? "Spinning the wheel…" : "Tonight's Winner"}
                  </div>
                  <div style={{ fontSize: 17, fontWeight: 700, color: "#FAFAFA" }}>
                    {current.title}
                  </div>
                  <div style={{ fontSize: 12, color: "#d4d4d8", marginTop: 4 }}>
                    Picked by {current.userName}
                  </div>
                </div>
                {!rs.spinning && (
                  <div style={{ display: "flex", gap: 8 }}>
                    {this.haveLock() && (
                      <button
                        type="button"
                        onClick={() => {
                          this.roomSetMedia(current.url);
                          this.setState({ rouletteSpin: null });
                        }}
                        style={{
                          flex: 1,
                          background: "#27272a",
                          color: "#FAFAFA",
                          border: "none",
                          borderRadius: 8,
                          padding: "9px 14px",
                          fontSize: 13,
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        Play Winner
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => this.setState({ rouletteSpin: null })}
                      style={{
                        flex: 1,
                        background: "#202026",
                        color: "#FAFAFA",
                        border: "none",
                        borderRadius: 8,
                        padding: "9px 14px",
                        fontSize: 13,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Close
                    </button>
                  </div>
                )}
              </div>
            );
          })()}
        </Modal>
        {!isNativeAndroidShell && (
          <AppDownloadModal
            isOpen={this.state.isAppDownloadModalOpen}
            onClose={() => this.setState({ isAppDownloadModalOpen: false })}
            mediaTitle={this.state.detectedMediaName || this.state.roomMedia}
          />
        )}
        <Modal
          opened={this.state.isEndPartyModalOpen}
          onClose={() => this.setState({ isEndPartyModalOpen: false })}
          title={<span style={{ fontWeight: 700, fontSize: 16, color: "#e4e4e7" }}>End Watch Party</span>}
          centered
          styles={{
            content: {
              backgroundColor: "#12141f",
              color: "#f8fafc",
              border: "1px solid rgba(255, 255, 255, 0.12)",
              borderRadius: 16,
              backdropFilter: "blur(16px)",
              boxShadow: "0 20px 40px rgba(0, 0, 0, 0.6)",
            },
            header: {
              backgroundColor: "#12141f",
              color: "#f8fafc",
              borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
            },
            close: {
              color: "#94a3b8",
              "&:hover": { backgroundColor: "rgba(255, 255, 255, 0.08)" },
            },
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: "8px 0" }}>
            <p style={{ margin: 0, fontSize: 14, color: "#cbd5e1", lineHeight: 1.5 }}>
              End this watch party for everyone? The room will be closed and removed from active parties.
            </p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 8 }}>
              <button
                type="button"
                onClick={() => this.setState({ isEndPartyModalOpen: false })}
                style={{
                  background: "rgba(255, 255, 255, 0.08)",
                  border: "1px solid rgba(255, 255, 255, 0.12)",
                  color: "#cbd5e1",
                  padding: "8px 16px",
                  borderRadius: 8,
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                  transition: "all 0.15s ease",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={this.executeTerminateRoom}
                style={{
                  background: "#27272a",
                  border: "none",
                  color: "#ffffff",
                  padding: "8px 18px",
                  borderRadius: 8,
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                  boxShadow: "0 2px 10px rgba(255, 255, 255, 0.16)",
                  transition: "all 0.15s ease",
                }}
              >
                End Party
              </button>
            </div>
          </div>
        </Modal>
        {/* U8: Post-Movie Party Recap Card */}
        <Modal
          opened={this.state.isRecapModalOpen}
          onClose={() => window.location.replace("/")}
          title={
            <span style={{ fontWeight: 700, fontSize: 16, color: "#FAFAFA" }}>
              Party Recap
            </span>
          }
          centered
          styles={{
            content: {
              backgroundColor: "#121217",
              color: "#FAFAFA",
              border: "1px solid #202026",
              borderRadius: 14,
            },
            header: {
              backgroundColor: "#121217",
              borderBottom: "1px solid #202026",
            },
          }}
        >
          {this.state.recapData && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingTop: 6 }}>
              <div
                style={{
                  background: "#09090B",
                  border: "1px solid #202026",
                  borderRadius: 10,
                  padding: "12px 14px",
                }}
              >
                <div style={{ fontSize: 11, color: "#A1A1AA", marginBottom: 2 }}>
                  Now Watched
                </div>
                <div style={{ fontSize: 15, fontWeight: 700, color: "#FAFAFA" }}>
                  {this.state.recapData.title}
                </div>
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 8,
                }}
              >
                <div style={{ background: "#09090B", border: "1px solid #202026", borderRadius: 10, padding: "10px 12px" }}>
                  <div style={{ fontSize: 11, color: "#A1A1AA" }}>Watch Time</div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: "#FAFAFA" }}>
                    {`${Math.floor(this.state.recapData.watchSeconds / 60)}m ${this.state.recapData.watchSeconds % 60
                      }s`}
                  </div>
                </div>
                <div style={{ background: "#09090B", border: "1px solid #202026", borderRadius: 10, padding: "10px 12px" }}>
                  <div style={{ fontSize: 11, color: "#A1A1AA" }}>Top Emoji</div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: "#FAFAFA" }}>
                    {this.state.recapData.topEmoji} ({this.state.recapData.reactionCount})
                  </div>
                </div>
                <div style={{ background: "#09090B", border: "1px solid #202026", borderRadius: 10, padding: "10px 12px" }}>
                  <div style={{ fontSize: 11, color: "#A1A1AA" }}>Hot Moments</div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: "#d4d4d8" }}>
                    {this.state.recapData.hotMomentsCount}
                  </div>
                </div>
                <div style={{ background: "#09090B", border: "1px solid #202026", borderRadius: 10, padding: "10px 12px" }}>
                  <div style={{ fontSize: 11, color: "#A1A1AA" }}>Participants</div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: "#FAFAFA" }}>
                    {this.state.recapData.participantsCount}
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  onClick={() => {
                    const r = this.state.recapData!;
                    const mins = Math.floor(r.watchSeconds / 60);
                    const secs = r.watchSeconds % 60;
                    const summary = `Dipkri Party Recap — ${r.title}\nWatch Time: ${mins}m ${secs}s | Top Emoji: ${r.topEmoji} (${r.reactionCount} reactions) | Hot Moments: ${r.hotMomentsCount} | Participants: ${r.participantsCount}`;
                    navigator.clipboard?.writeText(summary).catch(() => { });
                    this.setState({ recapCopied: true });
                  }}
                  style={{
                    flex: 1,
                    background: "#202026",
                    color: "#FAFAFA",
                    border: "1px solid #2E2E38",
                    borderRadius: 8,
                    padding: "9px 14px",
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {this.state.recapCopied ? "Copied!" : "Copy Summary"}
                </button>
                <button
                  type="button"
                  onClick={() => window.location.replace("/")}
                  style={{
                    flex: 1,
                    background: "#27272a",
                    color: "#FAFAFA",
                    border: "none",
                    borderRadius: 8,
                    padding: "9px 14px",
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </Modal>
        {this.state.state === "starting" && (
          <Overlay className={styles.flexCenter}>
            <Title order={2}>Loading...</Title>
          </Overlay>
        )}
        {this.state.overlayMsg && <ErrorModal error={this.state.overlayMsg} />}
        {this.state.isErrorAuth && <PasswordModal roomId={this.state.roomId} />}
        <SettingsModal
          modalOpen={this.state.settingsModalOpen}
          setModalOpen={this.setSettingsModalOpen}
          roomLock={this.state.roomLock}
          setRoomLock={this.setRoomLock}
          socket={this.socket}
          roomId={this.state.roomId}
          isChatDisabled={this.state.isChatDisabled}
          setIsChatDisabled={this.setIsChatDisabled}
          owner={this.state.owner}
          setOwner={this.setOwner}
          vanity={this.state.vanity}
          setVanity={this.setVanity}
          inviteLink={this.state.inviteLink}
          password={this.state.password}
          setPassword={this.setPassword}
          clearChat={this.clearChat}
          roomTitle={this.state.roomTitle}
          setRoomTitle={this.setRoomTitle}
          roomDescription={this.state.roomDescription}
          setRoomDescription={this.setRoomDescription}
          roomTitleColor={this.state.roomTitleColor}
          setRoomTitleColor={this.setRoomTitleColor}
          mediaPath={this.state.mediaPath}
          setMediaPath={this.setMediaPath}
          myName={this.state.myName}
          updateName={this.updateName}
          onTerminate={this.terminateRoom}
          onSaveRoomSettings={this.saveRoomSettings}
          controlMode={this.state.controlMode}
          cohosts={this.state.cohosts}
          participants={this.state.participants}
          nameMap={this.state.nameMap}
          isHost={this.amIHost()}
          isCohost={Boolean(this.state.roleIsCohost)}
        />
        {(this.state.errorMessage || this.state.successMessage || this.state.warningMessage) && (
          <div
            style={{
              position: "fixed",
              ...(this.state.isMobileView
                ? {
                    top: "calc(52px + env(safe-area-inset-top, 0px))",
                    left: "12px",
                    right: "12px",
                  }
                : {
                    bottom: "16px",
                    right: "16px",
                    maxWidth: "400px",
                  }),
              display: "flex",
              flexDirection: "column",
              gap: "8px",
              zIndex: 1000,
              pointerEvents: "none",
            }}
          >
            {this.state.errorMessage && (
              <Alert
                title="Error"
                color="gray"
                withCloseButton
                onClose={() => this.setState({ errorMessage: "" })}
                style={{
                  pointerEvents: "auto",
                  backgroundColor: "rgba(28, 14, 18, 0.96)",
                  border: "1px solid rgba(255, 255, 255, 0.2)",
                  backdropFilter: "blur(12px)",
                  boxShadow: "0 10px 30px rgba(0, 0, 0, 0.65)",
                }}
              >
                {this.state.errorMessage}
              </Alert>
            )}
            {this.state.successMessage && (
              <Alert
                title="Success"
                color="green"
                withCloseButton
                onClose={() => this.setState({ successMessage: "" })}
                style={{
                  pointerEvents: "auto",
                  backgroundColor: "rgba(12, 26, 20, 0.96)",
                  border: "1px solid rgba(16, 185, 129, 0.45)",
                  backdropFilter: "blur(12px)",
                  boxShadow: "0 10px 30px rgba(0, 0, 0, 0.65)",
                }}
              >
                {this.state.successMessage}
              </Alert>
            )}
            {this.state.warningMessage && (
              <Alert
                color="yellow"
                withCloseButton
                onClose={() => this.setState({ warningMessage: "" })}
                style={{
                  pointerEvents: "auto",
                  backgroundColor: "rgba(28, 24, 12, 0.96)",
                  border: "1px solid rgba(245, 158, 11, 0.45)",
                  backdropFilter: "blur(12px)",
                  boxShadow: "0 10px 30px rgba(0, 0, 0, 0.65)",
                }}
              >
                {this.state.warningMessage}
              </Alert>
            )}
          </div>
        )}

        {/* Stream Error Fallback UI */}
        {this.state.streamError && (
          <div
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "rgba(9, 10, 15, 0.94)",
              backdropFilter: "blur(24px)",
              zIndex: 1000,
              padding: "24px",
            }}
          >
            <div
              style={{
                maxWidth: "520px",
                width: "100%",
                background: "rgba(15, 17, 24, 0.96)",
                backdropFilter: "blur(24px)",
                border: "1px solid rgba(255, 255, 255, 0.14)",
                borderRadius: "16px",
                padding: "32px",
                boxShadow: "0 24px 48px rgba(0, 0, 0, 0.8)",
                textAlign: "center",
              }}
            >
              <div style={{ fontSize: "48px", marginBottom: "16px" }}>
                {this.state.streamError.isYouTube ? "📺" : "🎬"}
              </div>
              <h2 style={{ color: "#F0F0F5", margin: "0 0 12px", fontSize: "22px", fontWeight: 700 }}>
                {this.state.streamError.isYouTube ? "YouTube Playback Error" : "Stream Playback Error"}
              </h2>
              <p style={{ color: "rgba(240,240,245,0.8)", margin: "0 0 24px", fontSize: "15px", lineHeight: 1.5 }}>
                {this.state.streamError.message}
              </p>
              <div style={{ display: "flex", gap: "12px", justifyContent: "center", flexWrap: "wrap" }}>
                <button
                  onClick={() => {
                    this.setState({ streamError: null });
                    if (this.state.streamError?.originalUrl) {
                      this.socket?.emit("CMD:host", this.state.streamError.originalUrl);
                    }
                  }}
                  style={{
                    background: "#27272a",
                    color: "#fff",
                    border: "none",
                    borderRadius: "10px",
                    padding: "12px 24px",
                    fontSize: "14px",
                    fontWeight: 700,
                    cursor: "pointer",
                    transition: "all 0.2s ease",
                  }}
                  onMouseOver={(e) => e.currentTarget.style.transform = "scale(1.02)"}
                  onMouseOut={(e) => e.currentTarget.style.transform = "scale(1)"}
                >
                  Retry Stream
                </button>
                {this.state.streamError.isYouTube && (
                  <a
                    href={this.state.streamError.originalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      background: "rgba(255,255,255,0.1)",
                      color: "#fff",
                      border: "1px solid rgba(255,255,255,0.2)",
                      borderRadius: "10px",
                      padding: "12px 24px",
                      fontSize: "14px",
                      fontWeight: 700,
                      cursor: "pointer",
                      textDecoration: "none",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "8px",
                      transition: "all 0.2s ease",
                    }}
                    onMouseOver={(e) => e.currentTarget.style.background = "rgba(255,255,255,0.2)"}
                    onMouseOut={(e) => e.currentTarget.style.background = "rgba(255,255,255,0.1)"}
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M23.498 6.186a3.178 3.178 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505a3.178 3.178 0 0 0-2.122 2.136C1.046 5.083.335 8.002.335 12s.712 6.917 1.87 9.813a3.178 3.178 0 0 0 2.122 2.136c1.872.505 9.376.505 9.376.505s7.504 0 9.377-.505a3.178 3.178 0 0 0 2.122-2.136c1.158-2.896.447-5.815-.44-9.838zM12 6.865a4.97 4.97 0 0 1 1.307 3.26c-.23.614-.27 1.29-.27 2.045 0 1.823 1.384 3.432 3.088 3.6V21l5.302-3.204a.917.917 0 0 0 .697-1.406V7.158A3.66 3.66 0 0 0 12 6.865z" /></svg>
                    Open on YouTube
                  </a>
                )}
                <button
                  onClick={() => this.setState({ streamError: null })}
                  style={{
                    background: "rgba(255,255,255,0.1)",
                    color: "#fff",
                    border: "1px solid rgba(255,255,255,0.2)",
                    borderRadius: "10px",
                    padding: "12px 24px",
                    fontSize: "14px",
                    fontWeight: 700,
                    cursor: "pointer",
                    transition: "all 0.2s ease",
                  }}
                  onMouseOver={(e) => e.currentTarget.style.background = "rgba(255,255,255,0.2)"}
                  onMouseOut={(e) => e.currentTarget.style.background = "rgba(255,255,255,0.1)"}
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Reconnection Indicator: non-blocking compact pill for transient reconnects, modal only on permanent failure */}
        {this.state.isReconnecting &&
          (this.state.reconnectReason === "Disconnected from server" ||
          this.state.reconnectReason === "Reconnection failed. Please refresh the page." ? (
            <div
              style={{
                position: "fixed",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: "rgba(9, 10, 15, 0.92)",
                backdropFilter: "blur(24px)",
                zIndex: 2000,
                padding: "24px",
              }}
            >
              <div
                style={{
                  maxWidth: "400px",
                  width: "100%",
                  background: "rgba(15, 17, 24, 0.96)",
                  backdropFilter: "blur(24px)",
                  border: "1px solid rgba(255, 255, 255, 0.14)",
                  borderRadius: "16px",
                  padding: "32px",
                  boxShadow: "0 24px 48px rgba(0, 0, 0, 0.8)",
                  textAlign: "center",
                }}
              >
                <h2 style={{ color: "#F0F0F5", margin: "0 0 8px", fontSize: "20px", fontWeight: 700 }}>
                  Connection Lost
                </h2>
                <p style={{ color: "rgba(240,240,245,0.7)", margin: "0 0 18px", fontSize: "14px", lineHeight: 1.5 }}>
                  {this.state.reconnectReason}
                </p>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  style={{
                    background: "#27272a",
                    color: "#fff",
                    border: "none",
                    borderRadius: "10px",
                    padding: "10px 22px",
                    fontSize: "14px",
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  Reload
                </button>
              </div>
            </div>
          ) : (
            <div
              style={{
                position: "fixed",
                top: "calc(env(safe-area-inset-top, 0px) + 12px)",
                left: "50%",
                transform: "translateX(-50%)",
                zIndex: 990,
                pointerEvents: "none",
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                padding: "6px 14px",
                borderRadius: "9999px",
                background: "rgba(15, 17, 24, 0.88)",
                border: "1px solid rgba(255, 255, 255, 0.18)",
                boxShadow: "0 8px 24px rgba(0, 0, 0, 0.45)",
                backdropFilter: "blur(12px)",
                color: "#F0F0F5",
                fontSize: "12px",
                fontWeight: 600,
              }}
            >
              <span
                style={{
                  width: "12px",
                  height: "12px",
                  border: "2px solid rgba(255, 255, 255, 0.16)",
                  borderTopColor: "#d4d4d8",
                  borderRadius: "50%",
                  animation: "spin 0.8s linear infinite",
                  flexShrink: 0,
                }}
              />
              <span>Reconnecting…</span>
            </div>
          ))}
        {this.state.state === "connected" && (
          <>
            <RemoteAudioRenderer participants={this.state.participants} />
            <FloatingWebcamBubbles
              participants={this.state.participants}
              nameMap={this.state.nameMap}
              pictureMap={this.state.pictureMap}
              socket={this.socket}
              onJoinVideo={() => this.getActiveVideoChat()?.setupWebRTC()}
              onLeaveVideo={() => this.getActiveVideoChat()?.stopWebRTC()}
              onToggleVideo={() => this.getActiveVideoChat()?.toggleVideoWebRTC()}
              onToggleAudio={() => this.getActiveVideoChat()?.toggleAudioWebRTC()}
              isVideoMuted={!this.getActiveVideoChat()?.getVideoWebRTC()}
              isAudioMuted={!this.getActiveVideoChat()?.getAudioWebRTC()}
              isFullScreen={this.state.fullScreen}
            />
          </>
        )}
        {this.state.isMobileView ? (
          <div className={styles.mobileAppContainer}>
            {/* Slim 38px Compact Mobile Header with Room Code & Sync Status - always visible when not fullscreen */}
            {!this.state.fullScreen && (
              <header className={styles.mobileHeader}>
                <div className={styles.mobileBrand} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <a
                    href="/"
                    style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none", flexShrink: 0 }}
                    title="Dipkri Home"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 68 68" width="22" height="22" fill="none">
                      <path d="M16 10H38C52.5 10 62 20 62 31H10V16C10 12.6863 12.6863 10 16 10Z" fill="#FAFAFA"/>
                      <rect x="6" y="32.5" width="56" height="3.2" rx="1.6" fill="#F43F5E"/>
                      <path d="M10 37H62C62 48 52.5 58 38 58H16C12.6863 58 10 55.3137 10 52V37Z" fill="#52525B"/>
                    </svg>
                    <span className={styles.mobileBrandText}>dipkri</span>
                  </a>
                  {this.state.roomId && (
                    <button
                      type="button"
                      className={styles.mobileRoomPill}
                      onClick={this.copyRoomLink}
                      title="Tap to copy room link"
                    >
                      <span>{this.state.copiedLink ? "Copied! ✓" : (this.state.roomTitle || `#${this.state.roomId.replace(/^\//, "")}`)}</span>
                    </button>
                  )}
                </div>

                <div className={styles.mobileHeaderActions}>
                  {this.state.roomId && (
                    <div className={styles.mobileModeSwitchGroup} role="tablist" aria-label="View mode">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={this.state.viewMode === "chat"}
                        className={`${styles.mobileModeSwitchBtn} ${
                          this.state.viewMode === "chat" ? styles.mobileModeSwitchBtnActive : ""
                        }`}
                        onClick={() => this.setViewMode("chat")}
                        title="Chat Mode"
                      >
                        <span>Chat</span>
                        {this.state.viewMode === "movie" && this.state.unreadCount > 0 && (
                          <span className={styles.mobileModeUnreadDot} />
                        )}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={this.state.viewMode === "movie"}
                        className={`${styles.mobileModeSwitchBtn} ${
                          this.state.viewMode === "movie" ? styles.mobileModeSwitchBtnActive : ""
                        }`}
                        onClick={() => this.setViewMode("movie")}
                        title="Movie Mode"
                      >
                        <span>Movie</span>
                        {this.state.viewMode === "chat" && this.state.roomMedia && (
                          <span
                            className={
                              !this.state.roomPaused
                                ? styles.mobileModePlayingPulse
                                : styles.mobileModeMediaDot
                            }
                          />
                        )}
                      </button>
                    </div>
                  )}
                  {this.state.roomId && (
                    <div
                      className={isBehind ? styles.mobileSyncDotBehind : styles.mobileSyncDot}
                      onClick={isBehind ? onSyncAction : undefined}
                      title={isBehind ? "Behind • Tap to sync" : "In Sync"}
                      style={{ cursor: isBehind ? "pointer" : "default" }}
                    />
                  )}
                  {this.state.roomLock && (
                    <span title="Locked by Host" style={{ display: "inline-flex", alignItems: "center", color: "#A1A1AA" }}>
                      <WPIconLock size={13} />
                    </span>
                  )}
                  {this.state.participants.length > 0 && (
                    <div className={styles.mobileViewerBadge} title={`${this.state.participants.length} viewers in room`}>
                      <WPIconPeople size={13} />
                      <span>{this.state.participants.length}</span>
                    </div>
                  )}
                  {this.state.roomId && (
                    <button
                      type="button"
                      className={styles.mobileShareBtn}
                      onClick={this.copyRoomLink}
                      title="Share room link"
                    >
                      <span>{this.state.copiedLink ? "✓" : "Share"}</span>
                    </button>
                  )}
                  {this.state.roomId && this.amIHost() && (
                    <button
                      type="button"
                      className={styles.mobileTerminateBtn}
                      onClick={this.terminateRoom}
                      title="End this watch party"
                    >
                      <span>End</span>
                    </button>
                  )}
                </div>
              </header>
            )}

            {/* Smart Portrait Video Player (auto-fits video aspect ratio so zero letterbox black bars) */}
            <div
              className={`${styles.mobileVideoWrapper} ${this.state.fullScreen ? styles.mobileVideoWrapperFullscreen : ""
                } ${this.state.isKeyboardOpen ? styles.mobileVideoWrapperKeyboardOpen : ""} ${
                this.state.viewMode === "chat" && !this.state.fullScreen ? styles.playerStageCollapsed : ""
                }`}
              style={
                !this.state.fullScreen &&
                !this.state.isLandscape &&
                !this.state.isKeyboardOpen &&
                this.state.viewMode === "movie" &&
                this.state.roomMedia &&
                this.state.videoAspectRatio
                  ? { aspectRatio: String(this.state.videoAspectRatio) }
                  : undefined
              }
            >
              {renderPlayerBox(true)}
            </div>

            {/* Content Area for Active Tab */}
            <div
              className={styles.mobileContentArea}
              style={this.state.fullScreen ? { display: "none" } : undefined}
            >
                {this.renderMiniPlayerBar()}
                {this.renderMovieStartedPill()}
                {/* TAB 1: CHAT */}
                <div
                  style={{
                    display: this.state.currentTab === "chat" ? "flex" : "none",
                    flexDirection: "column",
                    flex: 1,
                    minHeight: 0,
                    height: "100%",
                  }}
                >
                  <Chat
                    chat={this.state.chat}
                    nameMap={this.state.nameMap}
                    pictureMap={this.state.pictureMap}
                    socket={this.socket}
                    scrollTimestamp={this.state.scrollTimestamp}
                    getMediaDisplayName={this.getMediaDisplayName}
                    isChatDisabled={this.state.isChatDisabled}
                    owner={this.state.owner}
                    playlist={this.state.playlist}
                    onPlayMovie={(url) => this.roomSetMedia(url)}
                    canControl={this.haveLock()}
                    isHost={this.amIHost()}
                    roomLock={this.state.roomLock}
                    ref={this.chatRef}
                    hide={this.state.currentTab !== "chat"}
                    videoPaused={this.state.roomPaused}
                    isKeyboardOpen={this.state.isKeyboardOpen || this.state.isTyping}
                    onKeyboardToggle={(open) => {
                      this.setState({ isTyping: open, isKeyboardOpen: open });
                    }}
                  />
                </div>

                {/* TAB 2: MEDIA & QUEUE */}
                {this.state.currentTab === "media" && (
                  <div className={styles.mobileScrollPanel}>
                    {/* Card 1: Select Media / Sources */}
                    <div className={styles.mobileCard}>
                      <div className={styles.panelSectionTitle}>
                        <span>Media Source</span>
                        {isClientTranscodeSupported() && (
                          <Switch
                            size="xs"
                            label="Convert"
                            checked={this.state.convertEnabled}
                            onChange={(e) =>
                              this.setConvertEnabled(e.currentTarget.checked)
                            }
                          />
                        )}
                      </div>
                      <ComboBox
                        roomSetMedia={this.roomSetMedia}
                        playlistAdd={this.roomPlaylistAdd}
                        roomMedia={this.state.roomMedia}
                        getMediaDisplayName={this.getMediaDisplayName}
                        mediaPath={this.state.mediaPath}
                        disabled={!this.haveLock()}
                        onOpenMovieModal={this.openMovieModal}
                      />
                      {/* Quick Action Source Cards */}
                      <div className={styles.quickSourceGrid}>
                        <button
                          type="button"
                          className={`${styles.sourceCardBtn} ${styles.sourceCardScreen}`}
                          disabled={!this.haveLock()}
                          onClick={this.openMovieModal}
                          title="Browse & stream Movies & Series"
                        >
                          <div className={styles.sourceCardIcon}>
                            <WPIconMovie size={18} />
                          </div>
                          <span className={styles.sourceCardTitle}>Movies</span>
                          <span className={styles.sourceCardSub}>& Series HD</span>
                        </button>
                        {!this.localStreamToPublish && !sharer ? (
                          <button
                            type="button"
                            className={`${styles.sourceCardBtn} ${styles.sourceCardScreen}`}
                            disabled={!this.haveLock()}
                            onClick={() => this.startScreenShare(false)}
                            title="Share screen or browser tab"
                          >
                            <div className={styles.sourceCardIcon}>
                              <WPIconScreenshare size={18} />
                            </div>
                            <span className={styles.sourceCardTitle}>Screen</span>
                            <span className={styles.sourceCardSub}>Display/Tab</span>
                          </button>
                        ) : this.localStreamToPublish ? (
                          <button
                            type="button"
                            className={`${styles.sourceCardBtn} ${styles.sourceCardStop}`}
                            onClick={this.stopPublishingLocalStream}
                            title="Stop sharing your screen"
                          >
                            <div className={styles.sourceCardIcon}>
                              <WPIconClose size={18} />
                            </div>
                            <span className={styles.sourceCardTitle} style={{ color: "#e4e4e7" }}>Stop</span>
                            <span className={styles.sourceCardSub}>Screen</span>
                          </button>
                        ) : null}

                        {!this.localStreamToPublish && !sharer && (
                          <button
                            type="button"
                            className={`${styles.sourceCardBtn} ${styles.sourceCardFile}`}
                            disabled={!this.haveLock()}
                            onClick={() => this.setState({ isFileShareModalOpen: true })}
                            title="Share local video or audio file"
                          >
                            <div className={styles.sourceCardIcon}>
                              <WPIconFile size={18} />
                            </div>
                            <span className={styles.sourceCardTitle}>File Share</span>
                            <span className={styles.sourceCardSub}>Local Video</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Card 2: Playlist & Queue */}
                    <div className={styles.mobileCard}>
                      <div className={styles.panelSectionTitle}>
                        <span>Up Next & Playlist</span>
                        <Badge size="sm" variant="filled" color="gray">
                          {playlist.length}
                        </Badge>
                      </div>

                      <div className={styles.queueAddBox} style={{ marginTop: 8 }}>
                        <input
                          type="text"
                          placeholder={this.haveLock() ? "Paste link or magnet..." : "Host only — Queue locked"}
                          className={styles.queueAddInput}
                          disabled={!this.haveLock()}
                          value={this.state.quickQueueUrl}
                          onChange={(e) => this.setState({ quickQueueUrl: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && this.haveLock() && this.state.quickQueueUrl?.trim()) {
                              this.roomPlaylistAdd(this.state.quickQueueUrl.trim());
                              this.setState({ quickQueueUrl: "" });
                            }
                          }}
                        />
                        <button
                          type="button"
                          className={styles.queueAddBtn}
                          disabled={!this.state.quickQueueUrl?.trim() || !this.haveLock()}
                          onClick={() => {
                            if (this.state.quickQueueUrl?.trim()) {
                              this.roomPlaylistAdd(this.state.quickQueueUrl.trim());
                              this.setState({ quickQueueUrl: "" });
                            }
                          }}
                          title="Add to queue"
                        >
                          + Add
                        </button>
                      </div>
                      {playlist.length === 0 ? (
                        <div className={styles.emptyQueueNotice}>
                          Queue is empty
                        </div>
                      ) : (
                        <div className={styles.queueList}>
                          {playlist.map((item: PlaylistVideo, index: number) => {
                            const cardVideo = item.img && item.type !== "youtube"
                              ? { ...item, type: "youtube" as const }
                              : item;
                            return (
                              <ChatVideoCard
                                key={`${item.url}-${index}`}
                                video={cardVideo}
                                index={index}
                                controls
                                onPlay={this.roomPlaylistPlay}
                                onPlayNext={(index) => {
                                  this.roomPlaylistMove(index, 0);
                                }}
                                onRemove={(index) => {
                                  this.roomPlaylistDelete(index);
                                }}
                                disabled={!this.haveLock()}
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* TAB 3: PEOPLE & VOICE */}
                <div
                  className={styles.mobileScrollPanel}
                  style={{
                    display: this.state.currentTab === "people" ? "flex" : "none",
                    flexDirection: "column",
                  }}
                >
                  {/* Voice & Video Chat */}
                  {Boolean(this.socket) && (
                    <div className={styles.mobileCard}>
                      <div className={styles.panelSectionTitle}>
                        <span>
                          Voice & Webcams ({this.state.participants.length})
                        </span>
                      </div>
                      <VideoChat
                        ref={this.mobileVideoChatRef}
                        socket={this.socket}
                        participants={this.state.participants}
                        nameMap={this.state.nameMap}
                        pictureMap={this.state.pictureMap}
                        tsMap={this.state.tsMap}
                        rosterUpdateTS={this.state.rosterUpdateTS}
                        owner={this.state.owner}
                        isHost={this.amIHost()}
                        getLeaderTime={this.getLeaderTime}
                      />
                    </div>
                  )}
                </div>

                {/* TAB 4: SETTINGS (INLINE TAB - NO OVERLAY) */}
                {this.state.currentTab === "settings" && (
                  <div className={styles.mobileScrollPanel}>
                    <SettingsModal
                      inline
                      modalOpen={true}
                      setModalOpen={() => { }}
                      roomLock={this.state.roomLock}
                      setRoomLock={this.setRoomLock}
                      socket={this.socket}
                      roomId={this.state.roomId}
                      owner={this.state.owner}
                      setOwner={this.setOwner}
                      vanity={this.state.vanity}
                      setVanity={this.setVanity}
                      inviteLink={this.state.inviteLink}
                      password={this.state.password}
                      setPassword={this.setPassword}
                      isChatDisabled={this.state.isChatDisabled}
                      setIsChatDisabled={this.setIsChatDisabled}
                      clearChat={this.clearChat}
                      roomTitle={this.state.roomTitle}
                      setRoomTitle={this.setRoomTitle}
                      roomDescription={this.state.roomDescription}
                      setRoomDescription={this.setRoomDescription}
                      roomTitleColor={this.state.roomTitleColor}
                      setRoomTitleColor={this.setRoomTitleColor}
                      mediaPath={this.state.mediaPath}
                      setMediaPath={this.setMediaPath}
                      myName={this.state.myName}
                      updateName={this.updateName}
                      onTerminate={this.terminateRoom}
          onSaveRoomSettings={this.saveRoomSettings}
                      controlMode={this.state.controlMode}
                      cohosts={this.state.cohosts}
                      participants={this.state.participants}
                      nameMap={this.state.nameMap}
                      isHost={this.amIHost()}
                      isCohost={Boolean(this.state.roleIsCohost)}
                    />
                  </div>
                )}
              </div>

            {/* Smartphone Native Bottom Navigation Bar - hidden while typing/keyboard open, restores cleanly when closed */}
            {!this.state.fullScreen && !this.state.isKeyboardOpen && !this.state.isTyping && (
              <nav className={styles.mobileBottomNav}>
                {/* 1. Chat */}
                <button
                  type="button"
                  className={`${styles.bottomNavTab} ${this.state.currentTab === "chat" ? styles.activeTab : ""
                    }`}
                  onClick={() => {
                    this.setState({ currentTab: "chat", unreadCount: 0 });
                    this.socket?.emit("CMD:chatSeen");
                  }}
                >
                  <div className={styles.tabIconWrapper}>
                    <WPIconChat size={18} />
                    {this.state.unreadCount > 0 && this.state.currentTab !== "chat" && (
                      <span className={styles.bottomNavBadge}>
                        {this.state.unreadCount > 99 ? "99+" : this.state.unreadCount}
                      </span>
                    )}
                  </div>
                  <span className={styles.tabLabel}>Chat</span>
                </button>

                {/* 2. People */}
                <button
                  type="button"
                  className={`${styles.bottomNavTab} ${this.state.currentTab === "people" ? styles.activeTab : ""
                    }`}
                  onClick={() => this.setState({ currentTab: "people" })}
                >
                  <div className={styles.tabIconWrapper}>
                    <WPIconPeople size={18} />
                    {this.state.participants.length > 0 && (
                      <span className={styles.bottomNavBadge}>
                        {this.state.participants.length}
                      </span>
                    )}
                  </div>
                  <span className={styles.tabLabel}>People</span>
                </button>

                {/* 3. Media */}
                <button
                  type="button"
                  className={`${styles.bottomNavTab} ${this.state.currentTab === "media" ? styles.activeTab : ""
                    }`}
                  onClick={() => this.setState({ currentTab: "media" })}
                >
                  <div className={styles.tabIconWrapper}>
                    <WPIconPlaylist size={18} />
                    {playlist.length > 0 && (
                      <span className={styles.bottomNavBadge}>{playlist.length}</span>
                    )}
                  </div>
                  <span className={styles.tabLabel}>Media</span>
                </button>

                {/* 4. Settings */}
                <button
                  type="button"
                  className={`${styles.bottomNavTab} ${this.state.currentTab === "settings" ? styles.activeTab : ""
                    }`}
                  onClick={() => this.setState({ currentTab: "settings" })}
                  title="Settings"
                >
                  <div className={styles.tabIconWrapper}>
                    <WPIconSettings size={18} />
                  </div>
                  <span className={styles.tabLabel}>Settings</span>
                </button>
              </nav>
            )}
          </div>
        ) : (
          <React.Fragment>
            {!this.state.fullScreen && (
              <TopBar
                roomTitle={this.state.roomTitle}
                roomDescription={this.state.roomDescription}
                roomTitleColor={this.state.roomTitleColor}
                roomId={this.state.roomId}
                roomLock={this.state.roomLock}
                isHost={this.amIHost()}
                participantsCount={this.state.participants.length}
                isBehind={isBehind}
                onSync={onSyncAction}
                onBeforeEndParty={() => {
                  (window as any).__dipkriLeavingRoom = true;
                  this.getActiveVideoChat()?.stopWebRTC();
                }}
                onEndParty={this.executeTerminateRoom}
                viewMode={this.state.viewMode}
                onViewModeChange={this.setViewMode}
                hasUnreadChat={
                  this.state.unreadCount > 0 &&
                  this.state.viewMode === "movie" &&
                  !this.isChatActuallyVisible()
                }
                isMediaPlaying={Boolean(this.state.roomMedia && !this.state.roomPaused)}
                hasActiveMedia={Boolean(this.state.roomMedia)}
              />
            )}
            <div
              className={styles.desktopLayoutWrapper}
              style={
                this.state.fullScreen
                  ? { height: "100vh", maxHeight: "100vh", padding: 0 }
                  : undefined
              }
            >
              {/* Left Column: Cinema Media Stage */}
              <div
                className={`${styles.desktopStageColumn} ${
                  this.state.viewMode === "chat" && !this.state.fullScreen
                    ? styles.playerStageCollapsed
                    : ""
                }`}
              >
                {/* Cinema Media Bar */}
                {!this.state.fullScreen && (
                  <div className={styles.desktopMediaBar}>
                    {/* Media Search / Link Input */}
                    <div className={styles.desktopSearchWrapper}>
                      <ComboBox
                        roomSetMedia={this.roomSetMedia}
                        playlistAdd={this.roomPlaylistAdd}
                        roomMedia={this.state.roomMedia}
                        getMediaDisplayName={this.getMediaDisplayName}
                        mediaPath={this.state.mediaPath}
                        disabled={!this.haveLock()}
                        onOpenMovieModal={this.openMovieModal}
                      />
                    </div>

                    {/* Media Actions */}
                    <div className={styles.desktopMediaActions}>
                      <button
                        type="button"
                        className={`${styles.desktopPillBtn} ${styles.desktopPillScreen}`}
                        style={{
                          background: "#27272a, rgba(168, 85, 247, 0.25))",
                          borderColor: "rgba(255, 255, 255, 0.23)",
                          color: "#e4e4e7",
                        }}
                        disabled={!this.haveLock()}
                        onClick={this.openMovieModal}
                        title="Search and stream Movies & Series"
                      >
                        <span style={{ fontSize: 13 }}>🎬</span>
                        <span>Movies</span>
                      </button>
                      {this.localStreamToPublish ? (
                        <button
                          type="button"
                          className={`${styles.desktopPillBtn} ${styles.desktopPillStop}`}
                          onClick={this.stopPublishingLocalStream}
                          title="Stop sharing your screen or stream"
                        >
                          <WPIconClose size={15} />
                          <span>Stop Share</span>
                        </button>
                      ) : (
                        !sharer && (
                          <button
                            type="button"
                            className={`${styles.desktopPillBtn} ${styles.desktopPillScreen}`}
                            disabled={!this.haveLock()}
                            onClick={() => this.startScreenShare(false)}
                            title="Share your screen with room"
                          >
                            <WPIconScreenshare size={15} />
                            <span>Screenshare</span>
                          </button>
                        )
                      )}

                      {!this.localStreamToPublish && !sharer && (
                        <button
                          type="button"
                          className={`${styles.desktopPillBtn} ${styles.desktopPillFile}`}
                          disabled={!this.haveLock()}
                          onClick={() => this.setState({ isFileShareModalOpen: true })}
                          title="Stream a local video file from your computer"
                        >
                          <WPIconFile size={15} />
                          <span>File</span>
                        </button>
                      )}

                      {Boolean(this.context.streamPath) && (
                        <SearchComponent
                          setMedia={this.roomSetMedia}
                          playlistAdd={this.roomPlaylistAdd}
                          type={"stream"}
                          setShowMultiSelect={this.setMultiSelectModal}
                          setFileSelection={this.setFileSelection}
                          disabled={!this.haveLock()}
                        />
                      )}

                      {/* Playlist Quick Switch / Badge */}
                      <button
                        type="button"
                        className={`${styles.desktopPillBtn} ${this.state.desktopSidebarTab === "playlist" && this.state.showChatColumn
                          ? styles.desktopPillActive
                          : ""
                          }`}
                        onClick={() => {
                          this.setState({
                            showChatColumn: true,
                            desktopSidebarTab: "playlist",
                          });
                        }}
                        title="View & manage video queue"
                      >
                        <WPIconPlaylist size={15} />
                        <span>Queue</span>
                        {playlist.length > 0 && (
                          <span className={styles.desktopPillBadge}>
                            {playlist.length}
                          </span>
                        )}
                      </button>

                      {/* Audio Boost Toggle */}
                      <button
                        type="button"
                        className={`${styles.desktopPillBtn} ${(this.state.audioBoost || 100) > 100
                          ? styles.desktopPillActive
                          : ""
                          }`}
                        onClick={this.cycleAudioBoost}
                        title="Boost dialogue and movie audio (1x, 1.5x, 2x)"
                      >
                        <WPIconVolumeOn size={14} />
                        <span>Boost {this.state.audioBoost === 150 ? "1.5x" : this.state.audioBoost === 200 ? "2x" : "1x"}</span>
                      </button>

                      {/* Optional Transcoder Switch */}
                      {isClientTranscodeSupported() && (
                        <div className={styles.desktopConvertSwitch}>
                          <Tooltip
                            multiline
                            w={260}
                            refProp="rootRef"
                            label="Convert audio/video in real-time if codec is unsupported"
                          >
                            <Switch
                              size="xs"
                              label="Convert"
                              checked={this.state.convertEnabled}
                              onChange={(e) =>
                                this.setConvertEnabled(e.currentTarget.checked)
                              }
                            />
                          </Tooltip>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Player Stage with Theater Toggle Pill */}
                <div className={styles.desktopPlayerStage}>
                  {renderPlayerBox(false)}

                  {/* Floating Cinema Theater Pill */}
                  {!this.state.fullScreen && (
                    <div className={styles.desktopTheaterPill}>
                      <button
                        type="button"
                        className={styles.desktopTheaterBtn}
                        onClick={() => {
                          const newVal = !this.state.showChatColumn;
                          this.setState({
                            showChatColumn: newVal,
                            unreadCount: newVal ? 0 : this.state.unreadCount,
                          });
                          if (newVal && (this.state.desktopSidebarTab ?? "chat") === "chat") {
                            this.socket?.emit("CMD:chatSeen");
                          }
                          window.localStorage.setItem(
                            "dipkri-showchatcolumn",
                            Number(newVal).toString(),
                          );
                        }}
                        title={
                          this.state.showChatColumn
                            ? "Expand video to Cinema Theater mode"
                            : "Restore sidebar console"
                        }
                      >
                        {this.state.showChatColumn ? (
                          <WPIconChevronRight size={18} />
                        ) : this.state.unreadCount > 0 ? (
                          <div className={styles.theaterUnreadDot} />
                        ) : (
                          <WPIconChevronLeft size={18} />
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column: Desktop Command Center Sidebar (340px Compact, or 820px Focused in Chat Mode) */}
              <div
                className={`${styles.desktopSidebarColumn} ${
                  this.state.viewMode === "chat" ? styles.desktopChatFocusColumn : ""
                }`}
                style={
                  this.state.viewMode === "chat"
                    ? undefined
                    : {
                        width: this.state.showChatColumn ? 340 : 0,
                        maxWidth: this.state.showChatColumn ? 340 : 0,
                        opacity: this.state.showChatColumn ? 1 : 0,
                        pointerEvents: this.state.showChatColumn ? "auto" : "none",
                        borderWidth: this.state.showChatColumn ? 1 : 0,
                        padding: this.state.showChatColumn ? undefined : 0,
                      }
                }
              >
                {this.renderMiniPlayerBar()}
                {this.renderMovieStartedPill()}
                {/* Sidebar Header: Nickname Display + Invite */}
                <div className={styles.desktopSidebarHeader}>
                  <div
                    className={styles.desktopUserPill}
                    title={`Signed in as ${this.state.myName}`}
                  >
                    <div className={styles.desktopUserAvatar}>
                      {this.state.myPicture ? (
                        <img
                          src={this.state.myPicture}
                          alt={this.state.myName}
                        />
                      ) : (
                        <WPIconUser size={13} />
                      )}
                    </div>
                    <span className={styles.desktopUserNameText}>
                      {this.state.myName}
                    </span>
                  </div>
                  <InviteButton />
                </div>

                {/* Sidebar Navigation Tabs: Chat, People, Media, Settings */}
                <div className={styles.desktopSidebarNav}>
                  <button
                    type="button"
                    className={`${styles.desktopNavTab} ${(this.state.desktopSidebarTab ?? "chat") === "chat"
                      ? styles.desktopNavTabActive
                      : ""
                      }`}
                    onClick={() => {
                      this.setState({
                        desktopSidebarTab: "chat",
                        unreadCount: 0,
                      });
                      this.socket?.emit("CMD:chatSeen");
                    }}
                  >
                    <WPIconChat size={15} />
                    <span>Chat</span>
                    {(this.state.desktopSidebarTab ?? "chat") !== "chat" &&
                      this.state.unreadCount > 0 && (
                        <span className={styles.desktopNavBadge}>
                          {this.state.unreadCount}
                        </span>
                      )}
                  </button>

                  <button
                    type="button"
                    className={`${styles.desktopNavTab} ${this.state.desktopSidebarTab === "people"
                      ? styles.desktopNavTabActive
                      : ""
                      }`}
                    onClick={() => {
                      this.setState({ desktopSidebarTab: "people" });
                    }}
                  >
                    <WPIconPeople size={15} />
                    <span>People</span>
                    <span className={styles.desktopNavCount}>
                      {this.state.participants.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    className={`${styles.desktopNavTab} ${this.state.desktopSidebarTab === "playlist"
                      ? styles.desktopNavTabActive
                      : ""
                      }`}
                    onClick={() => {
                      this.setState({ desktopSidebarTab: "playlist" });
                    }}
                  >
                    <WPIconPlaylist size={15} />
                    <span>Media</span>
                    {playlist.length > 0 && (
                      <span className={styles.desktopNavCount}>
                        {playlist.length}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    className={`${styles.desktopNavTab} ${this.state.desktopSidebarTab === "settings"
                      ? styles.desktopNavTabActive
                      : ""
                      }`}
                    onClick={() => {
                      this.setState({ desktopSidebarTab: "settings" });
                    }}
                  >
                    <WPIconSettings size={15} />
                    <span>Settings</span>
                  </button>
                </div>

                {/* Sidebar Body */}
                <div className={styles.desktopSidebarBody}>
                  {/* TAB 1: Chat */}
                  <div
                    style={{
                      display:
                        (this.state.desktopSidebarTab ?? "chat") === "chat"
                          ? "flex"
                          : "none",
                      flexDirection: "column",
                      height: "100%",
                      width: "100%",
                    }}
                  >
                    <Chat
                      chat={this.state.chat}
                      nameMap={this.state.nameMap}
                      pictureMap={this.state.pictureMap}
                      socket={this.socket}
                      scrollTimestamp={this.state.scrollTimestamp}
                      getMediaDisplayName={this.getMediaDisplayName}
                      isChatDisabled={this.state.isChatDisabled}
                      owner={this.state.owner}
                      roomLock={this.state.roomLock}
                      playlist={this.state.playlist}
                      onPlayMovie={(url) => this.roomSetMedia(url)}
                      canControl={this.haveLock()}
                      isHost={this.amIHost()}
                      ref={this.chatRef}
                      hide={
                        this.state.viewMode === "chat"
                          ? (this.state.desktopSidebarTab ?? "chat") !== "chat"
                          : !this.state.showChatColumn || (this.state.desktopSidebarTab ?? "chat") !== "chat"
                      }
                      videoPaused={this.state.roomPaused}
                    />
                  </div>

                  {/* TAB 2: People & WebRTC Voice/Video */}
                  <div
                    style={{
                      display:
                        this.state.desktopSidebarTab === "people"
                          ? "flex"
                          : "none",
                      flexDirection: "column",
                      height: "100%",
                      width: "100%",
                      overflowY: "auto",
                      padding: "10px",
                      gap: "10px",
                    }}
                  >
                    {Boolean(this.socket) && (
                      <VideoChat
                        ref={this.videoChatRef}
                        socket={this.socket}
                        participants={this.state.participants}
                        nameMap={this.state.nameMap}
                        pictureMap={this.state.pictureMap}
                        tsMap={this.state.tsMap}
                        rosterUpdateTS={this.state.rosterUpdateTS}
                        owner={this.state.owner}
                        isHost={this.amIHost()}
                        getLeaderTime={this.getLeaderTime}
                      />
                    )}
                  </div>

                  {/* TAB 3: Video Queue / Playlist */}
                  <div
                    style={{
                      display:
                        this.state.desktopSidebarTab === "playlist"
                          ? "flex"
                          : "none",
                      flexDirection: "column",
                      height: "100%",
                      width: "100%",
                      overflowY: "auto",
                      padding: "12px",
                      gap: "8px",
                    }}
                  >
                    <div className={styles.desktopQueueHeader}>
                      <span>Upcoming Videos ({playlist.length})</span>
                      {playlist.length > 0 && (
                        <button
                          type="button"
                          className={styles.queueClearBtn}
                          disabled={!this.haveLock()}
                          onClick={() => {
                            for (let i = playlist.length - 1; i >= 0; i--) {
                              this.roomPlaylistDelete(i);
                            }
                          }}
                          title="Clear all videos from playlist"
                        >
                          Clear All
                        </button>
                      )}
                    </div>

                    <div className={styles.queueAddBox}>
                      <input
                        type="text"
                        placeholder={this.haveLock() ? "Paste link or magnet..." : "Host only — Queue locked"}
                        className={styles.queueAddInput}
                        disabled={!this.haveLock()}
                        value={this.state.quickQueueUrl}
                        onChange={(e) => this.setState({ quickQueueUrl: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && this.haveLock() && this.state.quickQueueUrl?.trim()) {
                            this.roomPlaylistAdd(this.state.quickQueueUrl.trim());
                            this.setState({ quickQueueUrl: "" });
                          }
                        }}
                      />
                      <button
                        type="button"
                        className={styles.queueAddBtn}
                        disabled={!this.state.quickQueueUrl?.trim() || !this.haveLock()}
                        onClick={() => {
                          if (this.state.quickQueueUrl?.trim()) {
                            this.roomPlaylistAdd(this.state.quickQueueUrl.trim());
                            this.setState({ quickQueueUrl: "" });
                          }
                        }}
                        title="Add to queue"
                      >
                        + Add
                      </button>
                    </div>

                    {playlist.length === 0 ? (
                      <div className={styles.desktopEmptyQueue}>
                        <div className={styles.emptyQueueIcon}>
                          <WPIconPlaylist size={36} />
                        </div>
                        <div className={styles.emptyQueueTitle}>
                          Queue is Empty
                        </div>
                        <div className={styles.emptyQueueSub}>
                          Paste any YouTube link, magnet, or video URL in the search bar above to queue videos.
                        </div>
                      </div>
                    ) : (
                      playlist.map((item: PlaylistVideo, index: number) => {
                        if (Boolean(item.img)) {
                          item.type = "youtube";
                        }
                        return (
                          <div key={index} className={styles.desktopQueueItem}>
                            <ChatVideoCard
                              video={item}
                              index={index}
                              controls
                              onPlay={this.roomPlaylistPlay}
                              onPlayNext={(idx) => {
                                this.roomPlaylistMove(idx, 0);
                              }}
                              onRemove={(idx) => {
                                this.roomPlaylistDelete(idx);
                              }}
                              disabled={!this.haveLock()}
                            />
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* TAB 4: Room & Video Settings */}
                  <div
                    style={{
                      display:
                        this.state.desktopSidebarTab === "settings"
                          ? "flex"
                          : "none",
                      flexDirection: "column",
                      height: "100%",
                      width: "100%",
                      overflowY: "auto",
                      padding: "10px",
                    }}
                  >
                    <SettingsModal
                      inline
                      modalOpen={true}
                      setModalOpen={() => { }}
                      roomLock={this.state.roomLock}
                      setRoomLock={this.setRoomLock}
                      socket={this.socket}
                      roomId={this.state.roomId}
                      owner={this.state.owner}
                      setOwner={this.setOwner}
                      vanity={this.state.vanity}
                      setVanity={this.setVanity}
                      inviteLink={this.state.inviteLink}
                      password={this.state.password}
                      setPassword={this.setPassword}
                      isChatDisabled={this.state.isChatDisabled}
                      setIsChatDisabled={this.setIsChatDisabled}
                      clearChat={this.clearChat}
                      roomTitle={this.state.roomTitle}
                      setRoomTitle={this.setRoomTitle}
                      roomDescription={this.state.roomDescription}
                      setRoomDescription={this.setRoomDescription}
                      roomTitleColor={this.state.roomTitleColor}
                      setRoomTitleColor={this.setRoomTitleColor}
                      mediaPath={this.state.mediaPath}
                      setMediaPath={this.setMediaPath}
                      myName={this.state.myName}
                      updateName={this.updateName}
                      controlMode={this.state.controlMode}
                      cohosts={this.state.cohosts}
                      participants={this.state.participants}
                      nameMap={this.state.nameMap}
                      onTerminate={this.terminateRoom}
          onSaveRoomSettings={this.saveRoomSettings}
                      isHost={this.amIHost()}
                      isCohost={Boolean(this.state.roleIsCohost)}
                    />
                  </div>
                </div>
              </div>
            </div>
          </React.Fragment>
        )}
      </React.Fragment>
    );
  }
}
