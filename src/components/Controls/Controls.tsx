import React, { useMemo, useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { Badge, Menu, Progress } from "@mantine/core";
import {
  formatTimestamp,
  getDefaultPicture,
  getColorForStringHex,
  formatSpeed,
  serverPath,
  type MovieServer,
  isMovie,
  isNativeAndroidShell,
  postAndroidBridgeMessage,
  cleanMovieTitle,
} from "../../utils/utils";
import styles from "./Controls.module.css";
import {
  WPIconPlay,
  WPIconPause,
  WPIconRewind10,
  WPIconForward10,
  WPIconSkipForward,
  WPIconCaptions,
  WPIconTheater,
  WPIconFullscreen,
  WPIconFullscreenExit,
  WPIconPictureInPicture,
  WPIconSync,
  WPIconSpeed,
  WPIconCheck,
  WPIconChat,
  WPIconClose,
  WPIconSettings,
  WPIconVolumeOn,
  WPIconVolumeLow,
  WPIconVolumeOff,
  WPIconMonitor,
  WPIconSearch,
  WPIconIntermission,
  WPIconVideo,
  WPIconVideoOff,
  WPIconMicrophone,
  WPIconMicrophoneOff,
  WPIconLock,
  WPIconLockOpen,
} from "../Icons/CustomIcons";
import {
  getWebcamSettings,
  setWebcamSettings,
  BubbleSize,
} from "../VideoChat/webcamSettings";
import {
  getPlayerSettings,
  setPlayerSettings,
  getSubPrefs,
  saveSubPrefs,
  PLAYER_SETTINGS_CHANGED_EVENT,
  PlayerSettingsState,
  CaptionSize,
  CaptionColor,
  CaptionStyle,
  CaptionPosition,
} from "../PlayerSettings/playerSettings";
import { qualityManager, QUALITY_PRESETS } from "../PlayerSettings/qualityManager";
import { audioEnhancer } from "../PlayerSettings/audioEnhancer";
import { Chat } from "../Chat/Chat";
import { PlayerSettingsMenu } from "./PlayerSettingsMenu";

interface ControlsProps {
  duration: number;
  video: string;
  paused: boolean;
  muted: boolean;
  volume: number;
  subtitled: boolean;
  currentTime: number;
  disabled?: boolean;
  onDisabledControlAttempt?: () => void;
  leaderTime?: number;
  isPauseDisabled?: boolean;
  playbackRate: number;
  roomPlaybackRate: number;
  isYouTube: boolean;
  isLiveStream: boolean;
  timeRanges: { start: number; end: number }[];
  loop: boolean;
  roomTogglePlay: () => void;
  roomSeek: (time: number) => void;
  roomSetPlaybackRate: (rate: number) => void;
  roomSetLoop: (loop: boolean) => void;
  isFullScreen?: boolean;
  localFullScreen: (fs: boolean) => void;
  localToggleMute: () => void;
  localSubtitleModal: () => void;
  localSeek: () => void;
  localSetVolume: (volume: number) => void;
  localSetSubtitleMode: (
    mode: TextTrackMode,
    lang?: string,
    trackIndex?: number,
  ) => void;
  roomPlaylistPlay: (index: number) => void;
  playlist: PlaylistVideo[];
  chat?: ChatMessage[];
  nameMap?: StringDict;
  pictureMap?: StringDict;
  socket?: any;
  getMediaDisplayName?: (input?: string) => string;
  isChatDisabled?: boolean;
  owner?: string | undefined;
  roomLock?: string;
  chatRef?: React.RefObject<Chat>;
  onOpenSettings?: () => void;
  showChatColumn?: boolean;
  isMobileView?: boolean;
  currentTab?: string;
  clientId?: string;
  myName?: string;
  roomSubtitle?: string;
  unreadCount?: number;
  onClearUnread?: () => void;
  participants?: User[];
  onJoinVideo?: () => void;
  onLeaveVideo?: () => void;
  onToggleVideo?: () => void;
  onToggleAudio?: () => void;
  isVideoMuted?: boolean;
  isAudioMuted?: boolean;
  downloaded?: number;
  total?: number;
  speed?: number;
  connections?: number;
  downloadPercent?: number;
  bufferedSeconds?: number;
  serverPercent?: number;
  convertProgress?: number;
  isMovie?: boolean;
  movieServer?: MovieServer;
  onSelectMovieServer?: (server: MovieServer) => void;
  onOpenMovieModal?: () => void;
  onScreenLockChange?: (locked: boolean) => void;
  hotMoments?: Array<{ timestamp: number; topEmoji: string; count: number }>;
  onStartIntermission?: (durationSec: number) => void;
  hideCenterControls?: boolean;
}

export const Controls = (props: ControlsProps) => {
  const [hoverState, setHoverState] = useState({
    hoverTimestamp: 0,
    hoverPos: 0,
  });
  const [showTimestamp, setShowTimestamp] = useState(false);
  const [visible, setVisible] = useState(true);
  const [isFullscreenInternal, setIsFullscreenInternal] = useState(
    Boolean(document.fullscreenElement || (document as any).webkitFullscreenElement)
  );
  const isFullscreen = Boolean(props.isFullScreen || isFullscreenInternal);
  const [isLandscapeMobile, setIsLandscapeMobile] = useState(false);
  const [isPortraitMobile, setIsPortraitMobile] = useState(false);
  const [isPipActive, setIsPipActive] = useState(Boolean(document.pictureInPictureElement));
  const [isPipSupported, setIsPipSupported] = useState(false);
  const [doubleTapRipple, setDoubleTapRipple] = useState<"rewind" | "forward" | "play" | "pause" | null>(null);
  const [isChatDrawerOpen, setIsChatDrawerOpen] = useState(false);
  const [isVideoDrawerOpen, setIsVideoDrawerOpen] = useState(false);
  const [activeStripMsg, setActiveStripMsg] = useState<ChatMessage | null>(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [showIntermissionMenu, setShowIntermissionMenu] = useState(false);
  const [webcamState, setWebcamState] = useState(() => getWebcamSettings());

  const videoUsersCount = (props.participants || []).filter((p) => p.isVideoChat).length;
  const hasOurStream = Boolean(typeof window !== "undefined" && window.dipkri?.ourStream);

  useEffect(() => {
    const handleWebcamChange = (e: any) => {
      if (e?.detail) {
        setWebcamState((prev) => ({ ...prev, ...e.detail }));
      }
    };
    window.addEventListener("dipkri-webcam-settings-changed", handleWebcamChange);
    return () => {
      window.removeEventListener("dipkri-webcam-settings-changed", handleWebcamChange);
    };
  }, []);

  useEffect(() => {
    try {
      if (typeof window !== "undefined") {
        (window as any).__dipkri_controls_visible = visible;
      }
      window.dispatchEvent(
        new CustomEvent("controls-visibility", { detail: { visible } })
      );
    } catch {}
  }, [visible]);

  const [aspectRatio, setAspectRatio] = useState<string>("default");
  const [videoFlip, setVideoFlip] = useState<string>("normal");
  const [subtitleOffset, setSubtitleOffset] = useState<number>(() => (getSubPrefs().offsetMs || 0) / 1000);
  const touchScrubTimeRef = useRef<number | null>(null);
  const [isScreenLocked, setIsScreenLocked] = useState<boolean>(false);
  const [showLockOnly, setShowLockOnly] = useState<boolean>(false);
  const [brightness, setBrightness] = useState<number>(1);
  const [gestureHud, setGestureHud] = useState<{ type: "brightness" | "volume"; value: number } | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number; zone: "left" | "right"; startVal: number; moved: boolean } | null>(null);
  const gestureHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [upNextDismissedUrl, setUpNextDismissedUrl] = useState<string>("");
  const [upNextCountdown, setUpNextCountdown] = useState<number>(10);
  const lockTimerRef = useRef<NodeJS.Timeout | null>(null);
  const onScreenLockChangeRef = useRef(props.onScreenLockChange);
  onScreenLockChangeRef.current = props.onScreenLockChange;
  useEffect(() => {
    return () => {
      onScreenLockChangeRef.current?.(false);
    };
  }, []);
  const [isPlayerSettingsOpen, setIsPlayerSettingsOpen] = useState<boolean>(false);
  const [audioBoost, setAudioBoost] = useState<number>(() =>
    Math.max(1, Math.round((getPlayerSettings().audioBoost || 100) / 100)),
  );
  const [selectedQuality, setSelectedQuality] = useState<string>(
    () => getPlayerSettings().quality || "auto",
  );

  const isPlayerSettingsOpenRef = useRef(isPlayerSettingsOpen);
  isPlayerSettingsOpenRef.current = isPlayerSettingsOpen;

  // Real video transform (flip)
  useEffect(() => {
    const leftVideo = document.getElementById("leftVideo") as HTMLVideoElement | null;
    if (!leftVideo) return;
    if (videoFlip === "horizontal") {
      leftVideo.style.transform = "scaleX(-1)";
    } else if (videoFlip === "vertical") {
      leftVideo.style.transform = "scaleY(-1)";
    } else {
      leftVideo.style.transform = "none";
    }
  }, [videoFlip]);

  // Real aspect ratio
  useEffect(() => {
    const leftVideo = document.getElementById("leftVideo") as HTMLVideoElement | null;
    if (!leftVideo) return;
    if (aspectRatio === "fill") {
      leftVideo.style.objectFit = "cover";
      leftVideo.style.aspectRatio = "initial";
      leftVideo.style.width = "100%";
      leftVideo.style.height = "100%";
      leftVideo.style.maxHeight = "100%";
      leftVideo.style.margin = "0 auto";
    } else if (aspectRatio === "fit") {
      leftVideo.style.objectFit = "contain";
      leftVideo.style.aspectRatio = "initial";
      leftVideo.style.width = "100%";
      leftVideo.style.height = "100%";
      leftVideo.style.maxHeight = "100%";
      leftVideo.style.margin = "0 auto";
    } else if (aspectRatio === "16:9") {
      leftVideo.style.objectFit = "fill";
      leftVideo.style.aspectRatio = "16 / 9";
      leftVideo.style.width = "100%";
      leftVideo.style.height = "auto";
      leftVideo.style.maxHeight = "100%";
      leftVideo.style.margin = "0 auto";
    } else if (aspectRatio === "4:3") {
      leftVideo.style.objectFit = "fill";
      leftVideo.style.aspectRatio = "4 / 3";
      leftVideo.style.width = "auto";
      leftVideo.style.height = "100%";
      leftVideo.style.maxHeight = "100%";
      leftVideo.style.margin = "0 auto";
    } else if (aspectRatio === "21:9") {
      leftVideo.style.objectFit = "fill";
      leftVideo.style.aspectRatio = "21 / 9";
      leftVideo.style.width = "100%";
      leftVideo.style.height = "auto";
      leftVideo.style.maxHeight = "100%";
      leftVideo.style.margin = "0 auto";
    } else {
      leftVideo.style.objectFit = "contain";
      leftVideo.style.aspectRatio = "initial";
      leftVideo.style.width = "100%";
      leftVideo.style.height = "auto";
      leftVideo.style.maxHeight = "100%";
      leftVideo.style.margin = "0 auto";
    }
  }, [aspectRatio]);

  // Real subtitle offset
  useEffect(() => {
    const leftVideo = document.getElementById("leftVideo") as HTMLVideoElement | null;
    if (!leftVideo || !leftVideo.textTracks) return;
    for (let t = 0; t < leftVideo.textTracks.length; t++) {
      const track = leftVideo.textTracks[t];
      if (track && track.cues) {
        for (let i = 0; i < track.cues.length; i++) {
          const cue = track.cues[i] as any;
          if (cue) {
            if (typeof cue.origStart !== "number") {
              cue.origStart = cue.startTime;
              cue.origEnd = cue.endTime;
            }
            cue.startTime = cue.origStart + subtitleOffset;
            cue.endTime = cue.origEnd + subtitleOffset;
          }
        }
      }
    }
  }, [subtitleOffset]);

  const [playerSettingsState, setPlayerSettingsState] = useState<PlayerSettingsState>(() => getPlayerSettings());
  const [settingsTab, setSettingsTab] = useState<"audio" | "subtitles" | "quality" | "more">("audio");

  useEffect(() => {
    const handlePlayerSettingsChange = (e: any) => {
      if (e?.detail) {
        setPlayerSettingsState((prev) => ({ ...prev, ...e.detail }));
        if (typeof e.detail.audioBoost === "number") {
          setAudioBoost(Math.max(1, Math.round(e.detail.audioBoost / 100)));
        }
        if (typeof e.detail.quality === "string") {
          setSelectedQuality(e.detail.quality);
        }
      }
    };
    window.addEventListener(PLAYER_SETTINGS_CHANGED_EVENT, handlePlayerSettingsChange);
    return () => {
      window.removeEventListener(PLAYER_SETTINGS_CHANGED_EVENT, handlePlayerSettingsChange);
    };
  }, []);

  const [audioTracksRevision, setAudioTracksRevision] = useState(0);

  useEffect(() => {
    const handleAudioTracksUpdate = () => {
      setAudioTracksRevision((v) => v + 1);
    };
    window.addEventListener("dipkri-audio-tracks-updated", handleAudioTracksUpdate);
    window.addEventListener("dipkri-subtitles-updated", handleAudioTracksUpdate);
    const video = document.getElementById("leftVideo") as HTMLVideoElement | null;
    if (video) {
      video.addEventListener("loadedmetadata", handleAudioTracksUpdate);
    }
    return () => {
      window.removeEventListener("dipkri-audio-tracks-updated", handleAudioTracksUpdate);
      window.removeEventListener("dipkri-subtitles-updated", handleAudioTracksUpdate);
      if (video) {
        video.removeEventListener("loadedmetadata", handleAudioTracksUpdate);
      }
    };
  }, [props.video]);

  const currentMediaTitle = useMemo(() => {
    return props.getMediaDisplayName
      ? props.getMediaDisplayName(props.video)
      : props.video || "";
  }, [props.video, props.getMediaDisplayName]);

  useEffect(() => {
    if (currentMediaTitle || props.video) {
      audioEnhancer.setMediaName(currentMediaTitle || props.video || "", props.video);
    }
  }, [currentMediaTitle, props.video]);

  const audioTracks = useMemo(() => {
    return audioEnhancer.getAvailableTracks(
      typeof document !== "undefined"
        ? (document.getElementById("leftVideo") as HTMLMediaElement)
        : null,
      currentMediaTitle || props.video,
    );
  }, [
    props.video,
    currentMediaTitle,
    isMenuOpen,
    audioTracksRevision,
    playerSettingsState.audioTrack,
  ]);

  const hasMultipleAudioTracks = useMemo(() => {
    return audioEnhancer.hasMultiAudioStreams(
      typeof document !== "undefined"
        ? (document.getElementById("leftVideo") as HTMLMediaElement)
        : null,
      currentMediaTitle || props.video,
    );
  }, [props.video, currentMediaTitle, isMenuOpen, audioTracksRevision]);

  const attachedSubtitleTracks = useMemo(() => {
    if (typeof document === "undefined") return [];
    const video = document.getElementById("leftVideo") as HTMLVideoElement;
    const tracks: { index: number; label: string; language?: string; active: boolean; url?: string }[] = [];
    if (video && video.textTracks) {
      for (let i = 0; i < video.textTracks.length; i++) {
        const t = video.textTracks[i];
        tracks.push({
          index: i,
          label: t.label || t.language || `Subtitle Track ${i + 1}`,
          language: t.language || undefined,
          active: t.mode === "showing",
        });
      }
    }

    // Include text-based embedded MKV / MP4 subtitle streams detected by audioEnhancer
    const embeddedSubs = audioEnhancer
      .getAvailableSubtitleTracks()
      .filter((s: any) => !/(pgs|dvd|dvb|vobsub|xsub)/i.test(s?.codec || ""));
    if (embeddedSubs && embeddedSubs.length > 0 && props.video) {
      let fileParam = "";
      let cleanTorrent = props.video;
      try {
        const u = new URL(props.video, window.location.origin);
        cleanTorrent = u.searchParams.get("torrent") || cleanTorrent;
        const fIdx = u.searchParams.get("fileIndex");
        if (fIdx !== null && fIdx !== "") {
          fileParam = `&fileIndex=${encodeURIComponent(fIdx)}`;
        }
      } catch {
        const fIdx = props.video.match(/[?&]fileIndex=(\d+)/i) || props.video.match(/%26fileIndex%3D(\d+)/i);
        if (fIdx) {
          fileParam = `&fileIndex=${fIdx[1]}`;
        }
        cleanTorrent = props.video.replace(/^.*\/stream\?torrent=/, "").split("&")[0];
        try {
          cleanTorrent = decodeURIComponent(cleanTorrent);
        } catch {}
      }

      embeddedSubs.forEach((sub: any, i: number) => {
        const subUrl = `${serverPath}/streamSubtitle?torrent=${encodeURIComponent(cleanTorrent)}&streamIndex=${sub.streamIndex}${fileParam}`;
        const isActive = props.roomSubtitle === subUrl;
        tracks.push({
          index: 100 + i,
          label: `${sub.label || sub.language || `Subtitle ${i + 1}`} (Embedded)`,
          language: sub.language,
          active: isActive,
          url: subUrl,
        });
      });
    }

    return tracks;
  }, [props.video, props.subtitled, props.roomSubtitle, isMenuOpen, audioTracksRevision]);

  const nativeResolution = useMemo(() => {
    if (typeof document === "undefined") return "";
    const video = document.getElementById("leftVideo") as HTMLVideoElement;
    if (!video || !video.videoWidth) return "";
    return `${video.videoWidth}x${video.videoHeight}`;
  }, [props.video, isMenuOpen]);

  const hasAdaptiveQuality = useMemo(() => {
    if (props.isYouTube) return true;
    if (typeof window !== "undefined") {
      const hlsLevels = ((window as any).dipkri?.hls?.levels?.length ?? 0) > 1;
      const dashLevels = (((window as any).dipkri?.dash as any)?.getBitrateInfoListFor?.("video")?.length ?? 0) > 1;
      return hlsLevels || dashLevels;
    }
    return false;
  }, [props.isYouTube, isMenuOpen, props.video]);

  const hideTimerRef = useRef<NodeJS.Timeout | null>(null);
  const lastTapRef = useRef<{ time: number; x: number }>({ time: 0, x: 0 });
  const lastTouchTimeRef = useRef<number>(0);
  const rippleTimerRef = useRef<NodeJS.Timeout | null>(null);
  const stripTimerRef = useRef<NodeJS.Timeout | null>(null);
  const lastChatLenRef = useRef(props.chat?.length || 0);
  const internalChatRef = useRef<Chat>(null);

  const {
    roomTogglePlay,
    roomSeek,
    localFullScreen,
    localSubtitleModal,
    localSeek,
    currentTime,
    leaderTime,
    disabled,
    subtitled,
    paused,
    isLiveStream,
    playlist,
    roomPlaylistPlay,
    timeRanges,
    roomSetPlaybackRate,
    roomPlaybackRate,
    nameMap,
  } = props;

  // Auto-hide controls logic (default 6500ms for generous comfortable touch interaction)
  const isMenuOpenRef = useRef(isMenuOpen);
  isMenuOpenRef.current = isMenuOpen;
  const isDrawerOpenRef = useRef(isChatDrawerOpen || isVideoDrawerOpen);
  isDrawerOpenRef.current = isChatDrawerOpen || isVideoDrawerOpen;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const scheduleHide = useCallback((delay = 3500) => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    // Don't auto-hide when paused, or while a dropdown menu, video/chat drawer, or settings menu is open
    if (pausedRef.current || isMenuOpenRef.current || isDrawerOpenRef.current || isPlayerSettingsOpenRef.current) {
      setVisible(true);
      return;
    }
    hideTimerRef.current = setTimeout(() => {
      if (!pausedRef.current && !isMenuOpenRef.current && !isDrawerOpenRef.current && !isPlayerSettingsOpenRef.current) {
        setVisible(false);
      }
    }, delay);
  }, []);

  const resetHideTimer = useCallback(() => {
    setVisible(true);
    scheduleHide(pausedRef.current ? 8000 : 3500);
  }, [scheduleHide]);

  // Global activity listener on window / player
  useEffect(() => {
    resetHideTimer();

    const onUserActivity = () => {
      resetHideTimer();
    };

    window.addEventListener("mousemove", onUserActivity, { passive: true });
    window.addEventListener("keydown", onUserActivity, { passive: true });

    return () => {
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
      }
      window.removeEventListener("mousemove", onUserActivity);
      window.removeEventListener("keydown", onUserActivity);
    };
  }, [resetHideTimer]);

  useEffect(() => {
    if (isMenuOpen || isChatDrawerOpen || isVideoDrawerOpen || paused) {
      setVisible(true);
      if (hideTimerRef.current) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    } else {
      scheduleHide(3500);
    }
  }, [isMenuOpen, isChatDrawerOpen, isVideoDrawerOpen, paused, scheduleHide]);

  // Universal mobile/tablet & desktop landscape detection listener
  useEffect(() => {
    const checkLandscape = () => {
      if (typeof window === "undefined") return;
      const isLandscape = window.innerWidth > window.innerHeight;
      const isMobileDevice = Boolean(
        props.isMobileView ||
        window.innerHeight <= 680 ||
        window.innerWidth <= 1024 ||
        /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
      );
      const isLand = isLandscape && (isMobileDevice || window.matchMedia("(orientation: landscape)").matches);
      setIsLandscapeMobile(isLand);
      setIsPortraitMobile(Boolean(isMobileDevice && !isLandscape));
    };
    checkLandscape();
    window.addEventListener("resize", checkLandscape);
    window.addEventListener("orientationchange", checkLandscape);
    return () => {
      window.removeEventListener("resize", checkLandscape);
      window.removeEventListener("orientationchange", checkLandscape);
    };
  }, [props.isMobileView]);

  // Fullscreen and PiP state listeners
  useEffect(() => {
    const handleFullscreenChange = () => {
      // Check standard and webkit-prefixed fullscreen element (Android Chrome/WebView)
      const fs = Boolean(
        document.fullscreenElement || (document as any).webkitFullscreenElement
      );
      setIsFullscreenInternal(fs);
      if (!fs) {
        setIsChatDrawerOpen(false);
      }
    };
    const handlePipChange = () => {
      setIsPipActive(Boolean(document.pictureInPictureElement));
    };

    const hasNativePip = Boolean(
      isNativeAndroidShell ||
        (window as any).dipkriAndroidChannel?.postMessage ||
        (window as any).dipkriAndroid?.enterPictureInPicture,
    );
    if ((document.pictureInPictureEnabled && !props.isYouTube) || hasNativePip) {
      setIsPipSupported(true);
    }

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    document.addEventListener("enterpictureinpicture", handlePipChange);
    document.addEventListener("leavepictureinpicture", handlePipChange);

    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
      document.removeEventListener("enterpictureinpicture", handlePipChange);
      document.removeEventListener("leavepictureinpicture", handlePipChange);
    };
  }, [props.isYouTube]);

  // True full-bleed video mode (either HTML5 fullscreen element or mobile rotated to landscape)
  const isFullBleedVideo = Boolean(
    (isFullscreen && document.fullscreenElement !== document.body) ||
    isLandscapeMobile
  );

  // In-video floating chat button: only in full-bleed (fullscreen/landscape) or desktop when chat column is collapsed
  const canShowInVideoChat = Boolean(props.chat) && (
    isFullBleedVideo ||
    (!props.isMobileView && !props.showChatColumn)
  );

// Chat message overlay (activeStripMsg) visibility - show whenever the chat panel is not open on screen (landscape, fullscreen, non-chat mobile tabs, collapsed desktop sidebar)
const shouldShowChatOverlay = Boolean(props.chat) && !isChatDrawerOpen && (
  // Show in fullscreen or full-bleed mobile landscape (chat area is hidden by CSS in landscape)
  isFullBleedVideo ||
  props.isFullScreen ||
  isLandscapeMobile ||
  // Show on desktop when chat column is collapsed
  (!props.isMobileView && !props.showChatColumn) ||
  // Show on mobile portrait when NOT on chat tab
  (props.isMobileView && props.currentTab !== "chat")
);

  // Clear unread badge and mark messages seen immediately while reading inside the landscape/fullscreen chat drawer
  useEffect(() => {
    if (isChatDrawerOpen && props.unreadCount && props.unreadCount > 0) {
      props.onClearUnread?.();
      props.socket?.emit("CMD:chatSeen");
    }
  }, [isChatDrawerOpen, props.unreadCount, props.onClearUnread, props.socket]);

  // Dismiss open player settings or fullscreen drawers on mobile hardware Back press
  useEffect(() => {
    if (!isPlayerSettingsOpen && !isChatDrawerOpen && !isVideoDrawerOpen) return;
    const onBack = (e: Event) => {
      if (e.defaultPrevented) return;
      if (isPlayerSettingsOpen) {
        e.preventDefault();
        setIsPlayerSettingsOpen(false);
        return;
      }
      if (isChatDrawerOpen) {
        e.preventDefault();
        setIsChatDrawerOpen(false);
        return;
      }
      if (isVideoDrawerOpen) {
        e.preventDefault();
        setIsVideoDrawerOpen(false);
      }
    };
    window.addEventListener("dipkri-back", onBack);
    return () => window.removeEventListener("dipkri-back", onBack);
  }, [isPlayerSettingsOpen, isChatDrawerOpen, isVideoDrawerOpen]);

  // Unified chat strip listener (prefers direct socket for 0-latency, falls back to props.chat)
  useEffect(() => {
    const showStripMessage = (data: ChatMessage) => {
      setActiveStripMsg(data);
      if (stripTimerRef.current) {
        clearTimeout(stripTimerRef.current);
      }
      stripTimerRef.current = setTimeout(() => {
        setActiveStripMsg(null);
      }, 8000);
    };

    if (!props.socket) return;
    const handleIncomingChat = (data: ChatMessage) => {
      if (!data || data.cmd || data.system || !data.msg) return;
      showStripMessage(data);
    };
    props.socket.on("REC:chat", handleIncomingChat);
    return () => {
      props.socket?.off("REC:chat", handleIncomingChat);
      if (stripTimerRef.current) {
        clearTimeout(stripTimerRef.current);
      }
    };
  }, [props.socket]);

  useEffect(() => {
    if (props.socket || !props.chat || props.chat.length === 0) return;
    const validMsgs = props.chat.filter((m) => !m.cmd && !m.system && m.msg);
    if (validMsgs.length === 0) return;

    const currentLen = props.chat.length;
    if (currentLen > lastChatLenRef.current) {
      const msg = validMsgs[validMsgs.length - 1];
      setActiveStripMsg(msg);
      if (stripTimerRef.current) {
        clearTimeout(stripTimerRef.current);
      }
      stripTimerRef.current = setTimeout(() => {
        setActiveStripMsg(null);
      }, 6500);
    }
    lastChatLenRef.current = currentLen;
  }, [props.socket, props.chat]);

  const getEnd = () => props.duration;
  // Duration stays 0/NaN until the media metadata arrives (or forever if the
  // source failed). Show an honest placeholder instead of a fake 00:00.
  const hasDuration = Number.isFinite(props.duration) && props.duration > 0;
  const getStart = () => 0;
  const getLength = () => Math.max(getEnd() - getStart(), 0.001);
  const getCurrent = () => props.currentTime;
  const getPercent = () => Math.min(Math.max((getCurrent() - getStart()) / getLength(), 0), 1);
  const zeroTime = useMemo(
    () => Math.floor(Date.now() / 1000) - props.duration,
    [props.video, props.duration],
  );

  // V5: Next Episode Countdown when duration - currentTime <= 15s
  const nextPlaylistItem = (props.playlist && props.playlist.length > 0) ? props.playlist[0] : null;
  const remainingSec = hasDuration ? Math.max(0, getEnd() - currentTime) : Infinity;
  const showUpNextCard = Boolean(
    !isScreenLocked &&
    nextPlaylistItem &&
    nextPlaylistItem.url &&
    nextPlaylistItem.url !== upNextDismissedUrl &&
    !paused &&
    hasDuration &&
    remainingSec <= 15 &&
    remainingSec > 0.2,
  );

  useEffect(() => {
    setUpNextDismissedUrl("");
    setUpNextCountdown(10);
  }, [props.video]);

  useEffect(() => {
    return () => {
      if (lockTimerRef.current) clearTimeout(lockTimerRef.current);
      if (gestureHudTimerRef.current) clearTimeout(gestureHudTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isFullBleedVideo && isScreenLocked) {
      setIsScreenLocked(false);
      setShowLockOnly(false);
      props.onScreenLockChange?.(false);
    }
  }, [isFullBleedVideo, isScreenLocked]);

  useEffect(() => {
    if (!showUpNextCard || !nextPlaylistItem) {
      setUpNextCountdown(10);
      return;
    }
    const timer = setInterval(() => {
      setUpNextCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          if (!props.disabled) {
            if (props.socket) {
              props.socket.emit("CMD:playlistNext", props.video);
            } else {
              props.roomPlaylistPlay(0);
            }
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [showUpNextCard, nextPlaylistItem?.url, props.disabled, props.socket, props.video, props.roomPlaylistPlay]);

  const onMouseOver = () => {
    setShowTimestamp(true);
  };
  const onMouseOut = () => {
    setShowTimestamp(false);
  };
  const onMouseMove = (e: any) => {
    try {
      const rect = e.currentTarget?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      let clientX = e.clientX;
      if (typeof clientX !== "number" && e.touches?.[0]) clientX = e.touches[0].clientX;
      if (typeof clientX !== "number" && e.changedTouches?.[0]) clientX = e.changedTouches[0].clientX;
      if (typeof clientX !== "number" || !Number.isFinite(clientX)) return;

      const x = clientX - rect.left;
      const pct = Math.max(0, Math.min(1, x / rect.width));
      const len = getLength();
      if (!Number.isFinite(len) || len <= 0) return;
      const target = getStart() + pct * len;
      if (Number.isFinite(target)) {
        setHoverState({ hoverTimestamp: target, hoverPos: pct });
      }
    } catch {}
  };

  // Quick 10s seek
  const handleSeekDelta = (deltaSeconds: number) => {
    if (disabled) {
      props.onDisabledControlAttempt?.();
      return;
    }
    const end = Number.isFinite(getEnd()) ? getEnd() : 0;
    const curr = Number.isFinite(getCurrent()) ? getCurrent() : 0;
    const newTarget = Math.max(0, Math.min(end, curr + deltaSeconds));
    if (Number.isFinite(newTarget)) {
      roomSeek(newTarget);
    }
    resetHideTimer();
  };

  // Trigger ripple feedback
  const triggerRipple = (direction: "rewind" | "forward" | "play" | "pause") => {
    setDoubleTapRipple(direction);
    if (rippleTimerRef.current) {
      clearTimeout(rippleTimerRef.current);
    }
    rippleTimerRef.current = setTimeout(() => {
      setDoubleTapRipple(null);
    }, 700);
  };

  const controlsOpenedAtRef = useRef<number>(Date.now());

  // Gesture handler on video container:
  // Double-tap left (< 35%) -> -10s
  // Double-tap right (> 65%) -> +10s
  // Double-tap center -> Toggle Play/Pause
  // Single-tap -> toggle controls overlay visibility safely without accidental vanishing
  const handleVideoGesture = (e: React.MouseEvent<HTMLDivElement> | React.TouchEvent<HTMLDivElement>) => {
    try {
      if (!e) return;

      // Ignore synthetic click event generated by touch devices within 750ms of a touch event
      if (e.type === "click" && Date.now() - lastTouchTimeRef.current < 750) {
        return;
      }
      if (e.type === "touchend") {
        lastTouchTimeRef.current = Date.now();
      }

      // If screen is locked, do not trigger any gestures on the video canvas,
      // but briefly reveal the lock button so user can tap it to unlock!
      if (isScreenLocked) {
        setShowLockOnly(true);
        if (lockTimerRef.current) clearTimeout(lockTimerRef.current);
        lockTimerRef.current = setTimeout(() => {
          setShowLockOnly(false);
        }, 3000);
        return;
      }

      // CRITICAL: If tapping controls, buttons, drawer, or open menus, NEVER handle as background video gesture!
      const targetEl = (e.target as HTMLElement) || null;
      if (
        targetEl &&
        (targetEl.closest(`.${styles.controlsContainer}`) ||
          targetEl.closest(`.${styles.cornerSyncBtn}`) ||
          targetEl.closest(`.${styles.fullscreenChatDrawer}`) ||
          targetEl.closest(`.${styles.fullscreenChatBackdrop}`) ||
          targetEl.closest(`.${styles.centerControlsRow}`) ||
          targetEl.closest(`.${styles.screenLockBtn}`) ||
          targetEl.closest(`.${styles.videoTitleOverlay}`) ||
          targetEl.closest(`.${styles.settingsPopupWrapper}`) ||
          targetEl.closest(`.${styles.settingsBackdrop}`) ||
          targetEl.closest("[class*='topRightControlsContainer']") ||
          targetEl.closest("[class*='floatingReactionsBar']") ||
          targetEl.closest("[class*='reactionBtn']") ||
          targetEl.closest(".mantine-Menu-dropdown") ||
          targetEl.closest(".mantine-Menu-item"))
      ) {
        return;
      }
      if (isMenuOpenRef.current || isDrawerOpenRef.current || isPlayerSettingsOpenRef.current) {
        return;
      }

      // Prevent default on handled touchend so mobile browsers do not fire synthetic mousemove/click
      if (e.type === "touchend" && typeof e.preventDefault === "function") {
        e.preventDefault();
      }
      if (typeof e.stopPropagation === "function") {
        e.stopPropagation();
      }

      const containerEl = e.currentTarget;
      if (!containerEl || typeof containerEl.getBoundingClientRect !== "function") return;

      const rect = containerEl.getBoundingClientRect();
      if (!rect || rect.width <= 10 || rect.height <= 10) return;

      let clientX: number | undefined = undefined;
      const anyEvent = e as any;
      if (anyEvent.changedTouches && anyEvent.changedTouches.length > 0 && typeof anyEvent.changedTouches[0].clientX === "number") {
        clientX = anyEvent.changedTouches[0].clientX;
      } else if (anyEvent.touches && anyEvent.touches.length > 0 && typeof anyEvent.touches[0].clientX === "number") {
        clientX = anyEvent.touches[0].clientX;
      } else if (typeof anyEvent.clientX === "number") {
        clientX = anyEvent.clientX;
      }

      if (typeof clientX !== "number" || !Number.isFinite(clientX)) return;

      const relativeX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const now = Date.now();
      const timeDiff = now - lastTapRef.current.time;

      if (timeDiff > 100 && timeDiff < 380) {
        // Double tap detected!
        if (disabled) {
          props.onDisabledControlAttempt?.();
        } else if (relativeX < 0.35) {
          handleSeekDelta(-10);
          triggerRipple("rewind");
        } else if (relativeX > 0.65) {
          handleSeekDelta(10);
          triggerRipple("forward");
        } else {
          roomTogglePlay();
          triggerRipple(paused ? "play" : "pause");
        }
        lastTapRef.current = { time: 0, x: 0 };
        scheduleHide(3500);
      } else {
        // Single tap -> toggle controls overlay
        lastTapRef.current = { time: now, x: relativeX };
        setVisible((prev) => {
          if (!prev) {
            // Tapping to show controls: stay visible for 3.5s so user can comfortably use all buttons
            controlsOpenedAtRef.current = Date.now();
            scheduleHide(3500);
            return true;
          } else {
            // If currently paused, keep controls visible so user can see playback controls and progress bar
            if (pausedRef.current) {
              return true;
            }
            // If controls were shown very recently (< 700ms), KEEP THEM VISIBLE! (Never vanish in a flash)
            if (Date.now() - controlsOpenedAtRef.current < 700) {
              scheduleHide(3500);
              return true;
            }
            // Deliberate tap on empty background video while playing -> dismiss
            if (hideTimerRef.current) {
              clearTimeout(hideTimerRef.current);
              hideTimerRef.current = null;
            }
            return false;
          }
        });
      }
    } catch (err) {
      console.warn("Video gesture handling error:", err);
    }
  };

  // Picture in Picture toggle (Native Android PiP or Web PiP)
  const togglePictureInPicture = async () => {
    if (postAndroidBridgeMessage("enterPictureInPicture")) {
      return;
    }
    const videoEl = document.getElementById("leftVideo") as HTMLVideoElement | null;
    if (!videoEl) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        setIsPipActive(false);
      } else {
        await videoEl.requestPictureInPicture();
        setIsPipActive(true);
      }
    } catch (err) {
      console.warn("Picture-in-Picture error:", err);
    }
  };

  const isWebRTC = Boolean(props.video && (props.video.startsWith("screenshare://") || props.video.startsWith("fileshare://")));
  const behindThreshold = 5;
  const isBehind =
    !isLiveStream &&
    !isWebRTC &&
    leaderTime !== undefined &&
    Number.isFinite(leaderTime) &&
    leaderTime > 0 &&
    Number.isFinite(currentTime) &&
    leaderTime - currentTime > behindThreshold;
  const behindTime = isBehind ? Math.max(0, leaderTime - currentTime) : 0;

  // Buffer range bars
  const buffers = timeRanges.map(({ start, end }) => {
    const buffStartPct = (start / getLength()) * 100;
    const buffLengthPct = ((end - start) / getLength()) * 100;
    return (
      <div
        key={start}
        className={styles.bufferRange}
        style={{
          left: buffStartPct + "%",
          width: buffLengthPct + "%",
        }}
      />
    );
  });

  const isControlsVisible = visible;

  const handleSwipeTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isScreenLocked || isMenuOpenRef.current || isDrawerOpenRef.current || isPlayerSettingsOpenRef.current) {
      swipeStartRef.current = null;
      return;
    }
    const targetEl = e.target as HTMLElement | null;
    if (
      targetEl &&
      (targetEl.closest(`.${styles.controlsContainer}`) ||
        targetEl.closest(`.${styles.seekbarWrapper}`) ||
        targetEl.closest(`.${styles.screenLockBtn}`) ||
        targetEl.closest("[class*='webcamBubble']") ||
        targetEl.closest("[class*='topRightControlsContainer']"))
    ) {
      swipeStartRef.current = null;
      return;
    }
    const touch = e.touches?.[0];
    const rect = e.currentTarget.getBoundingClientRect();
    if (!touch || !rect || rect.width <= 10) return;
    const relX = (touch.clientX - rect.left) / rect.width;
    if (relX < 0.35) {
      swipeStartRef.current = { x: touch.clientX, y: touch.clientY, zone: "left", startVal: brightness, moved: false };
    } else if (relX > 0.65) {
      const videoEl = typeof document !== "undefined" ? (document.getElementById("leftVideo") as HTMLVideoElement | null) : null;
      const curVol = videoEl ? videoEl.volume : 1;
      swipeStartRef.current = { x: touch.clientX, y: touch.clientY, zone: "right", startVal: curVol, moved: false };
    } else {
      swipeStartRef.current = null;
    }
  };

  const handleSwipeTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    if (!start || isScreenLocked) return;
    const touch = e.touches?.[0];
    if (!touch) return;
    const dy = start.y - touch.clientY;
    const dx = Math.abs(touch.clientX - start.x);
    if (!start.moved && Math.abs(dy) < 14) return;
    if (!start.moved && dx > Math.abs(dy)) {
      swipeStartRef.current = null;
      return;
    }
    start.moved = true;
    const deltaRatio = dy / 220;
    if (start.zone === "left") {
      const nextB = Math.max(0.2, Math.min(1.0, Number((start.startVal + deltaRatio).toFixed(2))));
      setBrightness(nextB);
      setGestureHud({ type: "brightness", value: nextB });
    } else {
      const nextV = Math.max(0, Math.min(1, Number((start.startVal + deltaRatio).toFixed(2))));
      props.localSetVolume(nextV);
      setGestureHud({ type: "volume", value: nextV });
    }
    if (gestureHudTimerRef.current) clearTimeout(gestureHudTimerRef.current);
    gestureHudTimerRef.current = setTimeout(() => setGestureHud(null), 900);
  };

  const handleSwipeTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (swipeStartRef.current?.moved) {
      swipeStartRef.current = null;
      lastTouchTimeRef.current = Date.now();
      return;
    }
    swipeStartRef.current = null;
    handleVideoGesture(e);
  };

  return (
    <div
      className={`${styles.playerOverlayWrapper} ${isControlsVisible ? styles.controlsVisible : styles.controlsHidden} ${isScreenLocked ? styles.screenLocked : ""}`}
      data-dipkri-fs-drawer={isChatDrawerOpen || isVideoDrawerOpen ? "open" : "closed"}
      onClick={handleVideoGesture}
      onTouchStart={handleSwipeTouchStart}
      onTouchMove={handleSwipeTouchMove}
      onTouchEnd={handleSwipeTouchEnd}
      onMouseMove={resetHideTimer}
    >
      {/* V1: Screen Brightness Dimming Overlay */}
      {brightness < 0.99 && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            backgroundColor: `rgba(0, 0, 0, ${(1 - brightness).toFixed(2)})`,
            pointerEvents: "none",
            zIndex: 1,
          }}
        />
      )}

      {/* V1: Vertical Brightness / Volume Swipe Pill Indicator */}
      {gestureHud && (
        <div
          style={{
            position: "absolute",
            top: "50%",
            left: gestureHud.type === "brightness" ? 22 : undefined,
            right: gestureHud.type === "volume" ? 22 : undefined,
            transform: "translateY(-50%)",
            zIndex: 58,
            background: "#111318",
            border: "1px solid #292D36",
            borderRadius: 9999,
            padding: "10px 8px",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 8,
            pointerEvents: "none",
          }}
        >
          <span style={{ fontSize: 11, color: "#FAFAFA", fontWeight: 600 }}>
            {gestureHud.type === "brightness" ? "☀" : "🔊"}
          </span>
          <div
            style={{
              width: 4,
              height: 84,
              borderRadius: 9999,
              background: "#292D36",
              position: "relative",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                position: "absolute",
                bottom: 0,
                left: 0,
                right: 0,
                height: `${Math.round(gestureHud.value * 100)}%`,
                background: "#242832",
                borderRadius: 9999,
              }}
            />
          </div>
          <span style={{ fontSize: 10, color: "#A1A1AA", fontWeight: 600 }}>
            {Math.round(gestureHud.value * 100)}%
          </span>
        </div>
      )}

      {/* V5: Next Episode Countdown Card */}
      {showUpNextCard && nextPlaylistItem && (
        <div
          onClick={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchEnd={(e) => e.stopPropagation()}
          style={{
            position: "absolute",
            bottom: 78,
            right: "max(16px, env(safe-area-inset-right, 0px))",
            zIndex: 62,
            background: "#111318",
            border: "1px solid #292D36",
            borderRadius: 12,
            padding: "12px 14px",
            maxWidth: 260,
            display: "flex",
            flexDirection: "column",
            gap: 8,
            pointerEvents: "auto",
          }}
        >
          <div style={{ fontSize: 11, color: "#A1A1AA", fontWeight: 600 }}>
            Up Next in {upNextCountdown}s
          </div>
          <div
            style={{
              fontSize: 13,
              color: "#FAFAFA",
              fontWeight: 600,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {nextPlaylistItem.name}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              disabled={Boolean(props.disabled)}
              onClick={() => props.roomPlaylistPlay(0)}
              style={{
                flex: 1,
                background: "#242832",
                color: "#FAFAFA",
                border: "none",
                borderRadius: 6,
                padding: "6px 10px",
                fontSize: 12,
                fontWeight: 600,
                cursor: props.disabled ? "not-allowed" : "pointer",
                opacity: props.disabled ? 0.5 : 1,
              }}
            >
              Play Now
            </button>
            <button
              type="button"
              onClick={() => setUpNextDismissedUrl(nextPlaylistItem.url)}
              style={{
                background: "#08090D",
                color: "#A1A1AA",
                border: "1px solid #292D36",
                borderRadius: 6,
                padding: "6px 10px",
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Screen Lock Toggle Button (Available in Fullscreen & Mobile Landscape) */}
      {isFullBleedVideo && (
        <button
          type="button"
          className={`${styles.screenLockBtn} ${isScreenLocked ? styles.screenLockBtnLocked : ""} ${(isControlsVisible || showLockOnly) ? styles.screenLockBtnVisible : styles.screenLockBtnHidden}`}
          title={isScreenLocked ? "Unlock Screen Controls" : "Lock Screen Controls"}
          onClick={(e) => {
            e.stopPropagation();
            const nextLocked = !isScreenLocked;
            setIsScreenLocked(nextLocked);
            props.onScreenLockChange?.(nextLocked);
            if (nextLocked) {
              // Clicked lock: briefly show locked feedback for 1.2s then fade out
              setShowLockOnly(true);
              setVisible(false);
              if (lockTimerRef.current) clearTimeout(lockTimerRef.current);
              lockTimerRef.current = setTimeout(() => {
                setShowLockOnly(false);
              }, 1200);
            } else {
              // Unlocked: restore controls
              setShowLockOnly(false);
              setVisible(true);
              resetHideTimer();
            }
          }}
        >
          {isScreenLocked ? (
            <WPIconLock size={19} color="#ffffff" />
          ) : (
            <WPIconLockOpen size={19} color="#ffffff" />
          )}
        </button>
      )}

      {/* The movie title lives in App's top-left overlay stack (title + magnet
          pill) so it is rendered exactly once. Rendering it here too made two
          titles stack on top of each other in landscape/fullscreen. */}

      {/* Double tap ripple indicators (Left -10s, Right +10s, Center Play/Pause) */}
      {doubleTapRipple === "rewind" && (
        <div className={`${styles.seekRipple} ${styles.seekRippleLeft}`}>
          <div className={styles.rippleContent}>
            <WPIconRewind10 size={36} />
            <span className={styles.rippleText}>-10s</span>
          </div>
        </div>
      )}
      {doubleTapRipple === "forward" && (
        <div className={`${styles.seekRipple} ${styles.seekRippleRight}`}>
          <div className={styles.rippleContent}>
            <WPIconForward10 size={36} />
            <span className={styles.rippleText}>+10s</span>
          </div>
        </div>
      )}
      {(doubleTapRipple === "play" || doubleTapRipple === "pause") && (
        <div className={styles.seekRippleCenter}>
          <div className={styles.centerRippleCircle}>
            {doubleTapRipple === "play" ? (
              <WPIconPlay size={34} />
            ) : (
              <WPIconPause size={34} />
            )}
            <span className={styles.rippleText}>
              {doubleTapRipple === "play" ? "Play" : "Pause"}
            </span>
          </div>
        </div>
      )}

      {/* Live In-Video Message Overlay (Simultaneous with Chat Box, Instant, Transparent Background, Crisp White Font with Shadow) */}
      {activeStripMsg && shouldShowChatOverlay && (
        <div
          className={`${styles.fullscreenMsgStrip} ${isControlsVisible ? styles.msgStripControlsVisible : styles.msgStripControlsHidden} ${(isChatDrawerOpen || isVideoDrawerOpen) ? styles.drawerOpen : ""}`}
        >
          <div
            key={activeStripMsg.id + activeStripMsg.timestamp}
            className={styles.fullscreenMsgItem}
          >
            <span className={styles.fullscreenMsgAuthor}>
              {nameMap?.[activeStripMsg.id] || "Friend"}:
            </span>
            <span className={styles.fullscreenMsgBody}>
              {(activeStripMsg.msg || "").replace(/\|\|.+?\|\|/gs, "[spoiler]")}
            </span>
          </div>
        </div>
      )}

      {/* Floating Chat Drawer Backdrop (tap outside drawer to dismiss) */}
      {isChatDrawerOpen && (
        <div
          className={styles.fullscreenChatBackdrop}
          onClick={(e) => {
            e.stopPropagation();
            setIsChatDrawerOpen(false);
          }}
        />
      )}

      {/* Floating Chat Drawer */}
      {isChatDrawerOpen && props.chat && props.nameMap && (
        <div
          className={styles.fullscreenChatDrawer}
          onClick={(e) => e.stopPropagation()}
        >
          <div className={styles.fullscreenChatHeader}>
            <div className={styles.drawerTitleGroup}>
              <WPIconChat size={16} />
              <span>Live Chat</span>
            </div>
            <button
              type="button"
              className={styles.drawerCloseBtn}
              onClick={() => setIsChatDrawerOpen(false)}
              title="Close chat"
            >
              <WPIconClose size={18} />
            </button>
          </div>
          <div className={styles.fullscreenChatContent}>
            <Chat
              className={styles.inDrawerChat}
              chat={props.chat}
              nameMap={props.nameMap}
              pictureMap={props.pictureMap || {}}
              socket={props.socket}
              scrollTimestamp={props.chat?.length || 0}
              getMediaDisplayName={props.getMediaDisplayName || ((s) => s || "")}
              isChatDisabled={props.isChatDisabled}
              owner={props.owner}
              ref={internalChatRef}
              videoPaused={paused}
              roomLock={props.roomLock}
            />
          </div>
        </div>
      )}

      {/* Floating Webcams & Voice Drawer Backdrop */}
      {isVideoDrawerOpen && (
        <div
          className={styles.fullscreenChatBackdrop}
          onClick={(e) => {
            e.stopPropagation();
            setIsVideoDrawerOpen(false);
          }}
        />
      )}

      {/* Floating Webcams & Voice Drawer (For Landscape & Fullscreen Mode) */}
      {isVideoDrawerOpen && (
        <div
          className={styles.fullscreenChatDrawer}
          onClick={(e) => e.stopPropagation()}
        >
          <div className={styles.fullscreenChatHeader}>
            <div className={styles.drawerTitleGroup} style={{ color: "#10b981" }}>
              <WPIconVideo size={16} />
              <span>Voice & Webcams ({videoUsersCount})</span>
            </div>
            <button
              type="button"
              className={styles.drawerCloseBtn}
              onClick={() => setIsVideoDrawerOpen(false)}
              title="Close drawer"
            >
              <WPIconClose size={18} />
            </button>
          </div>
          <div
            className={styles.fullscreenChatContent}
            style={{ padding: "14px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "12px" }}
          >
            {/* Quick Call Action Bar */}
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {!hasOurStream ? (
                <button
                  type="button"
                  style={{
                    flex: 1,
                    padding: "9px 14px",
                    borderRadius: "10px",
                    background: "linear-gradient(135deg, #10b981, #059669)",
                    border: "none",
                    color: "#ffffff",
                    fontWeight: 700,
                    fontSize: "12px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "6px",
                    boxShadow: "0 4px 14px rgba(16, 185, 129, 0.4)",
                  }}
                  onClick={() => props.onJoinVideo && props.onJoinVideo()}
                >
                  <WPIconVideo size={16} />
                  <span>Join Video Call</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    style={{
                      flex: 1,
                      padding: "8px 10px",
                      borderRadius: "10px",
                      background: props.isVideoMuted ? "rgba(255, 255, 255, 0.11)" : "rgba(16, 185, 129, 0.25)",
                      border: props.isVideoMuted ? "1px solid rgba(255, 255, 255, 0.23)" : "1px solid rgba(16, 185, 129, 0.5)",
                      color: props.isVideoMuted ? "#e4e4e7" : "#34d399",
                      fontWeight: 700,
                      fontSize: "11px",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "5px",
                    }}
                    onClick={() => props.onToggleVideo && props.onToggleVideo()}
                  >
                    {props.isVideoMuted ? <WPIconVideoOff size={14} /> : <WPIconVideo size={14} />}
                    <span>{props.isVideoMuted ? "Cam Off" : "Cam On"}</span>
                  </button>
                  <button
                    type="button"
                    style={{
                      flex: 1,
                      padding: "8px 10px",
                      borderRadius: "10px",
                      background: props.isAudioMuted ? "rgba(255, 255, 255, 0.11)" : "rgba(16, 185, 129, 0.25)",
                      border: props.isAudioMuted ? "1px solid rgba(255, 255, 255, 0.23)" : "1px solid rgba(16, 185, 129, 0.5)",
                      color: props.isAudioMuted ? "#e4e4e7" : "#34d399",
                      fontWeight: 700,
                      fontSize: "11px",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "5px",
                    }}
                    onClick={() => props.onToggleAudio && props.onToggleAudio()}
                  >
                    {props.isAudioMuted ? <WPIconMicrophoneOff size={14} /> : <WPIconMicrophone size={14} />}
                    <span>{props.isAudioMuted ? "Muted" : "Unmuted"}</span>
                  </button>
                  <button
                    type="button"
                    style={{
                      padding: "8px 12px",
                      borderRadius: "10px",
                      background: "rgba(255, 255, 255, 0.09)",
                      border: "1px solid rgba(255, 255, 255, 0.18)",
                      color: "#d4d4d8",
                      fontWeight: 700,
                      fontSize: "11px",
                      cursor: "pointer",
                    }}
                    onClick={() => props.onLeaveVideo && props.onLeaveVideo()}
                  >
                    Leave
                  </button>
                </>
              )}
            </div>

            {/* List of active participants */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: "8px" }}>
              {props.participants?.map((p) => {
                const isSelf = p.id === props.clientId;
                const displayName = props.nameMap?.[p.id] || (isSelf ? "You" : "User");
                const avatar = props.pictureMap?.[p.id] || getDefaultPicture(displayName, getColorForStringHex(p.id));
                const peerStream = isSelf
                  ? window.dipkri?.ourStream
                  : window.dipkri?.remoteStreams?.[p.id];
                const hasLiveVideoTrack = Boolean(
                  p.isVideoChat &&
                  peerStream?.getVideoTracks()?.some((t) => t.enabled && t.readyState === "live"),
                );
                return (
                  <div
                    key={p.id}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "6px",
                      padding: "10px 8px",
                      borderRadius: "10px",
                      background: "rgba(255, 255, 255, 0.04)",
                      border: p.isVideoChat ? "1.5px solid rgba(16, 185, 129, 0.5)" : "1px solid rgba(255, 255, 255, 0.07)",
                      textAlign: "center",
                      position: "relative",
                    }}
                  >
                    {hasLiveVideoTrack && peerStream ? (
                      <video
                        ref={(el) => {
                          if (el && el.srcObject !== peerStream) {
                            el.srcObject = peerStream;
                            el.play().catch(() => {});
                          }
                        }}
                        autoPlay
                        playsInline
                        muted
                        style={{
                          width: "100%",
                          aspectRatio: "4 / 3",
                          borderRadius: "8px",
                          objectFit: "cover",
                          background: "#090a0f",
                          transform: isSelf ? "scaleX(-1)" : undefined,
                        }}
                      />
                    ) : (
                      <img
                        src={avatar}
                        alt={displayName}
                        style={{ width: "36px", height: "36px", borderRadius: "50%", objectFit: "cover" }}
                      />
                    )}
                    <div
                      style={{
                        fontSize: "11px",
                        fontWeight: 600,
                        color: "#f0f0f5",
                        maxWidth: "90%",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {displayName} {isSelf ? "(You)" : ""}
                    </div>
                    {p.isVideoChat && (
                      <div style={{ display: "flex", gap: "4px", alignItems: "center" }}>
                        <WPIconVideo size={12} color="#10b981" />
                        <WPIconMicrophone size={12} color={p.isMuted ? "#d4d4d8" : "#10b981"} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Center Playback Controls Overlay (Cinematic Netflix-style) */}
      {!props.hideCenterControls && (
      <div className={styles.centerControlsRow}>
        {/* -10s Rewind */}
        <button
          type="button"
          disabled={Boolean(disabled)}
          className={styles.centerSkipBtn}
          style={{
            opacity: disabled ? 0.45 : undefined,
            cursor: disabled ? "not-allowed" : "pointer",
          }}
          onClick={(e) => {
            e.stopPropagation();
            handleSeekDelta(-10);
            resetHideTimer();
          }}
          title={disabled ? "Only host can control playback" : "Rewind 10 seconds"}
        >
          <WPIconRewind10 size={22} />
        </button>

        {/* Center Play/Pause */}
        <button
          type="button"
          disabled={Boolean(disabled)}
          className={styles.centerPlayBtn}
          style={{
            opacity: disabled ? 0.45 : undefined,
            cursor: disabled ? "not-allowed" : "pointer",
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (disabled) {
              props.onDisabledControlAttempt?.();
              return;
            }
            roomTogglePlay();
            resetHideTimer();
          }}
          title={disabled ? "Only host can control playback" : paused ? "Play" : "Pause"}
        >
          {paused ? <WPIconPlay size={28} /> : <WPIconPause size={28} />}
        </button>

        {/* +10s Forward */}
        <button
          type="button"
          disabled={Boolean(disabled)}
          className={styles.centerSkipBtn}
          style={{
            opacity: disabled ? 0.45 : undefined,
            cursor: disabled ? "not-allowed" : "pointer",
          }}
          onClick={(e) => {
            e.stopPropagation();
            handleSeekDelta(10);
            resetHideTimer();
          }}
          title={disabled ? "Only host can control playback" : "Forward 10 seconds"}
        >
          <WPIconForward10 size={22} />
        </button>
      </div>
      )}

      {/* Bottom Controls Bar - Netflix/Prime Cinema Style */}
      <div
        className={`${styles.controlsContainer} ${(isControlsVisible && !isScreenLocked) ? styles.visible : styles.hidden}`}
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          e.stopPropagation();
          resetHideTimer();
        }}
        onTouchEnd={(e) => e.stopPropagation()}
      >
        {/* Row 1: Full-Width Cinema Seekbar (no side timestamp labels) */}
        <div className={styles.timelineRow}>
          <div
            className={styles.progressWrapper}
            onMouseOver={onMouseOver}
            onMouseOut={onMouseOut}
            onMouseMove={onMouseMove}
            onClick={(e: any) => {
              e.stopPropagation();
              if (disabled) {
                props.onDisabledControlAttempt?.();
                return;
              }
              try {
                const rect = e.currentTarget?.getBoundingClientRect();
                if (!rect || rect.width <= 0) return;
                const clientX = e.clientX;
                if (typeof clientX !== "number" || !Number.isFinite(clientX)) return;

                const x = clientX - rect.left;
                const pct = Math.max(0, Math.min(1, x / rect.width));
                const len = getLength();
                if (!Number.isFinite(len) || len <= 0) return;
                const target = len * pct;
                if (Number.isFinite(target)) {
                  roomSeek(target);
                  resetHideTimer();
                }
              } catch (err) {
                console.warn("Seek error:", err);
              }
            }}
            onTouchStart={(e: any) => {
              e.stopPropagation();
              if (disabled) return;
              try {
                const rect = e.currentTarget?.getBoundingClientRect();
                if (!rect || rect.width <= 0) return;
                const touch = e.touches?.[0] || e.changedTouches?.[0];
                if (!touch || typeof touch.clientX !== "number") return;

                const x = touch.clientX - rect.left;
                const pct = Math.max(0, Math.min(1, x / rect.width));
                const len = getLength();
                if (!Number.isFinite(len) || len <= 0) return;
                const target = len * pct;
                if (Number.isFinite(target)) {
                  touchScrubTimeRef.current = target;
                  resetHideTimer();
                }
              } catch (err) {
                console.warn("Touch seek error:", err);
              }
            }}
            onTouchMove={(e: any) => {
              e.stopPropagation();
              if (disabled) return;
              try {
                const rect = e.currentTarget?.getBoundingClientRect();
                if (!rect || rect.width <= 0) return;
                const touch = e.touches?.[0] || e.changedTouches?.[0];
                if (!touch || typeof touch.clientX !== "number") return;

                const x = touch.clientX - rect.left;
                const pct = Math.max(0, Math.min(1, x / rect.width));
                const len = getLength();
                if (!Number.isFinite(len) || len <= 0) return;
                const target = len * pct;
                if (Number.isFinite(target)) {
                  touchScrubTimeRef.current = target;
                  resetHideTimer();
                }
              } catch (err) {
                console.warn("Touch drag seek error:", err);
              }
            }}
            onTouchEnd={(e: any) => {
              e.stopPropagation();
              if (disabled) {
                touchScrubTimeRef.current = null;
                props.onDisabledControlAttempt?.();
                return;
              }
              if (touchScrubTimeRef.current !== null && Number.isFinite(touchScrubTimeRef.current)) {
                roomSeek(touchScrubTimeRef.current);
              }
              touchScrubTimeRef.current = null;
              resetHideTimer();
            }}
          >
            {/* Buffer ranges */}
            {buffers}

            {/* Leader/sync time marker */}
            {leaderTime !== undefined && Number.isFinite(leaderTime) && leaderTime > 0 && (
              <div
                className={styles.leaderMarker}
                style={{ left: `${Math.min(100, Math.max(0, (leaderTime / getLength()) * 100))}%` }}
                title={`Room leader at ${formatTimestamp(leaderTime)}`}
              />
            )}

            {/* U6: Live Hot Moments seekbar ticks */}
            {props.hotMoments &&
              props.hotMoments.length > 0 &&
              getLength() > 0 &&
              Number.isFinite(getLength()) &&
              props.hotMoments.map((hm, idx) => {
                const pct = Math.min(99, Math.max(1, (hm.timestamp / getLength()) * 100));
                return (
                  <div
                    key={`${hm.timestamp}-${idx}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!disabled) {
                        roomSeek(hm.timestamp);
                        resetHideTimer();
                      }
                    }}
                    title={`Hot Moment ${hm.topEmoji} (${hm.count} reactions) at ${formatTimestamp(hm.timestamp)}`}
                    style={{
                      position: "absolute",
                      left: `${pct}%`,
                      top: -2,
                      width: 3,
                      height: 10,
                      borderRadius: 2,
                      background: "#242832",
                      zIndex: 3,
                      cursor: disabled ? "default" : "pointer",
                      transform: "translateX(-50%)",
                    }}
                  />
                );
              })}

            <Progress.Root
              radius="xl"
              className={styles.progressBar}
            >
              <Progress.Section
                className={styles.progressSection}
                style={{ pointerEvents: "none", zIndex: 1 }}
                value={getPercent() * 100}
              />
            </Progress.Root>

            {/* Progress glowing scrubber thumb (placed on progressWrapper to prevent Mantine overflow:hidden clipping) */}
            <div
              className={styles.scrubberThumb}
              style={{ left: `${getPercent() * 100}%` }}
            />

            {/* Hover preview timestamp tooltip */}
            {getLength() < Infinity && showTimestamp && (
              <div
                className={styles.hoverTooltip}
                style={{
                  left: `clamp(28px, ${hoverState.hoverPos * 100}%, calc(100% - 28px))`,
                }}
              >
                {formatTimestamp(
                  hoverState.hoverTimestamp,
                  isLiveStream ? zeroTime : undefined,
                )}
              </div>
            )}
          </div>

          {isLiveStream && (
            <Badge size="xs" color="gray" className={styles.liveBadge}>
              LIVE
            </Badge>
          )}
        </div>

        {/* Row 2: Ultra-Compact Action Row - Single timestamp, no duplicate elements */}
        <div className={styles.actionsRow}>
          {/* Left Group: Play, Volume, Timestamp */}
          <div className={styles.actionsLeft}>
            {/* Play/Pause Button - Compact borderless icon */}
            <button
              type="button"
              disabled={Boolean(disabled)}
              className={`${styles.action} ${styles.actionPlayPauseCompact}`}
              style={{
                opacity: disabled ? 0.45 : undefined,
                cursor: disabled ? "not-allowed" : "pointer",
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (disabled) {
                  props.onDisabledControlAttempt?.();
                  return;
                }
                roomTogglePlay();
                resetHideTimer();
              }}
              title={disabled ? "Only host can control playback" : paused ? "Play" : "Pause"}
            >
              {paused ? <WPIconPlay size={20} /> : <WPIconPause size={20} />}
            </button>

            {/* Volume & Mute Control with expanding slider */}
            <div className={styles.volumeContainer}>
              <button
                type="button"
                className={`${styles.action} ${styles.volumeBtn}`}
                onClick={(e) => {
                  e.stopPropagation();
                  props.localToggleMute();
                  resetHideTimer();
                }}
                title={props.muted || props.volume === 0 ? "Unmute" : "Mute"}
              >
                {props.muted || props.volume === 0 ? (
                  <WPIconVolumeOff size={20} />
                ) : props.volume < 0.5 ? (
                  <WPIconVolumeLow size={20} />
                ) : (
                  <WPIconVolumeOn size={20} />
                )}
              </button>
              <div className={styles.volumeSliderWrapper}>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={props.muted ? 0 : props.volume}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    props.localSetVolume(val);
                    if (props.muted && val > 0) {
                      props.localToggleMute();
                    }
                    resetHideTimer();
                  }}
                  className={styles.volumeSlider}
                  aria-label={`Volume: ${Math.round((props.muted ? 0 : props.volume) * 100)}%`}
                />
                <span className={styles.volumeTooltip}>
                  {Math.round((props.muted ? 0 : props.volume) * 100)}%
                </span>
              </div>
            </div>

            {/* Single Timestamp Pill (only place showing current/total) */}
            <div className={styles.timestampPill}>
              {hasDuration ? (
                <>
                  <span className={styles.timestampCurrent}>
                    {formatTimestamp(getCurrent(), isLiveStream ? zeroTime : undefined) || "00:00"}
                  </span>
                  <span className={styles.timestampSeparator}>/</span>
                  <span className={styles.timestampDuration}>
                    {formatTimestamp(getEnd()) || "00:00"}
                  </span>
                </>
              ) : (
                // A magnet can take a while to hand over the first frame; a blank
                // "--:-- / --:--" looks like the app has hung.
                <span className={styles.timestampConnecting}>
                  <span className={styles.timestampDot} />
                  Connecting…
                </span>
              )}
            </div>
          </div>

          {/* Right Group: CC, Sync, Settings, PiP, Theater, Chat, Webcams, Fullscreen */}
          <div className={styles.actionsRight}>
            {/* Subtitles / CC Button */}
            <button
              type="button"
              className={`${styles.action} ${styles.actionSubtitles} ${subtitled ? styles.activeFeature : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                localSubtitleModal();
                resetHideTimer();
              }}
              title={subtitled ? "Hide Subtitles" : "Show Subtitles"}
              style={{ position: "relative" }}
            >
              <WPIconCaptions size={20} />
              {subtitled && <span className={styles.subActiveDot} />}
            </button>

            {/* Quick In-Bar Sync Button */}
            <button
              type="button"
              className={`${styles.action} ${isBehind ? styles.syncBehind : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                if (isLiveStream) {
                  roomSeek(props.duration);
                } else {
                  localSeek();
                }
                resetHideTimer();
              }}
              title={isBehind ? `Behind by ${behindTime.toFixed(1)}s - Tap to catch up` : "In sync with room"}
            >
              <WPIconSync size={18} />
            </button>

            {/* U2: Snack / Intermission Break Button */}
            {props.onStartIntermission && !disabled && (
              <div style={{ position: "relative", display: "inline-flex" }}>
                <button
                  type="button"
                  className={`${styles.action} ${showIntermissionMenu ? styles.activeFeature : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowIntermissionMenu((prev) => !prev);
                    resetHideTimer();
                  }}
                  title="Snack / Intermission Break"
                >
                  <WPIconIntermission size={18} />
                </button>
                {showIntermissionMenu && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      position: "absolute",
                      bottom: "120%",
                      right: 0,
                      background: "#111318",
                      border: "1px solid #292D36",
                      borderRadius: 10,
                      padding: 6,
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      minWidth: 110,
                      zIndex: 80,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setShowIntermissionMenu(false);
                        props.onStartIntermission?.(120);
                      }}
                      style={{
                        background: "#292D36",
                        color: "#FAFAFA",
                        border: "none",
                        borderRadius: 6,
                        padding: "6px 10px",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                        textAlign: "left",
                      }}
                    >
                      2 min Break
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowIntermissionMenu(false);
                        props.onStartIntermission?.(300);
                      }}
                      style={{
                        background: "#292D36",
                        color: "#FAFAFA",
                        border: "none",
                        borderRadius: 6,
                        padding: "6px 10px",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                        textAlign: "left",
                      }}
                    >
                      5 min Break
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Playback Speed / Settings Gear */}
            <button
              type="button"
              className={`${styles.action} ${isPlayerSettingsOpen ? styles.activeFeature : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                setIsPlayerSettingsOpen((prev) => !prev);
                resetHideTimer();
              }}
              title="Player Settings"
            >
              <WPIconSettings size={20} />
            </button>

            {/* Picture-in-Picture (Web + Android) */}
            {isPipSupported && (
              <button
                type="button"
                className={`${styles.action} ${isPipActive ? styles.activeFeature : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  togglePictureInPicture();
                  resetHideTimer();
                }}
                title={isPipActive ? "Exit Picture-in-Picture" : "Picture-in-Picture"}
              >
                <WPIconPictureInPicture size={20} filled={isPipActive} />
              </button>
            )}

            {/* Theater Mode (Desktop only, hidden in true fullscreen) */}
            {!isFullscreen && !props.isMobileView && (
              <button
                type="button"
                className={`${styles.action} ${styles.desktopOnlyBtn}`}
                onClick={(e) => {
                  e.stopPropagation();
                  localFullScreen(false);
                  resetHideTimer();
                }}
                title="Theater Mode"
              >
                <WPIconTheater size={20} />
              </button>
            )}

            {/* In-Video Floating Chat Button */}
            {canShowInVideoChat && (
              <button
                type="button"
                className={`${styles.action} ${styles.fullscreenChatBtn} ${isChatDrawerOpen ? styles.activeFeature : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setIsChatDrawerOpen((prev) => {
                    const next = !prev;
                    if (next && props.onClearUnread) {
                      props.onClearUnread();
                    }
                    return next;
                  });
                  resetHideTimer();
                }}
                title={isChatDrawerOpen ? "Close Chat" : "Open Chat"}
                style={{ position: "relative" }}
              >
                <WPIconChat size={20} filled={isChatDrawerOpen} />
                {Boolean(props.unreadCount && props.unreadCount > 0 && !isChatDrawerOpen) && (
                  <span className={styles.chatBadge}>
                    {(props.unreadCount ?? 0) > 99 ? "99+" : props.unreadCount}
                  </span>
                )}
              </button>
            )}

            {/* In-Video Voice & Webcams Button */}
            {Boolean(isFullBleedVideo || (!props.isMobileView && props.participants)) && (
              <button
                type="button"
                className={`${styles.action} ${styles.fullscreenChatBtn} ${isVideoDrawerOpen ? styles.activeFeature : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setIsVideoDrawerOpen((prev) => !prev);
                  if (!isVideoDrawerOpen) {
                    setIsChatDrawerOpen(false);
                  }
                  resetHideTimer();
                }}
                title={isVideoDrawerOpen ? "Close Webcams" : "Voice & Webcams"}
                style={{ position: "relative" }}
              >
                <WPIconVideo size={20} filled={isVideoDrawerOpen} />
                {videoUsersCount > 0 && (
                  <span className={styles.chatBadge}>
                    {videoUsersCount}
                  </span>
                )}
              </button>
            )}

            {/* Fullscreen Toggle */}
            <button
              type="button"
              className={styles.action}
              onClick={(e) => {
                e.stopPropagation();
                localFullScreen(!isFullscreen);
                resetHideTimer();
              }}
              title={isFullscreen ? "Exit Fullscreen (F)" : "Fullscreen (F)"}
            >
              {isFullscreen ? (
                <WPIconFullscreenExit size={20} />
              ) : (
                <WPIconFullscreen size={20} />
              )}
            </button>
          </div>
        </div>
      </div>
    
      {/* Floating Settings Menu Popup (portaled to fullscreenElement or body to escape playerOverlayWrapper stacking context) */}
      {isPlayerSettingsOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <>
            <div
              className={`${styles.settingsBackdrop} ${isPortraitMobile ? styles.settingsBackdropMobilePortrait : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                setIsPlayerSettingsOpen(false);
                resetHideTimer();
              }}
            />
            <div
              className={`${styles.settingsPopupWrapper} ${isPortraitMobile ? styles.settingsPopupWrapperMobilePortrait : ""}`}
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
              onTouchEnd={(e) => e.stopPropagation()}
            >
              <PlayerSettingsMenu
                disabled={disabled}
                onOpenMovieLibrary={props.onOpenMovieModal}
                isBottomSheet={isPortraitMobile}
                onClose={() => {
                  setIsPlayerSettingsOpen(false);
                  resetHideTimer();
                }}
                playbackRate={props.playbackRate || 1}
                onSetPlaybackRate={(rate) => {
                  roomSetPlaybackRate(rate);
                  resetHideTimer();
                }}
                aspectRatio={aspectRatio}
                onSetAspectRatio={(ratio) => {
                  setAspectRatio(ratio);
                  resetHideTimer();
                }}
                videoFlip={videoFlip}
                onSetVideoFlip={(flip) => {
                  setVideoFlip(flip);
                  resetHideTimer();
                }}
                subtitleOffset={subtitleOffset}
                onSetSubtitleOffset={(offset) => {
                  setSubtitleOffset(offset);
                  const offsetMs = Math.round(offset * 1000);
                  saveSubPrefs({ offsetMs });
                  try {
                    window.dispatchEvent(
                      new CustomEvent(PLAYER_SETTINGS_CHANGED_EVENT, {
                        detail: { subtitleOffsetMs: offsetMs },
                      }),
                    );
                  } catch {}
                  resetHideTimer();
                }}
                subtitled={subtitled}
                onToggleSubtitles={(show) => {
                  props.localSetSubtitleMode(show ? "showing" : "hidden");
                  setPlayerSettings({ liveCaptions: show });
                  resetHideTimer();
                }}
                onUploadSubtitle={() => {
                  localSubtitleModal();
                  setIsPlayerSettingsOpen(false);
                }}
                subtitleTracks={attachedSubtitleTracks}
                onSelectSubtitleTrack={(idx) => {
                  if (idx >= 100) {
                    if (disabled) {
                      props.onDisabledControlAttempt?.();
                      return;
                    }
                    const embeddedTrack = attachedSubtitleTracks.find((t) => t.index === idx);
                    if (embeddedTrack && (embeddedTrack as any).url) {
                      props.socket?.emit("CMD:subtitle", (embeddedTrack as any).url);
                      window.dispatchEvent(
                        new CustomEvent("dipkri-load-embedded-subtitle", {
                          detail: { url: (embeddedTrack as any).url, label: embeddedTrack.label },
                        })
                      );
                    }
                  } else {
                    props.localSetSubtitleMode("showing", undefined, idx);
                  }
                  resetHideTimer();
                }}
                currentSubtitleLabel={
                  attachedSubtitleTracks.find((t) => t.active)?.label ||
                  (props.roomSubtitle ? "Room Sub" : undefined)
                }
                audioBoost={audioBoost}
                onSetAudioBoost={(boost) => {
                  setAudioBoost(boost);
                  setPlayerSettings({ audioBoost: boost * 100 });
                  const videoEl = document.getElementById("leftVideo") as HTMLMediaElement | null;
                  audioEnhancer.setBoost(boost * 100, videoEl || undefined);
                  resetHideTimer();
                }}
                quality={selectedQuality}
                onSetQuality={(q) => {
                  setSelectedQuality(q);
                  setPlayerSettings({ quality: q });
                  qualityManager.applyQuality(q, props.isYouTube);
                  resetHideTimer();
                }}
                audioTracks={audioTracks}
                currentAudioTrack={playerSettingsState.audioTrack ?? 0}
                onSelectAudioTrack={(idx) => {
                  setPlayerSettings({ audioTrack: idx });
                  audioEnhancer.selectTrack(
                    idx,
                    document.getElementById("leftVideo") as HTMLMediaElement,
                  );
                  resetHideTimer();
                }}
                roomMedia={props.video}
                socket={props.socket}
                isYouTube={props.isYouTube}
                downloaded={props.downloaded}
                total={props.total}
                speed={props.speed}
                connections={props.connections}
                downloadPercent={props.downloadPercent}
                bufferedSeconds={props.bufferedSeconds}
                serverPercent={props.serverPercent}
                convertProgress={props.convertProgress}
                showStatsOverlay={playerSettingsState.showStatsOverlay}
                onToggleStatsOverlay={() => {
                  setPlayerSettings({ showStatsOverlay: !playerSettingsState.showStatsOverlay });
                  resetHideTimer();
                }}
                isMovie={props.isMovie ?? (props.video ? isMovie(props.video) : false)}
                movieServer={props.movieServer}
                onSelectMovieServer={props.onSelectMovieServer}
                onChangeMovie={props.onOpenMovieModal}
              />
            </div>
          </>,
          document.fullscreenElement || (document as any).webkitFullscreenElement || document.body,
        )}
    </div>
  );
};
