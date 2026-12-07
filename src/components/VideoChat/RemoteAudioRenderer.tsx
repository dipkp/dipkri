import React, { useEffect, useRef, useState } from "react";
import { getOrCreateClientId } from "../../utils/utils";
import { ensureLoudspeaker } from "./SpeakerHelper";
import { audioEnhancer } from "../PlayerSettings/audioEnhancer";
import {
  getPlayerSettings,
  PLAYER_SETTINGS_CHANGED_EVENT,
} from "../PlayerSettings/playerSettings";

/**
 * Plays remote call audio and routes it through a Web Audio graph.
 *
 * Why: Android Chrome routes plain WebRTC audio through the "voice call" stream,
 * which comes out of the earpiece, and HTMLMediaElement.setSinkId() is not
 * available there. Feeding the same MediaStream into an AudioContext puts it on
 * the media stream instead, so it plays through the loudspeaker.
 *
 * The hidden <audio> element stays as a fallback for browsers where the context
 * cannot start yet (autoplay policy) — it is muted whenever the context runs so
 * the voice is never doubled.
 */
export const RemoteAudioRenderer: React.FC<{
  participants: User[];
}> = ({ participants }) => {
  const [streamVersion, setStreamVersion] = useState(0);
  const [ctxRunning, setCtxRunning] = useState(false);
  const selfId = getOrCreateClientId();

  const ctxRef = useRef<AudioContext | null>(null);
  const nodesRef = useRef<
    Map<
      string,
      {
        source: MediaStreamAudioSourceNode;
        analyser: AnalyserNode;
        stream: MediaStream;
      }
    >
  >(new Map());
  const [duckingEnabled, setDuckingEnabled] = useState(
    () => getPlayerSettings().smartAudioDucking,
  );

  useEffect(() => {
    const onSettingsChanged = () => {
      const enabled = getPlayerSettings().smartAudioDucking;
      setDuckingEnabled(enabled);
      if (!enabled) {
        audioEnhancer.setDucking(false);
      }
    };
    window.addEventListener(PLAYER_SETTINGS_CHANGED_EVENT, onSettingsChanged);
    return () => {
      window.removeEventListener(
        PLAYER_SETTINGS_CHANGED_EVENT,
        onSettingsChanged,
      );
    };
  }, []);

  const ensureContext = (): AudioContext => {
    if (!ctxRef.current) {
      const Ctor =
        window.AudioContext || (window as any).webkitAudioContext;
      ctxRef.current = new Ctor();
    }
    return ctxRef.current;
  };

  // Keep re-rendering when new streams arrive via dipkri-stream-update event.
  useEffect(() => {
    const handleStreamUpdate = () => {
      setStreamVersion((v) => v + 1);
    };
    window.addEventListener("dipkri-stream-update", handleStreamUpdate);

    return () => {
      window.removeEventListener("dipkri-stream-update", handleStreamUpdate);
    };
  }, []);

  // Browsers start an AudioContext suspended; resume it on the first gesture.
  useEffect(() => {
    const unlock = async () => {
      try {
        const ctx = ensureContext();
        await ctx.resume();
        const running = ctx.state === "running";
        setCtxRunning(running);
        if (running) {
          document.removeEventListener("pointerdown", unlock);
          document.removeEventListener("touchstart", unlock);
          document.removeEventListener("keydown", unlock);
        }
      } catch {
        setCtxRunning(false);
      }
    };

    if (ctxRef.current?.state === "running") {
      setCtxRunning(true);
      return;
    }

    document.addEventListener("pointerdown", unlock);
    document.addEventListener("touchstart", unlock);
    document.addEventListener("keydown", unlock);

    return () => {
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("touchstart", unlock);
      document.removeEventListener("keydown", unlock);
    };
  }, []);

  const remoteVideoUsers = (participants || []).filter(
    (p) => p.isVideoChat && p.id !== selfId,
  );
  const remoteVideoUsersRef = useRef(remoteVideoUsers);
  remoteVideoUsersRef.current = remoteVideoUsers;

  // Wire every remote stream into the context once it is running.
  useEffect(() => {
    if (!ctxRunning) return;
    const ctx = ensureContext();
    const nodes = nodesRef.current;
    const activeIds = new Set(remoteVideoUsers.map((u) => u.id));

    for (const user of remoteVideoUsers) {
      const stream = window.dipkri?.remoteStreams?.[user.id];
      if (!stream) continue;
      const existing = nodes.get(user.id);
      if (existing) {
        if (existing.stream === stream) continue;
        try {
          existing.source.disconnect();
          existing.analyser.disconnect();
        } catch { }
        nodes.delete(user.id);
      }
      try {
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        source.connect(ctx.destination);
        nodes.set(user.id, { source, analyser, stream });
      } catch (e) {
        console.warn("Remote audio routing failed:", e);
      }
    }

    // Drop nodes for people who left.
    for (const [id, entry] of nodes) {
      if (!activeIds.has(id)) {
        try {
          entry.source.disconnect();
          entry.analyser.disconnect();
        } catch { }
        nodes.delete(id);
      }
    }
  }, [ctxRunning, participants, streamVersion]);

  // U1 Smart Audio Ducking: monitor remote voice RMS and duck movie volume during speech.
  useEffect(() => {
    if (!ctxRunning || !duckingEnabled) {
      audioEnhancer.setDucking(false);
      return;
    }

    let lastSpeechAt = 0;
    let isDucking = false;
    const buf = new Uint8Array(128);

    const timer = window.setInterval(() => {
      const nodes = nodesRef.current;
      if (nodes.size === 0) {
        if (isDucking) {
          isDucking = false;
          audioEnhancer.setDucking(false);
        }
        return;
      }

      let maxRms = 0;
      for (const [id, { analyser }] of nodes.entries()) {
        const participant = remoteVideoUsersRef.current.find((u) => u.id === id);
        if (participant?.isMuted) continue;
        analyser.getByteTimeDomainData(buf);
        let sumSq = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / buf.length);
        if (rms > maxRms) maxRms = rms;
      }

      const now = Date.now();
      if (maxRms > 0.035) {
        lastSpeechAt = now;
        if (!isDucking) {
          isDucking = true;
          audioEnhancer.setDucking(true);
        }
      } else if (isDucking && now - lastSpeechAt > 800) {
        isDucking = false;
        audioEnhancer.setDucking(false);
      }
    }, 100);

    return () => {
      window.clearInterval(timer);
      audioEnhancer.setDucking(false);
    };
  }, [ctxRunning, duckingEnabled]);

  // Tear everything down when the call UI unmounts.
  useEffect(
    () => () => {
      nodesRef.current.forEach((entry) => {
        try {
          entry.source.disconnect();
          entry.analyser.disconnect();
        } catch { }
      });
      nodesRef.current.clear();
      audioEnhancer.setDucking(false);
      try {
        ctxRef.current?.close();
      } catch { }
      ctxRef.current = null;
    },
    [],
  );

  return (
    <div
      style={{
        position: "fixed",
        top: -9999,
        left: -9999,
        width: 1,
        height: 1,
        opacity: 0,
        pointerEvents: "none",
        zIndex: -1,
      }}
      aria-hidden="true"
    >
      {remoteVideoUsers.map((user) => {
        const stream = window.dipkri?.remoteStreams?.[user.id];
        return (
          <audio
            key={`remote-audio-${user.id}`}
            ref={(el) => {
              if (el && stream && el.srcObject !== stream) {
                el.srcObject = stream;
                el.play().then(() => {
                  // Desktop bonus: some browsers can target the speaker directly.
                  ensureLoudspeaker(el).catch(() => { });
                }).catch(() => {
                  const unlock = () => {
                    el.play().catch(() => { });
                    document.removeEventListener("click", unlock);
                    document.removeEventListener("touchstart", unlock);
                  };
                  document.addEventListener("click", unlock, { once: true });
                  document.addEventListener("touchstart", unlock, { once: true });
                });
              }
            }}
            autoPlay
            playsInline
            // Context carries the sound once running; avoid double audio.
            muted={ctxRunning}
          />
        );
      })}
    </div>
  );
};
