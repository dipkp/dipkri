import React, { RefObject, useContext, useRef, useState } from "react";
import {
  HoverCard,
} from "@mantine/core";
import Picker from "@emoji-mart/react";
import data from "@emoji-mart/data";
import { init } from "emoji-mart";
//@ts-expect-error
import Linkify from "react-linkify";
import { SecureLink } from "react-secure-link";
import styles from "./Chat.module.css";
import {
  WPIconReply,
  WPIconSend,
  WPIconDoubleCheck,
  WPIconClose,
  WPIconPlay,
  WPIconPlus,
  WPIconChat,
  WPIconReaction,
  WPIconPoll,
} from "../Icons/CustomIcons";

import {
  formatTimestamp,
  getOrCreateClientId,
  isEmojiString,
} from "../../utils/utils";
import { extractYouTubeId } from "../../utils/regex";
import { UserMenu } from "../UserMenu/UserMenu";
import { Socket } from "socket.io-client";
import { CSSTransition } from "react-transition-group";
import { MetadataContext } from "../../MetadataContext";
import {
  type StickerItem,
  type StickerPack,
  STICKER_PACK_META,
  formatMessagePreview,
  getRecentStickers,
  makeStickerToken,
  parseStickerToken,
  recordRecentSticker,
  searchStickers,
} from "./stickerRegistry";

const clientId = getOrCreateClientId();

const truncateReply = (input?: string, max = 35) =>
  input && input.length > max ? `${input.slice(0, max)}...` : input || "";

// Authentic WhatsApp group contact colors
const WA_COLORS = [
  "#53bdeb", // cyan/blue
  "#06cf9c", // emerald/green
  "#eb8275", // coral/red
  "#a695e7", // purple
  "#f59e0b", // amber
  "#e4e4e7", // sky
  "#ec4899", // pink
  "#10b981", // mint
];

const getWhatsAppColor = (str: string) => {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  }
  return WA_COLORS[Math.abs(hash) % WA_COLORS.length];
};

const getCleanVideoTitle = (raw?: string): string => {
  if (!raw) return "video";
  // If screenshare
  if (raw.startsWith("screenshare://")) {
    return "Screen Share";
  }
  // If YouTube
  const ytId = extractYouTubeId(raw);
  if (ytId) {
    return `YouTube (${ytId})`;
  }
  // If Magnet or /stream?torrent=magnet:...
  if (raw.startsWith("magnet:") || raw.includes("torrent=")) {
    let magnetUri = raw;
    if (raw.includes("torrent=")) {
      try {
        const u = new URL(raw, typeof window !== "undefined" ? window.location.origin : "http://localhost");
        magnetUri = u.searchParams.get("torrent") || raw;
      } catch {
        const m = raw.match(/torrent=([^&]+)/);
        if (m) {
          try { magnetUri = decodeURIComponent(m[1]); } catch { }
        }
      }
    }
    const dnMatch = magnetUri.match(/[?&]dn=([^&]+)/i);
    if (dnMatch) {
      try {
        return decodeURIComponent(dnMatch[1]).replace(/\+/g, " ");
      } catch {
        return dnMatch[1];
      }
    }
    return "Torrent Stream";
  }
  // If standard HTTP/HTTPS link, extract filename
  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    try {
      const url = new URL(raw);
      const filename = url.pathname.split("/").filter(Boolean).pop();
      if (filename) {
        try {
          return decodeURIComponent(filename);
        } catch {
          return filename;
        }
      }
      return url.hostname;
    } catch {
      return raw.length > 35 ? raw.slice(0, 35) + "..." : raw;
    }
  }
  return raw;
};

const formatWhatsAppTime = (isoString: string) => {
  try {
    const d = new Date(isoString);
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
};

const formatWhatsAppDate = (isoString: string) => {
  try {
    const d = new Date(isoString);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) {
      return "TODAY";
    }
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) {
      return "YESTERDAY";
    }
    return d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return "";
  }
};

interface ChatProps {
  chat: ChatMessage[];
  nameMap: StringDict;
  pictureMap: StringDict;
  socket: Socket;
  scrollTimestamp: number;
  className?: string;
  getMediaDisplayName: (input?: string) => string;
  hide?: boolean;
  isChatDisabled?: boolean;
  owner: string | undefined;
  roomLock?: string;
  ref: RefObject<Chat>;
  videoPaused?: boolean;
  isKeyboardOpen?: boolean;
  onKeyboardToggle?: (open: boolean) => void;
  playlist?: PlaylistVideo[];
  onPlayMovie?: (url: string) => void;
  canControl?: boolean;
  isHost?: boolean;
}

interface RoomPoll {
  id: string;
  question: string;
  options: Array<{ id: string; title: string; url: string; votes: string[] }>;
  endsAt: number;
  createdBy: string;
  ended?: boolean;
  winner?: { id: string; title: string; url: string; votes: number } | null;
}

export class Chat extends React.Component<ChatProps> {
  static contextType = MetadataContext;
  declare context: React.ContextType<typeof MetadataContext>;
  public state = {
    chatMsg: "",
    replyTo: undefined as
      | { id: string; timestamp: string; msg?: string }
      | undefined,
    editingMsg: undefined as
      | { timestamp: string; msg: string }
      | undefined,
    isNearBottom: true,
    isPickerOpen: false,
    isStickerDrawerOpen: false,
    stickerTab: "couple" as "recent" | StickerPack,
    stickerSearch: "",
    recentStickers: getRecentStickers(),
    targetReactionMsg: null as { id: string; timestamp: string } | null,
    reactionMenu: {
      isOpen: false,
      selectedMsgId: "",
      selectedMsgTimestamp: "",
      yPosition: 0,
      xPosition: 0,
    },
    typingUsers: {} as Record<string, string>,
    isPollCreatorOpen: false,
    pollOpt1: "",
    pollOpt2: "",
    pollOpt3: "",
    whisperTarget: null as { id: string; name: string } | null,
    whispers: [] as Array<{
      id: string;
      fromId: string;
      fromName: string;
      toId: string;
      toName: string;
      msg: string;
      timestamp: string;
    }>,
  };
  messagesRef = React.createRef<HTMLDivElement>();
  chatInputRef = React.createRef<HTMLInputElement>();
  lastSendTime = 0;
  blurTimeout: any = null;
  typingStopTimer: ReturnType<typeof setTimeout> | null = null;
  typingExpiryTimers: Record<string, ReturnType<typeof setTimeout>> = {};
  isSending = false;

  haveLock = () => {
    if (!this.props.roomLock) {
      return true;
    }
    return this.context.user?.uid === this.props.roomLock;
  };

  async componentDidMount() {
    this.scrollToBottom();
    this.messagesRef.current?.addEventListener("scroll", this.onScroll);
    init({ data });
    if (!this.props.hide) {
      this.props.socket?.emit("CMD:chatSeen");
    }
    this.props.socket?.on("REC:typing", this.handleIncomingTyping);
    this.props.socket?.on("REC:whisper", this.handleIncomingWhisper);
    if (typeof window !== "undefined") {
      window.addEventListener("dipkri-whisper-to", this.handleWhisperEvent as EventListener);
      window.addEventListener("keydown", this.handleGlobalKeyDown);
    }
  }

  componentWillUnmount() {
    if (this.blurTimeout) {
      clearTimeout(this.blurTimeout);
    }
    if (this.typingStopTimer) {
      clearTimeout(this.typingStopTimer);
    }
    Object.values(this.typingExpiryTimers).forEach((t) => clearTimeout(t));
    this.props.socket?.off("REC:typing", this.handleIncomingTyping);
    this.props.socket?.off("REC:whisper", this.handleIncomingWhisper);
    if (typeof window !== "undefined") {
      window.removeEventListener("dipkri-whisper-to", this.handleWhisperEvent as EventListener);
      window.removeEventListener("keydown", this.handleGlobalKeyDown);
    }
    this.messagesRef.current?.removeEventListener("scroll", this.onScroll);
  }

  handleGlobalKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && (this.state.isStickerDrawerOpen || this.state.isPickerOpen)) {
      this.setState({
        isStickerDrawerOpen: false,
        isPickerOpen: false,
        targetReactionMsg: null,
      });
    }
  };

  handleIncomingWhisper = (w: {
    id: string;
    fromId: string;
    fromName: string;
    toId: string;
    toName: string;
    msg: string;
    timestamp: string;
  }) => {
    if (!w?.id) return;
    this.setState(
      (prev: any) => ({
        whispers: [...prev.whispers.slice(-29), w],
      }),
      () => this.scrollToBottom(),
    );
  };

  handleWhisperEvent = (e: CustomEvent<{ id: string; name: string }>) => {
    if (e.detail?.id) {
      this.setState({ whisperTarget: e.detail }, () => {
        setTimeout(() => this.chatInputRef.current?.focus(), 60);
      });
    }
  };

  handleIncomingTyping = (data: { id: string; name: string; isTyping: boolean }) => {
    if (!data?.id || data.id === getOrCreateClientId()) return;
    if (this.typingExpiryTimers[data.id]) {
      clearTimeout(this.typingExpiryTimers[data.id]);
      delete this.typingExpiryTimers[data.id];
    }
    if (data.isTyping) {
      this.setState((prev: any) => ({
        typingUsers: { ...prev.typingUsers, [data.id]: data.name || "Someone" },
      }));
      this.typingExpiryTimers[data.id] = setTimeout(() => {
        this.setState((prev: any) => {
          const next = { ...prev.typingUsers };
          delete next[data.id];
          return { typingUsers: next };
        });
      }, 3000);
    } else {
      this.setState((prev: any) => {
        const next = { ...prev.typingUsers };
        delete next[data.id];
        return { typingUsers: next };
      });
    }
  };

  componentDidUpdate(prevProps: ChatProps) {
    if (this.props.socket !== prevProps.socket) {
      prevProps.socket?.off("REC:typing", this.handleIncomingTyping);
      prevProps.socket?.off("REC:whisper", this.handleIncomingWhisper);
      this.props.socket?.on("REC:typing", this.handleIncomingTyping);
      this.props.socket?.on("REC:whisper", this.handleIncomingWhisper);
    }
    if (this.props.scrollTimestamp !== prevProps.scrollTimestamp) {
      if (prevProps.scrollTimestamp === 0 || this.state.isNearBottom) {
        this.scrollToBottom();
      }
    }
    const isChatVisible = !this.props.hide;

    if (this.props.hide !== prevProps.hide) {
      this.scrollToBottom();
      if (isChatVisible) {
        this.props.socket?.emit("CMD:chatSeen");
      }
    } else if (this.props.chat.length !== prevProps.chat.length && isChatVisible) {
      this.props.socket?.emit("CMD:chatSeen");
    }
    if (!prevProps.isKeyboardOpen && this.props.isKeyboardOpen) {
      setTimeout(() => {
        this.scrollToBottom();
      }, 60);
    }
  }

  setReactionMenu = (
    isOpen: boolean,
    selectedMsgId?: string,
    selectedMsgTimestamp?: string,
    yPosition?: number,
    xPosition?: number,
  ) => {
    this.setState({
      reactionMenu: {
        isOpen,
        selectedMsgId: selectedMsgId || "",
        selectedMsgTimestamp: selectedMsgTimestamp || "",
        yPosition: yPosition || 0,
        xPosition: xPosition || 0,
      },
    });
  };

  handleReactionClick = (value: string, id?: string, timestamp?: string) => {
    const targetId = id || this.state.reactionMenu.selectedMsgId;
    const targetTimestamp = timestamp || this.state.reactionMenu.selectedMsgTimestamp;
    if (!targetId || !targetTimestamp) return;

    const msg = this.props.chat.find(
      (m) => m.id === targetId && m.timestamp === targetTimestamp,
    );
    const data = {
      value,
      msgId: targetId,
      msgTimestamp: targetTimestamp,
    };
    if (msg?.reactions?.[value]?.includes(clientId)) {
      this.props.socket.emit("CMD:removeReaction", data);
    } else {
      this.props.socket.emit("CMD:addReaction", data);
    }
  };

  updateChatMsg = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    this.setState({ chatMsg: val });
    if (this.props.socket) {
      if (val.trim().length > 0) {
        this.props.socket.emit("CMD:typing", { isTyping: true });
        if (this.typingStopTimer) clearTimeout(this.typingStopTimer);
        this.typingStopTimer = setTimeout(() => {
          this.props.socket?.emit("CMD:typing", { isTyping: false });
        }, 2500);
      } else {
        if (this.typingStopTimer) clearTimeout(this.typingStopTimer);
        this.props.socket.emit("CMD:typing", { isTyping: false });
      }
    }
  };

  sendChatMsg = () => {
    const now = Date.now();
    if (now - this.lastSendTime < 180) {
      return;
    }
    this.lastSendTime = now;
    const text = this.state.chatMsg.trim();
    if (!text) {
      return;
    }
    if (this.chatTooLong()) {
      return;
    }

    this.isSending = true;
    if (this.typingStopTimer) {
      clearTimeout(this.typingStopTimer);
      this.typingStopTimer = null;
    }
    this.props.socket?.emit("CMD:typing", { isTyping: false });
    if (this.blurTimeout) {
      clearTimeout(this.blurTimeout);
      this.blurTimeout = null;
    }

    const keepKeyboardAlive = () => {
      this.chatInputRef.current?.focus();
      requestAnimationFrame(() => {
        this.chatInputRef.current?.focus();
      });
      setTimeout(() => {
        this.chatInputRef.current?.focus();
      }, 50);
      setTimeout(() => {
        this.chatInputRef.current?.focus();
      }, 150);
      setTimeout(() => {
        this.isSending = false;
      }, 350);
    };

    if (this.state.whisperTarget) {
      this.props.socket.emit("CMD:whisper", {
        toId: this.state.whisperTarget.id,
        text,
      });
      this.setState({ chatMsg: "" }, keepKeyboardAlive);
      return;
    }

    if (this.state.editingMsg?.timestamp) {
      this.props.socket.emit("CMD:editChatMessage", {
        timestamp: this.state.editingMsg.timestamp,
        msg: text,
      });
      this.setState({ chatMsg: "", editingMsg: undefined }, keepKeyboardAlive);
      return;
    }

    if (this.state.replyTo?.id && this.state.replyTo.timestamp) {
      const chatPayload: ChatPayload = {
        msg: text,
        replyToId: this.state.replyTo.id,
        replyToTimestamp: this.state.replyTo.timestamp,
      };
      this.props.socket.emit("CMD:chatV2", chatPayload);
      this.setState({ chatMsg: "", replyTo: undefined }, keepKeyboardAlive);
      return;
    }

    this.setState({ chatMsg: "", replyTo: undefined }, keepKeyboardAlive);
    this.props.socket.emit("CMD:chat", text);
  };

  setReplyTo = (id: string, timestamp: string, msg?: string) => {
    this.setState({ replyTo: { id, timestamp, msg }, editingMsg: undefined }, () => {
      setTimeout(() => {
        this.chatInputRef.current?.focus();
      }, 50);
    });
  };

  clearReplyTo = () => {
    this.setState({ replyTo: undefined });
  };

  startEditMsg = (timestamp: string, msg: string) => {
    this.setState(
      {
        editingMsg: { timestamp, msg },
        replyTo: undefined,
        chatMsg: msg,
        reactionMenu: { ...this.state.reactionMenu, isOpen: false },
      },
      () => {
        setTimeout(() => {
          this.chatInputRef.current?.focus();
        }, 50);
      },
    );
  };

  cancelEditMsg = () => {
    this.setState({ editingMsg: undefined, chatMsg: "" });
  };

  deleteMsg = (id: string, timestamp: string) => {
    const isMine = id === clientId;
    if (isMine) {
      this.props.socket.emit("CMD:deleteOwnChatMessage", { timestamp });
    } else {
      this.props.socket.emit("CMD:deleteChatMessages", { author: id, timestamp });
    }
    this.setReactionMenu(false);
  };

  chatTooLong = () => {
    return Boolean(this.state.chatMsg?.length > 10000);
  };

  onScroll = () => {
    this.setState({ isNearBottom: this.isChatNearBottom() });
  };

  isChatNearBottom = () => {
    return (
      this.messagesRef.current &&
      this.messagesRef.current.scrollHeight -
      this.messagesRef.current.scrollTop -
      this.messagesRef.current.offsetHeight <
      60
    );
  };

  scrollToBottom = () => {
    if (this.messagesRef.current) {
      this.messagesRef.current.scrollTop =
        this.messagesRef.current.scrollHeight;
    }
  };

  formatMessage = (cmd: string, author: string, msg?: string): React.ReactNode => {
    const cleanMedia = getCleanVideoTitle(msg);
    if (cmd === "host") {
      return (
        <React.Fragment>
          <span className={styles.systemAuthor}>{author}</span>
          {" changed the video to "}
          <span className={styles.systemMediaName} title={msg}>
            {cleanMedia}
          </span>
        </React.Fragment>
      );
    } else if (cmd === "playlistAdd") {
      return (
        <React.Fragment>
          <span className={styles.systemAuthor}>{author}</span>
          {" added to queue: "}
          <span className={styles.systemMediaName} title={msg}>
            {cleanMedia}
          </span>
        </React.Fragment>
      );
    } else if (cmd === "seek") {
      const seekTime = formatTimestamp(msg);
      return (
        <React.Fragment>
          <span className={styles.systemAuthor}>{author}</span>
          {seekTime ? ` jumped to ${seekTime}` : " seeked the video"}
        </React.Fragment>
      );
    } else if (cmd === "play") {
      return (
        <React.Fragment>
          <span className={styles.systemAuthor}>{author}</span>
          {` resumed playback at ${formatTimestamp(msg)}`}
        </React.Fragment>
      );
    } else if (cmd === "pause") {
      return (
        <React.Fragment>
          <span className={styles.systemAuthor}>{author}</span>
          {` paused playback at ${formatTimestamp(msg)}`}
        </React.Fragment>
      );
    } else if (cmd === "playbackRate") {
      return (
        <React.Fragment>
          <span className={styles.systemAuthor}>{author}</span>
          {` set playback rate to ${msg === "0" ? "auto" : `${msg}x`}`}
        </React.Fragment>
      );
    } else if (cmd === "lock") {
      return (
        <React.Fragment>
          <span className={styles.systemAuthor}>{author}</span>
          {" locked room controls"}
        </React.Fragment>
      );
    } else if (cmd === "unlock") {
      return (
        <React.Fragment>
          <span className={styles.systemAuthor}>{author}</span>
          {" unlocked room controls"}
        </React.Fragment>
      );
    } else if (cmd === "vBrowserTimeout") {
      return "The Virtual Browser shut down automatically.";
    } else if (cmd === "vBrowserAlmostTimeout") {
      return "The Virtual Browser will shut down soon.";
    }
    return (
      <React.Fragment>
        <span className={styles.systemAuthor}>{author}</span>
        {`: ${cmd}`}
      </React.Fragment>
    );
  };

  addEmoji = (emoji: any) => {
    this.setState({ chatMsg: this.state.chatMsg + emoji.native });
  };

  sendSticker = (sticker: StickerItem) => {
    if (this.props.isChatDisabled) return;
    const token = makeStickerToken(sticker.pack, sticker.id);
    const chatPayload: ChatPayload =
      this.state.replyTo?.id && this.state.replyTo.timestamp
        ? {
            msg: token,
            replyToId: this.state.replyTo.id,
            replyToTimestamp: this.state.replyTo.timestamp,
          }
        : { msg: token };
    this.props.socket.emit("CMD:chatV2", chatPayload);
    const updatedRecent = recordRecentSticker(sticker);
    this.setState({
      recentStickers: updatedRecent,
      isStickerDrawerOpen: false,
      stickerSearch: "",
      replyTo: undefined,
    });
  };

  render() {
    let lastDate = "";

    return (
      <div
        className={`${styles.whatsappChatWrapper} ${this.props.className || ""}`}
        style={{
          display: this.props.hide ? "none" : "flex",
        }}
      >
        {/* WhatsApp Chat Message Feed */}
        <div
          className={styles.chatContainer}
          ref={this.messagesRef}
        >
          {this.props.chat.map((msg, index) => {
            const currentDate = formatWhatsAppDate(msg.timestamp);
            const showDateHeader = currentDate && currentDate !== lastDate;
            if (showDateHeader) {
              lastDate = currentDate;
            }

            return (
              <React.Fragment key={`${msg.timestamp}-${msg.id}`}>
                {showDateHeader && (
                  <div className={styles.dateSeparator}>
                    {currentDate}
                  </div>
                )}
                <ChatMessageItem
                  message={msg}
                  pictureMap={this.props.pictureMap}
                  nameMap={this.props.nameMap}
                  formatMessage={this.formatMessage}
                  owner={this.props.owner}
                  canControl={this.haveLock()}
                  isHost={Boolean(this.props.isHost)}
                  socket={this.props.socket}
                  isChatDisabled={this.props.isChatDisabled}
                  isReactionMenuOpen={
                    this.state.reactionMenu.isOpen &&
                    this.state.reactionMenu.selectedMsgId === msg.id &&
                    this.state.reactionMenu.selectedMsgTimestamp === msg.timestamp
                  }
                  setReactionMenu={this.setReactionMenu}
                  handleReactionClick={this.handleReactionClick}
                  onReply={this.setReplyTo}
                  onEdit={this.startEditMsg}
                  onDelete={this.deleteMsg}
                  onPlayMovie={this.props.onPlayMovie}
                  openEmojiPicker={(id, timestamp) => {
                    this.setState({
                      isPickerOpen: true,
                      targetReactionMsg: { id, timestamp },
                      reactionMenu: { ...this.state.reactionMenu, isOpen: false },
                    });
                  }}
                />
              </React.Fragment>
            );
          })}

          {/* Floating WhatsApp Jump to Bottom Button */}
          {!this.state.isNearBottom && (
            <button
              type="button"
              className={styles.jumpToBottomBtn}
              onClick={this.scrollToBottom}
              title="Scroll to bottom"
            >
              ▼
            </button>
          )}
        </div>

        {/* Sticker Picker Drawer & Outside click backdrop */}
        {this.state.isStickerDrawerOpen && (
          <>
            <div
              className={styles.reactionBackdrop}
              onClick={() => this.setState({ isStickerDrawerOpen: false })}
              onTouchStart={() => this.setState({ isStickerDrawerOpen: false })}
            />
            <div
              className={styles.stickerDrawer}
              role="dialog"
              aria-label="Sticker picker"
              onClick={(e) => e.stopPropagation()}
            >
              <div className={styles.stickerHeader}>
                <div className={styles.stickerTabs} role="tablist" aria-label="Sticker categories">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={this.state.stickerTab === "recent"}
                    className={`${styles.stickerTab} ${
                      this.state.stickerTab === "recent" ? styles.stickerTabActive : ""
                    }`}
                    onClick={() => this.setState({ stickerTab: "recent" })}
                  >
                    Recent
                  </button>
                  {STICKER_PACK_META.map((pack) => (
                    <button
                      key={pack.id}
                      type="button"
                      role="tab"
                      aria-selected={this.state.stickerTab === pack.id}
                      className={`${styles.stickerTab} ${
                        this.state.stickerTab === pack.id ? styles.stickerTabActive : ""
                      }`}
                      onClick={() => this.setState({ stickerTab: pack.id })}
                    >
                      {pack.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  className={styles.stickerSearchInput}
                  placeholder="Search stickers (hug, cinema, sus)..."
                  value={this.state.stickerSearch}
                  onChange={(e) => this.setState({ stickerSearch: e.target.value })}
                />
              </div>
              <div className={styles.stickerGrid}>
                {(() => {
                  const query = this.state.stickerSearch.trim().toLowerCase();
                  const items = query
                    ? searchStickers(query)
                    : this.state.stickerTab === "recent"
                      ? this.state.recentStickers
                      : searchStickers("", this.state.stickerTab);
                  if (items.length === 0) {
                    return (
                      <div className={styles.stickerEmptyState}>
                        {this.state.stickerTab === "recent" && !query
                          ? "Tap any sticker to send — your recent picks appear here."
                          : "No matching stickers found."}
                      </div>
                    );
                  }
                  return items.map((sticker) => (
                    <button
                      key={`${sticker.pack}/${sticker.id}`}
                      type="button"
                      className={styles.stickerCell}
                      onClick={() => this.sendSticker(sticker)}
                      title={sticker.label}
                    >
                      <img
                        src={sticker.src}
                        alt={sticker.label}
                        className={styles.stickerCellImg}
                        loading="lazy"
                      />
                      <span className={styles.stickerCellLabel}>{sticker.label}</span>
                    </button>
                  ));
                })()}
              </div>
            </div>
          </>
        )}

        {/* Emoji Picker Popup & Outside click backdrop */}
        {this.state.isPickerOpen && (
          <>
            <div
              className={styles.reactionBackdrop}
              onClick={() =>
                this.setState({ isPickerOpen: false, targetReactionMsg: null })
              }
              onTouchStart={() =>
                this.setState({ isPickerOpen: false, targetReactionMsg: null })
              }
            />
            <div
              style={{
                position: "absolute",
                bottom: "64px",
                left: "8px",
                right: "8px",
                maxWidth: "360px",
                zIndex: 1000,
                boxShadow: "0 12px 36px rgba(0, 0, 0, 0.7)",
                borderRadius: "12px",
                overflow: "hidden",
              }}
            >
              <Picker
                data={data}
                theme="dark"
                dynamicWidth={true}
                previewPosition="none"
                skinTonePosition="search"
                navPosition="top"
                maxFrequentRows={1}
                onEmojiSelect={(emoji: any) => {
                  if (
                    this.state.targetReactionMsg?.id &&
                    this.state.targetReactionMsg?.timestamp
                  ) {
                    this.handleReactionClick(
                      emoji.native,
                      this.state.targetReactionMsg.id,
                      this.state.targetReactionMsg.timestamp,
                    );
                    this.setState({ isPickerOpen: false, targetReactionMsg: null });
                  } else {
                    this.addEmoji(emoji);
                  }
                }}
                onClickOutside={() =>
                  this.setState({ isPickerOpen: false, targetReactionMsg: null })
                }
              />
            </div>
          </>
        )}

        {/* Outside click backdrop for reaction pill */}
        {this.state.reactionMenu.isOpen && (
          <div
            className={styles.reactionBackdrop}
            onClick={() => this.setReactionMenu(false)}
            onTouchStart={() => this.setReactionMenu(false)}
          />
        )}

        {/* Active Edit Preview Bar above Composer */}
        {this.state.editingMsg && (
          <div className={styles.replyPreviewBar}>
            <div className={styles.replyPreviewInfo}>
              <span className={styles.replyPreviewAuthor}>Editing message</span>
              <span className={styles.replyPreviewSnippet}>
                {this.state.editingMsg.msg}
              </span>
            </div>
            <button
              type="button"
              className={styles.replyCloseBtn}
              onClick={this.cancelEditMsg}
              title="Cancel edit"
            >
              <WPIconClose size={16} />
            </button>
          </div>
        )}

        {/* WhatsApp Quoted Reply Preview Bar above Composer */}
        {this.state.replyTo && (
          <div className={styles.replyPreviewBar}>
            <div className={styles.replyPreviewInfo}>
              <span className={styles.replyPreviewAuthor}>
                {this.props.nameMap[this.state.replyTo.id] || "Unknown"}
              </span>
              <span className={styles.replyPreviewSnippet}>
                {(() => {
                  const replySticker = parseStickerToken(this.state.replyTo?.msg);
                  if (replySticker) {
                    return (
                      <span className={styles.replyStickerInline}>
                        <img
                          src={replySticker.src}
                          alt={replySticker.label}
                          className={styles.replyStickerThumb}
                        />
                        <span>{formatMessagePreview(this.state.replyTo?.msg)}</span>
                      </span>
                    );
                  }
                  return this.state.replyTo?.msg || "Message";
                })()}
              </span>
            </div>
            <button
              type="button"
              className={styles.replyCloseBtn}
              onClick={this.clearReplyTo}
              title="Cancel reply"
            >
              <WPIconClose size={16} />
            </button>
          </div>
        )}

        {/* Empty State */}
        {this.props.chat.length === 0 && (
          <div className={styles.emptyState}>
            <div className={styles.emptyStateIcon}>
              <WPIconChat size={42} color="var(--accent-primary, #d4d4d8)" />
            </div>
            <div className={styles.emptyStateText}>No messages yet — say hi to the room</div>
            <div className={styles.emptyStateSubtext}>Start the conversation</div>
          </div>
        )}

        {/* V4: Quick Poll Creator */}
        {this.state.isPollCreatorOpen && (
          <div
            style={{
              background: "#111318",
              border: "1px solid #292D36",
              borderRadius: 10,
              padding: "10px 12px",
              margin: "6px 8px 2px",
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: "#FAFAFA" }}>
                Quick Poll (30s)
              </span>
              <button
                type="button"
                onClick={() => this.setState({ isPollCreatorOpen: false })}
                style={{ background: "transparent", border: "none", color: "#A1A1AA", cursor: "pointer" }}
              >
                ✕
              </button>
            </div>
            <input
              type="text"
              placeholder="Movie Option 1"
              value={this.state.pollOpt1}
              onChange={(e) => this.setState({ pollOpt1: e.target.value })}
              style={{
                background: "#08090D",
                border: "1px solid #292D36",
                borderRadius: 6,
                padding: "6px 8px",
                color: "#FAFAFA",
                fontSize: 12,
              }}
            />
            <input
              type="text"
              placeholder="Movie Option 2"
              value={this.state.pollOpt2}
              onChange={(e) => this.setState({ pollOpt2: e.target.value })}
              style={{
                background: "#08090D",
                border: "1px solid #292D36",
                borderRadius: 6,
                padding: "6px 8px",
                color: "#FAFAFA",
                fontSize: 12,
              }}
            />
            <input
              type="text"
              placeholder="Movie Option 3 (optional)"
              value={this.state.pollOpt3}
              onChange={(e) => this.setState({ pollOpt3: e.target.value })}
              style={{
                background: "#08090D",
                border: "1px solid #292D36",
                borderRadius: 6,
                padding: "6px 8px",
                color: "#FAFAFA",
                fontSize: 12,
              }}
            />
            <button
              type="button"
              onClick={() => {
                const opts = [this.state.pollOpt1, this.state.pollOpt2, this.state.pollOpt3]
                  .map((t) => t.trim())
                  .filter(Boolean)
                  .map((title) => {
                    const match = (this.props.playlist || []).find((p) => p.name === title);
                    return { title, url: match?.url || "" };
                  });
                if (opts.length < 2) return;
                this.props.socket?.emit("CMD:pollCreate", {
                  question: "Vote Next Movie",
                  options: opts,
                });
                this.setState({ isPollCreatorOpen: false, pollOpt1: "", pollOpt2: "", pollOpt3: "" });
              }}
              style={{
                background: "#242832",
                color: "#FAFAFA",
                border: "none",
                borderRadius: 6,
                padding: "6px 10px",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Start 30s Poll
            </button>
          </div>
        )}

        {/* U3: Private Whispers */}
        {this.state.whispers.length > 0 && (
          <div style={{ padding: "4px 10px", display: "flex", flexDirection: "column", gap: 4 }}>
            {this.state.whispers.slice(-5).map((w) => {
              const isMine = w.fromId === getOrCreateClientId();
              return (
                <div
                  key={w.id}
                  style={{
                    background: "#111318",
                    border: "1px solid #292D36",
                    borderLeft: "3px solid #d4d4d8",
                    borderRadius: 8,
                    padding: "6px 10px",
                    fontSize: 12,
                    color: "#FAFAFA",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
                    <span
                      style={{
                        background: "#242832",
                        color: "#FAFAFA",
                        fontSize: 10,
                        fontWeight: 700,
                        padding: "1px 6px",
                        borderRadius: 999,
                      }}
                    >
                      Whisper
                    </span>
                    <span style={{ color: "#A1A1AA", fontSize: 11 }}>
                      {isMine ? `To ${w.toName}` : `From ${w.fromName}`}
                    </span>
                  </div>
                  <SpoilerText text={w.msg} />
                </div>
              );
            })}
          </div>
        )}

        {/* V3: Animated Typing Indicator Bubble */}
        {Object.keys(this.state.typingUsers).length > 0 && (() => {
          const typers = Object.values(this.state.typingUsers);
          const extraCount = typers.length > 2 ? ` +${typers.length - 2}` : "";
          const label = `${typers.slice(0, 2).join(", ")}${extraCount} ${
            typers.length > 1 ? "are" : "is"
          } typing`;
          return (
            <div className={styles.typingIndicatorRow} aria-live="polite">
              <div className={styles.typingBubble}>
                <span className={styles.typingDots} aria-hidden="true">
                  <span className={styles.typingDot} />
                  <span className={styles.typingDot} />
                  <span className={styles.typingDot} />
                </span>
                <span className={styles.typingLabel}>{label}</span>
              </div>
            </div>
          );
        })()}

        {/* U3: Active Whisper Target Pill */}
        {this.state.whisperTarget && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "4px 12px",
              margin: "0 8px 4px",
              background: "#111318",
              border: "1px solid #d4d4d8",
              borderRadius: 8,
              fontSize: 12,
              color: "#FAFAFA",
            }}
          >
            <span>Whisper to <strong>{this.state.whisperTarget.name}</strong></span>
            <button
              type="button"
              onClick={() => this.setState({ whisperTarget: null })}
              style={{
                background: "transparent",
                border: "none",
                color: "#A1A1AA",
                cursor: "pointer",
                fontSize: 13,
              }}
              title="Cancel whisper"
            >
              ✕
            </button>
          </div>
        )}

        {/* Authentic WhatsApp Composer Bar */}
        <div
          className={`${styles.whatsappComposer} ${this.props.isKeyboardOpen ? styles.composerKeyboardOpen : ""
            }`}
        >
          {/* V4: Poll Trigger */}
          <button
            type="button"
            tabIndex={-1}
            className={styles.emojiButton}
            disabled={this.props.isChatDisabled}
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const p = this.props.playlist || [];
              this.setState({
                isPollCreatorOpen: !this.state.isPollCreatorOpen,
                pollOpt1: p[0]?.name || "",
                pollOpt2: p[1]?.name || "",
                pollOpt3: p[2]?.name || "",
              });
            }}
            title="Vote Next Movie Poll"
          >
            <WPIconPoll size={18} />
          </button>
          {/* Emoji Picker Button (works for every participant on mobile & desktop) */}
          <button
            type="button"
            tabIndex={-1}
            className={styles.emojiButton}
            disabled={this.props.isChatDisabled}
            onPointerDown={(e) => {
              e.preventDefault();
            }}
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (this.props.isChatDisabled) return;
              this.setState({
                isPickerOpen: !this.state.isPickerOpen,
                isStickerDrawerOpen: false,
                targetReactionMsg: null,
              });
            }}
            title="Send emoji"
          >
            <WPIconReaction size={20} />
          </button>

          {/* Sticker Picker Button */}
          <button
            type="button"
            tabIndex={-1}
            className={styles.emojiButton}
            disabled={this.props.isChatDisabled}
            onPointerDown={(e) => {
              e.preventDefault();
            }}
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (this.props.isChatDisabled) return;
              this.setState({
                isStickerDrawerOpen: !this.state.isStickerDrawerOpen,
                isPickerOpen: false,
                targetReactionMsg: null,
              });
            }}
            title="Send sticker"
            aria-label="Send sticker"
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15.5 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z" />
              <path d="M15 3v6h6" />
              <path d="M8 13h.01" />
              <path d="M12 13h.01" />
              <path d="M9 16.5c.8.7 2.2.7 3 0" />
            </svg>
          </button>

          {/* Pill Message Input */}
          <div className={styles.composerInputWrapper}>
            <input
              ref={this.chatInputRef}
              className={styles.composerInput}
              value={this.state.chatMsg}
              onChange={this.updateChatMsg}
              onFocus={() => {
                if (this.blurTimeout) {
                  clearTimeout(this.blurTimeout);
                  this.blurTimeout = null;
                }
                this.props.onKeyboardToggle?.(true);
                if (typeof window !== "undefined") {
                  window.scrollTo(0, 0);
                  document.body.scrollTop = 0;
                  setTimeout(() => {
                    this.scrollToBottom();
                  }, 60);
                }
              }}
              onBlur={() => {
                if (this.isSending) {
                  this.chatInputRef.current?.focus();
                  return;
                }
                this.blurTimeout = setTimeout(() => {
                  if (document.activeElement !== this.chatInputRef.current && !this.isSending) {
                    this.props.onKeyboardToggle?.(false);
                  }
                }, 120);
                if (typeof window !== "undefined") {
                  setTimeout(() => {
                    window.scrollTo(0, 0);
                  }, 60);
                }
              }}
              enterKeyHint="send"
              autoComplete="off"
              autoCorrect="off"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  e.stopPropagation();
                  this.sendChatMsg();
                }
              }}
              disabled={this.props.isChatDisabled}
              placeholder={
                this.props.isChatDisabled
                  ? "Chat is disabled by room host"
                  : this.state.whisperTarget
                    ? `Whisper to ${this.state.whisperTarget.name}...`
                    : this.state.replyTo
                      ? `Reply to ${this.props.nameMap[this.state.replyTo.id] || "user"}...`
                      : "Type a message"
              }
            />
          </div>

          {/* WhatsApp Circular Green Send Button - NEVER set disabled in DOM to prevent browser cancelling touch and closing keyboard */}
          <button
            type="button"
            tabIndex={-1}
            className={`${styles.sendButton} ${this.state.chatMsg.trim() ? styles.sendActive : styles.sendDisabled
              }`}
            style={{
              cursor: this.state.chatMsg.trim() ? "pointer" : "default",
              pointerEvents: this.props.isChatDisabled ? "none" : "auto",
            }}
            onPointerDown={(e) => {
              e.preventDefault();
            }}
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onTouchStart={(e) => {
              e.preventDefault();
            }}
            onTouchEnd={(e) => {
              e.preventDefault();
              this.sendChatMsg();
            }}
            onClick={(e) => {
              e.preventDefault();
              this.sendChatMsg();
            }}
            title="Send (Enter)"
          >
            <WPIconSend size={18} />
          </button>
        </div>
      </div>
    );
  }
}

const SpoilerPill: React.FC<{ text: string }> = ({ text }) => {
  const [revealed, setRevealed] = useState(false);
  return (
    <span
      role="button"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        setRevealed((r) => !r);
      }}
      title={revealed ? "Click to hide spoiler" : "Spoiler — click to reveal"}
      style={{
        filter: revealed ? "none" : "blur(5px)",
        background: "rgba(32, 32, 38, 0.9)",
        borderRadius: 4,
        padding: "0 4px",
        cursor: "pointer",
        transition: "filter 0.15s ease",
        userSelect: revealed ? "text" : "none",
      }}
    >
      {text}
    </span>
  );
};

const SpoilerText: React.FC<{ text?: string }> = ({ text }) => {
  if (!text || !text.includes("||")) return <>{text}</>;
  const parts = text.split(/(\|\|.+?\|\|)/gs);
  return (
    <>
      {parts.map((part, idx) => {
        if (part.startsWith("||") && part.endsWith("||") && part.length > 4) {
          return <SpoilerPill key={idx} text={part.slice(2, -2)} />;
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </>
  );
};

const WhatsAppPollCard: React.FC<{
  poll: RoomPollData;
  socket: Socket;
  canControl: boolean;
  onPlayMovie?: (url: string) => void;
}> = ({ poll, socket, canControl, onPlayMovie }) => {
  const [secsLeft, setSecsLeft] = useState(() =>
    poll.ended ? 0 : Math.max(0, Math.ceil((poll.endsAt - Date.now()) / 1000)),
  );

  React.useEffect(() => {
    if (poll.ended) {
      setSecsLeft(0);
      return;
    }
    const update = () =>
      setSecsLeft(Math.max(0, Math.ceil((poll.endsAt - Date.now()) / 1000)));
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [poll.id, poll.endsAt, poll.ended]);

  const totalVotes = poll.options.reduce((s, o) => s + o.votes.length, 0);
  const selfId = getOrCreateClientId();

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 7,
        minWidth: 210,
        maxWidth: 280,
        paddingTop: 2,
        paddingBottom: 2,
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 13.5, fontWeight: 700, color: "#f4f4f5", lineHeight: 1.3 }}>
          {poll.question}
        </span>
        <span
          style={{
            fontSize: 10.5,
            fontWeight: 600,
            color: poll.ended ? "#686E79" : "#e4e4e7",
            flexShrink: 0,
          }}
        >
          {poll.ended ? "Ended" : `${secsLeft}s`}
        </span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
        {poll.options.map((opt) => {
          const pct = totalVotes > 0 ? Math.round((opt.votes.length / totalVotes) * 100) : 0;
          const voted = opt.votes.includes(selfId);
          return (
            <button
              key={opt.id}
              type="button"
              disabled={Boolean(poll.ended)}
              onClick={() =>
                socket.emit("CMD:pollVote", { pollId: poll.id, optionId: opt.id })
              }
              style={{
                position: "relative",
                overflow: "hidden",
                textAlign: "left",
                background: "rgba(9, 9, 11, 0.55)",
                border: `1px solid ${voted ? "#e4e4e7" : "rgba(255, 255, 255, 0.1)"}`,
                borderRadius: 8,
                padding: "6px 9px",
                color: "#f4f4f5",
                fontSize: 12,
                cursor: poll.ended ? "default" : "pointer",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
              }}
            >
              <span
                style={{
                  position: "absolute",
                  left: 0,
                  top: 0,
                  bottom: 0,
                  width: `${pct}%`,
                  background: voted
                    ? "rgba(255, 255, 255, 0.14)"
                    : "rgba(255, 255, 255, 0.08)",
                  transition: "width 0.2s ease",
                  pointerEvents: "none",
                }}
              />
              <span style={{ position: "relative", zIndex: 1, display: "flex", alignItems: "center", gap: 6 }}>
                <span
                  style={{
                    width: 14,
                    height: 14,
                    borderRadius: "50%",
                    border: `1.5px solid ${voted ? "#e4e4e7" : "rgba(255,255,255,0.35)"}`,
                    background: voted ? "#d4d4d8" : "transparent",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 9,
                    color: "#fff",
                    flexShrink: 0,
                  }}
                >
                  {voted ? "✓" : ""}
                </span>
                <span>{opt.title}</span>
              </span>
              <span style={{ position: "relative", zIndex: 1, color: "#a1a1aa", fontSize: 11, flexShrink: 0 }}>
                {opt.votes.length}
              </span>
            </button>
          );
        })}
      </div>
      {poll.ended && poll.winner && poll.winner.url && canControl && onPlayMovie && (
        <button
          type="button"
          onClick={() => onPlayMovie(poll.winner!.url!)}
          style={{
            background: "#242832",
            color: "#ffffff",
            border: "none",
            borderRadius: 7,
            padding: "6px 10px",
            fontSize: 11.5,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          ▶ Play Winner: {poll.winner.title}
        </button>
      )}
    </div>
  );
};

const ChatMessageItem = ({
  message,
  nameMap,
  pictureMap,
  formatMessage,
  socket,
  owner,
  canControl,
  isHost,
  isChatDisabled,
  isReactionMenuOpen,
  setReactionMenu,
  handleReactionClick,
  onReply,
  onEdit,
  onDelete,
  openEmojiPicker,
  onPlayMovie,
}: {
  message: ChatMessage;
  nameMap: StringDict;
  pictureMap: StringDict;
  formatMessage: (cmd: string, author: string, msg?: string) => React.ReactNode;
  socket: Socket;
  owner: string | undefined;
  canControl: boolean;
  isHost: boolean;
  isChatDisabled: boolean | undefined;
  isReactionMenuOpen?: boolean;
  setReactionMenu: (
    isOpen: boolean,
    selectedMsgId?: string,
    selectedMsgTimestamp?: string,
    yPosition?: number,
    xPosition?: number,
  ) => void;
  handleReactionClick: (value: string, id?: string, timestamp?: string) => void;
  onReply: (id: string, timestamp: string, msg?: string) => void;
  onEdit: (timestamp: string, msg: string) => void;
  onDelete: (id: string, timestamp: string) => void;
  openEmojiPicker?: (id: string, timestamp: string) => void;
  onPlayMovie?: (url: string) => void;
}) => {
  const { user } = useContext(MetadataContext);
  const { id, timestamp, cmd, msg, system, isSub, reactions, videoTS, seenBy } = message;

  const [isExpanded, setIsExpanded] = useState(false);
  const CHAT_MSG_MAX_LENGTH = 180;
  const imageMsg = renderImageString(msg);
  const isSeen = Boolean(
    seenBy && Array.isArray(seenBy) && seenBy.some((uid: string) => uid !== clientId && uid !== id),
  );

  // System Message (WhatsApp Centered Pill with Actor/Author & Clean Media)
  if (cmd || system) {
    const author = id ? (nameMap[id] || id) : "System";
    return (
      <div className={styles.systemMessage}>
        {cmd ? formatMessage(cmd, author, msg) : `${author}: ${msg}`}
      </div>
    );
  }

  const isMe = id === clientId;
  const authorName = nameMap[id] || id;
  const authorColor = getWhatsAppColor(id || authorName);
  const stickerItem = !cmd && !system ? parseStickerToken(msg) : null;
  const isEmojiOnly = !stickerItem && isEmojiString(msg);

  const isLongMessage = Boolean(
    !stickerItem && msg && msg.length > CHAT_MSG_MAX_LENGTH && !imageMsg && !msg.includes("||"),
  );
  const displayedMsg =
    isLongMessage && !isExpanded && msg
      ? msg.slice(0, CHAT_MSG_MAX_LENGTH) + "..."
      : msg;

  const reactionKeys = Object.keys(reactions ?? {});
  const ytVideoId = !cmd && !system ? extractYouTubeId(msg) : null;

  // Swipe to reply and long-press to react state
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);
  const touchStartXRef = useRef(0);
  const touchStartYRef = useRef(0);
  const isMouseDownRef = useRef(false);
  const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);

  const startLongPress = (clientX?: number, clientY?: number) => {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      if (bubbleRef.current) {
        const rect = bubbleRef.current.getBoundingClientRect();
        setReactionMenu(true, id, timestamp, rect.top, clientX || rect.right);
      } else {
        setReactionMenu(true, id, timestamp, clientY, clientX);
      }
      if (typeof navigator !== "undefined" && navigator.vibrate) {
        try {
          navigator.vibrate(30);
        } catch { }
      }
    }, 350);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (isChatDisabled) return;
    const touch = e.touches[0];
    touchStartXRef.current = touch.clientX;
    touchStartYRef.current = touch.clientY;
    startLongPress(touch.clientX, touch.clientY);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    const deltaX = touch.clientX - touchStartXRef.current;
    const deltaY = touch.clientY - touchStartYRef.current;

    if (Math.abs(deltaX) > 8 || Math.abs(deltaY) > 8) {
      cancelLongPress();
    }

    if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 6) {
      setIsSwiping(true);
      let pull = 0;
      if (deltaX > 0) {
        pull = Math.min(65, deltaX);
      } else if (isMe && deltaX < 0) {
        pull = Math.max(-65, deltaX);
      }
      setSwipeOffset(pull);
    }
  };

  const handleTouchEnd = () => {
    cancelLongPress();
    if (Math.abs(swipeOffset) >= 32) {
      onReply(id, timestamp, msg);
      if (typeof navigator !== "undefined" && navigator.vibrate) {
        try {
          navigator.vibrate(35);
        } catch { }
      }
    }
    setIsSwiping(false);
    setSwipeOffset(0);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (isChatDisabled || e.button !== 0) return;
    touchStartXRef.current = e.clientX;
    touchStartYRef.current = e.clientY;
    isMouseDownRef.current = true;
    startLongPress(e.clientX, e.clientY);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isMouseDownRef.current) return;
    const deltaX = e.clientX - touchStartXRef.current;
    const deltaY = e.clientY - touchStartYRef.current;
    if (Math.abs(deltaX) > 8 || Math.abs(deltaY) > 8) {
      cancelLongPress();
    }
    if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 6) {
      setIsSwiping(true);
      let pull = 0;
      if (deltaX > 0) {
        pull = Math.min(65, deltaX);
      } else if (isMe && deltaX < 0) {
        pull = Math.max(-65, deltaX);
      }
      setSwipeOffset(pull);
    }
  };

  const handleMouseUp = () => {
    cancelLongPress();
    if (isMouseDownRef.current && Math.abs(swipeOffset) >= 32) {
      onReply(id, timestamp, msg);
    }
    isMouseDownRef.current = false;
    setIsSwiping(false);
    setSwipeOffset(0);
  };

  return (
    <div
      id={`msg-${id}-${timestamp}`}
      className={`${styles.messageRow} ${isMe ? styles.outgoing : styles.incoming}`}
    >
      <div className={styles.bubbleWrapper}>
        {/* Swipe Reply Icon that appears when sliding message */}
        {Math.abs(swipeOffset) > 5 && (
          <div
            className={styles.swipeReplyIndicator}
            style={{
              left: swipeOffset > 0 ? "6px" : undefined,
              right: swipeOffset < 0 ? "6px" : undefined,
              opacity: Math.min(1, Math.abs(swipeOffset) / 30),
              transform: `scale(${Math.min(1, Math.max(0.4, Math.abs(swipeOffset) / 30))})`,
            }}
          >
            <WPIconReply size={16} />
          </div>
        )}

        <div
          ref={bubbleRef}
          className={`${styles.bubble} ${isMe ? styles.outgoing : styles.incoming} ${
            stickerItem ? styles.stickerBubble : ""
          }`}
          style={{
            transform: swipeOffset !== 0 ? `translateX(${swipeOffset}px)` : undefined,
            transition: isSwiping ? "none" : "transform 0.22s cubic-bezier(0.16, 1, 0.3, 1), background 0.15s ease",
            touchAction: "pan-y",
            userSelect: isSwiping ? "none" : undefined,
          }}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (bubbleRef.current) {
              const rect = bubbleRef.current.getBoundingClientRect();
              setReactionMenu(true, id, timestamp, rect.top, e.clientX);
            }
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            handleReactionClick("❤️", id, timestamp);
          }}
        >
          {/* Anchored WhatsApp Quick Reaction & Action Pill */}
          {isReactionMenuOpen && (
            <div
              className={styles.bubbleReactionPill}
              onClick={(e) => e.stopPropagation()}
            >
              <div className={styles.bubbleReactionRow}>
                {["❤️", "👍", "😂", "😮", "😢", "🔥"].map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className={styles.quickReactionEmoji}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleReactionClick(emoji, id, timestamp);
                      setReactionMenu(false);
                    }}
                    title={`React with ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
                {openEmojiPicker && (
                  <button
                    type="button"
                    className={styles.quickReactionMoreBtn}
                    onClick={(e) => {
                      e.stopPropagation();
                      openEmojiPicker(id, timestamp);
                    }}
                    title="More reactions"
                  >
                    +
                  </button>
                )}
              </div>
              <div className={styles.bubbleActionRow}>
                <button
                  type="button"
                  className={styles.bubbleActionBtn}
                  onClick={(e) => {
                    e.stopPropagation();
                    setReactionMenu(false);
                    onReply(id, timestamp, msg);
                  }}
                >
                  Reply
                </button>
                {msg && !stickerItem && (
                  <button
                    type="button"
                    className={styles.bubbleActionBtn}
                    onClick={(e) => {
                      e.stopPropagation();
                      navigator.clipboard?.writeText(msg).catch(() => {});
                      setReactionMenu(false);
                    }}
                  >
                    Copy
                  </button>
                )}
                {isMe && msg && !stickerItem && !message.poll && !isChatDisabled && (
                  <button
                    type="button"
                    className={styles.bubbleActionBtn}
                    onClick={(e) => {
                      e.stopPropagation();
                      onEdit(timestamp, msg);
                    }}
                  >
                    Edit
                  </button>
                )}
                {(isMe || Boolean(isHost || (owner && owner === user?.uid))) && (
                  <button
                    type="button"
                    className={`${styles.bubbleActionBtn} ${styles.bubbleActionDanger}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(id, timestamp);
                    }}
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Sender Contact Name (for incoming messages in WhatsApp group) */}
          {!isMe && (
            <div className={styles.senderName} style={{ color: authorColor }}>
              <UserMenu
                displayName={authorName}
                timestamp={timestamp}
                socket={socket}
                userToManage={id}
                isChatMessage
                disabled={!Boolean(isHost || (owner && owner === user?.uid))}
                trigger={
                  <span>
                    {authorName}
                  </span>
                }
              />
            </div>
          )}

          {/* WhatsApp Quoted Reply snippet inside bubble */}
          {(message.replyToUserId || message.replyToId) && (
            <div
              className={`${styles.replyQuote} ${isMe ? styles.outgoingQuote : ""}`}
              onClick={(e) => {
                e.stopPropagation();
                const targetTime = message.replyToTimestamp;
                const targetId = message.replyToUserId || message.replyToId;
                if (targetTime && targetId) {
                  const targetEl = document.getElementById(`msg-${targetId}-${targetTime}`);
                  if (targetEl) {
                    targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
                  }
                }
              }}
              title="Jump to quoted message"
              style={{ cursor: "pointer" }}
            >
              <span className={styles.replyQuoteName}>
                {nameMap[message.replyToUserId || message.replyToId || ""] || "User"}
              </span>
              <span className={styles.replyQuoteText}>
                {(() => {
                  const quotedSticker = parseStickerToken(message.replyToMsg);
                  if (quotedSticker) {
                    return (
                      <span className={styles.replyStickerInline}>
                        <img
                          src={quotedSticker.src}
                          alt={quotedSticker.label}
                          className={styles.replyStickerThumb}
                        />
                        <span>{formatMessagePreview(message.replyToMsg)}</span>
                      </span>
                    );
                  }
                  return truncateReply(
                    formatMessagePreview(message.replyToMsg),
                    50,
                  );
                })()}
              </span>
            </div>
          )}

          {/* Message Content */}
          {message.poll ? (
            <WhatsAppPollCard
              poll={message.poll}
              socket={socket}
              canControl={canControl}
              onPlayMovie={onPlayMovie}
            />
          ) : stickerItem ? (
            <div className={styles.stickerMessageWrap}>
              <img
                src={stickerItem.src}
                alt={stickerItem.label}
                title={stickerItem.label}
                className={styles.stickerMessageImg}
                loading="lazy"
              />
            </div>
          ) : (
            <>
              <Linkify
                componentDecorator={(decoratedHref: string, decoratedText: string, key: string) => (
                  <SecureLink href={decoratedHref} key={key} style={{ color: isMe ? "#a7f3d0" : "#53bdeb" }}>
                    {decoratedText}
                  </SecureLink>
                )}
              >
                <span className={`${styles.messageText} ${isEmojiOnly ? styles.emojiOnly : ""}`}>
                  <SpoilerText text={displayedMsg} />
                  {isLongMessage && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsExpanded(!isExpanded);
                      }}
                      className={styles.readMoreLink}
                    >
                      {isExpanded ? " (Show less)" : " Read more"}
                    </span>
                  )}
                </span>
              </Linkify>

              {imageMsg}
            </>
          )}

          {/* Rich YouTube Video Card Preview inside WhatsApp Bubble */}
          {ytVideoId && (
            <div className={styles.videoLinkPreviewCard}>
              <a
                href={`https://www.youtube.com/watch?v=${ytVideoId}`}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.videoLinkThumbWrapper}
                onClick={(e) => e.stopPropagation()}
              >
                <img
                  src={`https://img.youtube.com/vi/${ytVideoId}/mqdefault.jpg`}
                  alt="YouTube Thumbnail"
                  className={styles.videoLinkThumb}
                  loading="lazy"
                />
                <div className={styles.videoLinkPlayBadge}>
                  <WPIconPlay size={18} />
                </div>
              </a>
              <div className={styles.videoLinkMeta}>
                <div className={styles.videoLinkTitle}>YouTube Video</div>
                <div className={styles.videoLinkSub}>youtu.be/{ytVideoId}</div>
                <div className={styles.videoLinkActions}>
                  <button
                    type="button"
                    className={styles.videoLinkBtn}
                    disabled={!canControl}
                    onClick={(e) => {
                      e.stopPropagation();
                      socket.emit("CMD:host", `https://www.youtube.com/watch?v=${ytVideoId}`);
                    }}
                    title={canControl ? "Play this video for the whole room" : "Only host can change video"}
                  >
                    <WPIconPlay size={12} />
                    <span>Play in Room</span>
                  </button>
                  <button
                    type="button"
                    className={styles.videoLinkBtnSecondary}
                    onClick={(e) => {
                      e.stopPropagation();
                      socket.emit("CMD:playlistAdd", `https://www.youtube.com/watch?v=${ytVideoId}`);
                    }}
                    title="Add this video to the room playlist"
                  >
                    <WPIconPlus size={12} />
                    <span>Queue</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* WhatsApp Inline Metadata (Time + Double Blue Ticks for sent) */}
          <div className={styles.messageMeta}>
            {message.edited && <span className={styles.editedBadge}>edited</span>}
            <span>{formatWhatsAppTime(timestamp)}</span>
            {isMe && (
              <span
                className={isSeen ? styles.doubleTickBlue : styles.doubleTickGray}
                title={isSeen ? "Seen by others" : "Delivered"}
              >
                <WPIconDoubleCheck size={14} />
              </span>
            )}
          </div>

          {/* WhatsApp Floating Corner Reaction Pill */}
          {reactionKeys.length > 0 && (
            <div style={{ display: "flex", gap: 3, position: "absolute", bottom: -9, [isMe ? "right" : "left"]: 6 }}>
              {reactionKeys.map((key) => {
                const count = reactions?.[key]?.length || 0;
                if (count === 0) return null;
                const hasReacted = reactions?.[key]?.includes(clientId);

                return (
                  <HoverCard key={key} openDelay={100}>
                    <HoverCard.Target>
                      <div
                        className={`${styles.reactionBadge} ${hasReacted ? styles.highlighted : ""}`}
                        onClick={() => handleReactionClick(key, id, timestamp)}
                      >
                        <span>{key}</span>
                        {count > 1 && <span className={styles.reactionCounter}>{count}</span>}
                      </div>
                    </HoverCard.Target>
                    <HoverCard.Dropdown className={styles.replyTooltip}>
                      {(reactions?.[key] || [])
                        .map((uId) => nameMap[uId] || "User")
                        .join(", ")}
                    </HoverCard.Dropdown>
                  </HoverCard>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const renderImageString = (
  input: string | undefined,
): React.ReactNode | null => {
  if (!input || input.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (!/\.(png|gif|webp|jpeg|jpg|heic|heif|jfif)$/i.test(parsed.pathname)) {
    return null;
  }
  return (
    <img
      style={{
        maxWidth: "100%",
        maxHeight: 240,
        borderRadius: 6,
        marginTop: 4,
        display: "block",
      }}
      src={parsed.toString()}
      alt="User uploaded media"
      referrerPolicy="no-referrer"
    />
  );
};
