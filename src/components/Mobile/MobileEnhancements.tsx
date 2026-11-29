import React, { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import styles from "./MobileEnhancements.module.css";
import {
  WPIconChat,
  WPIconPeople,
  WPIconPlaylist,
  WPIconSync,
  WPIconSettings,
} from "../Icons/CustomIcons";

interface FlyingEmoji {
  id: number;
  emoji: string;
  right: number; // pixels from right edge
  size: number;
  delayMs: number;
  duration: number;
  sway: number;
  swayDuration: number;
  riseVh: number;
  rotation: number;
  expiresAt: number;
}

const REACTION_EMOJIS = ["🔥", "❤️", "🤣", "🚀", "👏", "🍿"];

export const MobileFloatingReactions = ({
  onSendReaction,
  incomingReaction,
  isBehind,
  onSync,
  hide,
  hideReactions,
  isScreenLocked,
}: {
  onSendReaction: (emoji: string) => void;
  incomingReaction?: { emoji: string; ts: number; senderId?: string } | null;
  isBehind?: boolean;
  onSync?: () => void;
  hide?: boolean;
  hideReactions?: boolean;
  isScreenLocked?: boolean;
}) => {
  const [flyingEmojis, setFlyingEmojis] = useState<FlyingEmoji[]>([]);
  const [pulsingBtn, setPulsingBtn] = useState<{ emoji: string; seq: number } | null>(null);
  const [isLandscapeViewport, setIsLandscapeViewport] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth > window.innerHeight : false,
  );
  const lastLocalClickTsRef = useRef<number>(0);
  const lastIncomingTsRef = useRef<number>(0);
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const updateOrientation = () => {
      if (typeof window === "undefined") return;
      const screenType = window.screen?.orientation?.type;
      if (screenType) {
        setIsLandscapeViewport(screenType.startsWith("landscape"));
        return;
      }
      const activeTag = document.activeElement?.tagName;
      const isTyping = activeTag === "INPUT" || activeTag === "TEXTAREA";
      if (!isTyping) {
        setIsLandscapeViewport(window.innerWidth > window.innerHeight);
      }
    };
    updateOrientation();
    window.addEventListener("resize", updateOrientation);
    window.addEventListener("orientationchange", updateOrientation);
    return () => {
      window.removeEventListener("resize", updateOrientation);
      window.removeEventListener("orientationchange", updateOrientation);
    };
  }, []);

  // Continuous 60fps two-axis GPU wave (smooth upward glide + gentle harmonic sway)
  const spawnFountain = useCallback((emoji: string) => {
    const burstCount = 16;
    const newBatch: FlyingEmoji[] = [];
    const now = Date.now();
    const vpWidth = typeof window !== "undefined" ? window.innerWidth : 640;

    for (let i = 0; i < burstCount; i++) {
      const delayMs = Math.round(i * 45 + Math.random() * 25);
      const duration = +(2.15 + Math.random() * 0.75).toFixed(2);
      const swayDir = i % 2 === 0 ? 1 : -1;
      newBatch.push({
        id: now + Math.random() + i,
        emoji,
        right: Math.round(16 + Math.random() * Math.max(80, vpWidth - 64)),
        size: Math.round(24 + Math.random() * 18),
        delayMs,
        duration,
        sway: Math.round((10 + Math.random() * 16) * swayDir),
        swayDuration: +(1.1 + Math.random() * 0.7).toFixed(2),
        riseVh: Math.round(70 + Math.random() * 18),
        rotation: +(swayDir * (6 + Math.random() * 9)).toFixed(1),
        expiresAt: now + delayMs + Math.round(duration * 1000) + 120,
      });
    }

    setFlyingEmojis((prev) => {
      const alive = prev.filter((item) => item.expiresAt > now);
      return [...alive.slice(-40), ...newBatch];
    });
  }, []);

  // Trigger reaction locally with smooth spring halo feedback
  const triggerReaction = (emoji: string) => {
    lastLocalClickTsRef.current = Date.now();
    onSendReaction(emoji);
    setPulsingBtn({ emoji, seq: Date.now() });
    if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
    pulseTimerRef.current = setTimeout(() => setPulsingBtn(null), 420);
    spawnFountain(emoji);
  };

  // Synchronize reaction waves across ALL users in the room
  useEffect(() => {
    if (incomingReaction && incomingReaction.emoji && incomingReaction.ts !== lastIncomingTsRef.current) {
      lastIncomingTsRef.current = incomingReaction.ts;
      if (Date.now() - lastLocalClickTsRef.current > 280) {
        spawnFountain(incomingReaction.emoji);
      }
    }
  }, [incomingReaction, spawnFountain]);

  // Prune only expired emojis so overlapping clicks never cut mid-flight animations
  useEffect(() => {
    if (flyingEmojis.length === 0) return;
    const interval = setInterval(() => {
      const now = Date.now();
      setFlyingEmojis((prev) => {
        const next = prev.filter((item) => item.expiresAt > now);
        return next.length === prev.length ? prev : next;
      });
    }, 500);
    return () => clearInterval(interval);
  }, [flyingEmojis.length]);

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
    };
  }, []);

  const shouldRenderReactions = !hide && !hideReactions && !isScreenLocked && isLandscapeViewport;

  const portalTarget =
    typeof document !== "undefined"
      ? (document.fullscreenElement ||
          (document as any).webkitFullscreenElement ||
          document.body)
      : null;

  const burstLayer =
    flyingEmojis.length > 0 ? (
      <div className={styles.emojiBurstContainer}>
        {flyingEmojis.map((item) => (
          <div
            key={item.id}
            className={styles.floatingEmojiTrack}
            style={
              {
                right: `${item.right}px`,
                animationDelay: `${item.delayMs}ms`,
                animationDuration: `${item.duration}s`,
                "--rise": `${item.riseVh}vh`,
              } as React.CSSProperties
            }
          >
            <span
              className={styles.floatingEmojiSway}
              style={
                {
                  fontSize: `${item.size}px`,
                  animationDuration: `${item.swayDuration}s`,
                  "--sway": `${item.sway}px`,
                  "--rot": `${item.rotation}deg`,
                } as React.CSSProperties
              }
            >
              {item.emoji}
            </span>
          </div>
        ))}
      </div>
    ) : null;

  return (
    <>
      {/* Continuous smooth 60fps floating emoji wave (portaled above fullscreen video) */}
      {portalTarget ? createPortal(burstLayer, portalTarget) : burstLayer}

      {/* Top-Right Container: Sync Pill + Landscape-Only Reaction Capsule */}
      <div className={`${styles.topRightControlsContainer} ${isScreenLocked ? styles.topRightLocked : ""}`}>
        {isBehind && onSync && (
          <button
            type="button"
            className={styles.mobileSyncPill}
            onClick={(e) => {
              e.stopPropagation();
              onSync();
            }}
            title="You are behind the host! Tap to catch up."
          >
            <WPIconSync size={13} />
            <span>Sync</span>
          </button>
        )}

        {shouldRenderReactions && (
          <div
            className={styles.floatingReactionsBar}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            {REACTION_EMOJIS.map((emoji) => {
              const isPulsing = pulsingBtn?.emoji === emoji;
              return (
                <button
                  key={emoji}
                  type="button"
                  className={`${styles.reactionBtn} ${isPulsing ? styles.activeReactionBtn : ""}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerReaction(emoji);
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                  }}
                  aria-label={`React with ${emoji}`}
                >
                  <span className={styles.reactionEmojiGlyph}>{emoji}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
};

export const MobileTabBar = ({
  activeTab,
  onTabChange,
  onOpenSettings,
  participantCount,
  playlistCount,
  unreadCount,
}: {
  activeTab: "chat" | "people" | "playlist";
  onTabChange: (tab: "chat" | "people" | "playlist") => void;
  onOpenSettings?: () => void;
  participantCount: number;
  playlistCount: number;
  unreadCount?: number;
}) => {
  return (
    <div className={styles.mobileTabBar}>
      <button
        className={`${styles.mobileTab} ${activeTab === "chat" ? styles.active : ""}`}
        onClick={() => onTabChange("chat")}
      >
        <div style={{ position: "relative", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
          <WPIconChat size={16} />
          {Boolean(unreadCount && unreadCount > 0 && activeTab !== "chat") && (
            <span className={styles.notificationBadge}>
              {(unreadCount ?? 0) > 99 ? "99+" : unreadCount}
            </span>
          )}
        </div>
        <span>Chat</span>
      </button>
      <button
        className={`${styles.mobileTab} ${activeTab === "people" ? styles.active : ""}`}
        onClick={() => onTabChange("people")}
      >
        <WPIconPeople size={16} />
        <span>People ({participantCount})</span>
      </button>
      <button
        className={`${styles.mobileTab} ${activeTab === "playlist" ? styles.active : ""}`}
        onClick={() => onTabChange("playlist")}
      >
        <WPIconPlaylist size={16} />
        <span>Queue ({playlistCount})</span>
      </button>
      {onOpenSettings && (
        <button
          className={styles.mobileTab}
          onClick={onOpenSettings}
          title="Room & Local Settings"
        >
          <WPIconSettings size={16} />
          <span>Settings</span>
        </button>
      )}
    </div>
  );
};
