import React, { useState, useEffect, useRef, useCallback } from "react";
import ReactDOM from "react-dom";
import styles from "./FloatingWebcamBubbles.module.css";
import {
  getOrCreateClientId,
  getDefaultPicture,
  getColorForStringHex,
} from "../../utils/utils";
import {
  WPIconClose,
  WPIconMicrophone,
  WPIconMicrophoneOff,
  WPIconVideo,
  WPIconVideoOff,
  WPIconPin,
} from "../Icons/CustomIcons";
import {
  BubbleSize,
  SIZE_PRESETS,
  getWebcamSettings,
  setWebcamSettings,
} from "./webcamSettings";

// Stream-driven video element with freeze prevention
const BubbleVideoElement = ({
  stream,
  isSelf,
  avatarUrl,
  name,
  isVideoOff,
}: {
  stream: MediaStream | null;
  isSelf?: boolean;
  avatarUrl?: string;
  name?: string;
  isVideoOff?: boolean;
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [hasLiveVideo, setHasLiveVideo] = useState(false);
  const [isAudioOnly, setIsAudioOnly] = useState(false);

  useEffect(() => {
    if (!videoRef.current || !stream) {
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setHasLiveVideo(false);
      setIsAudioOnly(false);
      return;
    }

    const video = videoRef.current;
    if (video.srcObject !== stream) {
      video.srcObject = stream;
    }

    const checkTrack = () => {
      const videoTrack = stream.getVideoTracks()[0];
      const audioTrack = stream.getAudioTracks()[0];
      const hasVideoTrack = Boolean(videoTrack);
      const hasAudioTrack = Boolean(audioTrack);

      // Detect audio-only: has audio track but no video track
      const isAudioOnly = hasAudioTrack && !hasVideoTrack;
      setIsAudioOnly(isAudioOnly);

      const isLive = Boolean(
        videoTrack &&
        videoTrack.enabled &&
        videoTrack.readyState === "live" &&
        !isVideoOff,
      );
      setHasLiveVideo(isLive);
    };

    checkTrack();

    const bindVideoTrack = (vt?: MediaStreamTrack) => {
      if (!vt) return;
      vt.addEventListener("mute", checkTrack);
      vt.addEventListener("unmute", checkTrack);
      vt.addEventListener("ended", checkTrack);
    };
    const unbindVideoTrack = (vt?: MediaStreamTrack) => {
      if (!vt) return;
      vt.removeEventListener("mute", checkTrack);
      vt.removeEventListener("unmute", checkTrack);
      vt.removeEventListener("ended", checkTrack);
    };

    let boundTrack = stream.getVideoTracks()[0];
    bindVideoTrack(boundTrack);

    const onAddOrRemoveTrack = () => {
      const nextTrack = stream.getVideoTracks()[0];
      if (nextTrack !== boundTrack) {
        unbindVideoTrack(boundTrack);
        boundTrack = nextTrack;
        bindVideoTrack(boundTrack);
      }
      checkTrack();
    };
    stream.addEventListener("addtrack", onAddOrRemoveTrack);
    stream.addEventListener("removetrack", onAddOrRemoveTrack);

    video.play().catch(() => { });

    return () => {
      unbindVideoTrack(boundTrack);
      stream.removeEventListener("addtrack", onAddOrRemoveTrack);
      stream.removeEventListener("removetrack", onAddOrRemoveTrack);
    };
  }, [stream, isVideoOff]);

  const showVideo = hasLiveVideo && !isVideoOff;
  const showAudioOnlyBadge = isAudioOnly && !isVideoOff;

  return (
    <>
      <video
        ref={videoRef}
        autoPlay
        playsInline
        // Remote audio is handled by RemoteAudioRenderer; keeping <video> muted
        // prevents Chrome/Android WebView autoplay policies from blocking video playback.
        muted
        className={styles.bubbleVideo}
        style={{
          opacity: showVideo ? 1 : 0,
          pointerEvents: showVideo ? "auto" : "none",
          transform: isSelf ? "scaleX(-1)" : undefined,
          transition: "opacity 180ms ease",
        }}
      />
      {!showVideo && !showAudioOnlyBadge && (
        <img
          src={avatarUrl}
          alt={name || "User"}
          className={styles.avatarFallback}
        />
      )}
      {showAudioOnlyBadge && (
        <div className={styles.audioOnlyBadge}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: 24, height: 24, color: "currentColor" }}>
            <path d="M11 5v6a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1z"></path>
            <path d="M19 5v6a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1z"></path>
            <path d="M12 19v-6a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1z"></path>
            <path d="M15 5a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1V5z"></path>
          </svg>
          <span>Audio Only</span>
        </div>
      )}
    </>
  );
};

export interface FloatingWebcamBubblesProps {
  participants: User[];
  nameMap: StringDict;
  pictureMap: StringDict;
  socket?: any;
  onJoinVideo?: () => void;
  onLeaveVideo?: () => void;
  onToggleVideo?: () => void;
  onToggleAudio?: () => void;
  isVideoMuted?: boolean;
  isAudioMuted?: boolean;
  isFullScreen?: boolean;
}

export const FloatingWebcamBubbles: React.FC<FloatingWebcamBubblesProps> = ({
  participants,
  nameMap,
  pictureMap,
  socket,
  onJoinVideo,
  onLeaveVideo,
  onToggleVideo,
  onToggleAudio,
  isVideoMuted,
  isAudioMuted,
  isFullScreen,
}) => {
  const selfId = getOrCreateClientId();

  // Track fullscreen element so bubbles always portal into document.fullscreenElement when in fullscreen mode
  const [fullscreenEl, setFullscreenEl] = useState<Element | null>(() =>
    typeof document !== "undefined"
      ? document.fullscreenElement ||
      (document as any).webkitFullscreenElement ||
      (document as any).mozFullScreenElement ||
      null
      : null,
  );

  useEffect(() => {
    const handleFullscreenChange = () => {
      setFullscreenEl(
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement ||
        (document as any).mozFullScreenElement ||
        null,
      );
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("webkitfullscreenchange", handleFullscreenChange);
    document.addEventListener("mozfullscreenchange", handleFullscreenChange);

    return () => {
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", handleFullscreenChange);
      document.removeEventListener("mozfullscreenchange", handleFullscreenChange);
    };
  }, [isFullScreen]);

  // Load initial settings from centralized store
  const [sizePreset, setSizePreset] = useState<BubbleSize>(
    () => getWebcamSettings().size,
  );
  const [isDragUnlocked, setIsDragUnlocked] = useState<boolean>(
    () => getWebcamSettings().dragUnlocked,
  );
  const [isVisible, setIsVisible] = useState<boolean>(
    () => getWebcamSettings().visible,
  );

  // Local track state for instant UI responsiveness
  const [selfAudioMuted, setSelfAudioMuted] = useState(Boolean(isAudioMuted));
  const [selfVideoMuted, setSelfVideoMuted] = useState(Boolean(isVideoMuted));

  // State: Show self quick controls (activated by single tap on mobile, or hover on desktop)
  const [showSelfControls, setShowSelfControls] = useState(false);
  const controlsTimerRef = useRef<NodeJS.Timeout | null>(null);
  const selfBubbleRef = useRef<HTMLDivElement | null>(null);

  // Pinned user state (single friend pin)
  const [pinnedUserId, setPinnedUserId] = useState<string | null>(null);

  // Position state (pixels from top-right)
  const [position, setPosition] = useState<{ x: number; y: number }>(() => {
    try {
      const saved = localStorage.getItem("dipkri-webcam-pos");
      if (saved) {
        return JSON.parse(saved);
      }
    } catch { }
    return { x: 16, y: 70 };
  });

  // Clamps coordinates when rotated into landscape mode so bubbles never disappear off-screen
  useEffect(() => {
    const clampToViewport = () => {
      if (typeof window === "undefined") return;
      const diameter = SIZE_PRESETS[sizePreset] || SIZE_PRESETS.medium;
      const isLandscape = window.innerWidth > window.innerHeight;
      const maxRight = Math.max(8, window.innerWidth - (diameter + 16));
      // In mobile landscape (height <= 520px), ensure bubbles stay visible within the short viewport
      const maxTop = Math.max(8, window.innerHeight - (diameter + 16));

      setPosition((prev) => {
        const nextX = Math.max(8, Math.min(maxRight, prev.x));
        const nextY = Math.max(8, Math.min(maxTop, prev.y));
        if (nextX !== prev.x || nextY !== prev.y) {
          try {
            localStorage.setItem(
              "dipkri-webcam-pos",
              JSON.stringify({ x: nextX, y: nextY }),
            );
          } catch { }
          return { x: nextX, y: nextY };
        }
        return prev;
      });
    };

    clampToViewport();
    window.addEventListener("resize", clampToViewport);
    window.addEventListener("orientationchange", clampToViewport);
    return () => {
      window.removeEventListener("resize", clampToViewport);
      window.removeEventListener("orientationchange", clampToViewport);
    };
  }, [sizePreset]);

  const isDraggingRef = useRef(false);
  const dragStartRef = useRef<{
    mouseX: number;
    mouseY: number;
    startX: number;
    startY: number;
  } | null>(null);

  // Sync track state if props change
  useEffect(() => {
    if (typeof isAudioMuted === "boolean") {
      setSelfAudioMuted(isAudioMuted);
    }
  }, [isAudioMuted]);

  useEffect(() => {
    if (typeof isVideoMuted === "boolean") {
      setSelfVideoMuted(isVideoMuted);
    }
  }, [isVideoMuted]);

  // Listen for real-time setting updates
  useEffect(() => {
    const handleSettingsChange = (e: any) => {
      if (e?.detail) {
        if (e.detail.size) setSizePreset(e.detail.size);
        if (typeof e.detail.dragUnlocked === "boolean") {
          setIsDragUnlocked(e.detail.dragUnlocked);
        }
        if (typeof e.detail.visible === "boolean") {
          setIsVisible(e.detail.visible);
        }
      }
    };

    window.addEventListener(
      "dipkri-webcam-settings-changed",
      handleSettingsChange,
    );
    const handleStorageChange = () => {
      const current = getWebcamSettings();
      setSizePreset(current.size);
      setIsDragUnlocked(current.dragUnlocked);
      setIsVisible(current.visible);
    };
    window.addEventListener("storage", handleStorageChange);

    return () => {
      window.removeEventListener(
        "dipkri-webcam-settings-changed",
        handleSettingsChange,
      );
      window.removeEventListener("storage", handleStorageChange);
    };
  }, []);

  const [, setStreamVersion] = useState(0);

  useEffect(() => {
    const handleStreamUpdate = () => {
      setStreamVersion((v) => v + 1);
    };
    window.addEventListener("dipkri-stream-update", handleStreamUpdate);

    return () => {
      window.removeEventListener("dipkri-stream-update", handleStreamUpdate);
    };
  }, []);

  // Filter video chat users
  const videoUsers = participants.filter((p) => p.isVideoChat);

  // Drag handlers with full viewport bounds
  // Drag handlers with full viewport bounds - always fluid, no lock key needed
  const handleDragStart = (clientX: number, clientY: number) => {
    isDraggingRef.current = false;
    dragStartRef.current = {
      mouseX: clientX,
      mouseY: clientY,
      startX: position.x,
      startY: position.y,
    };
  };

  const handleDragMove = useCallback((clientX: number, clientY: number) => {
    if (!dragStartRef.current) return;
    const deltaX = clientX - dragStartRef.current.mouseX;
    const deltaY = clientY - dragStartRef.current.mouseY;

    // Start drag after 10px of movement so a normal finger tap is never treated as a drag
    if (!isDraggingRef.current) {
      if (Math.abs(deltaX) > 10 || Math.abs(deltaY) > 10) {
        isDraggingRef.current = true;
      } else {
        return;
      }
    }

    // Constrain within screen bounds so bubbles float anywhere
    const diameter = SIZE_PRESETS[sizePreset] || SIZE_PRESETS.medium;
    const maxRight = typeof window !== "undefined" ? Math.max(8, window.innerWidth - (diameter + 16)) : 400;
    const maxTop = typeof window !== "undefined" ? Math.max(8, window.innerHeight - (diameter + 16)) : 800;

    // Use absolute position from drag start to prevent runaway acceleration
    const newX = Math.max(8, Math.min(maxRight, dragStartRef.current.startX - deltaX));
    const newY = Math.max(8, Math.min(maxTop, dragStartRef.current.startY + deltaY));
    setPosition({ x: newX, y: newY });
  }, []);

  const posRef = useRef(position);
  posRef.current = position;

  const handleDragEnd = useCallback(() => {
    if (!dragStartRef.current) return;
    if (isDraggingRef.current) {
      try {
        localStorage.setItem("dipkri-webcam-pos", JSON.stringify(posRef.current));
      } catch { }
      // Keep isDraggingRef.current true briefly so trailing click doesn't trigger
      setTimeout(() => {
        isDraggingRef.current = false;
        dragStartRef.current = null;
      }, 60);
    } else {
      dragStartRef.current = null;
    }
  }, []);

  // Window drag listeners
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => handleDragMove(e.clientX, e.clientY);
    const onMouseUp = () => handleDragEnd();
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches[0]) {
        handleDragMove(e.touches[0].clientX, e.touches[0].clientY);
      }
    };
    const onTouchEnd = () => handleDragEnd();

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("touchend", onTouchEnd);
    window.addEventListener("touchcancel", onTouchEnd);

    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [handleDragMove, handleDragEnd]);

  // Lock dragging directly from banner button
  const handleLockPosition = () => {
    setIsDragUnlocked(false);
    setWebcamSettings({ dragUnlocked: false });
  };

  // Direct WebRTC Track Operations (Guaranteed to work without double-toggling)
  const handleToggleAudio = () => {
    const ourStream = window.dipkri?.ourStream;
    let newMuted = !selfAudioMuted;
    if (onToggleAudio) {
      try {
        onToggleAudio();
      } catch (e) {
        console.warn(e);
      }
    } else if (ourStream && ourStream.getAudioTracks()[0]) {
      const track = ourStream.getAudioTracks()[0];
      track.enabled = !track.enabled;
      newMuted = !track.enabled;
    }
    setTimeout(() => {
      const track = window.dipkri?.ourStream?.getAudioTracks()[0];
      const actualMuted = track ? !track.enabled : newMuted;
      setSelfAudioMuted(actualMuted);
      if (!onToggleAudio) {
        socket?.emit("CMD:userMute", { isMuted: actualMuted });
      }
    }, 40);
  };

  const handleToggleVideo = () => {
    const ourStream = window.dipkri?.ourStream;
    let newMuted = !selfVideoMuted;
    if (onToggleVideo) {
      try {
        onToggleVideo();
      } catch (e) {
        console.warn(e);
      }
    } else if (ourStream && ourStream.getVideoTracks()[0]) {
      const track = ourStream.getVideoTracks()[0];
      track.enabled = !track.enabled;
      newMuted = !track.enabled;
    }
    setTimeout(() => {
      const track = window.dipkri?.ourStream?.getVideoTracks()[0];
      const actualMuted = track ? !track.enabled : newMuted;
      setSelfVideoMuted(actualMuted);
    }, 40);
  };

  const handleLeaveVideo = () => {
    // Delegate to centralized cleanup (stopWebRTC emits CMD:leaveVideo)
    if (onLeaveVideo) {
      try {
        onLeaveVideo();
      } catch (e) {
        console.warn(e);
      }
    }
    setShowSelfControls(false);
  };

  // Helper to toggle self controls on single tap and auto-hide after 5s of inactivity
  const triggerSelfControls = () => {
    setShowSelfControls((prev) => {
      const next = !prev;
      if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
      if (next) {
        controlsTimerRef.current = setTimeout(() => {
          setShowSelfControls(false);
        }, 5000);
      }
      return next;
    });
  };

  const resetSelfControlsTimer = () => {
    if (controlsTimerRef.current) clearTimeout(controlsTimerRef.current);
    controlsTimerRef.current = setTimeout(() => {
      setShowSelfControls(false);
    }, 5000);
  };

  // Dismiss self controls when tapping anywhere outside the self bubble
  useEffect(() => {
    if (!showSelfControls) return;
    const handleOutsideTap = (e: PointerEvent) => {
      if (
        selfBubbleRef.current &&
        !selfBubbleRef.current.contains(e.target as Node)
      ) {
        setShowSelfControls(false);
      }
    };
    document.addEventListener("pointerdown", handleOutsideTap);
    return () => {
      document.removeEventListener("pointerdown", handleOutsideTap);
    };
  }, [showSelfControls]);

  const [isLandscapePlayer, setIsLandscapePlayer] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 950px) and (orientation: landscape), (max-height: 520px) and (orientation: landscape)").matches
      : false,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 950px) and (orientation: landscape), (max-height: 520px) and (orientation: landscape)");
    const update = () => setIsLandscapePlayer(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    window.addEventListener("resize", update);
    return () => {
      mq.removeEventListener?.("change", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  // If user disabled floating bubbles in settings or no one is in video chat
  if (!isVisible || videoUsers.length === 0) {
    return null;
  }

  const diameter = SIZE_PRESETS[sizePreset] || SIZE_PRESETS.medium;

  // Resolve ordering: pinned user first
  let usersToRender = [...videoUsers];
  if (pinnedUserId) {
    usersToRender.sort((a, b) =>
      a.id === pinnedUserId ? -1 : b.id === pinnedUserId ? 1 : 0,
    );
  }

  // Get stream for user with multiple resilient fallbacks
  const getUserStream = (userId: string): MediaStream | null => {
    if (typeof window === "undefined" || !window.dipkri) return null;
    if (userId === selfId) {
      return window.dipkri.ourStream || null;
    }
    // 1. Persistent remote streams dictionary (always survives tab switches and orientation changes)
    if (window.dipkri.remoteStreams?.[userId]) {
      return window.dipkri.remoteStreams[userId];
    }
    // 2. Video reference srcObject
    const ref = window.dipkri.videoRefs?.[userId];
    if (ref && ref.srcObject instanceof MediaStream) {
      return ref.srcObject;
    }
    // 3. Active RTCPeerConnection receivers
    const pc = window.dipkri.videoPCs?.[userId] as any;
    if (pc) {
      if (typeof pc.getReceivers === "function") {
        const tracks = pc.getReceivers().map((r: any) => r.track).filter(Boolean);
        if (tracks.length > 0) {
          const stream = new MediaStream(tracks);
          if (!window.dipkri.remoteStreams) window.dipkri.remoteStreams = {};
          // Cache the fallback stream so we don't create a new one each render
          window.dipkri.remoteStreams[userId] = stream;
          return stream;
        }
      }
      if (typeof pc.getRemoteStreams === "function") {
        const streams = pc.getRemoteStreams();
        if (streams && streams.length > 0) return streams[0];
      }
    }
    return null;
  };

  const targetContainer =
    fullscreenEl ||
    ((isFullScreen || isLandscapePlayer) && typeof document !== "undefined"
      ? document.getElementById("leftVideoParent")
      : null) ||
    (typeof document !== "undefined"
      ? document.fullscreenElement ||
      (document as any).webkitFullscreenElement ||
      (document as any).mozFullScreenElement ||
      document.body
      : null);

  if (!targetContainer) {
    return null;
  }

  return ReactDOM.createPortal(
    <div
      className={styles.floatingContainer}
      style={{
        right: `${position.x}px`,
        top: `${position.y}px`,
      }}
    >
      {/* Pure Circular Video Bubbles Cluster - Zero Clutter, Directly Draggable Anywhere */}
      <div
        className={styles.bubblesCluster}
        onMouseDown={(e) => {
          if (e.button === 0) {
            handleDragStart(e.clientX, e.clientY);
          }
        }}
        onTouchStart={(e) => {
          if (e.touches[0]) {
            handleDragStart(e.touches[0].clientX, e.touches[0].clientY);
          }
        }}
      >
        {usersToRender.map((user) => {
          const isSelf = user.id === selfId;
          const isPinned = user.id === pinnedUserId;
          const stream = getUserStream(user.id);
          const displayName = nameMap[user.id] || (isSelf ? "You" : "Friend");
          const avatar =
            pictureMap[user.id] ||
            getDefaultPicture(displayName, getColorForStringHex(user.id));
          const isMuted = isSelf ? selfAudioMuted : user.isMuted;
          const bubbleWidth = isPinned ? diameter * 1.25 : diameter;

          return (
            <div
              key={user.id}
              ref={isSelf ? selfBubbleRef : undefined}
              className={styles.bubbleItem}
              style={{
                width: `${bubbleWidth}px`,
                height: `${bubbleWidth}px`,
              }}
              onClick={() => {
                if (isDraggingRef.current) return;
                if (isSelf) {
                  triggerSelfControls();
                } else {
                  setPinnedUserId(isPinned ? null : user.id);
                }
              }}
              title={
                isSelf
                  ? "You (Tap for Mic/Video/Leave options)"
                  : `${displayName}${isPinned ? " (Pinned)" : " - Click to pin"}`
              }
            >
              <div
                className={`${styles.videoCircle} ${isPinned
                    ? styles.pinnedRing
                    : !isMuted
                      ? styles.speakingRing
                      : styles.mutedRing
                  }`}
              >
                <BubbleVideoElement
                  stream={stream}
                  isSelf={isSelf}
                  avatarUrl={avatar}
                  name={displayName}
                  isVideoOff={
                    isSelf
                      ? selfVideoMuted ||
                      !Boolean(
                        window.dipkri?.ourStream?.getVideoTracks()[0]?.enabled,
                      )
                      : !user.isVideoChat ||
                      !Boolean(
                        stream?.getVideoTracks()?.length &&
                        stream?.getVideoTracks()[0]?.enabled &&
                        stream?.getVideoTracks()[0]?.readyState === "live",
                      )
                  }
                />
              </div>

              {/* Pin Badge */}
              {isPinned && (
                <div className={styles.pinBadge} title="Pinned Friend">
                  <WPIconPin size={11} />
                </div>
              )}

              {/* Mic Muted Badge */}
              {isMuted && (
                <div className={styles.micBadge} title="Microphone Muted">
                  <WPIconMicrophoneOff size={10} />
                </div>
              )}

              {/* U3: Whisper to Participant */}
              {!isSelf && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    window.dispatchEvent(
                      new CustomEvent("dipkri-whisper-to", {
                        detail: { id: user.id, name: displayName },
                      }),
                    );
                  }}
                  title={`Whisper to ${displayName}`}
                  style={{
                    position: "absolute",
                    bottom: 2,
                    left: 2,
                    width: 18,
                    height: 18,
                    borderRadius: "50%",
                    border: "1px solid #292D36",
                    background: "#111318",
                    color: "#FAFAFA",
                    fontSize: 10,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    zIndex: 5,
                    padding: 0,
                  }}
                >
                  💬
                </button>
              )}

              {/* Name Tag Tooltip on Hover */}
              <div className={styles.nameTag}>
                {displayName} {isPinned ? "(Pinned)" : ""}
              </div>

              {/* In-Bubble Quick Controls for Self (Working on Click, Tap, & Long-Press) */}
              {isSelf && (
                <div
                  className={`${styles.selfOverlay} ${showSelfControls ? styles.selfOverlayActive : ""
                    }`}
                  onClick={(e) => e.stopPropagation()}
                >
                  {/* 1. Mute / Unmute Mic Button */}
                  <button
                    type="button"
                    className={`${styles.quickActionBtn} ${selfAudioMuted ? styles.actionMuted : styles.actionActive
                      }`}
                    onClick={(e) => {
                      e.stopPropagation();
                      resetSelfControlsTimer();
                      handleToggleAudio();
                    }}
                    onTouchEnd={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      resetSelfControlsTimer();
                      handleToggleAudio();
                    }}
                    title={selfAudioMuted ? "Unmute Mic" : "Mute Mic"}
                  >
                    {selfAudioMuted ? (
                      <WPIconMicrophoneOff size={13} />
                    ) : (
                      <WPIconMicrophone size={13} />
                    )}
                  </button>

                  {/* 2. Video Camera On / Off Button */}
                  <button
                    type="button"
                    className={`${styles.quickActionBtn} ${selfVideoMuted ? styles.actionMuted : styles.actionActive
                      }`}
                    onClick={(e) => {
                      e.stopPropagation();
                      resetSelfControlsTimer();
                      handleToggleVideo();
                    }}
                    onTouchEnd={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      resetSelfControlsTimer();
                      handleToggleVideo();
                    }}
                    title={selfVideoMuted ? "Start Camera" : "Stop Camera"}
                  >
                    {selfVideoMuted ? (
                      <WPIconVideoOff size={13} />
                    ) : (
                      <WPIconVideo size={13} />
                    )}
                  </button>

                  {/* 3. Leave Video Call Button */}
                  <button
                    type="button"
                    className={`${styles.quickActionBtn} ${styles.actionDanger}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleLeaveVideo();
                    }}
                    onTouchEnd={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      handleLeaveVideo();
                    }}
                    title="Leave Video Call"
                  >
                    <WPIconClose size={13} />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>,
    targetContainer,
  );
};
