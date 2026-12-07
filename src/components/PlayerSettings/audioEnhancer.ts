import { DualAudioMode, getPlayerSettings, setPlayerSettings } from "./playerSettings";
import { serverPath } from "../../utils/utils";
import { withStreamKey } from "../../utils/streamAuth";
import { stripWebsiteWatermarks } from "../../utils/regex";

const LANG_MAP: Record<string, string> = {
  hin: "Hindi",
  hi: "Hindi",
  hindi: "Hindi",
  eng: "English",
  en: "English",
  english: "English",
  tam: "Tamil",
  ta: "Tamil",
  tamil: "Tamil",
  tel: "Telugu",
  te: "Telugu",
  telugu: "Telugu",
  mal: "Malayalam",
  ml: "Malayalam",
  kan: "Kannada",
  kn: "Kannada",
  ben: "Bengali",
  bn: "Bengali",
  mar: "Marathi",
  mr: "Marathi",
  guj: "Gujarati",
  gu: "Gujarati",
  pan: "Punjabi",
  pa: "Punjabi",
  urd: "Urdu",
  ur: "Urdu",
  jpn: "Japanese",
  ja: "Japanese",
  japanese: "Japanese",
  kor: "Korean",
  ko: "Korean",
  korean: "Korean",
  chi: "Chinese",
  zho: "Chinese",
  zh: "Chinese",
  chinese: "Chinese",
  spa: "Spanish",
  es: "Spanish",
  spanish: "Spanish",
  fre: "French",
  fra: "French",
  fr: "French",
  french: "French",
  ger: "German",
  deu: "German",
  de: "German",
  german: "German",
  ita: "Italian",
  it: "Italian",
  italian: "Italian",
  rus: "Russian",
  ru: "Russian",
  russian: "Russian",
  por: "Portuguese",
  pt: "Portuguese",
  portuguese: "Portuguese",
  ara: "Arabic",
  ar: "Arabic",
  arabic: "Arabic",
};

const formatAudioLanguageLabel = (
  rawLabel?: string,
  rawLang?: string,
  index: number = 0,
): string => {
  let cleanRaw = stripWebsiteWatermarks(rawLabel || "").replace(/^[-–—:\s]+|[-–—:\s]+$/g, "").trim();

  const normLang = (rawLang || "").toLowerCase().trim();
  const normLabel = cleanRaw.toLowerCase();

  // 1. Check if rawLang is in LANG_MAP
  if (normLang && LANG_MAP[normLang]) {
    const langName = LANG_MAP[normLang];
    return cleanRaw && !cleanRaw.toLowerCase().includes(normLang)
      ? `${langName} (${cleanRaw})`
      : `${langName}`;
  }

  // 2. Search inside normLabel for known language names or keys
  for (const [key, val] of Object.entries(LANG_MAP)) {
    if (normLabel === key || normLabel.startsWith(`${key} `) || normLabel.includes(`(${key})`)) {
      return `${val}`;
    }
    if (normLabel.includes(val.toLowerCase())) {
      return cleanRaw ? cleanRaw : `${val}`;
    }
  }

  // 3. Fallback
  if (cleanRaw) {
    return cleanRaw;
  }
  return `Track ${index + 1}`;
};

interface AudioTrackInfo {
  id: string | number;
  label: string;
  language?: string;
  enabled: boolean;
  isAttached?: boolean;
  codec?: string;
  streamIndex?: number;
}

interface AudioDecodingStatus {
  hasAudio: boolean;
  codec?: string;
  label?: string;
  isTranscoding: boolean;
  isDecoded: boolean;
  format: string;
  statusText: string;
  bufferedSeconds: number;
  bufferPercent: number;
  decodePercent: number;
}

class AudioEnhancerManager {
  private ctx: AudioContext | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private mergerNode: ChannelMergerNode | null = null;
  private splitterNode: ChannelSplitterNode | null = null;
  private currentVideoEl: HTMLMediaElement | null = null;
  private elementSources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
  private auxCleanup: (() => void) | null = null;
  private isMonoMode: boolean = false;
  private currentBoost: number = 100;
  private currentDualAudioMode: DualAudioMode = "stereo";
  private analyserNode: AnalyserNode | null = null;
  private streamDest: MediaStreamAudioDestinationNode | null = null;
  private duckFactor: number = 1.0;
  private baseElementVolume: number | null = null;
  private duckAnimTimer: number | null = null;

  /**
   * Safely attach Web Audio nodes to the HTML video element when custom audio processing is needed.
   * If volume is normal 100% and mode is standard stereo, we avoid intercepting native audio
   * so cross-origin media (m3u8, CDN streams) never suffers from browser CORS restrictions.
   */
  public attachToElement(element: HTMLMediaElement, force?: boolean) {
    if (!element) {
      return;
    }

    const s = getPlayerSettings();
    const needsBoost = (s.audioBoost && s.audioBoost > 100) || this.currentBoost > 100;
    const needsDualAudio = s.dualAudioMode && s.dualAudioMode !== "stereo";

    if (!force && !needsBoost && !needsDualAudio) {
      // Normal playback: let native audio play cleanly without CORS taint
      return;
    }

    if (this.currentVideoEl === element && this.sourceNode) {
      return;
    }

    try {
      const AudioCtx =
        window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;

      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }

      // Resume context on user gesture if suspended
      if (this.ctx.state === "suspended") {
        const resumeCtx = () => {
          this.ctx?.resume().catch(() => {});
          window.removeEventListener("click", resumeCtx);
          window.removeEventListener("keydown", resumeCtx);
        };
        window.addEventListener("click", resumeCtx, { once: true });
        window.addEventListener("keydown", resumeCtx, { once: true });
      }

      // Reuse or create MediaElementAudioSourceNode per element (createMediaElementSource can only be called ONCE per element)
      let nextSource = this.elementSources.get(element);
      if (!nextSource) {
        nextSource = this.ctx.createMediaElementSource(element);
        this.elementSources.set(element, nextSource);
      }

      if (this.sourceNode && this.sourceNode !== nextSource) {
        try {
          this.sourceNode.disconnect();
        } catch {}
      }

      if (!this.splitterNode || !this.mergerNode || !this.gainNode || !this.analyserNode) {
        this.splitterNode = this.ctx.createChannelSplitter(2);
        this.mergerNode = this.ctx.createChannelMerger(2);
        this.gainNode = this.ctx.createGain();
        this.gainNode.gain.value = this.currentBoost / 100;

        this.analyserNode = this.ctx.createAnalyser();
        this.analyserNode.fftSize = 512;
        this.analyserNode.smoothingTimeConstant = 0.2;

        this.mergerNode.connect(this.gainNode);
        this.gainNode.connect(this.ctx.destination);
      }

      if (this.sourceNode !== nextSource) {
        this.sourceNode = nextSource;
        this.sourceNode.connect(this.analyserNode);
        this.sourceNode.connect(this.splitterNode);
        this.currentDualAudioMode = s.dualAudioMode || "stereo";
        this.applyRouting(this.currentDualAudioMode);
      }

      this.currentVideoEl = element;
    } catch (err) {
      console.warn("AudioEnhancer safe attach notice:", err);
    }
  }

  /**
   * Get direct source audio AnalyserNode for real-time waveform & speech analysis
   */
  public getAnalyserNode(): AnalyserNode | null {
    return this.analyserNode;
  }

  /**
   * Get active AudioContext
   */
  public getAudioContext(): AudioContext | null {
    return this.ctx;
  }

  /**
   * Create or return a clean MediaStream containing exclusively the source video's audio
   * (Zero microphone access, 100% internal video source)
   */
  public getAudioDestinationStream(): MediaStream | null {
    if (!this.ctx || !this.sourceNode) return null;
    try {
      if (!this.streamDest) {
        this.streamDest = this.ctx.createMediaStreamDestination();
        this.sourceNode.connect(this.streamDest);
      }
      return this.streamDest.stream;
    } catch {
      return null;
    }
  }

  /**
   * Ultra-low latency voice activity & acoustic speech onset detection.
   * Samples vocal frequency spectrum (300Hz - 3400Hz) directly from the video stream
   * to align subtitles/transcripts down to sub-10ms precision.
   */
  public getVoiceActivity(): { isSpeaking: boolean; vocalEnergy: number; peakVolume: number } {
    if (!this.analyserNode) {
      return { isSpeaking: false, vocalEnergy: 0, peakVolume: 0 };
    }
    const bufferLength = this.analyserNode.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    this.analyserNode.getByteFrequencyData(dataArray);

    // Vocal speech frequencies are concentrated in ~300Hz - 3400Hz.
    // At ~48kHz sample rate, 512 FFT -> bin width ~93.75Hz.
    // Bins 3 (281Hz) to 36 (3375Hz) represent human voice formants.
    let vocalSum = 0;
    let vocalCount = 0;
    let peak = 0;
    for (let i = 3; i <= Math.min(36, bufferLength - 1); i++) {
      vocalSum += dataArray[i];
      vocalCount++;
      if (dataArray[i] > peak) peak = dataArray[i];
    }
    const avgVocal = vocalCount > 0 ? vocalSum / vocalCount : 0;
    const vocalEnergy = avgVocal / 255;
    const peakVolume = peak / 255;

    // Detect speech presence when vocal formant energy is above ambient noise floor
    const isSpeaking = vocalEnergy > 0.07 && peakVolume > 0.10;
    return { isSpeaking, vocalEnergy, peakVolume };
  }

  /**
   * Set volume gain boost (100 = 1.0x, 150 = 1.5x, 200 = 2.0x, 300 = 3.0x)
   */
  public setBoost(percentage: number, videoEl?: HTMLMediaElement) {
    this.currentBoost = percentage;
    const targetEl =
      videoEl ||
      this.currentVideoEl ||
      (typeof document !== "undefined"
        ? (document.getElementById("leftVideo") as HTMLMediaElement)
        : null);

    if (percentage > 100 && targetEl) {
      this.attachToElement(targetEl, true);
    }
    if (percentage > 100 && this.auxAudio && this.ctx && this.gainNode && !this.elementSources.has(this.auxAudio)) {
      try {
        const auxSrc = this.ctx.createMediaElementSource(this.auxAudio);
        this.elementSources.set(this.auxAudio, auxSrc);
        auxSrc.connect(this.gainNode);
      } catch {}
    }

    const gainValue = Math.max(0.1, (percentage / 100) * this.duckFactor);

    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }

    if (this.gainNode && this.ctx) {
      try {
        this.gainNode.gain.setTargetAtTime(
          gainValue,
          this.ctx.currentTime,
          0.05,
        );
      } catch {
        this.gainNode.gain.value = gainValue;
      }
    }
  }

  /**
   * U1 Smart Audio Ducking: smoothly ramp movie volume down (~35%) while
   * remote participants are speaking, and fade back after silence.
   */
  public setDucking(active: boolean, videoEl?: HTMLMediaElement) {
    const targetFactor = active ? 0.65 : 1.0;
    if (Math.abs(this.duckFactor - targetFactor) < 0.01 && !this.duckAnimTimer) {
      return;
    }

    const hasAux = Boolean(
      this.auxAudio &&
        this.auxAudio.hasAttribute("src") &&
        this.auxAudio.getAttribute("src"),
    );
    const targetEl = hasAux
      ? this.auxAudio
      : videoEl ||
        this.currentVideoEl ||
        (typeof document !== "undefined"
          ? (document.getElementById("leftVideo") as HTMLMediaElement)
          : null);

    if (this.gainNode && this.ctx && !hasAux) {
      this.duckFactor = targetFactor;
      const gainValue = Math.max(0.05, (this.currentBoost / 100) * targetFactor);
      try {
        this.gainNode.gain.setTargetAtTime(
          gainValue,
          this.ctx.currentTime,
          active ? 0.05 : 0.12,
        );
      } catch {
        this.gainNode.gain.value = gainValue;
      }
      return;
    }

    if (!targetEl) {
      this.duckFactor = targetFactor;
      return;
    }

    if (active && this.baseElementVolume === null) {
      // Don't capture 0 as base volume (happens if user mutes during ducking)
      // Use 1 as fallback for base volume
      const currentVol = targetEl.volume;
      this.baseElementVolume = currentVol > 0 ? currentVol : 1;
    }

    if (this.duckAnimTimer !== null) {
      window.clearInterval(this.duckAnimTimer);
      this.duckAnimTimer = null;
    }

    const startFactor = this.duckFactor;
    const durationMs = active ? 150 : 300;
    const startTime = performance.now();

    this.duckAnimTimer = window.setInterval(() => {
      const elapsed = performance.now() - startTime;
      const t = Math.min(1, elapsed / durationMs);
      this.duckFactor = startFactor + (targetFactor - startFactor) * t;
      const base = this.baseElementVolume ?? targetEl.volume;
      try {
        targetEl.volume = Math.max(0, Math.min(1, base * this.duckFactor));
      } catch {}

      if (t >= 1) {
        if (this.duckAnimTimer !== null) {
          window.clearInterval(this.duckAnimTimer);
          this.duckAnimTimer = null;
        }
        if (!active && this.baseElementVolume !== null) {
          try {
            targetEl.volume = this.baseElementVolume;
          } catch {}
          this.baseElementVolume = null;
        }
      }
    }, 30);
  }

  /**
   * Set Dual Audio Channel Mode (Stereo, Left Channel / Audio 1, Right Channel / Audio 2)
   */
  public setDualAudioMode(mode: DualAudioMode, videoEl?: HTMLMediaElement) {
    this.currentDualAudioMode = mode;
    const targetEl =
      videoEl ||
      this.currentVideoEl ||
      (typeof document !== "undefined"
        ? (document.getElementById("leftVideo") as HTMLMediaElement)
        : null);

    // Force re-attach when switching away from "stereo" to ensure Web Audio graph is set up
    if (mode !== "stereo" && targetEl && !this.sourceNode) {
      this.attachToElement(targetEl, true);
    }
    // Also force re-attach if we were in non-stereo mode and are switching back to stereo
    // (to ensure proper cleanup of the Web Audio graph)
    this.applyRouting(mode);
  }

  private applyRouting(mode: DualAudioMode) {
    if (!this.splitterNode || !this.mergerNode) return;
    try {
      this.splitterNode.disconnect();
      if (mode === "left") {
        // Dual Audio: Language 1 (Left channel routed to both L and R outputs)
        this.splitterNode.connect(this.mergerNode, 0, 0);
        this.splitterNode.connect(this.mergerNode, 0, 1);
      } else if (mode === "right") {
        // Dual Audio: Language 2 (Right channel routed to both L and R outputs)
        this.splitterNode.connect(this.mergerNode, 1, 0);
        this.splitterNode.connect(this.mergerNode, 1, 1);
      } else if (this.isMonoMode) {
        // Mono downmix: mix L+R equally to both L and R outputs
        this.splitterNode.connect(this.mergerNode, 0, 0);
        this.splitterNode.connect(this.mergerNode, 1, 0);
        this.splitterNode.connect(this.mergerNode, 0, 1);
        this.splitterNode.connect(this.mergerNode, 1, 1);
      } else {
        // Normal Stereo: L->L, R->R
        this.splitterNode.connect(this.mergerNode, 0, 0);
        this.splitterNode.connect(this.mergerNode, 1, 1);
      }
    } catch (e) {
      console.warn("AudioEnhancer applyRouting error:", e);
    }
  }

  /**
   * Toggle Stereo / Mono (useful for centering dialogue on unbalanced audio)
   */
  public setAudioMode(mode: "stereo" | "mono") {
    this.isMonoMode = mode === "mono";
    if (this.isMonoMode && this.currentVideoEl && !this.sourceNode) {
      this.attachToElement(this.currentVideoEl, true);
    }
    this.applyRouting(this.currentDualAudioMode);
  }

  private mediaName: string = "";
  private mediaTracks: AudioTrackInfo[] = [];
  private selectedTrackIndex: number = 0;

  /**
   * Parse multi-language tags from media name/torrent filename,
   * e.g. "[Tel + Tam + Hin]", "Dual Audio [Hindi - English]", "[Hin + Eng + Tam]"
   */
  public extractLanguagesFromMediaName(name: string): AudioTrackInfo[] {
    if (!name) return [];
    let s = name;
    for (let i = 0; i < 3; i++) {
      try {
        if (s.includes("%")) s = decodeURIComponent(s);
      } catch {}
    }
    const dnMatch = s.match(/[?&]dn=([^&]+)/i);
    if (dnMatch) {
      let dn = dnMatch[1];
      for (let i = 0; i < 2; i++) {
        try {
          if (dn.includes("%")) dn = decodeURIComponent(dn);
        } catch {}
      }
      s = dn;
    }

    const tracks: AudioTrackInfo[] = [];
    const bracketMatches = s.matchAll(/\[([^\]]+)\]|\(([^)]+)\)/g);
    for (const m of bracketMatches) {
      const content = m[1] || m[2];
      if (!content) continue;
      const tokens = content
        .split(/[\+\-\/&,]+|\s{2,}/)
        .map((tok) => tok.trim())
        .filter(Boolean);
      const langs: { code: string; name: string; raw: string }[] = [];
      for (const tok of tokens) {
        const clean = tok.toLowerCase().replace(/[^a-z]/g, "");
        if (LANG_MAP[clean]) {
          langs.push({ code: clean, name: LANG_MAP[clean], raw: tok });
        }
      }
      if (langs.length >= 2) {
        langs.forEach((l, idx) => {
          tracks.push({
            id: idx,
            label: `Track ${idx + 1}: ${l.name} (${l.raw})`,
            language: l.code,
            enabled: idx === this.selectedTrackIndex,
            isAttached: true,
          });
        });
        break;
      }
      if (langs.length < 2) {
        const spaceTokens = content
          .split(/\s+/)
          .map((tok) => tok.trim())
          .filter(Boolean);
        const spaceLangs: { code: string; name: string; raw: string }[] = [];
        for (const tok of spaceTokens) {
          const clean = tok.toLowerCase().replace(/[^a-z]/g, "");
          if (LANG_MAP[clean]) {
            spaceLangs.push({ code: clean, name: LANG_MAP[clean], raw: tok });
          }
        }
        if (spaceLangs.length >= 2) {
          spaceLangs.forEach((l, idx) => {
            tracks.push({
              id: idx,
              label: `Track ${idx + 1}: ${l.name} (${l.raw})`,
              language: l.code,
              enabled: idx === this.selectedTrackIndex,
              isAttached: true,
            });
          });
          break;
        }
      }
    }

    // Secondary check for language keywords across the filename
    if (tracks.length === 0) {
      const allLangsRegex =
        /\b(hindi|english|tamil|telugu|kannada|malayalam|bengali|marathi|gujarati|punjabi|urdu|spanish|french|german|japanese|korean|russian|italian|chinese|hin|eng|tam|tel|mal|kan)\b/gi;
      const matches = [...s.matchAll(allLangsRegex)];
      const uniqueLangs: { code: string; name: string; raw: string }[] = [];
      for (const m of matches) {
        const raw = m[0];
        const clean = raw.toLowerCase();
        const mappedName = LANG_MAP[clean];
        if (mappedName && !uniqueLangs.some((u) => u.name === mappedName)) {
          uniqueLangs.push({ code: clean, name: mappedName, raw });
        }
      }
      if (uniqueLangs.length >= 2) {
        uniqueLangs.forEach((l, idx) => {
          tracks.push({
            id: idx,
            label: `Track ${idx + 1}: ${l.name} (${l.raw})`,
            language: l.code,
            enabled: idx === this.selectedTrackIndex,
            isAttached: true,
          });
        });
      }
    }

    return tracks;
  }

  private auxAudio: HTMLAudioElement | null = null;
  private currentMediaTorrent: string = "";
  private currentCanonicalMediaKey: string = "";
  private auxAttachedVideo: HTMLMediaElement | null = null;
  private auxAudioStartOffset: number = 0;
  private isProbingStreams: boolean = false;
  private requiresTranscoding: boolean = false;
  private detectedSubtitleTracks: any[] = [];
  private isSeeking: boolean = false;
  private seekDebounceTimer: any = null;
  private isUserPaused: boolean = true;
  private isBufferingHold: boolean = false;
  private resyncDebounceTimer: any = null;
  private isServerRemuxed: boolean = false;
  private forceRemuxForTrack0: boolean = false;
  private isAuxLoading: boolean = false;
  private auxLoadStartedAt: number = 0;
  private auxReqGen: number = 0;

  public getCurrentTrackIndex(): number {
    return this.selectedTrackIndex;
  }

  private isServerTorrentStream(ref?: string): boolean {
    const target = (ref ?? this.currentMediaTorrent) || "";
    return target.includes("/stream?torrent=") || target.startsWith("magnet:");
  }

  private getCanonicalMediaKey(ref: string): string {
    if (!ref) return "";
    const { torrent, fileParam, seasonEpParam } = this.extractTorrentParams(ref);
    if (torrent && (ref.includes("/stream?torrent=") || ref.startsWith("magnet:"))) {
      return `${torrent}${fileParam}${seasonEpParam}`;
    }
    return ref
      .replace(/[?&](?:ss|audioTrack|format|key)=[^&]*/gi, "")
      .replace(/[?&]$/, "");
  }

  private extractTorrentParams(rawRef: string): {
    torrent: string;
    fileParam: string;
    seasonEpParam: string;
  } {
    if (!rawRef) return { torrent: "", fileParam: "", seasonEpParam: "" };
    if (rawRef.startsWith("magnet:")) {
      return { torrent: rawRef, fileParam: "", seasonEpParam: "" };
    }
    try {
      const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost";
      const u = new URL(rawRef, origin);
      const tParam = u.searchParams.get("torrent") || "";
      const fIdx = u.searchParams.get("fileIndex");
      const season = u.searchParams.get("season");
      const episode = u.searchParams.get("episode");
      const fileParam = fIdx !== null && fIdx !== "" ? `&fileIndex=${encodeURIComponent(fIdx)}` : "";
      const sPart = season ? `&season=${encodeURIComponent(season)}` : "";
      const ePart = episode ? `&episode=${encodeURIComponent(episode)}` : "";
      if (tParam) {
        return { torrent: tParam, fileParam, seasonEpParam: `${sPart}${ePart}` };
      }
    } catch {}
    let fileParam = "";
    const fIdx = rawRef.match(/[?&]fileIndex=(\d+)/i) || rawRef.match(/%26fileIndex%3D(\d+)/i);
    if (fIdx) fileParam = `&fileIndex=${fIdx[1]}`;
    let cleanTorrent = rawRef.replace(/^.*\/stream\?torrent=/, "").split("&")[0];
    try {
      cleanTorrent = decodeURIComponent(cleanTorrent);
    } catch {}
    return { torrent: cleanTorrent, fileParam, seasonEpParam: "" };
  }

  /**
   * Set the current media name so embedded language tags can be extracted immediately,
   * and fetch real probe data from the server if it's a torrent stream.
   */
  public setMediaName(name: string, mediaUrl?: string) {
    if (!name && !mediaUrl) return;
    const effectiveName = name || mediaUrl || "";
    if (mediaUrl) {
      this.currentMediaTorrent = mediaUrl;
    } else if (effectiveName.includes("/stream?torrent=") || effectiveName.startsWith("magnet:")) {
      this.currentMediaTorrent = effectiveName;
    }

    const targetRef = mediaUrl || effectiveName;
    const nextCanonicalKey = this.getCanonicalMediaKey(targetRef);
    const isNewCanonicalMedia =
      !this.currentCanonicalMediaKey ||
      (Boolean(nextCanonicalKey) && nextCanonicalKey !== this.currentCanonicalMediaKey);

    if (
      !isNewCanonicalMedia &&
      this.mediaName === effectiveName &&
      (mediaUrl ? this.currentMediaTorrent === mediaUrl : true)
    ) {
      return;
    }

    const trackMatch = String(mediaUrl || "").match(/[?&]audioTrack=(\d+)/i);
    const urlAudioTrack = trackMatch ? Math.max(0, parseInt(trackMatch[1], 10) || 0) : null;

    this.mediaName = effectiveName;
    if (isNewCanonicalMedia) {
      this.currentCanonicalMediaKey = nextCanonicalKey;
      this.selectedTrackIndex = urlAudioTrack ?? 0;
      this.isServerRemuxed = false;
      this.forceRemuxForTrack0 = false;
      this.detectedSubtitleTracks = [];
      setPlayerSettings({ audioTrack: this.selectedTrackIndex });
      this.mediaTracks = this.extractLanguagesFromMediaName(effectiveName);
    } else {
      if (urlAudioTrack !== null && urlAudioTrack !== this.selectedTrackIndex) {
        this.selectedTrackIndex = urlAudioTrack;
        setPlayerSettings({ audioTrack: urlAudioTrack });
      }
      if (this.mediaTracks.length === 0) {
        this.mediaTracks = this.extractLanguagesFromMediaName(effectiveName);
      } else {
        this.mediaTracks.forEach((t, i) => {
          t.enabled = i === this.selectedTrackIndex;
        });
      }
    }

    const lowerMedia = targetRef.toLowerCase();
    const isTorrentStream = this.isServerTorrentStream(targetRef);
    const likelyRemuxed =
      lowerMedia.includes("/stream?torrent=") && !lowerMedia.includes("raw=1");

    // Fast-path only for non-server external media; server /stream handles remuxed audio natively.
    const hasNonNativeCodec =
      !isTorrentStream &&
      !likelyRemuxed &&
      /(dd\+|dd\s*\+|ddp|eac-?3|ac-?3|truehd|dts(-hd|-x)?|atmos|dolby)/i.test(effectiveName);
    if (hasNonNativeCodec) {
      this.requiresTranscoding = true;
      if (this.mediaTracks.length > 0) {
        this.mediaTracks.forEach((t) => {
          if (!t.codec) t.codec = "eac3";
        });
      }
      const el =
        this.currentVideoEl ||
        (typeof document !== "undefined"
          ? (document.getElementById("leftVideo") as HTMLMediaElement)
          : null);
      if (el) {
        this.playAuxAudio(this.selectedTrackIndex, el);
      }
    } else {
      this.requiresTranscoding = false;
      this.stopAuxAudio();
    }

    // Fetch ffprobe stream details from server if playing a torrent stream or direct multi-track media
    const target = mediaUrl || effectiveName;
    const isProbeableMedia =
      target.includes("/stream?torrent=") ||
      target.startsWith("magnet:") ||
      (!target.includes("youtube.com") && !target.includes("youtu.be") && /^https?:\/\/.+\.(mkv|mp4|webm|avi|mov|m4v)($|\?)/i.test(target));

    if ((isNewCanonicalMedia || this.mediaTracks.length === 0) && isProbeableMedia && !this.isProbingStreams) {
      this.probeStreamTracks(target);
    }

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("dipkri-audio-tracks-updated"));
    }
  }

  private async probeStreamTracks(torrentUri: string, retryAttempt: number = 0) {
    this.isProbingStreams = true;
    const expectedKey = this.getCanonicalMediaKey(torrentUri);
    let shouldRetry = false;
    try {
      const { torrent: cleanTorrent, fileParam: fileIndexParam, seasonEpParam } =
        this.extractTorrentParams(torrentUri);
      if (!cleanTorrent) return;

      const probeUrl = await withStreamKey(
        `${serverPath}/streamInfo?torrent=${encodeURIComponent(cleanTorrent)}${fileIndexParam}${seasonEpParam}`,
      );
      const res = await fetch(probeUrl);
      if (this.currentCanonicalMediaKey && expectedKey !== this.currentCanonicalMediaKey) return;
      if (res.ok) {
        const data = await res.json();
        if (this.currentCanonicalMediaKey && expectedKey !== this.currentCanonicalMediaKey) return;
        this.isServerRemuxed = Boolean(data.isRemuxed);
        if (data.subtitleTracks && Array.isArray(data.subtitleTracks)) {
          this.detectedSubtitleTracks = data.subtitleTracks;
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("dipkri-subtitles-updated", { detail: data.subtitleTracks })
            );
          }
        }
        if (data.audioTracks && Array.isArray(data.audioTracks) && data.audioTracks.length > 0) {
          const track0Codec = String(data.audioTracks[0]?.codec || "").toLowerCase();
          const isTorrent = this.isServerTorrentStream(torrentUri);
          const track0NonNative =
            !data.isRemuxed &&
            ["eac3", "ac3", "dts", "truehd", "flac", "mlp", "dd"].some((c) =>
              track0Codec.includes(c),
            );
          this.forceRemuxForTrack0 = track0NonNative;
          this.requiresTranscoding = !isTorrent && track0NonNative;
          this.mediaTracks = data.audioTracks.map((t: any, idx: number) => ({
            id: idx,
            label: formatAudioLanguageLabel(t.label, t.language, idx),
            language: t.language,
            codec: t.codec,
            streamIndex: t.streamIndex,
            enabled: idx === this.selectedTrackIndex,
            isAttached: true,
          }));

          // For server torrent .mp4 streams with non-native track 0 (AC3/EAC3/DTS), remux natively via ?format=mp4
          if (isTorrent && track0NonNative && this.selectedTrackIndex === 0 && typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("dipkri-switch-stream-audio", {
                detail: { trackIndex: 0, forceRemux: true },
              }),
            );
          } else if (this.requiresTranscoding && this.selectedTrackIndex === 0) {
            const el =
              this.currentVideoEl ||
              (typeof document !== "undefined"
                ? (document.getElementById("leftVideo") as HTMLMediaElement)
                : null);
            if (el) {
              this.playAuxAudio(this.selectedTrackIndex, el);
            }
          } else if (this.selectedTrackIndex === 0 && !this.requiresTranscoding) {
            this.stopAuxAudio();
          }

          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("dipkri-audio-tracks-updated"));
          }
        } else if (retryAttempt < 3) {
          shouldRetry = true;
        }
      } else if (retryAttempt < 3) {
        shouldRetry = true;
      }
    } catch (e) {
      console.warn("probeStreamTracks notice:", e);
      if (retryAttempt < 3) {
        shouldRetry = true;
      }
    } finally {
      this.isProbingStreams = false;
      if (shouldRetry && typeof window !== "undefined") {
        window.setTimeout(() => {
          if (
            (!this.currentCanonicalMediaKey || expectedKey === this.currentCanonicalMediaKey) &&
            !this.isProbingStreams
          ) {
            void this.probeStreamTracks(torrentUri, retryAttempt + 1);
          }
        }, 4000);
      }
    }
  }

  public getAvailableSubtitleTracks(): any[] {
    return this.detectedSubtitleTracks;
  }

  /**
   * Returns current audio decoding & transcoding status for indicators in the UI
   */
  public getAudioDecodingStatus(videoEl?: HTMLMediaElement | null): AudioDecodingStatus {
    const el =
      videoEl ||
      this.currentVideoEl ||
      (typeof document !== "undefined"
        ? (document.getElementById("leftVideo") as HTMLMediaElement)
        : null);

    const currentTrack = this.mediaTracks[this.selectedTrackIndex] || this.mediaTracks[0];
    const codec = (currentTrack?.codec || "").toLowerCase();

    if (!currentTrack && (!el || !el.src)) {
      return {
        hasAudio: false,
        isTranscoding: false,
        isDecoded: false,
        format: "No Audio",
        statusText: "Idle",
        bufferedSeconds: 0,
        bufferPercent: 0,
        decodePercent: 0,
      };
    }

    const isTorrentStream = this.isServerTorrentStream();
    const hasActiveAux = Boolean(this.auxAudio && this.auxAudio.getAttribute("src"));
    const isEAC3orAC3 =
      hasActiveAux ||
      (!isTorrentStream && (["eac3", "ac3", "dts", "truehd"].includes(codec) || this.requiresTranscoding));
    const isTranscoding = hasActiveAux || (!isTorrentStream && (this.requiresTranscoding || isEAC3orAC3));
    const formatName = hasActiveAux
      ? codec === "eac3" || !codec
        ? "Dolby Digital Plus (EAC-3 / DDP 2.0)"
        : codec.toUpperCase()
      : isTorrentStream && (this.isServerRemuxed || this.selectedTrackIndex > 0)
        ? "AAC Stereo (Server Remux)"
        : codec
          ? codec.toUpperCase()
          : "Native Stereo";

    let bufferedSec = 0;
    let isDecoded = false;
    let bufferPercent = 0;
    let decodePercent = 0;

    const totalDuration =
      el && el.duration && !isNaN(el.duration) && el.duration > 0
        ? el.duration
        : this.auxAudio && this.auxAudio.duration && !isNaN(this.auxAudio.duration) && this.auxAudio.duration > 0
        ? this.auxAudio.duration
        : 0;

    if (this.auxAudio && isTranscoding) {
      const b = this.auxAudio.buffered;
      const cur = this.auxAudio.currentTime;
      for (let i = 0; i < b.length; i++) {
        if (cur >= b.start(i) && cur <= b.end(i)) {
          bufferedSec = Math.max(0, b.end(i) - cur);
          isDecoded = true;
          break;
        } else if (b.end(i) > cur) {
          bufferedSec = Math.max(bufferedSec, b.end(i) - cur);
          isDecoded = true;
        }
      }
      if (this.auxAudio.readyState >= 2 || !this.auxAudio.paused) {
        isDecoded = true;
      }
      bufferPercent = Math.min(100, Math.round((bufferedSec / 10) * 100));

      const maxBufferedEnd = (b.length > 0 ? b.end(b.length - 1) : 0) + this.auxAudioStartOffset;
      if (totalDuration > 0 && maxBufferedEnd > 0) {
        decodePercent = Math.min(100, Math.max(1, Math.round((maxBufferedEnd / totalDuration) * 100)));
      } else {
        decodePercent = bufferPercent;
      }
    } else if (el) {
      isDecoded = el.readyState >= 2;
      const b = el.buffered;
      const cur = el.currentTime;
      for (let i = 0; i < b.length; i++) {
        if (cur >= b.start(i) && cur <= b.end(i)) {
          bufferedSec = Math.max(0, b.end(i) - cur);
          break;
        }
      }
      bufferPercent = Math.min(100, Math.round((bufferedSec / 10) * 100));
      const maxBufferedEnd = b.length > 0 ? b.end(b.length - 1) : 0;
      if (totalDuration > 0 && maxBufferedEnd > 0) {
        decodePercent = Math.min(100, Math.max(1, Math.round((maxBufferedEnd / totalDuration) * 100)));
      } else {
        decodePercent = bufferPercent;
      }
    }

    const statusText = isTranscoding
      ? isDecoded
        ? `Decoded MP3 ${decodePercent}% (+${bufferedSec.toFixed(1)}s buffer)`
        : `Decoding ${decodePercent}%...`
      : isDecoded
        ? `Native Decoded (+${bufferedSec.toFixed(1)}s)`
        : "Buffering Audio...";

    return {
      hasAudio: true,
      codec: codec || undefined,
      label: currentTrack?.label || "Default Audio",
      isTranscoding,
      isDecoded,
      format: formatName,
      statusText,
      bufferedSeconds: bufferedSec,
      bufferPercent,
      decodePercent,
    };
  }

  /**
   * Check if multiple discrete audio streams are attached to the video
   */
  public hasMultiAudioStreams(videoEl?: HTMLMediaElement | null, mediaName?: string): boolean {
    if (mediaName && this.mediaTracks.length === 0) {
      this.setMediaName(mediaName);
    }

    const el =
      videoEl ||
      this.currentVideoEl ||
      (typeof document !== "undefined"
        ? (document.getElementById("leftVideo") as HTMLMediaElement)
        : null);

    if (el && (el as any).audioTracks && (el as any).audioTracks.length > 1) {
      return true;
    }
    if (
      typeof window !== "undefined" &&
      window.dipkri?.hls?.audioTracks &&
      window.dipkri.hls.audioTracks.length > 1
    ) {
      return true;
    }
    if (this.mediaTracks.length > 1) {
      return true;
    }
    return false;
  }

  /**
   * Get list of audio tracks available from HTML5 video, HLS, or extracted from multi-language media
   */
  public getAvailableTracks(
    videoEl?: HTMLMediaElement | null,
    mediaName?: string,
  ): AudioTrackInfo[] {
    if (mediaName && this.mediaTracks.length === 0) {
      this.setMediaName(mediaName);
    }

    const el =
      videoEl ||
      this.currentVideoEl ||
      (typeof document !== "undefined"
        ? (document.getElementById("leftVideo") as HTMLMediaElement)
        : null);

    const tracks: AudioTrackInfo[] = [];

    // 1. Native HTMLMediaElement audioTracks (if browser supports multiple elementary streams)
    if (el && (el as any).audioTracks && (el as any).audioTracks.length > 0) {
      const nativeTracks = (el as any).audioTracks;
      for (let i = 0; i < nativeTracks.length; i++) {
        const t = nativeTracks[i];
        tracks.push({
          id: i,
          label: formatAudioLanguageLabel(t.label, t.language, i),
          language: t.language || undefined,
          enabled: t.enabled,
          isAttached: true,
        });
      }
      if (tracks.length > 1) return tracks;
    }

    // 2. HLS.js audio tracks
    if (
      typeof window !== "undefined" &&
      window.dipkri?.hls?.audioTracks &&
      window.dipkri.hls.audioTracks.length > 0
    ) {
      const hlsTracks = window.dipkri.hls.audioTracks;
      const currentTrack = window.dipkri.hls.audioTrack;
      hlsTracks.forEach((t: any, idx: number) => {
        tracks.push({
          id: idx,
          label: formatAudioLanguageLabel(t.name, t.lang, idx),
          language: t.lang || undefined,
          enabled: currentTrack === idx,
          isAttached: true,
        });
      });
      if (tracks.length > 1) return tracks;
    }

    // 3. Multi-language tracks extracted from torrent/media name (e.g. MKV with [Tel + Tam + Hin])
    if (this.mediaTracks.length > 1) {
      return this.mediaTracks.map((t, idx) => ({
        ...t,
        enabled: idx === this.selectedTrackIndex,
      }));
    }

    if (tracks.length > 0) return tracks;

    // 4. Fallback: Default Primary Stereo Track
    tracks.push({
      id: 0,
      label: "Default Audio (Stream 1)",
      enabled: true,
      isAttached: true,
    });

    return tracks;
  }

  /**
   * Switch the active audio track and update speaker audio output immediately
   */
  public selectTrack(index: number, videoEl?: HTMLMediaElement | null) {
    this.selectedTrackIndex = index;
    const el =
      videoEl ||
      this.currentVideoEl ||
      (typeof document !== "undefined"
        ? (document.getElementById("leftVideo") as HTMLMediaElement)
        : null);

    // 1. Native HTMLMediaElement audioTracks
    let nativeHandled = false;
    if (el && (el as any).audioTracks && (el as any).audioTracks.length > 1) {
      const nativeTracks = (el as any).audioTracks;
      for (let i = 0; i < nativeTracks.length; i++) {
        nativeTracks[i].enabled = i === index;
      }
      nativeHandled = true;
    }

    // 2. HLS.js audio track
    if (typeof window !== "undefined" && window.dipkri?.hls) {
      if (
        window.dipkri.hls.audioTracks &&
        window.dipkri.hls.audioTracks.length > 0
      ) {
        window.dipkri.hls.audioTrack = index;
        nativeHandled = true;
      }
    }

    // 3. Multi-Audio playback for MKV / BitTorrent / External streams
    if (!nativeHandled) {
      this.mediaTracks.forEach((t, i) => {
        t.enabled = i === index;
      });

      if (this.isServerTorrentStream()) {
        // Server /stream already remuxes MKV/MP4 with ?audioTrack=<index>&format=mp4&ss=<time>
        // inside the single <video> element — never spawn a competing second ffmpeg on /streamAudio.
        this.requiresTranscoding = false;
        this.stopAuxAudio(el);
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("dipkri-switch-stream-audio", {
              detail: {
                trackIndex: index,
                forceRemux: index === 0 ? this.forceRemuxForTrack0 : true,
              },
            }),
          );
        }
      } else if (index === 0 && !this.requiresTranscoding) {
        this.stopAuxAudio(el);
      } else {
        this.playAuxAudio(index, el);
      }
    }

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("dipkri-audio-tracks-updated"));
    }
  }

  private stopAuxAudio(videoEl?: HTMLMediaElement | null) {
    if (this.auxCleanup) {
      this.auxCleanup();
      this.auxCleanup = null;
    }
    this.auxAttachedVideo = null;
    if (this.auxAudio) {
      try {
        this.auxAudio.pause();
        this.auxAudio.removeAttribute("src");
        this.auxAudio.load();
      } catch {}
    }
    const el =
      videoEl ||
      this.currentVideoEl ||
      (typeof document !== "undefined"
        ? (document.getElementById("leftVideo") as HTMLMediaElement)
        : null);
    if (el) {
      el.muted = false;
    }
  }

  private playAuxAudio(trackIndex: number, videoEl?: HTMLMediaElement | null) {
    if (typeof document === "undefined") return;
    const el =
      videoEl ||
      this.currentVideoEl ||
      (document.getElementById("leftVideo") as HTMLMediaElement) ||
      null;
    if (!el) return;

    // Silence video's native audio so only the transcoded/selected language track plays
    el.muted = true;

    if (!this.auxAudio) {
      this.auxAudio = document.createElement("audio");
      this.auxAudio.id = "dipkriAuxAudio";
      this.auxAudio.crossOrigin = "anonymous";
      this.auxAudio.style.display = "none";
      this.auxAudio.preload = "auto";

      this.auxAudio.onerror = (e) => {
        console.warn("[dipkri AudioTrack] Aux audio error", e);
        this.isAuxLoading = false;
        // Restore native video audio safely if auxiliary track fails to load
        if (el) el.muted = false;
      };

      this.auxAudio.onplaying = () => {
        this.isAuxLoading = false;
        if (el && (this.selectedTrackIndex > 0 || this.requiresTranscoding)) {
          el.muted = true;
        }
      };

      this.auxAudio.oncanplay = () => {
        this.isAuxLoading = false;
        const v = this.currentVideoEl || (document.getElementById("leftVideo") as HTMLMediaElement);
        if (v && !v.paused && this.auxAudio && this.auxAudio.paused) {
          this.auxAudio.play().catch(() => {});
        }
      };

      document.body.appendChild(this.auxAudio);

      if (this.currentBoost > 100 && this.ctx && this.gainNode && !this.elementSources.has(this.auxAudio)) {
        try {
          const auxSrc = this.ctx.createMediaElementSource(this.auxAudio);
          this.elementSources.set(this.auxAudio, auxSrc);
          auxSrc.connect(this.gainNode);
        } catch {}
      }
    }

    if (this.auxAttachedVideo !== el) {
      if (this.auxCleanup) {
        this.auxCleanup();
        this.auxCleanup = null;
      }
      this.auxAttachedVideo = el;

      const unlockAudio = () => {
        const v = this.currentVideoEl || (document.getElementById("leftVideo") as HTMLMediaElement);
        if (this.auxAudio && v && !v.paused && this.auxAudio.paused) {
          this.auxAudio.play().catch(() => {});
        }
      };
      window.addEventListener("pointerdown", unlockAudio, { passive: true });
      window.addEventListener("click", unlockAudio, { passive: true });
      window.addEventListener("touchstart", unlockAudio, { passive: true });
      window.addEventListener("keydown", unlockAudio, { passive: true });

      const onPlay = () => {
        if ((this.selectedTrackIndex > 0 || this.requiresTranscoding) && this.auxAudio) {
          this.auxAudio.play().catch(() => {});
        }
      };
      const onPause = () => {
        if (this.auxAudio && !this.auxAudio.paused) {
          this.auxAudio.pause();
        }
      };
      const onWaiting = () => {
        if (this.auxAudio && !this.auxAudio.paused) {
          this.auxAudio.pause();
        }
      };
      const onPlaying = () => {
        if ((this.selectedTrackIndex > 0 || this.requiresTranscoding) && this.auxAudio) {
          if (this.auxAudio.paused && !el.paused) {
            this.auxAudio.play().catch(() => {});
          }
        }
      };
      const onRateChange = () => {
        if (this.auxAudio && el) {
          this.auxAudio.playbackRate = el.playbackRate;
        }
      };
      const onVolumeChange = () => {
        if (this.auxAudio && el) {
          this.auxAudio.volume = el.volume;
        }
      };
      const onSeeking = () => {
        if ((this.selectedTrackIndex > 0 || this.requiresTranscoding) && el) {
          this.isSeeking = true;
          if (this.auxAudio && !this.auxAudio.paused) {
            this.auxAudio.pause();
          }
        }
      };
      const onSeeked = () => {
        if ((this.selectedTrackIndex > 0 || this.requiresTranscoding) && el) {
          if (this.seekDebounceTimer) {
            clearTimeout(this.seekDebounceTimer);
          }
          this.seekDebounceTimer = setTimeout(() => {
            this.isSeeking = false;
            this.resyncAuxAudio(this.selectedTrackIndex, el);
          }, 350);
        }
      };
      const onTimeUpdate = () => {
        if (
          (this.selectedTrackIndex > 0 || this.requiresTranscoding) &&
          this.auxAudio &&
          !el.paused &&
          !this.auxAudio.paused &&
          this.auxAudio.readyState >= 2 &&
          !this.isSeeking &&
          !this.isAuxLoading &&
          Date.now() - this.auxLoadStartedAt > 2500
        ) {
          const currentAudioPos = this.auxAudio.currentTime + this.auxAudioStartOffset;
          const diff = el.currentTime - currentAudioPos;
          const absDiff = Math.abs(diff);

          if (absDiff > 3.0) {
            this.debouncedResync(this.selectedTrackIndex, el);
          } else if (absDiff > 0.08) {
            const baseRate = el.playbackRate || 1;
            if (diff > 0) {
              this.auxAudio.playbackRate = Math.min(2.0, baseRate * 1.05);
            } else {
              this.auxAudio.playbackRate = Math.max(0.5, baseRate * 0.95);
            }
          } else {
            if (this.auxAudio.playbackRate !== (el.playbackRate || 1)) {
              this.auxAudio.playbackRate = el.playbackRate || 1;
            }
          }
        }
      };

      el.addEventListener("play", onPlay);
      el.addEventListener("pause", onPause);
      el.addEventListener("waiting", onWaiting);
      el.addEventListener("playing", onPlaying);
      el.addEventListener("ratechange", onRateChange);
      el.addEventListener("volumechange", onVolumeChange);
      el.addEventListener("seeking", onSeeking);
      el.addEventListener("seeked", onSeeked);
      el.addEventListener("timeupdate", onTimeUpdate);

      this.auxCleanup = () => {
        window.removeEventListener("pointerdown", unlockAudio);
        window.removeEventListener("click", unlockAudio);
        window.removeEventListener("touchstart", unlockAudio);
        window.removeEventListener("keydown", unlockAudio);
        el.removeEventListener("play", onPlay);
        el.removeEventListener("pause", onPause);
        el.removeEventListener("waiting", onWaiting);
        el.removeEventListener("playing", onPlaying);
        el.removeEventListener("ratechange", onRateChange);
        el.removeEventListener("volumechange", onVolumeChange);
        el.removeEventListener("seeking", onSeeking);
        el.removeEventListener("seeked", onSeeked);
        el.removeEventListener("timeupdate", onTimeUpdate);
      };
    }

    this.resyncAuxAudio(trackIndex, el);
  }

  public resumeAuxAudio() {
    if (this.auxAudio && this.auxAudio.paused) {
      this.auxAudio.play().catch(() => {});
    }
  }

  private debouncedResync(trackIndex: number, videoEl: HTMLMediaElement) {
    if (this.resyncDebounceTimer) {
      clearTimeout(this.resyncDebounceTimer);
    }
    this.resyncDebounceTimer = setTimeout(() => {
      this.resyncAuxAudio(trackIndex, videoEl);
    }, 300);
  }

  private resyncAuxAudio(trackIndex: number, videoEl?: HTMLMediaElement | null) {
    const aux = this.auxAudio;
    const el =
      videoEl ||
      this.currentVideoEl ||
      (typeof document !== "undefined"
        ? (document.getElementById("leftVideo") as HTMLMediaElement)
        : null);
    if (!aux || !el) return;
    const ss = Math.max(0, el.currentTime);
    this.auxAudioStartOffset = ss;

    let torrentRef = this.currentMediaTorrent;
    if (!torrentRef) {
      torrentRef = el.currentSrc || el.src || "";
    }
    if (!torrentRef && typeof document !== "undefined") {
      const leftEl = document.getElementById("leftVideo") as HTMLMediaElement;
      torrentRef = leftEl?.currentSrc || leftEl?.src || "";
    }
    const { torrent: cleanTorrent, fileParam, seasonEpParam } =
      this.extractTorrentParams(torrentRef);

    if (!cleanTorrent) return;

    const reqGen = ++this.auxReqGen;
    this.isAuxLoading = true;
    this.auxLoadStartedAt = Date.now();

    const baseUrl = `${serverPath}/streamAudio?torrent=${encodeURIComponent(cleanTorrent)}&track=${trackIndex}&ss=${ss.toFixed(1)}${fileParam}${seasonEpParam}`;
    void withStreamKey(baseUrl).then((signedUrl) => {
      if (reqGen !== this.auxReqGen || !this.auxAudio) return;
      this.auxAudio.src = signedUrl;
      this.auxAudio.playbackRate = el.playbackRate || 1;
      this.auxAudio.volume = el.volume;
      this.auxAudio.muted = false;
      el.muted = true;
      if (!el.paused) {
        this.auxAudio.play().catch(() => {});
      }
    });
  }
}

export const audioEnhancer = new AudioEnhancerManager();
if (typeof window !== "undefined") {
  (window as any).dipkriAudioEnhancer = audioEnhancer;
}
