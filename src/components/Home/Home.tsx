import React, { useContext, useState, useEffect, useRef } from "react";
import { Button, Avatar } from "@mantine/core";
import firebase from "firebase/compat/app";
import "firebase/compat/auth";
import { MetadataContext } from "../../MetadataContext";
import { createRoom } from "../TopBar/TopBar";
import { getUserImage, isNativeAndroidShell, serverPath, formatTimestamp } from "../../utils/utils";
import { performGoogleSignIn } from "../../utils/googleAuth";
import {
  WPIconPlus,
  WPIconLink,
  WPIconGoogle,
  WPIconDownload,
  WPIconMonitor,
} from "../Icons/CustomIcons";
import styles from "./Home.module.css";

export const Home = () => {
  const context = useContext(MetadataContext);
  const [authResolved, setAuthResolved] = useState(
    Boolean(context.user || firebase.auth().currentUser)
  );
  const [isCreating, setIsCreating] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [roomInput, setRoomInput] = useState("");
  const [userImage, setUserImage] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [lastRoom, setLastRoom] = useState<string | null>(() => {
    try {
      return localStorage.getItem("wp_last_room");
    } catch {
      return null;
    }
  });
  const shouldAutoResume = Boolean(
    lastRoom &&
    typeof window !== "undefined" &&
    !new URLSearchParams(window.location.search).has("home")
  );

  useEffect(() => {
    if (!shouldAutoResume || !lastRoom) return;
    window.location.replace(`/watch/${encodeURIComponent(lastRoom)}`);
  }, [shouldAutoResume, lastRoom]);
  const [activeParty, setActiveParty] = useState<{
    roomId: string;
    roomTitle?: string;
    mediaTitle?: string;
    savedTime?: number;
    paused?: boolean;
    updatedAt?: number;
  } | null>(() => {
    try {
      const raw = localStorage.getItem("wp_active_party");
      if (raw) return JSON.parse(raw);
    } catch {
      return null;
    }
    return null;
  });
  const [isAndroidUser, setIsAndroidUser] = useState(false);

  // Studio UI states (post-login dashboard)
  const [profileOpen, setProfileOpen] = useState(false);
  const [isNetworkOnline, setIsNetworkOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [isPrivateRoom, setIsPrivateRoom] = useState(true);
  const [roomPassword, setRoomPassword] = useState("");
  const [showRoomPassword, setShowRoomPassword] = useState(false);
  const [toast, setToast] = useState<{ message: string; variant: "indigo" | "success" | "danger" } | null>(null);
  const [sessionSeconds, setSessionSeconds] = useState<number>(0);

  const profileRef = useRef<HTMLDivElement>(null);
  const joinInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const showToast = (message: string, variant: "indigo" | "success" | "danger" = "indigo") => {
    setToast({ message, variant });
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 2600);
  };

  useEffect(() => {
    if (typeof navigator !== "undefined") {
      setIsAndroidUser(/Android/i.test(navigator.userAgent));
    }
    const handleOnline = () => setIsNetworkOnline(true);
    const handleOffline = () => setIsNetworkOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Close profile popover on outside click
  useEffect(() => {
    if (!profileOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [profileOpen]);

  // Auto-reset Confirm End safeguard after 4 seconds
  useEffect(() => {
    if (!confirmEnd) return;
    const t = window.setTimeout(() => setConfirmEnd(false), 4000);
    return () => window.clearTimeout(t);
  }, [confirmEnd]);

  const activeRoomId = lastRoom || activeParty?.roomId || null;

  // Live-ticking HH:MM:SS session timer for active party
  useEffect(() => {
    if (!activeRoomId) {
      setSessionSeconds(0);
      return;
    }
    const computeInitialSeconds = () => {
      if (activeParty?.savedTime && activeParty.savedTime > 0) {
        return Math.floor(activeParty.savedTime);
      }
      if (activeParty?.updatedAt && activeParty.updatedAt > 0) {
        const diff = Math.floor((Date.now() - activeParty.updatedAt) / 1000);
        return diff > 0 ? diff : 0;
      }
      return 0;
    };
    setSessionSeconds(computeInitialSeconds());
    const interval = window.setInterval(() => {
      setSessionSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [activeRoomId, activeParty?.savedTime, activeParty?.updatedAt]);

  const formatTimerHMS = (totalSec: number) => {
    const safe = Math.max(0, Math.floor(totalSec));
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = safe % 60;
    const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
    return `${pad(h)}:${pad(m)}:${pad(s)}`;
  };

  const formatPlaybackTime = (sec?: number) => {
    if (!sec || sec <= 0) return "";
    return formatTimestamp(sec);
  };

  const handleTerminateParty = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const targetRoom = lastRoom || activeParty?.roomId;
    if (!targetRoom) return;

    try {
      fetch(serverPath + "/terminateRoom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId: targetRoom,
          hostToken: localStorage.getItem(`wp_host_${targetRoom}`) || "",
        }),
      }).catch(() => { });
    } catch { }

    try {
      localStorage.removeItem("wp_last_room");
      localStorage.removeItem("wp_active_party");
      localStorage.removeItem(`wp_playback_${targetRoom}`);
    } catch { }
    setLastRoom(null);
    setActiveParty(null);
    setConfirmEnd(false);
    showToast(`Ended party #${targetRoom}`, "danger");
  };

  // Listen to auth state to resolve initial session without screen flicker
  useEffect(() => {
    let isMounted = true;
    try {
      const lr = localStorage.getItem("wp_last_room");
      setLastRoom(lr);
      const raw = localStorage.getItem("wp_active_party");
      if (raw) setActiveParty(JSON.parse(raw));
    } catch { }
    const unsubscribe = firebase.auth().onAuthStateChanged((user) => {
      if (!isMounted) return;
      setAuthResolved(true);
      if (user) {
        getUserImage(user).then((img) => {
          if (isMounted) setUserImage(img);
        });
        setError("");
      } else {
        setUserImage(null);
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  // Update user avatar whenever context.user updates
  useEffect(() => {
    let isMounted = true;
    if (context.user) {
      getUserImage(context.user).then((img) => {
        if (isMounted) setUserImage(img);
      });
    } else {
      setUserImage(null);
    }
    return () => {
      isMounted = false;
    };
  }, [context.user]);

  const handleGoogleSignIn = async () => {
    setIsLoggingIn(true);
    setError("");
    try {
      await performGoogleSignIn();
    } catch (err: any) {
      console.error("Google sign-in error:", err);
      if (err?.code === "auth/unauthorized-domain") {
        setError(
          "This domain is not authorized in Firebase Console. Add it in Firebase Console > Authentication > Settings > Authorized domains.",
        );
      } else if (err?.code === "auth/popup-blocked") {
        setError("Sign-in popup was blocked by your browser. Please allow popups or try again.");
      } else if (err?.code === "auth/popup-closed-by-user") {
        setError("Google sign-in window was closed. Please try again.");
      } else {
        setError(err?.message || "Failed to sign in with Google. Please try again.");
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleSignOut = async () => {
    setProfileOpen(false);
    try {
      await firebase.auth().signOut();
    } catch (err) {
      console.error("Sign-out error:", err);
    }
  };

  const handleStartInstantRoom = async () => {
    setIsCreating(true);
    setError("");
    try {
      await createRoom(context.user, false, "", isPrivateRoom, {
        password: roomPassword.trim() || undefined,
      });
    } catch (e: any) {
      console.error("Failed to create room:", e);
      setError(
        e?.message || "Could not create a room right now. Please try again.",
      );
      setIsCreating(false);
    }
  };

  const handleInlineJoin = (e: React.FormEvent) => {
    e.preventDefault();
    let code = roomInput.trim();
    if (!code && lastRoom) {
      code = lastRoom;
    }
    if (!code) {
      setError("Please enter a room code or link.");
      return;
    }
    if (code.includes("/watch/")) {
      code = code.split("/watch/")[1];
    } else if (code.includes("/r/")) {
      const vanity = code.split("/r/")[1].split(/[?#]/)[0].replace(/\/+$/, "");
      if (vanity) {
        window.location.assign(`/r/${encodeURIComponent(vanity)}`);
      }
      return;
    } else if (code.startsWith("/")) {
      code = code.replace(/^\//, "");
    }
    code = code.split(/[?#]/)[0].replace(/\/+$/, "");
    if (/^\d[\d\s-]+\d$/.test(code)) {
      code = code.replace(/[\s-]+/g, "");
    }
    if (code) {
      try {
        localStorage.setItem("wp_last_room", code);
      } catch { }
      window.location.assign(`/watch/${code}`);
    }
  };

  const handleCopyActiveCode = async () => {
    if (!activeRoomId) return;
    const codeText = `#${activeRoomId}`;
    try {
      await navigator.clipboard.writeText(activeRoomId);
    } catch { }
    setCopiedCode(true);
    showToast(`Copied room code ${codeText}`, "success");
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedCode(false), 1800);
  };

  const handlePasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const cleaned = (text || "").replace(/[^0-9a-zA-Z:/._#-]/g, "").trim();
      if (cleaned) {
        const val = cleaned.replace(/^#/, "");
        setRoomInput(val);
        showToast(`Pasted #${val} — tap Join`, "indigo");
        joinInputRef.current?.focus();
      } else {
        showToast("Clipboard is empty", "danger");
      }
    } catch {
      showToast("Clipboard permission unavailable", "danger");
      joinInputRef.current?.focus();
    }
  };

  const isLoggedIn = Boolean(context.user);

  if (!authResolved && !isLoggedIn) {
    return (
      <div className={styles.studioWrapper}>
        <div className={styles.studioAmbientGlow} />
        <div className={styles.gridOverlay} />
        <div className={styles.authLoaderWrapper} style={{ minHeight: "75vh" }}>
          <div className={styles.authSpinner} />
        </div>
      </div>
    );
  }

  const userStatus: "online" | "watching" | "dnd" = !isNetworkOnline
    ? "dnd"
    : activeRoomId
      ? "watching"
      : "online";

  const statusMeta = {
    online: { label: "Online", dotClass: styles.dotEmerald, textClass: styles.textEmerald },
    watching: { label: "Watching", dotClass: styles.dotIndigo, textClass: styles.textIndigo },
    dnd: { label: "DND", dotClass: styles.dotRose, textClass: styles.textRose },
  }[userStatus];

  // ============================================================================
  // POST-LOGIN: OBSIDIAN SPATIAL STUDIO DASHBOARD
  // ============================================================================
  if (isLoggedIn) {
    return (
      <div className={styles.studioWrapper}>
        <div className={styles.studioAmbientGlow} />
        <div className={styles.gridOverlay} />

        {/* Floating Obsidian Toast Notification Stack */}
        {toast && (
          <div className={styles.obsidianToast} role="status" aria-live="polite">
            <span
              className={`${styles.toastDot} ${toast.variant === "success"
                  ? styles.dotEmerald
                  : toast.variant === "danger"
                    ? styles.dotRose
                    : styles.dotIndigo
                }`}
            />
            <span>{toast.message}</span>
          </div>
        )}

        <div className={styles.studioContainer}>
          {/* 1. UNIFIED STUDIO HEADER */}
          <header className={styles.studioHeaderCard}>
            <a href="/" className={styles.studioBrandLink} title="BlueMoon">
              <img
                src="/app-logo.svg?v=bluemoon1"
                alt="BlueMoon"
                className={styles.studioBrandMark}
              />
              <div className={styles.studioBrandText}>
                <span className={styles.studioBrandWord}>BlueMoon</span>
              </div>
            </a>

            <div className={styles.profilePillContainer} ref={profileRef}>
              <button
                type="button"
                className={styles.profilePill}
                onClick={() => setProfileOpen((v) => !v)}
                aria-expanded={profileOpen}
                aria-haspopup="menu"
              >
                <div className={styles.profileAvatarWrap}>
                  <Avatar
                    src={userImage}
                    size={30}
                    radius="xl"
                    className={styles.profilePillAvatar}
                  />
                  <span className={`${styles.profileStatusDot} ${statusMeta.dotClass}`} />
                </div>
                <div className={styles.profileTextCol}>
                  <span className={styles.profilePillName}>
                    {context.user?.displayName || "Account"}
                  </span>
                  <span className={`${styles.profileStatusLabel} ${statusMeta.textClass}`}>
                    {statusMeta.label}
                  </span>
                </div>
                <svg
                  className={`${styles.profileChevron} ${profileOpen ? styles.profileChevronOpen : ""
                    }`}
                  width="14"
                  height="14"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M19.5 8.25l-7.5 7.5-7.5-7.5"
                  />
                </svg>
              </button>

              {profileOpen && (
                <div className={styles.profilePopover} role="menu">
                  <div className={styles.profilePopoverHeader}>
                    <Avatar
                      src={userImage}
                      size={40}
                      radius="xl"
                      className={styles.profilePopoverAvatar}
                    />
                    <div className={styles.profilePopoverMeta}>
                      <div className={styles.profilePopoverName}>
                        {context.user?.displayName || "Google User"}
                      </div>
                      <div className={styles.profilePopoverEmail}>
                        {context.user?.email}
                      </div>
                    </div>
                  </div>

                  <div className={styles.statusSection}>
                    <div className={styles.statusSectionLabel}>Activity</div>
                    <div className={`${styles.statusOptBtn} ${styles.statusOptActive}`} style={{ justifyContent: "flex-start", cursor: "default" }}>
                      <span className={`${styles.statusMiniDot} ${statusMeta.dotClass}`} />
                      <span>
                        {userStatus === "dnd"
                          ? "DND (Offline)"
                          : userStatus === "watching"
                            ? `Watching #${activeRoomId}`
                            : "Online"}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    className={styles.profileSignOutBtn}
                    onClick={handleSignOut}
                    role="menuitem"
                  >
                    <svg
                      width="15"
                      height="15"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3 0l3-3m0 0l-3-3m3 3H9"
                      />
                    </svg>
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          </header>

          {/* Global Error Banner */}
          {error && (
            <div className={styles.errorAlert}>
              <span>{error}</span>
              <button
                type="button"
                className={styles.errorCloseBtn}
                onClick={() => setError("")}
              >
                ✕
              </button>
            </div>
          )}

          {/* 2. LIVE PARTY HERO SPOTLIGHT */}
          {activeRoomId ? (
            <section className={styles.heroSpotlight} aria-label="Active party">
              <div className={styles.heroTopRow}>
                <div className={styles.heroBadgesLeft}>
                  <span className={styles.livePillBadge}>
                    <span className={styles.livePingWrap}>
                      <span className={styles.livePingRing} />
                      <span className={styles.livePulseDot} />
                    </span>
                    LIVE
                  </span>
                </div>

                <div className={styles.heroTimerGroup}>
                  <div className={styles.waveformBars} aria-hidden="true">
                    <span className={styles.waveIndigo} />
                    <span className={styles.waveRose} />
                    <span className={styles.waveLavender} />
                    <span className={styles.waveEmerald} />
                  </div>
                  <span className={styles.heroTimer}>
                    {formatTimerHMS(sessionSeconds)}
                  </span>
                </div>
              </div>

              <div className={styles.heroMiddleRow}>
                <div>
                  <div className={styles.heroLabel}>Active Party</div>
                  <div className={styles.heroCodeGroup}>
                    <h1 className={styles.heroRoomCode}>#{activeRoomId}</h1>
                    <button
                      type="button"
                      className={styles.copyCodeBtn}
                      onClick={handleCopyActiveCode}
                    >
                      {copiedCode ? (
                        <svg
                          width="14"
                          height="14"
                          fill="none"
                          stroke="#34d399"
                          strokeWidth="2.4"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M4.5 12.75l6 6 9-13.5"
                          />
                        </svg>
                      ) : (
                        <svg
                          width="14"
                          height="14"
                          fill="none"
                          stroke="#e4e4e7"
                          strokeWidth="2"
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
                          />
                        </svg>
                      )}
                      <span>{copiedCode ? "Copied!" : "Copy Code"}</span>
                    </button>
                  </div>
                </div>

                {activeParty?.mediaTitle && (
                  <div className={styles.heroMediaChip} title={activeParty.mediaTitle}>
                    <span>{activeParty.mediaTitle}</span>
                    {activeParty.savedTime && activeParty.savedTime > 0 ? (
                      <span className={styles.heroSavedTime}>
                        {formatPlaybackTime(activeParty.savedTime)}
                      </span>
                    ) : null}
                  </div>
                )}
              </div>

              <div className={styles.heroActionRow}>
                <button
                  type="button"
                  className={styles.heroResumeBtn}
                  onClick={() => window.location.assign("/watch/" + activeRoomId)}
                >
                  <span>Resume Party</span>
                  <svg
                    width="16"
                    height="16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M13.5 4.5L21 12m0 0l-7.5 7.5M21 12H3"
                    />
                  </svg>
                </button>

                {!confirmEnd ? (
                  <button
                    type="button"
                    className={styles.heroEndBtn}
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmEnd(true);
                    }}
                  >
                    End
                  </button>
                ) : (
                  <div className={styles.endConfirmGroup}>
                    <button
                      type="button"
                      className={styles.heroConfirmEndBtn}
                      onClick={handleTerminateParty}
                    >
                      Confirm End?
                    </button>
                    <button
                      type="button"
                      className={styles.heroCancelEndBtn}
                      onClick={() => setConfirmEnd(false)}
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </section>
          ) : (
            <section className={styles.heroEmptyCard} aria-label="Studio status">
              <div className={styles.heroEmptyLeft}>
                <div className={styles.heroEmptyIcon}>
                  <svg
                    width="20"
                    height="20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M9.348 14.651a3.75 3.75 0 010-5.303m5.304 0a3.75 3.75 0 010 5.303m-7.425 2.122a6.75 6.75 0 010-9.546m9.546 0a6.75 6.75 0 010 9.546M12 12h.008v.007H12V12z"
                    />
                  </svg>
                </div>
                <div>
                  <div className={styles.heroEmptyTitle}>Studio Ready — No Active Party</div>
                  <div className={styles.heroEmptySub}>
                    Launch a new room below or join a friend's invite code.
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* 3. ASYMMETRIC BENTO COMMAND DECK */}
          <section className={styles.bentoGrid} aria-label="Room controls">
            {/* Left Bento Card (7 cols) — New Room */}
            <div className={`${styles.bentoCard} ${styles.bentoCardPrimary}`}>
              <div className={styles.bentoCardTop}>
                <div className={styles.bentoHeaderRow}>
                  <div className={styles.bentoTitleGroup}>
                    <div className={styles.bentoIconIndigo}>
                      <WPIconPlus size={18} />
                    </div>
                    <div>
                      <h2 className={styles.bentoTitle}>New Room</h2>
                      <p className={styles.bentoSubtitle}>Start a synchronized room</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    className={styles.visibilityToggle}
                    onClick={() => {
                      const next = !isPrivateRoom;
                      setIsPrivateRoom(next);
                      showToast(
                        next
                          ? "Private mode: Host controls locked to you"
                          : "Public mode: Anyone in room can control",
                        "indigo"
                      );
                    }}
                    aria-pressed={isPrivateRoom}
                    title={
                      isPrivateRoom
                        ? "Private: Host controls locked"
                        : "Public: Open room controls"
                    }
                  >
                    <span
                      className={`${styles.visibilityDot} ${isPrivateRoom ? styles.dotRose : styles.dotEmerald
                        }`}
                    />
                    <span>{isPrivateRoom ? "Private" : "Public"}</span>
                  </button>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                <input
                  type={showRoomPassword ? "text" : "password"}
                  placeholder="Room password (optional)"
                  value={roomPassword}
                  onChange={(e) => setRoomPassword(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !isCreating) {
                      handleStartInstantRoom();
                    }
                  }}
                  maxLength={100}
                  autoComplete="new-password"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: 38,
                    padding: "0 12px",
                    borderRadius: 10,
                    background: "#09090b",
                    border: "1px solid #202026",
                    color: "#fafafa",
                    fontSize: 13,
                    outline: "none",
                  }}
                />
                {roomPassword && (
                  <button
                    type="button"
                    onClick={() => setShowRoomPassword((v) => !v)}
                    style={{
                      height: 38,
                      padding: "0 10px",
                      borderRadius: 10,
                      background: "#18181b",
                      border: "1px solid #27272a",
                      color: "#a1a1aa",
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    {showRoomPassword ? "Hide" : "Show"}
                  </button>
                )}
              </div>

              <button
                type="button"
                className={styles.createRoomWhiteCta}
                onClick={handleStartInstantRoom}
                disabled={isCreating}
              >
                <WPIconPlus size={16} />
                <span>{isCreating ? "Creating Room..." : "Create Room"}</span>
              </button>
            </div>

            {/* Right Bento Card (5 cols) — Join Room */}
            <div className={`${styles.bentoCard} ${styles.bentoCardSecondary}`}>
              <div className={styles.bentoCardTop}>
                <div className={styles.bentoHeaderRow}>
                  <div className={styles.bentoTitleGroup}>
                    <div className={styles.bentoIconCyan}>
                      <WPIconLink size={17} />
                    </div>
                    <div>
                      <h2 className={styles.bentoTitle}>Join Room</h2>
                      <p className={styles.bentoSubtitle}>Paste a code or invite link</p>
                    </div>
                  </div>
                </div>

                <form onSubmit={handleInlineJoin} className={styles.commandForm}>
                  <div className={styles.commandInputBox}>
                    <span className={styles.commandHash}>#</span>
                    <input
                      ref={joinInputRef}
                      type="text"
                      className={styles.commandInput}
                      placeholder="Room code or link"
                      value={roomInput}
                      onChange={(e) => setRoomInput(e.target.value)}
                      autoComplete="off"
                      spellCheck="false"
                    />
                    {roomInput.trim() ? (
                      <button
                        type="submit"
                        className={`${styles.smartActionBtn} ${styles.smartActionJoin}`}
                      >
                        Join
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={`${styles.smartActionBtn} ${styles.smartActionPaste}`}
                        onClick={handlePasteFromClipboard}
                      >
                        Paste
                      </button>
                    )}
                  </div>
                </form>
              </div>
            </div>
          </section>

          {/* App Download Hub (website only) */}
          {!isNativeAndroidShell && (
            <div className={styles.appDownloadHub}>
              <div className={styles.hubActions}>
                <a
                  href={isAndroidUser ? "/download/android" : "/download/desktop"}
                  className={styles.hubPrimaryBtn}
                  download
                >
                  {isAndroidUser ? (
                    <WPIconDownload size={16} />
                  ) : (
                    <WPIconMonitor size={16} />
                  )}
                  <span>
                    {isAndroidUser
                      ? "Download Android APK (Direct)"
                      : "Download Desktop App"}
                  </span>
                </a>

                <a
                  href={isAndroidUser ? "/download/desktop" : "/download/android"}
                  className={styles.hubSecondaryBtn}
                  download
                >
                  {isAndroidUser ? (
                    <WPIconMonitor size={15} />
                  ) : (
                    <WPIconDownload size={15} />
                  )}
                  <span>
                    {isAndroidUser ? "Desktop Version" : "Android APK"}
                  </span>
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ============================================================================
  // PRE-LOGIN SCREEN (Unchanged login/onboarding flow)
  // ============================================================================
  return (
    <div className={styles.homeWrapper}>
      <div className={styles.ambientBackground}>
        <div className={styles.glowOrbCenter} />
        <div className={styles.gridOverlay} />
      </div>

      <div className={styles.container}>
        {/* Brand Art Centerpiece */}
        <div className={styles.brandArtContainer}>
          <div className={styles.artGlowEffect} />
          <img
            src="/app-logo.svg?v=bluemoon1"
            alt="BlueMoon"
            className={styles.brandArtImage}
          />
        </div>

        {/* Global Error Banner */}
        {error && (
          <div className={styles.errorAlert}>
            <span>{error}</span>
            <button
              type="button"
              className={styles.errorCloseBtn}
              onClick={() => setError("")}
            >
              ✕
            </button>
          </div>
        )}

        <div className={styles.googleBanner}>
          <div className={styles.googleBannerTitle}>Sign in</div>
          <button
            type="button"
            className={`${styles.googleLoginBtn} ${styles.googleBannerBtn}`}
            onClick={handleGoogleSignIn}
            disabled={isLoggingIn}
          >
            <WPIconGoogle size={18} />
            <span>{isLoggingIn ? "Connecting..." : "Continue with Google"}</span>
          </button>
        </div>

        {/* Active Watch Party Card */}
        {(lastRoom || activeParty?.roomId) && (
          <div className={styles.activePartyCard}>
            <div className={styles.activePartyHeader}>
              <div className={styles.activePartyTitleRow}>
                <div className={styles.activePartyLiveDot} />
                <span className={styles.activePartyTitle}>
                  Active party:{" "}
                  <strong className={styles.activePartyRoomNumber}>
                    #{lastRoom || activeParty?.roomId}
                  </strong>
                </span>
                <span className={styles.activePartyLiveBadge}>Live</span>
              </div>

              {activeParty?.mediaTitle && (
                <div
                  className={styles.activePartyMediaTitle}
                  title={activeParty.mediaTitle}
                >
                  🎬 {activeParty.mediaTitle}
                  {activeParty.savedTime && activeParty.savedTime > 0 ? (
                    <span className={styles.activePartySavedTime}>
                      ({formatPlaybackTime(activeParty.savedTime)})
                    </span>
                  ) : null}
                </div>
              )}
            </div>

            <div className={styles.activePartyActions}>
              <Button
                size="xs"
                variant="gradient"
                gradient={{ from: "indigo", to: "cyan" }}
                onClick={() =>
                  window.location.assign("/watch/" + (lastRoom || activeParty?.roomId))
                }
                className={styles.activePartyResumeBtn}
              >
                Resume
              </Button>
              <Button
                size="xs"
                variant="subtle"
                color="gray"
                onClick={() => {
                  if (window.confirm("End this watch party for everyone?")) {
                    handleTerminateParty();
                  }
                }}
                className={styles.activePartyTerminateBtn}
                title="End this watch party"
              >
                End
              </Button>
            </div>
          </div>
        )}

        {/* The Action Cards: New Room & Join Room */}
        <div className={styles.actionsGrid}>
          <div className={styles.actionCard}>
            <div className={styles.actionHeader}>
              <div className={styles.actionIconWrapper}>
                <WPIconPlus size={18} />
              </div>
              <h3 className={styles.actionTitle}>New Room</h3>
            </div>

            <Button
              size="md"
              className={styles.newRoomBtn}
              onClick={handleStartInstantRoom}
              loading={isCreating}
              leftSection={<WPIconPlus size={16} />}
            >
              Create Room
            </Button>
          </div>

          <div className={styles.actionCard}>
            <div className={styles.actionHeader}>
              <div className={`${styles.actionIconWrapper} ${styles.actionIconJoin}`}>
                <WPIconLink size={18} />
              </div>
              <h3 className={styles.actionTitle}>Join Room</h3>
            </div>

            <form onSubmit={handleInlineJoin} className={styles.joinForm}>
              <div className={styles.joinInputWrapper}>
                <input
                  type="text"
                  className={styles.joinInput}
                  placeholder="Room code or link"
                  value={roomInput}
                  onChange={(e) => setRoomInput(e.target.value)}
                  autoComplete="off"
                  spellCheck="false"
                />
                <button
                  type="submit"
                  className={styles.joinSubmitBtn}
                  disabled={!roomInput.trim()}
                >
                  Join
                </button>
              </div>
            </form>
          </div>
        </div>

        {/* App Download Hub (website only) */}
        {!isNativeAndroidShell && (
          <div className={styles.appDownloadHub}>
            <div className={styles.hubGlowOrb} />
            <div className={styles.hubHeader}>
              <div className={styles.hubBadgeRow}>
                <span className={styles.hubBadge}>
                  ⚡ Zero Buffering • 100% P2P Swarm
                </span>
              </div>
              <h3 className={styles.hubTitle}>
                Get BlueMoon for Android & Desktop
              </h3>
              <p className={styles.hubDesc}>
                Stream 4K torrents directly from device to device with 0% server lag, hardware transcoding, and instant peer sync. Video files download directly to your device so our central servers carry zero streaming load.
              </p>
            </div>

            <div className={styles.hubActions}>
              <a
                href={isAndroidUser ? "/download/android" : "/download/desktop"}
                className={styles.hubPrimaryBtn}
                download
              >
                {isAndroidUser ? (
                  <WPIconDownload size={16} />
                ) : (
                  <WPIconMonitor size={16} />
                )}
                <span>
                  {isAndroidUser
                    ? "Download Android APK (Direct)"
                    : "Download Desktop App"}
                </span>
              </a>

              <a
                href={isAndroidUser ? "/download/desktop" : "/download/android"}
                className={styles.hubSecondaryBtn}
                download
              >
                {isAndroidUser ? (
                  <WPIconMonitor size={15} />
                ) : (
                  <WPIconDownload size={15} />
                )}
                <span>{isAndroidUser ? "Desktop Version" : "Android APK"}</span>
              </a>
            </div>

            <div className={styles.hubFeaturePills}>
              <div className={styles.hubFeaturePill}>
                <span className={styles.hubFeatureDot} />
                <span>Zero Server Lag</span>
              </div>
              <div className={styles.hubFeaturePill}>
                <span className={styles.hubFeatureDot} />
                <span>Native 4K / HDR</span>
              </div>
              <div className={styles.hubFeaturePill}>
                <span className={styles.hubFeatureDot} />
                <span>Battery Efficient P2P</span>
              </div>
              <div className={styles.hubFeaturePill}>
                <span className={styles.hubFeatureDot} />
                <span>Room Playback Synced</span>
              </div>
            </div>

            <div className={styles.hubWebNotice}>
              💡 <strong>Using Web Browser?</strong> You can create and join rooms in your browser. YouTube, media links, and party chat work directly online. For torrent playback, install our native app to bypass server bandwidth limits.
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
