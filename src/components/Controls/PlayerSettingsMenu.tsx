import React, { useState, useEffect } from "react";
import { Socket } from "socket.io-client";
import { serverPath, formatSpeed, type MovieServer } from "../../utils/utils";
import { cleanMovieTitle } from "./Controls";
import {
  WPIconSpeedGauge,
  WPIconAspectRatio,
  WPIconVideoFlip,
  WPIconSliders,
  WPIconSubtitleBubble,
  WPIconOpenSubtitle,
  WPIconVolumeOn,
  WPIconQuality,
  WPIconChevronRight,
  WPIconChevronLeft,
  WPIconCheck,
  WPIconDownload,
  WPIconSearch,
  WPIconUpload,
  WPIconVideo,
} from "../Icons/CustomIcons";
import {
  getWebcamSettings,
  setWebcamSettings,
  BubbleSize,
  WebcamSettingsState,
} from "../VideoChat/webcamSettings";
import { audioEnhancer } from "../PlayerSettings/audioEnhancer";
import {
  getPlayerSettings,
  setPlayerSettings,
} from "../PlayerSettings/playerSettings";
import styles from "./PlayerSettingsMenu.module.css";

export type SubmenuType =
  | "main"
  | "speed"
  | "aspect"
  | "flip"
  | "subtitle"
  | "opensubtitle"
  | "quality"
  | "audio"
  | "bubbles"
  | "torrent"
  | "movieServer";

export interface SubtitleTrackItem {
  index: number;
  label: string;
  active: boolean;
  language?: string;
}

export interface PlayerSettingsMenuProps {
  onClose: () => void;

  onOpenMovieLibrary?: () => void;
  isBottomSheet?: boolean;
  // Play Speed
  playbackRate: number;
  onSetPlaybackRate: (rate: number) => void;
  // Aspect Ratio
  aspectRatio: string;
  onSetAspectRatio: (ratio: string) => void;
  // Video Flip
  videoFlip: string;
  onSetVideoFlip: (flip: string) => void;
  // Subtitle Offset
  subtitleOffset: number;
  onSetSubtitleOffset: (offset: number) => void;
  // Subtitles
  subtitled: boolean;
  onToggleSubtitles: (show: boolean) => void;
  onUploadSubtitle: () => void;
  subtitleTracks: SubtitleTrackItem[];
  onSelectSubtitleTrack: (index: number) => void;
  currentSubtitleLabel?: string;
  // Audio Boost
  audioBoost: number; // 1 to 4
  onSetAudioBoost: (boost: number) => void;
  // Quality
  quality: string;
  onSetQuality: (q: string) => void;
  availableQualities?: { key: string; label: string; active?: boolean }[];
  // Audio Track
  audioTracks?: { id: string | number; label: string; language?: string }[];
  currentAudioTrack?: number;
  onSelectAudioTrack?: (index: number) => void;
  // OpenSubtitle search
  roomMedia?: string;
  socket?: Socket;
  // Torrent & Video Source Metadata
  isYouTube?: boolean;
  downloaded?: number;
  total?: number;
  speed?: number;
  connections?: number;
  downloadPercent?: number;
  bufferedSeconds?: number;
  serverPercent?: number;
  convertProgress?: number;
  showStatsOverlay?: boolean;
  onToggleStatsOverlay?: () => void;
  // Movie Streaming
  isMovie?: boolean;
  movieServer?: MovieServer;
  onSelectMovieServer?: (server: MovieServer) => void;
  onChangeMovie?: () => void;
}

export const PlayerSettingsMenu: React.FC<PlayerSettingsMenuProps> = ({
  onClose,

  onOpenMovieLibrary,
  isBottomSheet = false,
  playbackRate,
  onSetPlaybackRate,
  aspectRatio,
  onSetAspectRatio,
  videoFlip,
  onSetVideoFlip,
  subtitleOffset,
  onSetSubtitleOffset,
  subtitled,
  onToggleSubtitles,
  onUploadSubtitle,
  subtitleTracks,
  onSelectSubtitleTrack,
  currentSubtitleLabel,
  audioBoost,
  onSetAudioBoost,
  quality,
  onSetQuality,
  availableQualities,
  audioTracks,
  currentAudioTrack,
  onSelectAudioTrack,
  roomMedia = "",
  socket,
  isYouTube = false,
  downloaded = 0,
  total = 0,
  speed = 0,
  connections = 0,
  downloadPercent,
  bufferedSeconds = 0,
  serverPercent,
  convertProgress,
  showStatsOverlay = true,
  onToggleStatsOverlay,
  isMovie = false,
  movieServer = "vidlink",
  onSelectMovieServer,
  onChangeMovie,
}) => {
  const [currentMenu, setCurrentMenu] = useState<SubmenuType>("main");

  // Reactive floating webcam state
  const [webcamState, setWebcamState] = useState<WebcamSettingsState>(getWebcamSettings);

  useEffect(() => {
    const handler = (e: any) => {
      if (e.detail) setWebcamState(e.detail);
      else setWebcamState(getWebcamSettings());
    };
    window.addEventListener("dipkri-webcam-settings-changed", handler);
    return () => window.removeEventListener("dipkri-webcam-settings-changed", handler);
  }, []);

  // OpenSubtitle search state
  const [openSubSearch, setOpenSubSearch] = useState("");
  const [openSubResults, setOpenSubResults] = useState<any[]>([]);
  const [searchingOpenSub, setSearchingOpenSub] = useState(false);
  const [openSubSeason, setOpenSubSeason] = useState(1);
  const [openSubEpisode, setOpenSubEpisode] = useState(1);
  const [downloadingSubId, setDownloadingSubId] = useState<string | null>(null);

  // Speed label helper
  const getSpeedLabel = (rate: number): string => {
    if (rate === 1) return "Normal";
    return `${rate}x`;
  };

  // Aspect ratio label helper
  const getAspectLabel = (ratio: string): string => {
    switch (ratio) {
      case "16:9":
        return "16:9";
      case "4:3":
        return "4:3";
      case "21:9":
        return "21:9";
      case "fill":
        return "Fill";
      case "fit":
        return "Fit";
      default:
        return "Default";
    }
  };

  // Flip label helper
  const getFlipLabel = (flip: string): string => {
    switch (flip) {
      case "horizontal":
        return "Horizontal";
      case "vertical":
        return "Vertical";
      default:
        return "Normal";
    }
  };

  const [smartDucking, setSmartDucking] = useState<boolean>(
    () => getPlayerSettings().smartAudioDucking,
  );

  // Quality label helper
  const getQualityLabel = (q: string): string => {
    switch (q.toLowerCase()) {
      case "op":
      case "source":
        return "OP";
      case "auto":
        return "Auto";
      default:
        return q.toUpperCase();
    }
  };

  // Streaming Server label helper
  const getServerLabel = (srv?: MovieServer): string => {
    switch (srv) {
      case "vidlink":
        return "VidLink HD";
      case "vidsrc_pm":
        return "VidSrc PM";
      case "twoembed":
        return "2Embed Multi";
      case "apiplayer":
        return "APIPlayer";
      default:
        return "VidLink HD";
    }
  };

  // Check if source media supports multiple qualities (adaptive) or is fixed
  const hasMultipleQualities = Boolean(
    isYouTube ||
    (typeof window !== "undefined" && (window as any).dipkri?.hls?.levels && (window as any).dipkri.hls.levels.length > 1) ||
    (typeof window !== "undefined" && (window as any).dipkri?.dash) ||
    (roomMedia && (roomMedia.includes(".m3u8") || roomMedia.includes(".mpd"))) ||
    (availableQualities && availableQualities.length > 1)
  );

  // Check if media is a torrent or magnet stream
  const isTorrentMedia = Boolean(
    (roomMedia && (roomMedia.includes("torrent=") || roomMedia.startsWith("magnet:"))) ||
    Boolean(total || convertProgress !== undefined)
  );

  // Perform search on OpenSubtitles
  const performOpenSubSearch = async (queryText?: string) => {
    let q = (queryText !== undefined ? queryText : openSubSearch).trim();
    if (!q && roomMedia) {
      const parsed = cleanMovieTitle(roomMedia);
      q = parsed.title || roomMedia;
      setOpenSubSearch(q);
    }
    setSearchingOpenSub(true);
    try {
      let url = "";
      if (q) {
        const params = new URLSearchParams({ query: q });
        if (openSubSeason > 0 && openSubEpisode > 0) {
          params.set("season", String(openSubSeason));
          params.set("episode", String(openSubEpisode));
        }
        url = `${serverPath}/searchSubtitles?${params.toString()}`;
      } else if (roomMedia) {
        url = `${serverPath}/searchSubtitles?url=${encodeURIComponent(roomMedia)}`;
      }
      if (url) {
        const res = await fetch(url);
        const data = await res.json();
        const list: any[] = Array.isArray(data) ? data : [];
        const seen = new Set<string>();
        const unique = list.filter((r) => {
          const key = String(
            r.id || r.file_id || r.url || r.attributes?.files?.[0]?.file_id || "",
          );
          if (key && seen.has(key)) return false;
          if (key) seen.add(key);
          return true;
        });
        const epPattern = new RegExp(
          `(s0?${openSubSeason}[\s._-]*e0?${openSubEpisode}\b|\b${openSubSeason}x0?${openSubEpisode}\b|episode[\s._-]*0?${openSubEpisode}\b)`,
          "i",
        );
        unique.sort((a, b) => {
          const an = a.name || a.title || a.attributes?.release || "";
          const bn = b.name || b.title || b.attributes?.release || "";
          return Number(epPattern.test(bn)) - Number(epPattern.test(an));
        });
        setOpenSubResults(unique);
      }
    } catch (e) {
      console.warn("OpenSubtitle search failed:", e);
    } finally {
      setSearchingOpenSub(false);
    }
  };

  // Download and activate selected subtitle from OpenSubtitles
  const downloadOpenSub = async (sub: any) => {
    if (!sub) return;
    const downloadTarget =
      sub.downloadUrl ||
      sub.url ||
      sub.attributes?.downloadUrl ||
      "";
    const fileId =
      sub.file_id ||
      sub.attributes?.files?.[0]?.file_id ||
      "";

    if (!downloadTarget && !fileId) return;

    const subKey = sub.id || downloadTarget || String(fileId);
    setDownloadingSubId(subKey);
    try {
      let queryParam = "";
      if (downloadTarget) {
        queryParam = `url=${encodeURIComponent(downloadTarget)}`;
      } else if (fileId) {
        queryParam = `file_id=${encodeURIComponent(fileId)}`;
      }
      const res = await fetch(`${serverPath}/downloadSubtitles?${queryParam}`);
      const data = await res.json();
      const subUrl = data?.url || data?.link;
      if (subUrl) {
        if (socket) {
          socket.emit("CMD:subtitle", subUrl);
        }
        onToggleSubtitles(true);
        onClose();
      }
    } catch (e) {
      console.warn("Download OpenSubtitles error:", e);
    } finally {
      setDownloadingSubId(null);
    }
  };

  // ---------------------------------------------------------------------------
  // 0. MOVIE STREAMING SERVER SUBMENU
  // ---------------------------------------------------------------------------
  if (currentMenu === "movieServer") {
    const servers: Array<{ id: MovieServer; label: string; tag: string }> = [
      { id: "vidlink", label: "VidLink HD", tag: "Primary • Fast CDN • Auto Subs • Sync" },
      { id: "vidsrc_pm", label: "VidSrc PM", tag: "Reliable Mirror • Multiple Streams" },
      { id: "twoembed", label: "2Embed Multi", tag: "Direct Stream Mirror" },
      { id: "apiplayer", label: "APIPlayer", tag: "Global Mirror" },
    ];

    const currentServerIdx = servers.findIndex((s) => s.id === movieServer);
    const nextServer = servers[(currentServerIdx + 1) % servers.length];

    return (
      <div
        className={`${styles.menuContainer} ${isBottomSheet ? styles.menuContainerBottomSheet : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.bottomSheetGrabHandle} />
        <div className={styles.menuHeader} onClick={() => setCurrentMenu("main")}>
          <div className={styles.backIcon}>
            <WPIconChevronLeft size={18} />
          </div>
          <span className={styles.menuTitle}>Streaming Server</span>
          <button
            type="button"
            className={styles.bottomSheetCloseBtn}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        <div className={styles.menuList}>
          {/* Quick Auto-Switch Mirror Row if stuck */}
          <div
            className={styles.optionRow}
            style={{
              background: "rgba(99, 102, 241, 0.12)",
              border: "1px solid rgba(99, 102, 241, 0.3)",
              borderRadius: 8,
              marginBottom: 8,
              cursor: "pointer",
            }}
            onClick={() => {
              onSelectMovieServer?.(nextServer.id);
              onClose();
            }}
          >
            <div className={styles.optionCheckWrapper}>
              <span style={{ fontSize: 16 }}>⚡</span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", flexGrow: 1 }}>
              <span className={styles.optionText} style={{ color: "#a5b4fc", fontWeight: 700 }}>
                Server Stuck? Switch to {nextServer.label}
              </span>
              <span style={{ fontSize: 11, color: "rgba(165, 180, 252, 0.7)" }}>
                Instant fallback mirror at same time
              </span>
            </div>
          </div>
          {servers.map((s) => {
            const isSelected = movieServer === s.id;
            return (
              <div
                key={s.id}
                className={`${styles.optionRow} ${isSelected ? styles.optionActive : ""}`}
                onClick={() => {
                  onSelectMovieServer?.(s.id);
                  onClose();
                }}
                style={{ cursor: "pointer" }}
              >
                <div className={styles.optionCheckWrapper}>
                  {isSelected && <WPIconCheck size={18} color="#38bdf8" />}
                </div>
                <div style={{ display: "flex", flexDirection: "column", flexGrow: 1 }}>
                  <span className={styles.optionText} style={{ fontWeight: isSelected ? 700 : 500 }}>
                    {s.label}
                  </span>
                  <span style={{ fontSize: 11, color: "var(--text-muted, #94a3b8)", marginTop: 1 }}>
                    {s.tag}
                  </span>
                </div>
              </div>
            );
          })}

          {onChangeMovie && (
            <div
              className={styles.optionRow}
              style={{
                marginTop: 8,
                borderTop: "1px solid rgba(255, 255, 255, 0.08)",
                paddingTop: 10,
                cursor: "pointer",
              }}
              onClick={() => {
                onClose();
                onChangeMovie();
              }}
            >
              <div className={styles.optionCheckWrapper}>
                <span style={{ fontSize: 16 }}>🎬</span>
              </div>
              <span className={styles.optionText} style={{ color: "#34d399", fontWeight: 600 }}>
                Change Movie or Episode...
              </span>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 1. VIDEO BUBBLES SUBMENU
  // ---------------------------------------------------------------------------
  if (currentMenu === "bubbles") {
    const bubbleSizes: { key: BubbleSize; label: string; desc: string }[] = [
      { key: "min", label: "Min", desc: "48px" },
      { key: "small", label: "Small", desc: "70px" },
      { key: "medium", label: "Medium", desc: "95px" },
      { key: "max", label: "Max", desc: "145px" },
    ];

    return (
      <div
        className={`${styles.menuContainer} ${isBottomSheet ? styles.menuContainerBottomSheet : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.bottomSheetGrabHandle} />
        <div className={styles.menuHeader} onClick={() => setCurrentMenu("main")}>
          <div className={styles.backIcon}>
            <WPIconChevronLeft size={18} />
          </div>
          <span className={styles.menuTitle}>Video Bubbles</span>
          <button
            type="button"
            className={styles.bottomSheetCloseBtn}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        <div className={styles.menuList}>
          {/* Row 1: Floating Bubbles Visibility Toggle */}
          <div
            className={styles.menuRow}
            onClick={() => setWebcamSettings({ visible: !webcamState.visible })}
          >
            <div className={styles.rowLeft}>
              <div className={styles.rowIcon}>
                <WPIconVideo size={18} />
              </div>
              <span className={styles.rowLabel}>Display Bubbles</span>
            </div>
            <div className={styles.switchWrapper}>
              <span className={styles.switchStatusText}>
                {webcamState.visible ? "Show" : "Hide"}
              </span>
              <div
                className={`${styles.iosSwitch} ${webcamState.visible ? styles.iosSwitchActive : ""}`}
              >
                <div className={styles.iosSwitchThumb} />
              </div>
            </div>
          </div>

          {/* Row 2: Direct Dragging Lock/Unlock */}
          <div
            className={styles.menuRow}
            onClick={() => setWebcamSettings({ dragUnlocked: !webcamState.dragUnlocked })}
          >
            <div className={styles.rowLeft}>
              <div className={styles.rowIcon}>
                <WPIconSliders size={18} />
              </div>
              <span className={styles.rowLabel}>Direct Dragging</span>
            </div>
            <div className={styles.switchWrapper}>
              <span className={styles.switchStatusText}>
                {webcamState.dragUnlocked ? "On" : "Off"}
              </span>
              <div
                className={`${styles.iosSwitch} ${webcamState.dragUnlocked ? styles.iosSwitchActive : ""}`}
              >
                <div className={styles.iosSwitchThumb} />
              </div>
            </div>
          </div>

          <div className={styles.menuDivider} />
          <div className={styles.menuSectionTitle}>Bubble Size</div>

          {bubbleSizes.map((item) => {
            const isSelected = webcamState.size === item.key;
            return (
              <div
                key={item.key}
                className={`${styles.optionRow} ${isSelected ? styles.optionActive : ""}`}
                onClick={() => setWebcamSettings({ size: item.key })}
              >
                <div className={styles.optionCheckWrapper}>
                  {isSelected && <WPIconCheck size={18} color="#38bdf8" />}
                </div>
                <span className={styles.optionText}>
                  {item.label} ({item.desc})
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 2. TORRENT & MAGNET SUBMENU
  // ---------------------------------------------------------------------------
  if (currentMenu === "torrent") {
    const playerPct = typeof downloadPercent === "number" ? downloadPercent : 0;
    const serverPct =
      typeof serverPercent === "number"
        ? serverPercent
        : total
          ? Math.min((downloaded / total) * 100, 100)
          : undefined;
    return (
      <div
        className={`${styles.menuContainer} ${isBottomSheet ? styles.menuContainerBottomSheet : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.bottomSheetGrabHandle} />
        <div className={styles.menuHeader} onClick={() => setCurrentMenu("main")}>
          <div className={styles.backIcon}>
            <WPIconChevronLeft size={18} />
          </div>
          <span className={styles.menuTitle}>Torrent & Magnet</span>
          <button
            type="button"
            className={styles.bottomSheetCloseBtn}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        <div className={styles.menuList}>
          {/* Row 1: On-Screen Badge */}
          {onToggleStatsOverlay && (
            <div
              className={styles.menuRow}
              onClick={onToggleStatsOverlay}
            >
              <div className={styles.rowLeft}>
                <div className={styles.rowIcon}>
                  <WPIconSliders size={18} />
                </div>
                <span className={styles.rowLabel}>On-Screen Badge</span>
              </div>
              <div className={styles.switchWrapper}>
                <span className={styles.switchStatusText}>
                  {showStatsOverlay !== false ? "Show" : "Hide"}
                </span>
                <div
                  className={`${styles.iosSwitch} ${showStatsOverlay !== false ? styles.iosSwitchActive : ""}`}
                >
                  <div className={styles.iosSwitchThumb} />
                </div>
              </div>
            </div>
          )}

          <div className={styles.menuSectionTitle}>Torrent Info</div>
          <div className={styles.statsCard}>
            <div className={styles.statsRow}>
              <span className={styles.statsLabel}>Player Buffer:</span>
              <span className={styles.statsValue}>
                {bufferedSeconds > 0
                  ? `${playerPct.toFixed(1)}% (${Math.round(bufferedSeconds)}s)`
                  : `${playerPct.toFixed(1)}%`}
              </span>
            </div>
            <div className={styles.statsRow}>
              <span className={styles.statsLabel}>Server Download:</span>
              <span className={styles.statsValue}>
                {serverPct !== undefined && (total > 0 || serverPct > 0)
                  ? `${serverPct.toFixed(1)}%${serverPct >= 99.5 ? " (Ready)" : ""}`
                  : "Connecting to peers..."}
              </span>
            </div>
            <div className={styles.statsRow}>
              <span className={styles.statsLabel}>Speed:</span>
              <span className={styles.statsValue}>{formatSpeed(speed || 0)}</span>
            </div>
            <div className={styles.statsRow}>
              <span className={styles.statsLabel}>Peers:</span>
              <span className={styles.statsValue}>{connections || 0} connections</span>
            </div>
            {convertProgress !== undefined && (
              <div className={styles.statsRow}>
                <span className={styles.statsLabel}>Transcode:</span>
                <span className={styles.statsValue}>{(convertProgress * 100).toFixed(1)}%</span>
              </div>
            )}
            {(() => {
              const audioStatus = audioEnhancer.getAudioDecodingStatus();
              if (!audioStatus.hasAudio) return null;
              const isEAC = audioStatus.isTranscoding || ["eac3", "ac3", "dts"].includes(audioStatus.codec || "");
              return (
                <>
                  <div className={styles.statsRow}>
                    <span className={styles.statsLabel}>Audio Codec:</span>
                    <span className={styles.statsValue}>{audioStatus.format}</span>
                  </div>
                  <div className={styles.statsRow}>
                    <span className={styles.statsLabel}>Audio Decoded:</span>
                    <span
                      className={styles.statsValue}
                      style={{
                        color: audioStatus.isDecoded ? (isEAC ? "#34d399" : "#38bdf8") : "#facc15",
                        fontWeight: 600,
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: "50%",
                          background: audioStatus.isDecoded ? (isEAC ? "#34d399" : "#38bdf8") : "#facc15",
                          boxShadow: audioStatus.isDecoded
                            ? `0 0 8px ${isEAC ? "rgba(52, 211, 153, 0.8)" : "rgba(56, 189, 248, 0.8)"}`
                            : "0 0 8px rgba(250, 204, 21, 0.8)",
                          display: "inline-block",
                        }}
                      />
                      {audioStatus.statusText}
                    </span>
                  </div>
                  {audioStatus.isTranscoding && (
                    <div className={styles.statsRow}>
                      <span className={styles.statsLabel}>Audio Buffer:</span>
                      <span className={styles.statsValue}>
                        {audioStatus.bufferedSeconds > 0
                          ? `${audioStatus.bufferedSeconds.toFixed(1)}s ahead (${audioStatus.bufferPercent}% buffer)`
                          : "Synchronizing stream..."}
                      </span>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 3. SUBTITLE SUBMENU
  // ---------------------------------------------------------------------------
  if (currentMenu === "subtitle") {
    return (
      <div
        className={`${styles.menuContainer} ${isBottomSheet ? styles.menuContainerBottomSheet : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.bottomSheetGrabHandle} />
        <div className={styles.menuHeader} onClick={() => setCurrentMenu("main")}>
          <div className={styles.backIcon}>
            <WPIconChevronLeft size={18} />
          </div>
          <span className={styles.menuTitle}>Subtitle</span>
          <button
            type="button"
            className={styles.bottomSheetCloseBtn}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        <div className={styles.menuList}>
          {/* Row 1: Display with iOS Toggle Switch */}
          <div
            className={styles.menuRow}
            onClick={() => onToggleSubtitles(!subtitled)}
          >
            <div className={styles.rowLeft}>
              <div className={styles.rowIcon}>
                <WPIconSliders size={18} />
              </div>
              <span className={styles.rowLabel}>Display</span>
            </div>

            <div className={styles.switchWrapper}>
              <span className={styles.switchStatusText}>
                {subtitled ? "Show" : "Hide"}
              </span>
              <div
                className={`${styles.iosSwitch} ${subtitled ? styles.iosSwitchActive : ""}`}
              >
                <div className={styles.iosSwitchThumb} />
              </div>
            </div>
          </div>

          {/* Row 2: Upload Subtitle */}
          <div
            className={styles.menuRow}
            onClick={() => {
              onUploadSubtitle();
              onClose();
            }}
          >
            <div className={styles.rowLeft}>
              <div className={styles.rowIcon}>
                <WPIconUpload size={18} />
              </div>
              <span className={styles.rowLabel}>Upload Subtitle</span>
            </div>
            <div className={styles.chevronIcon}>
              <WPIconChevronRight size={16} />
            </div>
          </div>

          {/* Row 3: Auto-Search OpenSubtitles */}
          <div
            className={styles.menuRow}
            onClick={() => {
              const detected = cleanMovieTitle(roomMedia || currentSubtitleLabel || "").title || roomMedia;
              if (detected) setOpenSubSearch(detected);
              setCurrentMenu("opensubtitle");
              performOpenSubSearch(detected);
            }}
          >
            <div className={styles.rowLeft}>
              <div className={styles.rowIcon}>
                <WPIconOpenSubtitle size={18} />
              </div>
              <span className={styles.rowLabel}>Auto-Search OpenSubtitles</span>
            </div>
            <div className={styles.chevronIcon}>
              <WPIconChevronRight size={16} />
            </div>
          </div>

          {/* Divider */}
          <div className={styles.menuDivider} />

          {/* Subtitle Tracks List */}
          {subtitleTracks.length > 0 ? (
            subtitleTracks.map((track) => {
              const isSelected = track.active && subtitled;
              return (
                <div
                  key={track.index}
                  className={`${styles.optionRow} ${isSelected ? styles.optionActive : ""}`}
                  onClick={() => {
                    onSelectSubtitleTrack(track.index);
                    onToggleSubtitles(true);
                  }}
                >
                  <div className={styles.optionCheckWrapper}>
                    {isSelected && <WPIconCheck size={18} color="#38bdf8" />}
                  </div>
                  <span className={styles.optionText}>{track.label}</span>
                </div>
              );
            })
          ) : (
            <div className={styles.emptyHint}>
              No embedded subtitle tracks detected. Use "Upload Subtitle" or "OpenSubtitle".
            </div>
          )}
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 4. PLAY SPEED SUBMENU
  // ---------------------------------------------------------------------------
  if (currentMenu === "speed") {
    const speedOptions = [
      { value: 0.25, label: "0.25x" },
      { value: 0.5, label: "0.5x" },
      { value: 0.75, label: "0.75x" },
      { value: 1.0, label: "Normal" },
      { value: 1.25, label: "1.25x" },
      { value: 1.5, label: "1.5x" },
      { value: 1.75, label: "1.75x" },
      { value: 2.0, label: "2x" },
    ];

    return (
      <div
        className={`${styles.menuContainer} ${isBottomSheet ? styles.menuContainerBottomSheet : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.bottomSheetGrabHandle} />
        <div className={styles.menuHeader} onClick={() => setCurrentMenu("main")}>
          <div className={styles.backIcon}>
            <WPIconChevronLeft size={18} />
          </div>
          <span className={styles.menuTitle}>Play Speed</span>
          <button
            type="button"
            className={styles.bottomSheetCloseBtn}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        <div className={styles.menuList}>
          {speedOptions.map((opt) => {
            const isSelected = playbackRate === opt.value;
            return (
              <div
                key={opt.value}
                className={`${styles.optionRow} ${isSelected ? styles.optionActive : ""}`}
                onClick={() => {
                  onSetPlaybackRate(opt.value);
                  setCurrentMenu("main");
                }}
              >
                <div className={styles.optionCheckWrapper}>
                  {isSelected && <WPIconCheck size={18} color="#38bdf8" />}
                </div>
                <span className={styles.optionText}>{opt.label}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 5. ASPECT RATIO SUBMENU
  // ---------------------------------------------------------------------------
  if (currentMenu === "aspect") {
    const aspectOptions = [
      { key: "default", label: "Default" },
      { key: "16:9", label: "16:9" },
      { key: "4:3", label: "4:3" },
      { key: "21:9", label: "21:9" },
      { key: "fit", label: "Fit" },
      { key: "fill", label: "Fill" },
    ];

    return (
      <div
        className={`${styles.menuContainer} ${isBottomSheet ? styles.menuContainerBottomSheet : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.bottomSheetGrabHandle} />
        <div className={styles.menuHeader} onClick={() => setCurrentMenu("main")}>
          <div className={styles.backIcon}>
            <WPIconChevronLeft size={18} />
          </div>
          <span className={styles.menuTitle}>Aspect Ratio</span>
          <button
            type="button"
            className={styles.bottomSheetCloseBtn}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        <div className={styles.menuList}>
          {aspectOptions.map((opt) => {
            const isSelected = aspectRatio === opt.key;
            return (
              <div
                key={opt.key}
                className={`${styles.optionRow} ${isSelected ? styles.optionActive : ""}`}
                onClick={() => {
                  onSetAspectRatio(opt.key);
                  setCurrentMenu("main");
                }}
              >
                <div className={styles.optionCheckWrapper}>
                  {isSelected && <WPIconCheck size={18} color="#38bdf8" />}
                </div>
                <span className={styles.optionText}>{opt.label}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 6. OPENSUBTITLE SUBMENU
  // ---------------------------------------------------------------------------
  if (currentMenu === "opensubtitle") {
    return (
      <div
        className={`${styles.menuContainer} ${isBottomSheet ? styles.menuContainerBottomSheet : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.bottomSheetGrabHandle} />
        <div className={styles.menuHeader} onClick={() => setCurrentMenu("main")}>
          <div className={styles.backIcon}>
            <WPIconChevronLeft size={18} />
          </div>
          <span className={styles.menuTitle}>OpenSubtitle</span>
          <button
            type="button"
            className={styles.bottomSheetCloseBtn}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        <div className={styles.searchBox}>
          <input
            type="text"
            className={styles.searchInput}
            placeholder="Search movie title..."
            value={openSubSearch}
            onChange={(e) => setOpenSubSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") performOpenSubSearch();
            }}
          />
          <input
            type="number"
            className={styles.searchInput}
            style={{ width: 44, flex: "0 0 44px", textAlign: "center", padding: "0 4px" }}
            placeholder="S"
            title="Season"
            value={openSubSeason}
            onChange={(e) =>
              setOpenSubSeason(Math.max(0, Number(e.target.value) || 0))
            }
          />
          <input
            type="number"
            className={styles.searchInput}
            style={{ width: 44, flex: "0 0 44px", textAlign: "center", padding: "0 4px" }}
            placeholder="E"
            title="Episode"
            value={openSubEpisode}
            onChange={(e) =>
              setOpenSubEpisode(Math.max(0, Number(e.target.value) || 0))
            }
          />
          <button
            type="button"
            className={styles.searchBtn}
            onClick={() => performOpenSubSearch()}
            disabled={searchingOpenSub}
          >
            {searchingOpenSub ? "..." : <WPIconSearch size={14} />}
          </button>
        </div>

        <div className={styles.menuList}>
          {searchingOpenSub ? (
            <div className={styles.emptyHint}>Searching online database...</div>
          ) : openSubResults.length > 0 ? (
            openSubResults.map((sub, idx) => {
              const subRelease =
                sub.name ||
                sub.title ||
                sub.attributes?.release ||
                sub.attributes?.files?.[0]?.file_name ||
                `Subtitle #${idx + 1}`;
              const subLang = (
                sub.lang ||
                sub.language ||
                sub.attributes?.language ||
                "EN"
              ).toUpperCase();
              const subFormat = (
                sub.format ||
                sub.attributes?.format ||
                "SRT"
              ).toUpperCase();
              const subKey = sub.id || sub.downloadUrl || sub.url || String(sub.attributes?.files?.[0]?.file_id || idx);
              const isDownloading = downloadingSubId === subKey;

              return (
                <div
                  key={subKey}
                  className={styles.optionRow}
                  onClick={() => downloadOpenSub(sub)}
                  title={subRelease}
                >
                  <div className={styles.optionCheckWrapper}>
                    {isDownloading ? (
                      <span style={{ fontSize: 11, color: "#38bdf8", fontWeight: 700 }}>...</span>
                    ) : (
                      <WPIconDownload size={16} />
                    )}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1, gap: 4 }}>
                    <span
                      style={{
                        whiteSpace: "normal",
                        display: "-webkit-box",
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                        wordBreak: "break-word",
                        fontSize: "13px",
                        fontWeight: 600,
                        color: "#f8fafc",
                        lineHeight: 1.25,
                      }}
                    >
                      {subRelease}
                    </span>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span className={styles.subLangBadge}>{subLang}</span>
                      <span className={styles.subFormatBadge}>{subFormat}</span>
                    </div>
                  </div>
                </div>
              );
            })
          ) : (
            <div className={styles.emptyHint}>
              No subtitles found. Try typing movie title above.
            </div>
          )}
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 7. VIDEO FLIP SUBMENU
  // ---------------------------------------------------------------------------
  if (currentMenu === "flip") {
    const flipOptions = [
      { key: "normal", label: "Normal" },
      { key: "horizontal", label: "Horizontal" },
      { key: "vertical", label: "Vertical" },
    ];

    return (
      <div
        className={`${styles.menuContainer} ${isBottomSheet ? styles.menuContainerBottomSheet : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.bottomSheetGrabHandle} />
        <div className={styles.menuHeader} onClick={() => setCurrentMenu("main")}>
          <div className={styles.backIcon}>
            <WPIconChevronLeft size={18} />
          </div>
          <span className={styles.menuTitle}>Video Flip</span>
          <button
            type="button"
            className={styles.bottomSheetCloseBtn}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        <div className={styles.menuList}>
          {flipOptions.map((opt) => {
            const isSelected = videoFlip === opt.key;
            return (
              <div
                key={opt.key}
                className={`${styles.optionRow} ${isSelected ? styles.optionActive : ""}`}
                onClick={() => {
                  onSetVideoFlip(opt.key);
                  setCurrentMenu("main");
                }}
              >
                <div className={styles.optionCheckWrapper}>
                  {isSelected && <WPIconCheck size={18} color="#38bdf8" />}
                </div>
                <span className={styles.optionText}>{opt.label}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 8. QUALITY SUBMENU (Adaptive Sources only)
  // ---------------------------------------------------------------------------
  if (currentMenu === "quality") {
    const qualityPresets = availableQualities && availableQualities.length > 0
      ? availableQualities
      : [
          { key: "auto", label: "Auto" },
          { key: "1080p", label: "1080p" },
          { key: "720p", label: "720p" },
          { key: "480p", label: "480p" },
          { key: "360p", label: "360p" },
        ];

    return (
      <div
        className={`${styles.menuContainer} ${isBottomSheet ? styles.menuContainerBottomSheet : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.bottomSheetGrabHandle} />
        <div className={styles.menuHeader} onClick={() => setCurrentMenu("main")}>
          <div className={styles.backIcon}>
            <WPIconChevronLeft size={18} />
          </div>
          <span className={styles.menuTitle}>Quality</span>
          <button
            type="button"
            className={styles.bottomSheetCloseBtn}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        <div className={styles.menuList}>
          {qualityPresets.map((opt) => {
            const isSelected = quality.toLowerCase() === opt.key.toLowerCase();
            return (
              <div
                key={opt.key}
                className={`${styles.optionRow} ${isSelected ? styles.optionActive : ""}`}
                onClick={() => {
                  onSetQuality(opt.key);
                  setCurrentMenu("main");
                }}
              >
                <div className={styles.optionCheckWrapper}>
                  {isSelected && <WPIconCheck size={18} color="#38bdf8" />}
                </div>
                <span className={styles.optionText}>{opt.label}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 9. AUDIO LANGUAGE SUBMENU
  // ---------------------------------------------------------------------------
  if (currentMenu === "audio") {
    return (
      <div
        className={`${styles.menuContainer} ${isBottomSheet ? styles.menuContainerBottomSheet : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.bottomSheetGrabHandle} />
        <div className={styles.menuHeader} onClick={() => setCurrentMenu("main")}>
          <div className={styles.backIcon}>
            <WPIconChevronLeft size={18} />
          </div>
          <span className={styles.menuTitle}>Audio Language</span>
          <button
            type="button"
            className={styles.bottomSheetCloseBtn}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        <div className={styles.menuList}>
          {audioTracks && audioTracks.length > 0 ? (
            audioTracks.map((t, idx) => {
              const isSelected = (currentAudioTrack ?? 0) === idx;
              return (
                <div
                  key={t.id ?? idx}
                  className={`${styles.optionRow} ${isSelected ? styles.optionActive : ""}`}
                  onClick={() => {
                    onSelectAudioTrack?.(idx);
                    setCurrentMenu("main");
                  }}
                >
                  <div className={styles.optionCheckWrapper}>
                    {isSelected && <WPIconCheck size={18} color="#38bdf8" />}
                  </div>
                  <span className={styles.optionText}>{t.label}</span>
                </div>
              );
            })
          ) : (
            <div style={{ padding: "24px 16px", color: "#94a3b8", textAlign: "center", fontSize: "14px" }}>
              Default Audio (Stream 1)
            </div>
          )}
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 10. MAIN SETTINGS MENU
  // ---------------------------------------------------------------------------
  return (
    <div
      className={`${styles.menuContainer} ${isBottomSheet ? styles.menuContainerBottomSheet : ""}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className={styles.bottomSheetGrabHandle} />
      <div className={styles.bottomSheetTitleRow}>
        <span className={styles.bottomSheetTitle}>Playback Settings</span>
        <button
          type="button"
          className={styles.bottomSheetCloseBtn}
          onClick={onClose}
          aria-label="Close settings"
        >
          ✕
        </button>
      </div>
      <div className={styles.menuList}>
        <div
          className={styles.menuRow}
          onClick={() => {
            onOpenMovieLibrary?.();
            onClose();
          }}
        >
          <div className={styles.rowLeft}>
            <div className={styles.rowIcon}>
              <span style={{ fontSize: 18 }}>🍿</span>
            </div>
            <span className={styles.rowLabel}>Movies & Web Series</span>
          </div>
        </div>

        {/* Item 0: Streaming Server (Movie Mode) */}
        {isMovie && (
          <div
            className={styles.menuRow}
            onClick={() => setCurrentMenu("movieServer")}
          >
            <div className={styles.rowLeft}>
              <div className={styles.rowIcon}>
                <span style={{ fontSize: 18 }}>🎬</span>
              </div>
              <span className={styles.rowLabel}>Streaming Server</span>
            </div>
            <div className={styles.rowRight}>
              <span className={styles.rowValue} style={{ color: "#818cf8", fontWeight: 600 }}>
                {getServerLabel(movieServer)}
              </span>
              <div className={styles.chevronIcon}>
                <WPIconChevronRight size={16} />
              </div>
            </div>
          </div>
        )}

        {/* Item 1: Audio Language (Top priority for multi-language movies & surround sound) */}
        <div
          className={styles.menuRow}
          onClick={() => setCurrentMenu("audio")}
        >
          <div className={styles.rowLeft}>
            <div className={styles.rowIcon}>
              <WPIconVolumeOn size={18} />
            </div>
            <span className={styles.rowLabel}>Audio Language</span>
          </div>
          <div className={styles.rowRight}>
            <span
              className={styles.rowValue}
              style={{
                maxWidth: isBottomSheet ? 180 : 130,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                display: "inline-block",
                textAlign: "right",
              }}
              title={
                audioTracks && audioTracks[currentAudioTrack ?? 0]?.label
                  ? audioTracks[currentAudioTrack ?? 0].label
                  : "Default Audio"
              }
            >
              {audioTracks && audioTracks[currentAudioTrack ?? 0]?.label
                ? audioTracks[currentAudioTrack ?? 0].label
                : "Default Audio"}
            </span>
            <div className={styles.chevronIcon}>
              <WPIconChevronRight size={16} />
            </div>
          </div>
        </div>

        {/* Item 2: Subtitle */}
        <div
          className={styles.menuRow}
          onClick={() => setCurrentMenu("subtitle")}
        >
          <div className={styles.rowLeft}>
            <div className={styles.rowIcon}>
              <WPIconSubtitleBubble size={18} />
            </div>
            <span className={styles.rowLabel}>Subtitle</span>
          </div>
          <div className={styles.rowRight}>
            {currentSubtitleLabel && (
              <span
                className={styles.rowValue}
                style={{
                  maxWidth: isBottomSheet ? 160 : 95,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  display: "inline-block",
                }}
                title={currentSubtitleLabel}
              >
                {currentSubtitleLabel}
              </span>
            )}
            <div className={styles.chevronIcon}>
              <WPIconChevronRight size={16} />
            </div>
          </div>
        </div>

        {/* Item 3: Play Speed */}
        <div
          className={styles.menuRow}
          onClick={() => setCurrentMenu("speed")}
        >
          <div className={styles.rowLeft}>
            <div className={styles.rowIcon}>
              <WPIconSpeedGauge size={18} />
            </div>
            <span className={styles.rowLabel}>Play Speed</span>
          </div>
          <div className={styles.rowRight}>
            <span className={styles.rowValue}>{getSpeedLabel(playbackRate)}</span>
            <div className={styles.chevronIcon}>
              <WPIconChevronRight size={16} />
            </div>
          </div>
        </div>

        {/* Item 4: Audio Boost (Inline Slider: 1x to 4x) */}
        <div className={styles.menuRow}>
          <div className={styles.rowLeft}>
            <div className={styles.rowIcon}>
              <WPIconVolumeOn size={18} />
            </div>
            <span className={styles.rowLabel}>Audio Boost</span>
          </div>

          <div className={styles.sliderControlWrapper}>
            <span className={styles.sliderValueText}>
              {`${Math.round(audioBoost)}x`}
            </span>
            <input
              type="range"
              min="1"
              max="4"
              step="1"
              className={styles.customSlider}
              value={audioBoost}
              onChange={(e) => onSetAudioBoost(parseInt(e.target.value, 10))}
            />
          </div>
        </div>

        {/* Item 4b: U1 Smart Audio Ducking */}
        <div
          className={styles.menuRow}
          onClick={() => {
            const next = !smartDucking;
            setSmartDucking(next);
            setPlayerSettings({ smartAudioDucking: next });
          }}
        >
          <div className={styles.rowLeft}>
            <div className={styles.rowIcon}>
              <WPIconVolumeOn size={18} />
            </div>
            <span className={styles.rowLabel}>Smart Voice Ducking</span>
          </div>
          <div className={styles.rowRight}>
            <span
              style={{
                padding: "2px 8px",
                borderRadius: "999px",
                fontSize: "11px",
                fontWeight: 600,
                background: smartDucking ? "#525DF1" : "#202026",
                color: smartDucking ? "#FAFAFA" : "#A1A1AA",
                border: "1px solid #202026",
              }}
            >
              {smartDucking ? "ON" : "OFF"}
            </span>
          </div>
        </div>

        {/* Item 5: Subtitle Offset (Inline Slider) */}
        <div className={styles.menuRow}>
          <div className={styles.rowLeft}>
            <div className={styles.rowIcon}>
              <WPIconSliders size={18} />
            </div>
            <span className={styles.rowLabel}>Subtitle Offset</span>
          </div>

          <div className={styles.sliderControlWrapper}>
            <span className={styles.sliderValueText}>
              {subtitleOffset > 0 ? `+${subtitleOffset.toFixed(1)}s` : `${subtitleOffset.toFixed(1)}s`}
            </span>
            <input
              type="range"
              min="-10"
              max="10"
              step="0.5"
              className={styles.customSlider}
              value={subtitleOffset}
              onChange={(e) => onSetSubtitleOffset(parseFloat(e.target.value))}
            />
          </div>
        </div>

        {/* Item 6: OpenSubtitle */}
        <div
          className={styles.menuRow}
          onClick={() => {
            const detected = cleanMovieTitle(roomMedia || currentSubtitleLabel || "").title || roomMedia;
            if (detected) setOpenSubSearch(detected);
            setCurrentMenu("opensubtitle");
            performOpenSubSearch(detected);
          }}
        >
          <div className={styles.rowLeft}>
            <div className={styles.rowIcon}>
              <WPIconOpenSubtitle size={18} />
            </div>
            <span className={styles.rowLabel}>OpenSubtitle</span>
          </div>
          <div className={styles.rowRight}>
            <div className={styles.chevronIcon}>
              <WPIconChevronRight size={16} />
            </div>
          </div>
        </div>

        {/* Item 7: Aspect Ratio */}
        <div
          className={styles.menuRow}
          onClick={() => setCurrentMenu("aspect")}
        >
          <div className={styles.rowLeft}>
            <div className={styles.rowIcon}>
              <WPIconAspectRatio size={18} />
            </div>
            <span className={styles.rowLabel}>Aspect Ratio</span>
          </div>
          <div className={styles.rowRight}>
            <span className={styles.rowValue}>{getAspectLabel(aspectRatio)}</span>
            <div className={styles.chevronIcon}>
              <WPIconChevronRight size={16} />
            </div>
          </div>
        </div>

        {/* Item 8: Video Flip */}
        <div
          className={styles.menuRow}
          onClick={() => setCurrentMenu("flip")}
        >
          <div className={styles.rowLeft}>
            <div className={styles.rowIcon}>
              <WPIconVideoFlip size={18} />
            </div>
            <span className={styles.rowLabel}>Video Flip</span>
          </div>
          <div className={styles.rowRight}>
            <span className={styles.rowValue}>{getFlipLabel(videoFlip)}</span>
            <div className={styles.chevronIcon}>
              <WPIconChevronRight size={16} />
            </div>
          </div>
        </div>

        {/* Item 9: Quality (Only if media source supports adaptive quality / multiple renditions) */}
        {hasMultipleQualities && (
          <div
            className={styles.menuRow}
            onClick={() => setCurrentMenu("quality")}
          >
            <div className={styles.rowLeft}>
              <div className={styles.rowIcon}>
                <WPIconQuality size={18} />
              </div>
              <span className={styles.rowLabel}>Quality</span>
            </div>
            <div className={styles.rowRight}>
              <span className={styles.rowValue}>{getQualityLabel(quality)}</span>
              <div className={styles.chevronIcon}>
                <WPIconChevronRight size={16} />
              </div>
            </div>
          </div>
        )}

        {/* Item 10: Torrent & Magnet Stats (Only if media is a torrent or magnet stream) */}
        {isTorrentMedia && (
          <div
            className={styles.menuRow}
            onClick={() => setCurrentMenu("torrent")}
          >
            <div className={styles.rowLeft}>
              <div className={styles.rowIcon}>
                <span style={{ fontSize: 16 }}>🧲</span>
              </div>
              <span className={styles.rowLabel}>Torrent & Magnet</span>
            </div>
            <div className={styles.rowRight}>
              <span className={styles.rowValue}>
                {typeof downloadPercent === "number" && (total > 0 || downloadPercent > 0)
                  ? `${downloadPercent > 0 && downloadPercent < 1 ? downloadPercent.toFixed(1) : downloadPercent.toFixed(0)}%`
                  : total
                    ? `${Math.min((downloaded / total) * 100, 100).toFixed(0)}%`
                    : "Active"}
              </span>
              <div className={styles.chevronIcon}>
                <WPIconChevronRight size={16} />
              </div>
            </div>
          </div>
        )}

        {/* Item 11: Video Bubbles */}
        <div
          className={styles.menuRow}
          onClick={() => setCurrentMenu("bubbles")}
        >
          <div className={styles.rowLeft}>
            <div className={styles.rowIcon}>
              <WPIconVideo size={18} />
            </div>
            <span className={styles.rowLabel}>Video Bubbles</span>
          </div>
          <div className={styles.rowRight}>
            <span className={styles.rowValue}>
              {webcamState.visible
                ? webcamState.size.charAt(0).toUpperCase() + webcamState.size.slice(1)
                : "Hidden"}
            </span>
            <div className={styles.chevronIcon}>
              <WPIconChevronRight size={16} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};