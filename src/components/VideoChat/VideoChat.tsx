import React from "react";
import { ActionIcon, Button } from "@mantine/core";
import { Socket } from "socket.io-client";

import {
  formatTimestamp,
  getOrCreateClientId,
  getColorForStringHex,
  getDefaultPicture,
  iceServers,
  softWhite,
} from "../../utils/utils";
import { UserMenu } from "../UserMenu/UserMenu";
import { MetadataContext } from "../../MetadataContext";
import {
  WPIconDotsVertical,
  WPIconMicrophone,
  WPIconScreenshare,
  WPIconVideo,
  WPIconVideoOff,
  WPIconClose,
} from "../Icons/CustomIcons";
import { warmSpeakerLookup, resetSpeakerCache } from "./SpeakerHelper";

interface VideoChatProps {
  socket: Socket;
  participants: User[];
  pictureMap: StringDict;
  nameMap: StringDict;
  tsMap: NumberDict;
  rosterUpdateTS: Number;
  hide?: boolean;
  owner: string | undefined;
  isHost?: boolean;
  getLeaderTime: () => number;
}

const ParticipantAvatar = ({
  src,
  name,
}: {
  src?: string;
  name?: string;
}) => {
  const [failed, setFailed] = React.useState(!src);
  const initials = (name || "U")
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase() || "U";

  if (failed || !src) {
    return (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#121217",
          color: "#f4f4f5",
          fontFamily: "'Inter', -apple-system, sans-serif",
          fontWeight: 600,
          fontSize: "clamp(18px, 4.5vw, 28px)",
          letterSpacing: "0.5px",
          userSelect: "none",
        }}
      >
        <div
          style={{
            width: "56%",
            height: "56%",
            borderRadius: "50%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "#1e1e26",
            border: "1px solid #202026",
            boxShadow: "none",
          }}
        >
          {initials}
        </div>
      </div>
    );
  }

  return (
    <img
      style={{
        width: "100%",
        height: "100%",
        objectFit: "cover",
        display: "block",
      }}
      src={src}
      alt={name || "User"}
      onError={() => setFailed(true)}
    />
  );
};

export class VideoChat extends React.Component<VideoChatProps> {
  static contextType = MetadataContext;
  declare context: React.ContextType<typeof MetadataContext>;

  socket = this.props.socket;
  private disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private mediaErrorTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTsRenderAt = 0;
  public state = {
    mediaError: "",
  };

  shouldComponentUpdate(nextProps: VideoChatProps, nextState: { mediaError: string }) {
    if (
      nextState.mediaError !== this.state.mediaError ||
      nextProps.participants !== this.props.participants ||
      nextProps.nameMap !== this.props.nameMap ||
      nextProps.pictureMap !== this.props.pictureMap ||
      nextProps.rosterUpdateTS !== this.props.rosterUpdateTS ||
      nextProps.socket !== this.props.socket ||
      nextProps.owner !== this.props.owner
    ) {
      return true;
    }
    if (nextProps.tsMap !== this.props.tsMap) {
      const now = Date.now();
      if (now - this.lastTsRenderAt >= 5000) {
        this.lastTsRenderAt = now;
        return true;
      }
      return false;
    }
    return true;
  }

  componentDidMount() {
    this.socket = this.props.socket;
    this.props.socket?.on("signal", this.handleSignal);
    if (typeof window !== "undefined") {
      window.addEventListener("dipkri-stream-update", this.handleStreamUpdate);
    }
    if (window.dipkri.ourStream) {
      this.updateWebRTC();
    }
  }

  retryAttempts = new Map<string, number>();
  private signalQueues = new Map<string, Promise<void>>();
  private forceOfferPeers = new Set<string>();
  private trackCleanups = new Map<string, Array<() => void>>();

  // Shared peer connection cleanup helper - nullifies handlers before closing
  cleanupPeerConnection = (id: string, keepRetry = false) => {
    const pc = window.dipkri.videoPCs[id];
    if (!pc) return;

    // Nullify all handlers BEFORE closing to prevent firing during teardown
    pc.onicecandidate = null;
    pc.ontrack = null;
    pc.onnegotiationneeded = null;
    pc.oniceconnectionstatechange = null;
    pc.onconnectionstatechange = null;
    pc.onsignalingstatechange = null;

    const dTimer = this.disconnectTimers.get(id);
    if (dTimer) {
      clearTimeout(dTimer);
      this.disconnectTimers.delete(id);
    }
    if (!keepRetry) {
      const rTimer = this.retryTimers.get(id);
      if (rTimer) {
        clearTimeout(rTimer);
        this.retryTimers.delete(id);
      }
    }

    const cleanups = this.trackCleanups.get(id);
    if (cleanups) {
      cleanups.forEach((fn) => {
        try { fn(); } catch { }
      });
      this.trackCleanups.delete(id);
    }

    // Stop all remote stream tracks
    const remoteStreams = window.dipkri.remoteStreams || {};
    const remoteStream = remoteStreams[id];
    if (remoteStream) {
      remoteStream.getTracks().forEach((track) => track.stop());
      delete (window.dipkri.remoteStreams || {})[id];
    }

    // Clear video ref srcObject
    if (window.dipkri.videoRefs?.[id]) {
      window.dipkri.videoRefs[id].srcObject = null;
      delete window.dipkri.videoRefs[id];
    }

    // Close the peer connection
    try {
      pc.close();
    } catch (e) {
      console.warn("[VideoChat] Peer close warning:", e);
    }

    // Clean up maps
    delete window.dipkri.videoPCs[id];
    if (!keepRetry) {
      this.retryAttempts.delete(id);
    }
  };

  componentWillUnmount() {
    this.props.socket?.off("signal", this.handleSignal);
    this.socket?.off("signal", this.handleSignal);
    if (typeof window !== "undefined") {
      window.removeEventListener("dipkri-stream-update", this.handleStreamUpdate);
    }
    if (this.mediaErrorTimer) {
      clearTimeout(this.mediaErrorTimer);
      this.mediaErrorTimer = null;
    }
    this.disconnectTimers.forEach((t) => clearTimeout(t));
    this.disconnectTimers.clear();
    this.retryTimers.forEach((t) => clearTimeout(t));
    this.retryTimers.clear();
    this.signalQueues.clear();
    this.forceOfferPeers.clear();
    this.trackCleanups.forEach((fns) => fns.forEach((fn) => { try { fn(); } catch { } }));
    this.trackCleanups.clear();
    this.retryTimers.clear();
    // Only tear down our camera/mic and peer connections when leaving the room,
    // NOT when switching between mobile and desktop responsive VideoChat instances.
    if ((window as any).__dipkriLeavingRoom) {
      const ourStream = window.dipkri.ourStream;
      if (ourStream) {
        ourStream.getTracks().forEach((track) => track.stop());
        window.dipkri.ourStream = undefined;
        try {
          (this.props.socket || this.socket)?.emit("CMD:leaveVideo");
        } catch { }
      }
      Object.keys(window.dipkri.videoPCs).forEach((key) => {
        this.cleanupPeerConnection(key);
      });
      if (window.dipkri.remoteStreams) {
        window.dipkri.remoteStreams = {};
      }
    }
  }

  handleStreamUpdate = () => {
    this.forceUpdate();
  };

  componentDidUpdate(prevProps: VideoChatProps) {
    if (this.props.socket && this.props.socket !== prevProps.socket) {
      prevProps.socket?.off("signal", this.handleSignal);
      this.socket = this.props.socket;
      this.props.socket.on("signal", this.handleSignal);
    }
    if (
      this.props.rosterUpdateTS !== prevProps.rosterUpdateTS ||
      this.props.participants !== prevProps.participants
    ) {
      this.updateWebRTC();
    }
  }

  emitUserMute = () => {
    (this.props.socket || this.socket)?.emit("CMD:userMute", {
      isMuted: !this.getAudioWebRTC(),
    });
  };

  handleSignal = (data: any) => {
    const msg = data?.msg;
    const from = data?.from;
    const selfId = getOrCreateClientId();
    if (!msg || !from || from === selfId) return;

    const prev = this.signalQueues.get(from) || Promise.resolve();
    const next = prev
      .then(() => this.processSignal(from, msg, selfId))
      .catch((err) => {
        console.warn("VideoChat signal queue error for", from, err);
      });
    this.signalQueues.set(from, next);
    return next;
  };

  private processSignal = async (from: string, msg: any, selfId: string) => {
    let pc: RTCPeerConnection | undefined = window.dipkri.videoPCs[from];
    if (!pc || pc.connectionState === "closed" || pc.connectionState === "failed") {
      if (pc) {
        this.cleanupPeerConnection(from, true);
      }
      pc = this.createPeerConnection(from);
    }
    if (!pc) return;

    if (msg.ice !== undefined) {
      try {
        if (!msg.ice || (!msg.ice.candidate && msg.ice.candidate !== "")) {
          return;
        }
        if (pc.remoteDescription && pc.remoteDescription.type) {
          await pc.addIceCandidate(new RTCIceCandidate(msg.ice));
        } else {
          if (!(pc as any)._iceQueue) (pc as any)._iceQueue = [];
          (pc as any)._iceQueue.push(msg.ice);
        }
      } catch (e) {
        console.warn("VideoChat addIceCandidate error:", e);
      }
    } else if (msg.sdp && msg.sdp.type === "offer") {
      try {
        // Ensure our local tracks are attached so the answer includes our outgoing video/audio
        if (window.dipkri.ourStream) {
          const senders = pc.getSenders();
          let added = false;
          window.dipkri.ourStream.getTracks().forEach((track) => {
            if (!senders.some((s) => s.track === track)) {
              try {
                pc!.addTrack(track, window.dipkri.ourStream!);
                added = true;
              } catch (e) { }
            }
          });
          if (added) {
            this.applyWebcamBitrateCap(pc);
          }
        }

        const isPolite = selfId > from;
        const isCollision = pc.signalingState !== "stable";
        if (isCollision && !isPolite) {
          return;
        }

        if (isCollision && isPolite) {
          try {
            await pc.setLocalDescription({ type: "rollback" } as any);
          } catch (e) {
            console.warn("VideoChat rollback failed for", from, e);
            return;
          }
        }

        await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));

        if ((pc as any)._iceQueue && (pc as any)._iceQueue.length > 0) {
          for (const cand of (pc as any)._iceQueue) {
            try {
              if (cand && (cand.candidate || cand.candidate === "")) {
                await pc.addIceCandidate(new RTCIceCandidate(cand));
              }
            } catch (e) { }
          }
          delete (pc as any)._iceQueue;
        }

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.sendSignal(from, { sdp: pc.localDescription });
      } catch (err) {
        console.error("VideoChat error handling offer from", from, err);
      }
    } else if (msg.sdp && msg.sdp.type === "answer") {
      try {
        if (pc.signalingState === "have-local-offer") {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          if ((pc as any)._iceQueue && (pc as any)._iceQueue.length > 0) {
            for (const cand of (pc as any)._iceQueue) {
              try {
                if (cand && (cand.candidate || cand.candidate === "")) {
                  await pc.addIceCandidate(new RTCIceCandidate(cand));
                }
              } catch (e) { }
            }
            delete (pc as any)._iceQueue;
          }
        }
      } catch (err) {
        console.error("VideoChat error handling answer from", from, err);
      }
    }
  };

  setupWebRTC = async () => {
    if (window.dipkri.ourStream) {
      // Already in the call — a second join would leak the first capture.
      return;
    }

    let stream: MediaStream | undefined;
    try {
      stream = await navigator?.mediaDevices?.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: {
          width: { ideal: 480, max: 640 },
          height: { ideal: 360, max: 480 },
          frameRate: { ideal: 18, max: 24 },
        },
      });
    } catch (e) {
      console.warn("Camera+Mic request failed, falling back to audio only:", e);
      try {
        stream = await navigator?.mediaDevices?.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
      } catch (err) {
        console.warn("Microphone request also failed:", err);
      }
    }

    if (!stream) {
      this.setState({
        mediaError:
          "Camera and microphone are blocked. Allow access in site settings, then press Join again.",
      });
      if (this.mediaErrorTimer) clearTimeout(this.mediaErrorTimer);
      this.mediaErrorTimer = setTimeout(() => {
        this.setState({ mediaError: "" });
      }, 6000);
      return;
    }

    window.dipkri.ourStream = stream;
    warmSpeakerLookup();
    (this.props.socket || this.socket)?.emit("CMD:joinVideo");
    this.emitUserMute();

    const selfId = getOrCreateClientId();
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("dipkri-stream-update", {
          detail: { id: selfId, stream },
        }),
      );
    }
    this.updateWebRTC();
    this.forceUpdate();
  };

  stopWebRTC = () => {
    const ourStream = window.dipkri.ourStream;
    const videoPCs = window.dipkri.videoPCs;
    if (ourStream) {
      ourStream.getTracks().forEach((track) => track.stop());
    }
    window.dipkri.ourStream = undefined;
    // Clear cached speaker deviceId so a future rejoin re-enumerates devices
    // (the OS may have changed routing while the call was active).
    resetSpeakerCache();
    this.retryAttempts.clear();
    Object.keys(videoPCs).forEach((key) => {
      this.cleanupPeerConnection(key);
    });
    if (window.dipkri.remoteStreams) {
      Object.keys(window.dipkri.remoteStreams).forEach((key) => {
        const s = window.dipkri.remoteStreams![key];
        s?.getTracks().forEach((t) => t.stop());
        const el = window.dipkri.videoRefs[key];
        if (el) el.srcObject = null;
        delete window.dipkri.remoteStreams![key];
      });
    }
    (this.props.socket || this.socket)?.emit("CMD:leaveVideo");

    const selfId = getOrCreateClientId();
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("dipkri-stream-update", {
          detail: { id: selfId, stream: null },
        }),
      );
    }
    this.forceUpdate();
  };

  toggleVideoWebRTC = () => {
    const ourStream = window.dipkri.ourStream;
    if (ourStream && ourStream.getVideoTracks()[0]) {
      const track = ourStream.getVideoTracks()[0];
      track.enabled = !track.enabled;
    }
    const selfId = getOrCreateClientId();
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("dipkri-stream-update", {
          detail: { id: selfId, stream: ourStream },
        }),
      );
    }
    this.forceUpdate();
  };

  getVideoWebRTC = () => {
    const ourStream = window.dipkri.ourStream;
    return Boolean(ourStream && ourStream.getVideoTracks()[0]?.enabled);
  };

  toggleAudioWebRTC = () => {
    const ourStream = window.dipkri.ourStream;
    if (ourStream && ourStream.getAudioTracks()[0]) {
      const track = ourStream.getAudioTracks()[0];
      track.enabled = !track.enabled;
    }
    this.emitUserMute();
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("dipkri-stream-update", {
          detail: { id: getOrCreateClientId(), stream: ourStream || null },
        }),
      );
    }
    this.forceUpdate();
  };

  getAudioWebRTC = () => {
    const ourStream = window.dipkri.ourStream;
    return Boolean(
      ourStream &&
      ourStream.getAudioTracks()[0] &&
      ourStream.getAudioTracks()[0].enabled,
    );
  };

  createPeerConnection = (id: string): RTCPeerConnection | undefined => {
    const selfId = getOrCreateClientId();
    if (id === selfId) return undefined;
    const ourStream = window.dipkri.ourStream;
    const videoPCs = window.dipkri.videoPCs;
    const videoRefs = window.dipkri.videoRefs;

    const pc = new RTCPeerConnection({ iceServers: iceServers() });
    videoPCs[id] = pc;

    if (ourStream) {
      ourStream.getTracks().forEach((track) => {
        try {
          pc.addTrack(track, ourStream);
        } catch (e) { }
      });
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendSignal(id, {
          ice: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate,
        });
      }
    };

    pc.ontrack = (event: RTCTrackEvent) => {
      if (!window.dipkri.remoteStreams) {
        window.dipkri.remoteStreams = {};
      }
      let stream = window.dipkri.remoteStreams[id];
      if (!stream) {
        stream = event.streams && event.streams[0] ? event.streams[0] : new MediaStream();
        window.dipkri.remoteStreams[id] = stream;
      }
      if (!stream.getTracks().includes(event.track)) {
        stream.addTrack(event.track);
      }

      const notifyTrackChange = () => {
        if (videoRefs[id]) {
          if (videoRefs[id].srcObject !== stream) {
            videoRefs[id].srcObject = stream;
          }
          videoRefs[id].play().catch(() => { });
        }
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("dipkri-stream-update", {
              detail: { id, stream },
            }),
          );
        }
        this.forceUpdate();
      };

      event.track.addEventListener("unmute", notifyTrackChange);
      event.track.addEventListener("mute", notifyTrackChange);
      event.track.addEventListener("ended", notifyTrackChange);
      const list = this.trackCleanups.get(id) || [];
      const trackRef = event.track;
      list.push(() => {
        trackRef.removeEventListener("unmute", notifyTrackChange);
        trackRef.removeEventListener("mute", notifyTrackChange);
        trackRef.removeEventListener("ended", notifyTrackChange);
      });
      this.trackCleanups.set(id, list);

      notifyTrackChange();
    };

    // Adding a track after the first negotiation (e.g. camera enabled after an
    // audio-only join) needs a fresh offer; without this the peer never sees video.
    pc.onnegotiationneeded = async () => {
      try {
        if (!pc.currentRemoteDescription) return; // initial offer is sent by updateWebRTC
        if (pc.signalingState !== "stable") return;
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        this.sendSignal(id, { sdp: pc.localDescription });
      } catch (err) {
        console.warn("VideoChat renegotiation failed for", id, err);
      }
    };

    const clearDisconnectTimer = () => {
      const existing = this.disconnectTimers.get(id);
      if (existing) {
        clearTimeout(existing);
        this.disconnectTimers.delete(id);
      }
    };

    let retryScheduled = false;
    const scheduleIceRetry = () => {
      if (retryScheduled || this.retryTimers.has(id)) return;
      retryScheduled = true;
      clearDisconnectTimer();
      this.cleanupPeerConnection(id, true);
      const attempt = (this.retryAttempts.get(id) || 0) + 1;
      this.retryAttempts.set(id, attempt);
      if (attempt > 4) return;
      const delay = Math.min(2000 * attempt, 15000);
      const t = setTimeout(() => {
        this.retryTimers.delete(id);
        this.forceOfferPeers.add(id);
        this.updateWebRTC();
      }, delay);
      this.retryTimers.set(id, t);
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === "connected" || pc.iceConnectionState === "completed") {
        clearDisconnectTimer();
        this.retryAttempts.delete(id);
        return;
      }
      if (pc.iceConnectionState === "disconnected") {
        clearDisconnectTimer();
        const t = setTimeout(() => {
          this.disconnectTimers.delete(id);
          if (pc.iceConnectionState === "disconnected") {
            // restartIce() may not be supported (e.g., Safari); fall back to recreate
            if (typeof pc.restartIce === "function") {
              try {
                pc.restartIce();
              } catch { }
            } else {
              // Fallback: tear down and recreate the peer connection
              this.cleanupPeerConnection(id, true);
              this.forceOfferPeers.add(id);
              this.updateWebRTC();
            }
          }
        }, 4000);
        this.disconnectTimers.set(id, t);
        return;
      }
      if (pc.iceConnectionState === "failed") {
        clearDisconnectTimer();
        scheduleIceRetry();
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") {
        clearDisconnectTimer();
      } else if (pc.connectionState === "failed") {
        scheduleIceRetry();
      }
    };

    return pc;
  };

  applyWebcamBitrateCap = async (pc: RTCPeerConnection) => {
    try {
      for (const sender of pc.getSenders()) {
        if (sender.track?.kind !== "video") continue;
        try {
          const params = sender.getParameters();
          if (!params.encodings || params.encodings.length === 0) {
            params.encodings = [{}];
          }
          params.encodings[0].maxBitrate = 400_000;
          params.encodings[0].maxFramerate = 24;
          await sender.setParameters(params);
        } catch { }
      }
    } catch { }
  };

  updateWebRTC = () => {
    const ourStream = window.dipkri.ourStream;
    const videoPCs = window.dipkri.videoPCs;
    const videoRefs = window.dipkri.videoRefs;
    if (!ourStream) {
      return;
    }
    const selfId = getOrCreateClientId();

    const clientIds = new Set(
      this.props.participants.filter((p) => p.isVideoChat).map((p) => p.id),
    );
    Object.entries(videoPCs).forEach(([key, value]) => {
      if (!clientIds.has(key)) {
        this.cleanupPeerConnection(key);
      }
    });

    this.props.participants.forEach((user) => {
      const id = user.id;
      if (!user.isVideoChat || id === selfId) {
        return;
      }
      let pc: RTCPeerConnection | undefined = videoPCs[id];
      if (!pc || pc.connectionState === "closed" || pc.connectionState === "failed") {
        if (pc) {
          this.cleanupPeerConnection(id, true);
        }
        pc = this.createPeerConnection(id);
        if (pc) {
          this.applyWebcamBitrateCap(pc);
        }
      } else if (ourStream && pc) {
        const senders = pc.getSenders();
        let addedTrack = false;
        ourStream.getTracks().forEach((track) => {
          if (!senders.some((s) => s.track === track)) {
            try {
              pc!.addTrack(track, ourStream);
              addedTrack = true;
            } catch (e) { }
          }
        });
        if (addedTrack) {
          this.applyWebcamBitrateCap(pc);
        }
      }
      if (!pc) return;

      const isForcedOffer = this.forceOfferPeers.has(id);
      const isOfferer = selfId < id || isForcedOffer;
      if (isOfferer && pc.signalingState === "stable" && !pc.currentRemoteDescription) {
        this.forceOfferPeers.delete(id);
        const sendOffer = async () => {
          try {
            if (pc.signalingState !== "stable") return;
            const offer = await pc.createOffer();
            if (pc.signalingState !== "stable") return;
            await pc.setLocalDescription(offer);
            this.sendSignal(id, { sdp: pc.localDescription });
          } catch (e) {
            console.warn("VideoChat createOffer failed for", id, e);
          }
        };
        sendOffer();
      }
    });
  };

  sendSignal = async (to: string, data: any) => {
    (this.props.socket || this.socket)?.emit("signal", { to, msg: data });
  };

  render() {
    const { participants, pictureMap, nameMap, tsMap, socket, owner, isHost } =
      this.props;
    const canModerate = Boolean(isHost || (owner && owner === this.context.user?.uid));
    const ourStream = window.dipkri.ourStream;
    const videoRefs = window.dipkri.videoRefs;
    const selfId = getOrCreateClientId();
    return (
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, 1fr)",
          gap: "10px",
          padding: "8px",
          width: "100%",
          boxSizing: "border-box",
        }}
      >
        {this.state.mediaError && (
          <div
            style={{
              gridColumn: "1 / -1",
              background: "#121217",
              border: "1px solid #d4d4d8",
              color: "#FAFAFA",
              borderRadius: 8,
              padding: "8px 10px",
              fontSize: 12,
            }}
          >
            {this.state.mediaError}
          </div>
        )}
        {participants.map((p) => {
          const isSelf = p.id === selfId;
          const isUserInVideo = p.isVideoChat;
          return (
            <div
              key={p.id}
              style={{
                position: "relative",
                width: "100%",
                aspectRatio: "1 / 1",
                borderRadius: "12px",
                overflow: "hidden",
                background: "#121217",
                border: isSelf
                  ? "2px solid #d4d4d8"
                  : "1px solid #202026",
                boxShadow: "none",
              }}
            >
              {/* Top-Right User Admin Menu & Host Kick */}
              {canModerate && !isSelf && (
                <div
                  style={{
                    position: "absolute",
                    right: 6,
                    top: 6,
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                    zIndex: 3,
                  }}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      socket.emit("CMD:kickUser", { userToBeKicked: p.id });
                    }}
                    title={`Kick ${nameMap[p.id] || "user"}`}
                    style={{
                      background: "rgba(248, 113, 113, 0.08)",
                      border: "1px solid rgba(248, 113, 113, 0.3)",
                      color: "#fca5a5",
                      borderRadius: 6,
                      padding: "2px 7px",
                      fontSize: 10.5,
                      fontWeight: 600,
                      cursor: "pointer",
                      lineHeight: 1.4,
                    }}
                  >
                    Kick
                  </button>
                  <UserMenu
                    displayName={nameMap[p.id] || p.id}
                    disabled={!canModerate}
                    socket={socket}
                    userToManage={p.id}
                    trigger={
                      <WPIconDotsVertical
                        style={{
                          cursor: "pointer",
                          color: softWhite,
                        }}
                      />
                    }
                  />
                </div>
              )}

              {/* Action Buttons / Track Status Badges */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "4px",
                  position: "absolute",
                  top: 6,
                  left: 6,
                  zIndex: 3,
                }}
              >
                {!ourStream && isSelf && (
                  <ActionIcon
                    size={24}
                    color="gray"
                    radius="xl"
                    onClick={this.setupWebRTC}
                    title="Join Video Call"
                  >
                    <WPIconVideo size={13} />
                  </ActionIcon>
                )}
                {ourStream && isSelf && (
                  <ActionIcon
                    size={24}
                    color="gray"
                    radius="xl"
                    onClick={this.stopWebRTC}
                    title="Leave Video Call"
                  >
                    <WPIconClose size={13} />
                  </ActionIcon>
                )}
                {ourStream && isSelf && (
                  <>
                    <ActionIcon
                      size={24}
                      radius="xl"
                      color={this.getVideoWebRTC() ? "green" : "red"}
                      variant="filled"
                      onClick={this.toggleVideoWebRTC}
                      title={
                        this.getVideoWebRTC()
                          ? "Turn Video Off"
                          : "Turn Video On"
                      }
                    >
                      <WPIconVideo size={13} />
                    </ActionIcon>
                    <ActionIcon
                      size={24}
                      radius="xl"
                      color={this.getAudioWebRTC() ? "green" : "red"}
                      variant="filled"
                      onClick={this.toggleAudioWebRTC}
                      title={this.getAudioWebRTC() ? "Mute Mic" : "Unmute Mic"}
                    >
                      <WPIconMicrophone size={13} />
                    </ActionIcon>
                  </>
                )}
                {!isSelf && (
                  <>
                    {isUserInVideo && <WPIconVideo size={14} color={softWhite} />}
                    {isUserInVideo && (
                      <WPIconMicrophone
                        size={14}
                        color={p.isMuted ? "#d4d4d8" : "#10b981"}
                      />
                    )}
                  </>
                )}
                {p.isScreenShare && (
                  <WPIconScreenshare size={14} color="#06b6d4" />
                )}
              </div>

              {/* Bottom Name & Timestamp Overlay */}
              <div
                style={{
                  position: "absolute",
                  bottom: 0,
                  left: 0,
                  width: "100%",
                  background:
                    "linear-gradient(to top, rgba(9, 10, 15, 0.95), transparent)",
                  padding: "8px 6px 4px",
                  color: "var(--text-primary, #F0F0F5)",
                  fontSize: "11px",
                  fontWeight: 600,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  zIndex: 2,
                }}
              >
                <div
                  title={nameMap[p.id] || p.id}
                  style={{
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    maxWidth: "70%",
                  }}
                >
                  {nameMap[p.id] || p.id} {isSelf ? "(You)" : ""}
                </div>
                <div
                  style={{
                    color: "var(--text-secondary, #9CA3AF)",
                    fontSize: "10px",
                  }}
                >
                  {tsMap[p.id] && tsMap[p.id] > 0 ? formatTimestamp(tsMap[p.id]) : "—"}
                </div>
              </div>

              {/* Live Video Element or Avatar Picture (Freeze-free) */}
              {(isSelf
                ? Boolean(ourStream && this.getVideoWebRTC())
                : Boolean(
                  isUserInVideo &&
                  window.dipkri?.remoteStreams?.[p.id]?.getVideoTracks()?.length &&
                  window.dipkri.remoteStreams[p.id].getVideoTracks()[0].enabled &&
                  window.dipkri.remoteStreams[p.id].getVideoTracks()[0].readyState === "live",
                )) ? (
                <video
                  ref={(el) => {
                    if (el) {
                      videoRefs[p.id] = el;
                      const targetStream = isSelf
                        ? ourStream
                        : window.dipkri?.remoteStreams?.[p.id];
                      if (targetStream && el.srcObject !== targetStream) {
                        el.srcObject = targetStream;
                        el.play().catch(() => { });
                      }
                    }
                  }}
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    display: "block",
                    transform: isSelf ? "scaleX(-1)" : undefined,
                  }}
                  autoPlay
                  playsInline
                  // Remote audio is handled by RemoteAudioRenderer so <video> stays muted and never gets autoplay-blocked
                  muted
                  data-id={p.id}
                />
              ) : (
                <div style={{ position: "relative", width: "100%", height: "100%" }}>
                  <ParticipantAvatar
                    src={
                      pictureMap[p.id] ||
                      getDefaultPicture(
                        nameMap[p.id],
                        getColorForStringHex(p.id),
                      )
                    }
                    name={nameMap[p.id]}
                  />
                  {((isSelf && ourStream && !this.getVideoWebRTC()) ||
                    (!isSelf && isUserInVideo)) && (
                      <div
                        style={{
                          position: "absolute",
                          top: "50%",
                          left: "50%",
                          transform: "translate(-50%, -50%)",
                          background: "rgba(0, 0, 0, 0.7)",
                          backdropFilter: "blur(8px)",
                          borderRadius: "9999px",
                          padding: "5px 12px",
                          display: "flex",
                          alignItems: "center",
                          gap: "6px",
                          color: "#e4e4e7",
                          fontSize: "11px",
                          fontWeight: 600,
                          border: "1px solid rgba(255, 255, 255, 0.16)",
                        }}
                      >
                        <WPIconVideoOff size={13} />
                        <span>Camera Off</span>
                      </div>
                    )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }
}
