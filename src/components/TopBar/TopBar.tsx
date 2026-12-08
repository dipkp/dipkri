import React, { useCallback, useContext, useEffect, useState } from "react";
import QRCode from "qrcode";
import { serverPath, getUserImage } from "../../utils/utils";
import { desktopRoomEnd } from "../../utils/desktopStream";
import { Avatar, Tooltip, Modal } from "@mantine/core";
import firebase from "firebase/compat/app";
import "firebase/compat/auth";
import { LoginModal } from "../Modal/LoginModal";
import { ProfileModal } from "../Modal/ProfileModal";
import Announce from "../Announce/Announce";
import { MetadataContext } from "../../MetadataContext";
import {
  WPIconPlus,
  WPIconLogin,
  WPIconChat,
  WPIconVideo,
} from "../Icons/CustomIcons";
import { JoinRoomModal } from "../Modal/JoinRoomModal";
import styles from "./TopBar.module.css";

export async function createRoom(
  user: firebase.User | undefined,
  openNewTab: boolean | undefined,
  video: string = "",
  isPrivate: boolean = false,
  options?: { password?: string; isChatDisabled?: boolean },
) {
  const uid = user?.uid;
  const token = await user?.getIdToken();

  const request = () =>
    fetch(serverPath + "/createRoom", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        uid,
        token,
        video,
        isPrivate,
        password: options?.password || undefined,
        isChatDisabled: options?.isChatDisabled || undefined,
      }),
    });

  let response: Response;
  try {
    response = await request();
  } catch {
    // A deploy or a WiFi blip drops the first attempt; one retry fixes most of
    // them and turns the rest into an honest message.
    await new Promise((r) => setTimeout(r, 800));
    try {
      response = await request();
    } catch {
      throw new Error("Could not reach the server. Check your connection and try again.");
    }
  }

  const raw = await response.text();
  let data: any = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch { }

  // Without this guard a failed create still navigated to "/watchundefined",
  // which looks exactly like "the room was never created".
  if (!response.ok || !data || typeof data.name !== "string" || !data.name) {
    const reason =
      (data && (data.error || data.message)) ||
      `HTTP ${response.status}${response.statusText ? " " + response.statusText : ""}`;
    throw new Error(`Room creation failed: ${reason}`);
  }

  const name: string = data.name;
  const cleanName = (name || "").replace(/^\//, "");
  // Only the creator holds this; it is required to terminate the room later.
  if (data.hostToken && cleanName) {
    localStorage.setItem(`wp_host_${cleanName}`, String(data.hostToken));
  }
  if (cleanName) {
    try {
      localStorage.setItem("wp_last_room", cleanName);
    } catch { }
  }
  if (openNewTab) {
    window.open("/watch" + name);
  } else {
    window.location.assign("/watch" + name);
  }
}

const NewRoomButton = (props: {
  size?: string;
  openNewTab?: boolean;
}) => {
  const context = useContext(MetadataContext);
  const [roomError, setRoomError] = useState<string>("");
  const onClick = useCallback(async () => {
    try {
      setRoomError("");
      await createRoom(context.user, props.openNewTab);
    } catch (e: any) {
      console.error("New room failed:", e);
      const msg = e?.message || "Could not create a room right now. Please try again.";
      setRoomError(msg);
      setTimeout(() => setRoomError(""), 4000);
    }
  }, [context.user, props.openNewTab]);
  return (
    <div style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        onClick={onClick}
        className={styles.newRoomBtn}
        title="Create a new synced watch room"
      >
        <WPIconPlus size={14} />
        <span>New Room</span>
      </button>
      {roomError && (
        <div
          style={{
            position: "absolute",
            top: "110%",
            right: 0,
            zIndex: 300,
            background: "#121217",
            border: "1px solid #d4d4d8",
            color: "#FAFAFA",
            borderRadius: 8,
            padding: "6px 10px",
            fontSize: 11.5,
            whiteSpace: "nowrap",
          }}
        >
          {roomError}
        </div>
      )}
    </div>
  );
};

const JoinRoomButton = (props: { size?: string }) => {
  const [opened, setOpened] = React.useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpened(true)}
        className={styles.joinBtn}
        title="Join an existing room using room code or link"
      >
        <WPIconLogin size={14} />
        <span>Join</span>
      </button>
      <JoinRoomModal opened={opened} onClose={() => setOpened(false)} />
    </>
  );
};

type SignInButtonProps = {};

class SignInButton extends React.Component<SignInButtonProps> {
  static contextType = MetadataContext;
  declare context: React.ContextType<typeof MetadataContext>;
  public state = { isLoginOpen: false, isProfileOpen: false, userImage: null };

  async componentDidUpdate(prevProps: SignInButtonProps) {
    if (this.context.user && !this.state.userImage) {
      this.setState({ userImage: await getUserImage(this.context.user) });
    }
  }

  render() {
    if (this.context.user) {
      return (
        <div style={{ display: "inline-flex", alignItems: "center" }}>
          <div
            className={styles.userAvatarRing}
            onClick={() => this.setState({ isProfileOpen: true })}
            title={this.context.user.displayName || "Account Profile"}
          >
            <Avatar
              src={this.state.userImage}
              size={26}
              radius="xl"
            />
          </div>
          {this.state.isProfileOpen && this.context.user && (
            <ProfileModal
              userImage={this.state.userImage}
              close={() => this.setState({ isProfileOpen: false })}
            />
          )}
        </div>
      );
    }
    return (
      <React.Fragment>
        {this.state.isLoginOpen && (
          <LoginModal
            closeModal={() => this.setState({ isLoginOpen: false })}
          />
        )}
        <button
          type="button"
          className={styles.signInBtn}
          onClick={() => this.setState({ isLoginOpen: true })}
        >
          <WPIconLogin size={14} />
          <span>Sign In</span>
        </button>
      </React.Fragment>
    );
  }
}

export const TopBar = (props: {
  hideNewRoom?: boolean;
  hideSignin?: boolean;
  roomTitle?: string;
  roomDescription?: string;
  roomTitleColor?: string;
  roomId?: string;
  roomLock?: string;
  isHost?: boolean;
  participantsCount?: number;
  isBehind?: boolean;
  onSync?: () => void;
  onBeforeEndParty?: () => void;
  onEndParty?: () => void;
  viewMode?: "chat" | "movie";
  onViewModeChange?: (mode: "chat" | "movie") => void;
  hasUnreadChat?: boolean;
  isMediaPlaying?: boolean;
  hasActiveMedia?: boolean;
}) => {
  const [copied, setCopied] = useState(false);
  const [isEndModalOpen, setIsEndModalOpen] = useState(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState(false);
  const [qrSvg, setQrSvg] = useState("");

  useEffect(() => {
    if (!isShareModalOpen || typeof window === "undefined") return;
    QRCode.toString(window.location.href, {
      type: "svg",
      margin: 1,
      width: 180,
      color: { dark: "#09090B", light: "#FAFAFA" },
    })
      .then((svg) => setQrSvg(svg))
      .catch(() => setQrSvg(""));
  }, [isShareModalOpen]);

  const copyRoomLink = useCallback(() => {
    if (typeof window !== "undefined") {
      navigator.clipboard
        ?.writeText(window.location.href)
        .then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        })
        .catch(() => { });
    }
  }, []);

  const handleConfirmEndParty = () => {
    setIsEndModalOpen(false);
    if (props.onEndParty) {
      props.onEndParty();
      return;
    }
    try {
      props.onBeforeEndParty?.();
    } catch { }
    const cleanId = props.roomId?.replace(/^\//, "");
    try {
      fetch(`${serverPath}/terminateRoom`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId: cleanId,
          hostToken: cleanId ? localStorage.getItem(`wp_host_${cleanId}`) || "" : "",
        }),
      }).catch(() => { });
      desktopRoomEnd(cleanId);
      localStorage.removeItem("wp_last_room");
      localStorage.removeItem("wp_active_party");
      if (cleanId) localStorage.removeItem(`wp_playback_${cleanId}`);
    } catch { }
    window.location.assign("/");
  };

  const displayRoomCode = props.roomId ? `#${props.roomId.replace(/^\//, "")}` : "";

  return (
    <header className={styles.topBar}>
      {/* Left: Brand Logo + Compact Room Pill */}
      <div className={styles.leftSection}>
        <a
          href="/?home=1"
          className={styles.brandLink}
          title="BlueMoon — Back to Home"
        >
          <img
            src="/app-logo.svg?v=bluemoon1"
            alt="BlueMoon"
            className={styles.topbarAppLogo}
          />
          <img
            src="/dipkri-wordmark.svg?v=bluemoon1"
            alt="BlueMoon"
            className={styles.brandWordmark}
          />
        </a>

        {displayRoomCode && (
          <Tooltip label={copied ? "Link Copied!" : "Click to copy room link"} withArrow>
            <button
              type="button"
              className={`${styles.roomPill} ${copied ? styles.roomPillCopied : ""}`}
              onClick={copyRoomLink}
            >
              <span>{copied ? "Copied! ✓" : (props.roomTitle || displayRoomCode)}</span>
            </button>
          </Tooltip>
        )}
      </div>

      {/* Center: Mode Switch, Live Sync, Lock & Participant Badges */}
      <div className={styles.centerSection}>
        {props.roomId && props.viewMode && props.onViewModeChange && (
          <div className={styles.modeSwitchGroup} role="tablist" aria-label="View mode">
            <button
              type="button"
              role="tab"
              aria-selected={props.viewMode === "chat"}
              className={`${styles.modeSwitchBtn} ${
                props.viewMode === "chat" ? styles.modeSwitchBtnActive : ""
              }`}
              onClick={() => props.onViewModeChange?.("chat")}
              title="Focus on Chat & Voice/Video"
            >
              <WPIconChat size={13} />
              <span>Chat</span>
              {props.viewMode === "movie" && props.hasUnreadChat && (
                <span className={styles.modeUnreadDot} aria-label="Unread messages" />
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={props.viewMode === "movie"}
              className={`${styles.modeSwitchBtn} ${
                props.viewMode === "movie" ? styles.modeSwitchBtnActive : ""
              }`}
              onClick={() => props.onViewModeChange?.("movie")}
              title="Watch Movie & Chat"
            >
              <WPIconVideo size={13} />
              <span>Movie</span>
              {props.viewMode === "chat" && (props.isMediaPlaying || props.hasActiveMedia) && (
                <span
                  className={
                    props.isMediaPlaying
                      ? styles.modePlayingPulse
                      : styles.modeMediaDot
                  }
                  aria-label={props.isMediaPlaying ? "Media playing" : "Media loaded"}
                />
              )}
            </button>
          </div>
        )}
        {props.roomId && (
          <Tooltip
            label={props.isBehind ? "Click to jump to room leader time" : "Video is perfectly synchronized"}
            withArrow
          >
            <div
              className={`${styles.statusPill} ${props.isBehind ? styles.syncBtnClickable : ""}`}
              onClick={props.isBehind ? props.onSync : undefined}
            >
              <span className={props.isBehind ? styles.syncDotBehind : styles.syncDot} />
              <span>{props.isBehind ? "Behind • Click to Sync" : "In Sync"}</span>
            </div>
          </Tooltip>
        )}

        {props.roomLock && (
          <Tooltip label="Room is locked: only the host can change media and playback" withArrow>
            <div className={styles.statusPill}>
              <span>🔒 Host Controls</span>
            </div>
          </Tooltip>
        )}

        {props.participantsCount !== undefined && props.participantsCount > 0 && (
          <div className={styles.statusPill} title={`${props.participantsCount} members in room`}>
            <span>👥 {props.participantsCount}</span>
          </div>
        )}
      </div>

      <Announce />

      {/* Right: Quick Share + New Room + Join + Sign In */}
      <div className={styles.rightSection}>
        {props.roomId && (
          <button
            type="button"
            className={styles.shareBtn}
            onClick={() => setIsShareModalOpen(true)}
            title="Share invite link & QR code"
          >
            <span>{copied ? "Copied! ✓" : "Share"}</span>
          </button>
        )}
        {props.roomId && props.isHost && (
          <button
            type="button"
            className={styles.terminateBtn}
            onClick={() => setIsEndModalOpen(true)}
            title="End this watch party for everyone"
          >
            <span>End Party</span>
          </button>
        )}
        {props.roomId && !props.isHost && (
          <button
            type="button"
            className={styles.shareBtn}
            onClick={() => {
              try {
                (window as any).__dipkriLeavingRoom = true;
                props.onBeforeEndParty?.();
                localStorage.removeItem("wp_last_room");
                localStorage.removeItem("wp_active_party");
              } catch { }
              window.location.assign("/?home=1");
            }}
            title="Leave this watch party"
          >
            <span>Leave</span>
          </button>
        )}
        {!props.hideNewRoom && <JoinRoomButton size="sm" />}
        {!props.hideNewRoom && <NewRoomButton size="sm" />}
        {!props.hideSignin && <SignInButton />}
      </div>

      <Modal
        opened={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        title={
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#10b981" }} />
            <span style={{ fontWeight: 700, fontSize: 15, color: "#f4f4f5", letterSpacing: "-0.01em" }}>
              Invite to Watch Party
            </span>
          </div>
        }
        centered
        size="sm"
        styles={{
          content: {
            backgroundColor: "#111116",
            color: "#f4f4f5",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            borderRadius: 16,
            boxShadow: "0 24px 48px rgba(0, 0, 0, 0.7)",
          },
          header: {
            backgroundColor: "#111116",
            borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
            paddingBottom: 12,
          },
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, padding: "10px 2px 4px" }}>
          {qrSvg && (
            <div
              style={{
                background: "#ffffff",
                padding: 12,
                borderRadius: 14,
                border: "1px solid rgba(255, 255, 255, 0.12)",
                boxShadow: "0 8px 24px rgba(0, 0, 0, 0.35)",
                lineHeight: 0,
              }}
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
          )}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
            {displayRoomCode && (
              <span
                style={{
                  background: "rgba(255, 255, 255, 0.07)",
                  border: "1px solid rgba(255, 255, 255, 0.16)",
                  borderRadius: 9999,
                  padding: "3px 12px",
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: "#e4e4e7",
                  letterSpacing: "0.04em",
                }}
              >
                Room {displayRoomCode}
              </span>
            )}
            <span style={{ fontSize: 12, color: "#71717a", textAlign: "center" }}>
              Opens directly in the BlueMoon app on mobile
            </span>
          </div>

          {typeof window !== "undefined" && (
            <div
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 8,
                background: "#09090b",
                border: "1px solid rgba(255, 255, 255, 0.08)",
                borderRadius: 10,
                padding: "8px 10px",
                boxSizing: "border-box",
              }}
            >
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 12,
                  color: "#a1a1aa",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {window.location.href}
              </span>
            </div>
          )}

          <div style={{ width: "100%", display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={copyRoomLink}
              style={{
                flex: 1,
                background: copied ? "#10b981" : "#d4d4d8",
                color: "#ffffff",
                border: "none",
                borderRadius: 10,
                padding: "10px 14px",
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
                transition: "background 0.15s ease",
              }}
            >
              {copied ? "Copied! ✓" : "Copy Invite Link"}
            </button>
            {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
              <button
                type="button"
                onClick={() => {
                  navigator
                    .share({
                      title: props.roomTitle || "Join my BlueMoon Watch Party",
                      text: `Join my BlueMoon watch party ${displayRoomCode}`,
                      url: window.location.href,
                    })
                    .catch(() => { });
                }}
                style={{
                  background: "rgba(255, 255, 255, 0.06)",
                  color: "#f4f4f5",
                  border: "1px solid rgba(255, 255, 255, 0.1)",
                  borderRadius: 10,
                  padding: "10px 14px",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Share…
              </button>
            )}
          </div>
        </div>
      </Modal>
      <Modal
        opened={isEndModalOpen}
        onClose={() => setIsEndModalOpen(false)}
        title={<span style={{ fontWeight: 600, fontSize: 15, color: "#e4e4e7" }}>End Watch Party</span>}
        centered
        styles={{
          content: {
            backgroundColor: "#121217",
            color: "#f8fafc",
            border: "1px solid #202026",
            borderRadius: 12,
            boxShadow: "0 20px 40px rgba(0, 0, 0, 0.8)",
          },
          header: {
            backgroundColor: "#121217",
            color: "#f8fafc",
            borderBottom: "1px solid #202026",
          },
          close: {
            color: "#a1a1aa",
            "&:hover": { backgroundColor: "#1e1e26" },
          },
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: "8px 0" }}>
          <p style={{ margin: 0, fontSize: 13.5, color: "#a1a1aa", lineHeight: 1.5 }}>
            End this watch party for everyone? The room will be closed and removed from your active parties.
          </p>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 8 }}>
            <button
              type="button"
              onClick={() => setIsEndModalOpen(false)}
              style={{
                background: "#121217",
                border: "1px solid #202026",
                color: "#a1a1aa",
                padding: "7px 16px",
                borderRadius: 8,
                fontSize: 13,
                fontWeight: 500,
                cursor: "pointer",
                transition: "all 0.15s ease",
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmEndParty}
              style={{
                background: "#27272a",
                border: "none",
                color: "#ffffff",
                padding: "7px 18px",
                borderRadius: 8,
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
                boxShadow: "none",
                transition: "all 0.15s ease",
              }}
            >
              End Party
            </button>
          </div>
        </div>
      </Modal>
    </header>
  );
};
