import { default as toWebVTT } from "srt-webvtt";
import { Player } from "./Player";
import { getSubPrefs } from "../PlayerSettings/playerSettings";
import { withStreamKey } from "../../utils/streamAuth";

export class HTML implements Player {
  elId: string;
  private knownDuration: number = 0;
  private streamOffset: number = 0;
  constructor(elId: string) {
    this.elId = elId;
  }

  setKnownDuration = (duration: number) => {
    this.knownDuration =
      typeof duration === "number" && Number.isFinite(duration) && duration > 0
        ? duration
        : 0;
  };

  getKnownDuration = (): number => {
    return this.knownDuration;
  };

  getVideoEl = (): HTMLVideoElement => {
    return document.getElementById(this.elId) as HTMLVideoElement;
  };

  getStreamOffset = (): number => {
    return this.streamOffset;
  };

  getCurrentTime = () => {
    return this.streamOffset + (this.getVideoEl()?.currentTime ?? 0);
  };

  getDuration = () => {
    const elDur = this.getVideoEl()?.duration ?? 0;
    if (Number.isFinite(elDur) && elDur > 0) {
      return Math.max(elDur, this.knownDuration);
    }
    return this.knownDuration > 0 ? this.knownDuration : elDur;
  };
  isMuted = () => {
    const auxAudio = typeof document !== "undefined" ? (document.getElementById("dipkriAuxAudio") as HTMLAudioElement) : null;
    if (auxAudio && auxAudio.hasAttribute("src") && Boolean(auxAudio.getAttribute("src"))) {
      return auxAudio.muted;
    }
    return this.getVideoEl()?.muted ?? false;
  };

  isSubtitled = () => {
    return this.getSubtitleMode() === "showing";
  };

  getPlaybackRate = (): number => {
    return this.getVideoEl()?.playbackRate ?? 1;
  };

  setPlaybackRate = (rate: number) => {
    if (this.getVideoEl()) {
      this.getVideoEl().playbackRate = rate;
    }
  };

  private currentMediaBlobUrl: string | null = null;

  setMediaBlobUrl = (blobUrl: string | null) => {
    const prev = this.currentMediaBlobUrl;
    this.currentMediaBlobUrl = blobUrl;
    if (prev && prev !== blobUrl) {
      try {
        URL.revokeObjectURL(prev);
      } catch {}
    }
  };

  resetMediaElement = () => {
    const leftVideo = this.getVideoEl();
    if (!leftVideo) return;
    try {
      leftVideo.pause();
    } catch {}
    if (leftVideo.srcObject) {
      leftVideo.srcObject = null;
    }
    leftVideo.removeAttribute("src");
    leftVideo.load();
    this.setMediaBlobUrl(null);
  };

  setSrcAndTime = async (src: string, time: number, forceReload = false) => {
    const ssMatch = String(src || "").match(/[&?]ss=([\d.]+)/);
    this.streamOffset = ssMatch ? parseFloat(ssMatch[1]) || 0 : 0;
    const leftVideo = this.getVideoEl();
    if (leftVideo) {
      if (leftVideo.srcObject) {
        leftVideo.srcObject = null;
      }
      let absoluteSrc = src;
      if (typeof window !== "undefined" && src) {
        try {
          absoluteSrc = new URL(src, window.location.href).href;
        } catch {}
      }
      const hasError = Boolean(leftVideo.error);
      if (forceReload || hasError || (leftVideo.src !== absoluteSrc && leftVideo.currentSrc !== absoluteSrc)) {
        try {
          leftVideo.pause();
        } catch {}
        leftVideo.removeAttribute("src");
        leftVideo.load();
        if (src) {
          leftVideo.src = src;
          leftVideo.load();
        }
        if (!src.startsWith("blob:")) {
          this.setMediaBlobUrl(null);
        }
      }
      const relativeTime = Math.max(0, time - this.streamOffset);
      if (typeof time === "number" && relativeTime > 0.5) {
        const applyTime = () => {
          try {
            if (Math.abs(leftVideo.currentTime - relativeTime) > 0.5) {
              leftVideo.currentTime = relativeTime;
            }
          } catch {}
        };
        if (leftVideo.readyState >= 1) {
          applyTime();
        } else {
          leftVideo.addEventListener("loadedmetadata", applyTime, { once: true });
          leftVideo.addEventListener("canplay", applyTime, { once: true });
        }
      }
    }
  };

  playVideo = async () => {
    const video = this.getVideoEl();
    if (video) {
      try {
        await video.play();
      } catch (err: any) {
        if (err?.name === "NotAllowedError") {
          throw err;
        }
        console.warn("HTML playVideo error:", err);
      }
    }
  };

  pauseVideo = () => {
    if (this.getVideoEl()) {
      this.getVideoEl().pause();
    }
  };

  seekVideo = (time: number) => {
    const leftVideo = this.getVideoEl();
    const targetTime = Math.max(0, time - this.streamOffset);
    if (leftVideo && typeof targetTime === "number" && Number.isFinite(targetTime)) {
      try {
        if (leftVideo.readyState >= 1) {
          leftVideo.currentTime = targetTime;
        } else {
          leftVideo.addEventListener(
            "loadedmetadata",
            () => {
              try {
                leftVideo.currentTime = targetTime;
              } catch {}
            },
            { once: true },
          );
        }
      } catch (e) {
        console.warn("HTML seekVideo error:", e);
      }
    }
  };

  shouldPlay = () => {
    const leftVideo = this.getVideoEl();
    return Boolean(leftVideo?.paused || leftVideo?.ended);
  };

  setMute = (muted: boolean) => {
    const auxAudio = typeof document !== "undefined" ? (document.getElementById("dipkriAuxAudio") as HTMLAudioElement) : null;
    const hasAuxAudio = Boolean(auxAudio && auxAudio.hasAttribute("src") && auxAudio.getAttribute("src"));

    const leftVideo = this.getVideoEl();
    if (leftVideo) {
      if (hasAuxAudio) {
        // Keep main video track silenced while alternate audio track is selected
        leftVideo.muted = true;
      } else {
        leftVideo.muted = muted;
      }
    }
    const audio = document.getElementById("iPhoneAudio") as HTMLAudioElement;
    if (audio) {
      audio.muted = muted;
    }
    if (auxAudio) {
      auxAudio.muted = muted;
    }
  };

  setVolume = (volume: number) => {
    if (this.getVideoEl()) {
      this.getVideoEl().volume = volume;
    }
    const audio = document.getElementById("iPhoneAudio") as HTMLAudioElement;
    if (audio) {
      audio.volume = volume;
    }
    const auxAudio = typeof document !== "undefined" ? (document.getElementById("dipkriAuxAudio") as HTMLAudioElement) : null;
    if (auxAudio) {
      auxAudio.volume = volume;
    }
  };

  getVolume = (): number => {
    const auxAudio = typeof document !== "undefined" ? (document.getElementById("dipkriAuxAudio") as HTMLAudioElement) : null;
    if (auxAudio && auxAudio.hasAttribute("src") && Boolean(auxAudio.getAttribute("src"))) {
      return auxAudio.volume;
    }
    return this.getVideoEl()?.volume ?? 1;
  };

  private subtitleMode: TextTrackMode = "showing";

  setSubtitleMode = (
    mode?: TextTrackMode,
    trackIndexOrLang?: number | string,
  ) => {
    this.subtitleMode = mode || "hidden";
    const video = this.getVideoEl();
    if (!video || !video.textTracks) return;
    const tracks = video.textTracks;
    const targetIdx = typeof trackIndexOrLang === "number" ? trackIndexOrLang : 0;
    for (let i = 0; i < tracks.length; i++) {
      if (mode === "showing") {
        // Set to "hidden" so cues are loaded into memory for LiveCaptions to render,
        // without the browser rendering an ugly duplicate native cue overlay.
        tracks[i].mode = i === targetIdx ? "hidden" : "disabled";
      } else {
        tracks[i].mode = "disabled";
      }
    }
  };

  getSubtitleMode = (): TextTrackMode => {
    return this.subtitleMode;
  };

  isReady = () => {
    return Boolean(this.getVideoEl());
  };

  clearState = () => {
    this.subtitleLoadGen++;
    this.knownDuration = 0;
    this.streamOffset = 0;
    if (this.currentSubtitleBlobUrl) {
      try {
        URL.revokeObjectURL(this.currentSubtitleBlobUrl);
      } catch {}
      this.currentSubtitleBlobUrl = null;
    }
    const leftVideo = this.getVideoEl();
    if (!leftVideo) {
      return;
    }

    // Clean up any active MSE streaming engines first
    if (typeof window !== "undefined" && (window as any).dipkri) {
      if ((window as any).dipkri.hls) {
        try {
          (window as any).dipkri.hls.destroy();
        } catch {}
        (window as any).dipkri.hls = undefined;
      }
      if ((window as any).dipkri.dash) {
        try {
          (window as any).dipkri.dash.destroy();
        } catch {}
        (window as any).dipkri.dash = undefined;
      }
    }

    // Clear src and srcObject without assigning .src = "" (which resolves to window.location.href)
    leftVideo.removeAttribute("src");
    leftVideo.srcObject = null;

    // Clear subtitles
    this.setSubtitleMode("hidden");
    const oldTracks = leftVideo.querySelectorAll("track");
    oldTracks.forEach((t) => t.remove());
  };

  private currentSubtitleBlobUrl: string | null = null;
  private subtitleLoadGen = 0;

  loadSubtitles = async (src: string) => {
    const gen = ++this.subtitleLoadGen;
    const leftVideo = this.getVideoEl();
    if (!leftVideo) {
      return;
    }
    if (this.currentSubtitleBlobUrl) {
      try {
        URL.revokeObjectURL(this.currentSubtitleBlobUrl);
      } catch (e) {
        console.warn("[HTML Player] Subtitle blob revoke warning:", e);
      }
      this.currentSubtitleBlobUrl = null;
    }
    // Remove existing track elements safely
    const oldTracks = leftVideo.querySelectorAll("track");
    oldTracks.forEach((t) => t.remove());

    if (Boolean(src)) {
      let subtitleSrc = src;
      if (subtitleSrc) {
        try {
          if (subtitleSrc.includes("/streamSubtitle") || subtitleSrc.includes("/stream?")) {
            subtitleSrc = await withStreamKey(subtitleSrc);
          }
          const response = await fetch(subtitleSrc);
          if (!response.ok || gen !== this.subtitleLoadGen) {
            return;
          }
          const buffer = await response.arrayBuffer();
          if (gen !== this.subtitleLoadGen) return;
          const url = await toWebVTT(new Blob([buffer]));
          if (gen !== this.subtitleLoadGen) {
            if (url.startsWith("blob:")) {
              try { URL.revokeObjectURL(url); } catch {}
            }
            return;
          }
          if (url.startsWith("blob:")) {
            this.currentSubtitleBlobUrl = url;
          }
          const track = document.createElement("track");
          track.kind = "captions";
          track.label = "English";
          track.srclang = "en";
          track.src = url;
          leftVideo.appendChild(track);
          // Hidden mode enables cue parsing without double-rendering native browser captions
          if (leftVideo.textTracks && leftVideo.textTracks[0]) {
            const textTrack = leftVideo.textTracks[0];
            textTrack.mode = "hidden";
            const offsetSec = (getSubPrefs().offsetMs || 0) / 1000;
            if (offsetSec !== 0) {
              const applyOffset = () => {
                const cues = textTrack.cues;
                if (!cues) return;
                for (let i = 0; i < cues.length; i++) {
                  const cue = cues[i] as VTTCue & { origStart?: number; origEnd?: number };
                  if (typeof cue.origStart !== "number") {
                    cue.origStart = cue.startTime;
                    cue.origEnd = cue.endTime;
                  }
                  cue.startTime = Math.max(0, cue.origStart + offsetSec);
                  cue.endTime = Math.max(cue.startTime + 0.1, (cue.origEnd ?? cue.endTime) + offsetSec);
                }
              };
              track.addEventListener("load", applyOffset, { once: true });
            }
          }
        } catch (err) {
          console.warn("[HTML Player] Subtitle load warning:", err);
        }
      }
    }
  };

  syncSubtitles = (sharerTime: number) => {
    // When sharing, our timestamp doesn't match the subtitles so adjust them
    // For each cue, subtract the videoTS of the sharer, then add our own
    const leftVideo = this.getVideoEl();
    if (!leftVideo) return;
    const track = leftVideo.textTracks?.[0];
    let offset = leftVideo.currentTime - sharerTime;
    if (track && track.cues && offset) {
      for (let i = 0; i < track.cues.length; i++) {
        let cue = track?.cues?.[i] as TextTrackCue & {
          origStart: number;
          origEnd: number;
        };
        if (!cue) {
          continue;
        }
        // console.log(cue.text, offset, cue.origStart, cue.origEnd);
        // Use an undefined check: cue 0 legitimately starts at 0, and a falsy
        // check would re-base it on every sync, drifting subtitles forever.
        if (typeof cue.origStart !== "number") {
          cue.origStart = cue.startTime;
          cue.origEnd = cue.endTime;
        }
        cue.startTime = cue.origStart + offset;
        cue.endTime = cue.origEnd + offset;
      }
    }
  };

  getTimeRanges = (): { start: number; end: number }[] => {
    const leftVideo = this.getVideoEl();
    const buffers = [];
    const rangeCount = leftVideo?.buffered.length;
    for (let i = 0; i < rangeCount; i++) {
      const start = leftVideo?.buffered.start(i);
      const end = leftVideo?.buffered.end(i);
      buffers.push({ start, end });
    }
    return buffers;
  };

  setLoop = (loop: boolean): void => {
    const leftVideo = this.getVideoEl();
    if (leftVideo) {
      leftVideo.loop = loop;
    }
  };

  private currentSubtitleOffset = 0;

  setSubtitleOffset = (offsetSeconds: number): void => {
    const leftVideo = this.getVideoEl();
    if (!leftVideo || !leftVideo.textTracks) return;
    this.currentSubtitleOffset = offsetSeconds;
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
            cue.startTime = cue.origStart + offsetSeconds;
            cue.endTime = cue.origEnd + offsetSeconds;
          }
        }
      }
    }
  };

  setVideoFlip = (flip: string): void => {
    const leftVideo = this.getVideoEl();
    if (leftVideo) {
      if (flip === "horizontal") {
        leftVideo.style.transform = "scaleX(-1)";
      } else if (flip === "vertical") {
        leftVideo.style.transform = "scaleY(-1)";
      } else {
        leftVideo.style.transform = "none";
      }
    }
  };

  setAspectRatio = (ratio: string): void => {
    const leftVideo = this.getVideoEl();
    if (leftVideo) {
      if (ratio === "fill") {
        leftVideo.style.objectFit = "fill";
        leftVideo.style.aspectRatio = "initial";
      } else if (ratio === "fit") {
        leftVideo.style.objectFit = "contain";
        leftVideo.style.aspectRatio = "initial";
      } else if (ratio === "16:9") {
        leftVideo.style.objectFit = "contain";
        leftVideo.style.aspectRatio = "16 / 9";
      } else if (ratio === "4:3") {
        leftVideo.style.objectFit = "contain";
        leftVideo.style.aspectRatio = "4 / 3";
      } else if (ratio === "21:9") {
        leftVideo.style.objectFit = "contain";
        leftVideo.style.aspectRatio = "21 / 9";
      } else {
        leftVideo.style.objectFit = "contain";
        leftVideo.style.aspectRatio = "initial";
      }
    }
  };
}

