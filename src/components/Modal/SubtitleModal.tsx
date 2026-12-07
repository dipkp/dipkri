import React from "react";
import {
  Modal,
  Button,
  Switch,
  TextInput,
  ActionIcon,
  Loader,
} from "@mantine/core";
import { Socket } from "socket.io-client";
import { openFileSelector, serverPath } from "../../utils/utils";
import { withStreamKey } from "../../utils/streamAuth";
import { MetadataContext } from "../../MetadataContext";
import { getSubPrefs, saveSubPrefs } from "../PlayerSettings/playerSettings";
import {
  WPIconDownload,
  WPIconSearch,
  WPIconUpload,
  WPIconClose,
  WPIconCaptions,
  WPIconCheck,
  WPIconDatabase,
} from "../Icons/CustomIcons";
import styles from "./SubtitleModal.module.css";

interface SubtitleModalProps {
  closeModal: () => void;
  roomSubtitle: string | undefined;
  haveLock: () => boolean;
  roomMedia: string;
  socket: Socket;
  getMediaDisplayName: (input: string) => string;
  setSubtitleMode: (mode?: TextTrackMode) => void;
  getSubtitleMode: () => TextTrackMode;
}

interface SubtitleResult {
  id: string;
  type: string;
  attributes: {
    release?: string;
    language?: string;
    format?: string;
    files: { file_id: string; file_name?: string }[];
    [key: string]: any;
  };
}

export interface ParsedMediaQuery {
  title: string;
  season: number;
  episode: number;
}

export function parseMediaQuery(raw: string): ParsedMediaQuery {
  if (!raw) return { title: "", season: 0, episode: 0 };
  let str = raw.trim();

  // 1. Check if raw is a magnet link or has torrent= in query
  if (str.startsWith("magnet:") || str.includes("torrent=")) {
    let magnetUri = str;
    if (str.includes("torrent=")) {
      try {
        const u = new URL(str, typeof window !== "undefined" ? window.location.origin : "http://localhost");
        magnetUri = u.searchParams.get("torrent") || str;
      } catch {
        const match = str.match(/torrent=([^&]+)/);
        if (match) magnetUri = decodeURIComponent(match[1]);
      }
    }
    const dnMatch = magnetUri.match(/[?&]dn=([^&]+)/i);
    if (dnMatch && dnMatch[1]) {
      try {
        str = decodeURIComponent(dnMatch[1].replace(/\+/g, " "));
      } catch {
        str = dnMatch[1];
      }
    }
  }

  // 2. If it's a URL (e.g. m3u8, mp4, etc.)
  if (str.includes("://") || str.startsWith("/")) {
    try {
      const u = new URL(str, typeof window !== "undefined" ? window.location.origin : "http://localhost");
      const segments = u.pathname.split("/").filter(Boolean);
      let last = segments[segments.length - 1] || "";
      if (/^(index|master|playlist|stream|live|manifest|video)\.(m3u8|mpd|mp4|ts)$/i.test(last) && segments.length > 1) {
        last = segments[segments.length - 2];
      }
      str = last;
    } catch {
      str = str.split("?")[0].split("/").filter(Boolean).slice(-1)[0] || str;
    }
  }

  // 3. Strip file extensions
  str = str.replace(/\.(mp4|mkv|avi|webm|mov|flv|ts|m4v|m3u8|mpd|srt|vtt)$/i, "");

  // 4. Extract Season / Episode (e.g. S01E05, 1x05, Season 1 Episode 5, E05 / Ep 05)
  let season = 0;
  let episode = 0;
  const seMatch =
    str.match(/\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i) ||
    str.match(/\b(\d{1,2})x(\d{1,3})\b/i) ||
    str.match(/\bSeason[\s._-]*(\d{1,2})[\s._-]*(?:Episode|Ep)[\s._-]*(\d{1,3})\b/i);
  if (seMatch) {
    season = Number(seMatch[1]) || 0;
    episode = Number(seMatch[2]) || 0;
    str = str.slice(0, seMatch.index ?? str.length);
  } else {
    const epOnlyMatch = str.match(/\b(?:Episode|Ep)[\s._-]*(\d{1,3})\b/i);
    if (epOnlyMatch) {
      season = 1;
      episode = Number(epOnlyMatch[1]) || 0;
      str = str.slice(0, epOnlyMatch.index ?? str.length);
    }
  }

  // 5. Strip bracketed release tags like [YTS.MX], [RARBG], [Tel + Tam + Hin], etc.
  str = str.replace(/\[.*?\]/g, " ");

  // 6. Strip trailing scene group suffix like -YTS, -RARBG, -PSA, -Vegamovies
  str = str.replace(/-[A-Za-z0-9._]{2,20}$/, " ");

  // 7. Cut off release junk starting at resolution/source/codec markers when preceded by title words
  const junkStart = str.match(
    /(?:^|[\s._(-])(?:2160p|1080p|720p|576p|480p|360p|4k|uhd|bluray|blu-ray|bdrip|brrip|web-dl|webdl|webrip|web-rip|hdrip|hdtv|dvdrip|hdcam|camrip|predvd|telesync|x264|x265|h\.?264|h\.?265|hevc|10bit|8bit|remux)\b/i,
  );
  if (junkStart && typeof junkStart.index === "number" && junkStart.index > 2) {
    str = str.slice(0, junkStart.index);
  }

  // 8. Strip parenthetical audio / codec / resolution / year tags
  str = str.replace(/\((?:aac|ac3|dts|mp3|eac3|hin|tam|tel|eng|dual|multi|audio|[0-9]{3,4}p|(?:19|20)\d{2})\)/gi, " ");

  // 9. Clean remaining release tags, codecs, languages, and scene groups
  str = str.replace(/\b(2160p|1080p|720p|576p|480p|360p|4k|uhd|bluray|blu-ray|bdrip|brrip|web-dl|webdl|webrip|web-rip|web|hdrip|hdtv|dvdrip|hdcam|camrip|predvd|telesync|x264|x265|h264|h265|hevc|av1|10bit|8bit|hdr|hdr10|aac|ac3|eac3|dts|truehd|atmos|ddp5\.1|dd5\.1|yify|yts|ettv|rarbg|psa|eztv|hq|esub|esubs|dual|triple|multi|audio|hindi|english|eng|hin|tam|tel|dubbed|subbed|uncut|extended|unrated|remastered|proper|repack|xvid)\b/gi, " ");

  // 10. Clean leftover empty parentheses & trailing standalone 4-digit release year
  str = str.replace(/\(\s*\)/g, " ");
  str = str.replace(/[._\-–—]+/g, " ");
  str = str.replace(/\s+(?:19|20)\d{2}\s*$/, "");
  str = str.replace(/\s+/g, " ").trim();

  return { title: str, season, episode };
}

function cleanMovieTitle(raw: string): string {
  return parseMediaQuery(raw).title;
}

export class SubtitleModal extends React.Component<SubtitleModalProps> {
  static contextType = MetadataContext;
  declare context: React.ContextType<typeof MetadataContext>;

  state = {
    loading: false,
    downloadingId: null as string | null,
    hasSearched: false,
    searchResults: [] as SubtitleResult[],
    titleQuery: parseMediaQuery(
      this.props.getMediaDisplayName(this.props.roomMedia),
    ).title,
    isShowingSubtitles: this.props.getSubtitleMode() === "showing",
    selectedLanguage: (() => {
      const prefLang = getSubPrefs().lang;
      return prefLang ? prefLang.toUpperCase() : "ALL";
    })(),
    season: parseMediaQuery(
      this.props.getMediaDisplayName(this.props.roomMedia),
    ).season,
    episode: parseMediaQuery(
      this.props.getMediaDisplayName(this.props.roomMedia),
    ).episode,
    showUrlInput: !!this.props.roomSubtitle,
    secondarySubtitle:
      typeof localStorage !== "undefined"
        ? localStorage.getItem("dipkri-secondary-sub") || ""
        : "",
    manualSubtitleUrl: this.props.roomSubtitle || "",
  };

  subtitleInputDebounceTimer: number | null = null;

  setSecondarySubtitle = (url: string) => {
    try {
      if (url) {
        localStorage.setItem("dipkri-secondary-sub", url);
      } else {
        localStorage.removeItem("dipkri-secondary-sub");
      }
    } catch { }
    this.setState({ secondarySubtitle: url });
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("dipkri-secondary-sub-changed", { detail: url }),
      );
    }
  };

  componentWillUnmount() {
    if (this.subtitleInputDebounceTimer !== null) {
      clearTimeout(this.subtitleInputDebounceTimer);
      this.subtitleInputDebounceTimer = null;
    }
  }

  componentDidUpdate(prevProps: SubtitleModalProps) {
    if (prevProps.roomSubtitle !== this.props.roomSubtitle) {
      this.setState({ manualSubtitleUrl: this.props.roomSubtitle || "" });
    }
  }

  async componentDidMount() {
    let query = this.state.titleQuery;
    if (
      this.props.roomMedia.includes("/stream?torrent=magnet") ||
      this.props.roomMedia.includes("torrent=magnet%3A")
    ) {
      const re = /(?:&|%26)fileIndex=(\d+)/i;
      const match = re.exec(this.props.roomMedia);
      if (match) {
        const fileIndex = match[1];
        if (fileIndex) {
          try {
            const dataUrl = await withStreamKey(
              this.props.roomMedia.replace("/stream", "/data"),
            );
            const response = await fetch(dataUrl);
            if (response.ok) {
              const data = await response.json();
              if (data?.files?.[fileIndex]?.name) {
                const parsed = parseMediaQuery(data.files[fileIndex].name);
                query = parsed.title;
                this.setState({
                  titleQuery: parsed.title,
                  season: parsed.season,
                  episode: parsed.episode,
                });
              }
            }
          } catch (e) {
            console.warn("Failed to fetch torrent filename for subtitles:", e);
          }
        }
      }
    }
    // Auto-search immediately so subtitles appear with 0 extra clicks!
    if (query && query.trim() && query !== "Torrent" && query !== "Torrent Stream") {
      this.searchByTitle();
    }
  }

  uploadSubtitle = async () => {
    try {
      const files = await openFileSelector(".srt,.vtt");
      if (!files || files.length === 0) {
        return;
      }
      const file = files[0];
      const reader = new FileReader();
      reader.addEventListener("error", () => {
        console.error("Subtitle file read error");
      });
      reader.addEventListener("load", async (event) => {
        try {
          const subData = event.target?.result;
          const resp = await fetch(serverPath + "/subtitle", {
            method: "POST",
            body: subData,
            headers: { "Content-Type": "text/plain" },
          });
          if (!resp.ok) {
            console.error("Subtitle upload failed:", resp.status);
            return;
          }
          const json = await resp.json();
          if (json?.hash) {
            this.props.socket.emit(
              "CMD:subtitle",
              serverPath + "/subtitle/" + json.hash,
            );
            this.props.setSubtitleMode("showing");
            this.setState({ isShowingSubtitles: true });
          }
        } catch (err) {
          console.error("Subtitle upload error:", err);
        }
      });
      reader.readAsText(file);
    } catch (err) {
      console.error("Subtitle upload error:", err);
    }
  };

  searchByTitle = async () => {
    if (!this.state.titleQuery.trim()) return;
    this.setState({ loading: true, hasSearched: true, selectedLanguage: "ALL" });
    try {
      const params = new URLSearchParams({
        title: this.state.titleQuery.trim(),
        lang: "all",
      });
      if (this.state.season > 0 && this.state.episode > 0) {
        params.set("season", String(this.state.season));
        params.set("episode", String(this.state.episode));
      }
      const resp = await fetch(serverPath + "/searchSubtitles?" + params.toString());
      const json = await resp.json();
      const list: SubtitleResult[] = Array.isArray(json) ? json : [];

      // Dedupe + prefer releases that name the requested episode.
      const seen = new Set<string>();
      const unique = list.filter((r) => {
        const key = String(r.id || r.attributes?.files?.[0]?.file_id || r.attributes?.release || "");
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const s = this.state.season;
      const e = this.state.episode;
      if (s > 0 && e > 0) {
        const epPattern = new RegExp(
          `(s0?${s}[\\s._-]*e0?${e}\\b|\\b${s}x0?${e}\\b|episode[\\s._-]*0?${e}\\b)`,
          "i",
        );
        unique.sort((a, b) => {
          const aName = a.attributes?.release || a.attributes?.files?.[0]?.file_name || "";
          const bName = b.attributes?.release || b.attributes?.files?.[0]?.file_name || "";
          const aMatch = epPattern.test(aName) ? 1 : 0;
          const bMatch = epPattern.test(bName) ? 1 : 0;
          if (aMatch !== bMatch) return bMatch - aMatch;
          return 0;
        });
      }

      this.setState({ searchResults: unique, loading: false });
    } catch (e) {
      console.warn("Subtitle search by title error:", e);
      this.setState({ searchResults: [], loading: false });
    }
  };

  searchByHash = async () => {
    this.setState({ loading: true, hasSearched: true, selectedLanguage: "ALL" });
    try {
      const resp = await fetch(
        serverPath +
        "/searchSubtitles?url=" +
        encodeURIComponent(this.props.roomMedia),
      );
      const json = await resp.json();
      this.setState({
        searchResults: Array.isArray(json) ? json : [],
        loading: false,
      });
    } catch (e) {
      console.warn("Subtitle search by hash error:", e);
      this.setState({ searchResults: [], loading: false });
    }
  };

  applyOpenSubtitle = async (result: SubtitleResult) => {
    const fileId = result.attributes.files?.[0]?.file_id;
    const downloadUrl = (result.attributes as any).downloadUrl || "";
    if (!fileId && !downloadUrl) return;
    this.setState({ downloadingId: result.id });
    try {
      const q = new URLSearchParams();
      if (downloadUrl) q.set("downloadUrl", downloadUrl);
      if (fileId) q.set("file_id", fileId);
      const resp = await fetch(
        serverPath + "/downloadSubtitles?" + q.toString(),
      );
      const data = await resp.json();
      if (data?.link) {
        this.props.socket.emit("CMD:subtitle", serverPath + data.link);
        this.props.setSubtitleMode("showing");
        this.setState({ isShowingSubtitles: true });
      }
    } catch (err) {
      console.error("Failed to download subtitle:", err);
    } finally {
      this.setState({ downloadingId: null });
    }
  };

  applySecondarySubtitle = async (result: SubtitleResult) => {
    const fileId = result.attributes.files?.[0]?.file_id;
    const downloadUrl = (result.attributes as any).downloadUrl || "";
    if (!fileId && !downloadUrl) return;
    this.setState({ downloadingId: result.id });
    try {
      const q = new URLSearchParams();
      if (downloadUrl) q.set("downloadUrl", downloadUrl);
      if (fileId) q.set("file_id", fileId);
      const resp = await fetch(
        serverPath + "/downloadSubtitles?" + q.toString(),
      );
      const data = await resp.json();
      if (data?.link) {
        this.setSecondarySubtitle(serverPath + data.link);
      }
    } catch (err) {
      console.error("Failed to download secondary subtitle:", err);
    } finally {
      this.setState({ downloadingId: null });
    }
  };

  render() {
    const { closeModal, haveLock, roomSubtitle } = this.props;
    const canControl = haveLock();

    // Compute distinct languages and counts from search results
    const languageCounts: { [code: string]: number } = {};
    for (const r of this.state.searchResults) {
      const lang = (r.attributes?.language || "EN").toUpperCase();
      languageCounts[lang] = (languageCounts[lang] || 0) + 1;
    }
    const distinctLanguages = Object.keys(languageCounts).sort();

    // Filter results based on selected language chip
    const filteredResults =
      this.state.selectedLanguage === "ALL"
        ? this.state.searchResults
        : this.state.searchResults.filter(
          (r) =>
            (r.attributes?.language || "EN").toUpperCase() ===
            this.state.selectedLanguage,
        );

    const isMobile =
      typeof window !== "undefined" &&
      (window.innerWidth < 600 || window.innerHeight < 520);
    const fsTarget =
      typeof document !== "undefined"
        ? ((document.fullscreenElement ||
          (document as any).webkitFullscreenElement) as HTMLElement | null) ||
        document.body
        : undefined;

    return (
      <Modal
        opened
        onClose={closeModal}
        centered
        className={styles.subtitleModalRoot}
        fullScreen={isMobile}
        size={isMobile ? "100%" : "lg"}
        zIndex={2001}
        portalProps={{
          target: fsTarget,
        }}
        title={
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                background: "rgba(99, 102, 241, 0.2)",
                color: "#818cf8",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <WPIconCaptions size={18} />
            </div>
            <span
              style={{
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 700,
                fontSize: 17,
              }}
            >
              Subtitles & Captions
            </span>
          </div>
        }
      >
        <div className={styles.modalContainer}>
          {/* Top Compact Toolbar: Display Toggle & Upload File */}
          <div className={styles.topToolbar}>
            <div className={styles.switchGroup}>
              <span className={styles.switchLabel}>
                <WPIconCaptions size={16} color="#818cf8" />
                Captions
              </span>
              <Switch
                size="sm"
                color="indigo"
                checked={this.state.isShowingSubtitles}
                onChange={(e) => {
                  const checked = e.currentTarget.checked;
                  this.props.setSubtitleMode(checked ? "showing" : "hidden");
                  this.setState({ isShowingSubtitles: checked });
                }}
              />
            </div>

            <div className={styles.toolbarActions}>
              <Button
                size="xs"
                variant="light"
                color="indigo"
                onClick={this.uploadSubtitle}
                disabled={!canControl}
                leftSection={<WPIconUpload size={14} />}
              >
                Upload .SRT
              </Button>
            </div>
          </div>

          {/* Active Subtitle Pill Banner */}
          {roomSubtitle && (
            <div className={styles.activeBanner}>
              <div className={styles.activeInfo}>
                <span className={styles.activeDot} />
                <span className={styles.activeTitle} title={roomSubtitle}>
                  Active: {cleanMovieTitle(roomSubtitle) || roomSubtitle}
                </span>
              </div>
              <ActionIcon
                size="sm"
                color="red"
                variant="subtle"
                disabled={!canControl}
                onClick={() => this.props.socket.emit("CMD:subtitle", "")}
                title="Remove current subtitle"
              >
                <WPIconClose size={14} />
              </ActionIcon>
            </div>
          )}

          {/* U7: Secondary Subtitle Banner */}
          {this.state.secondarySubtitle && (
            <div className={styles.activeBanner} style={{ borderColor: "#525DF1" }}>
              <div className={styles.activeInfo}>
                <span className={styles.activeDot} style={{ background: "#525DF1" }} />
                <span className={styles.activeTitle} title={this.state.secondarySubtitle}>
                  Secondary: {cleanMovieTitle(this.state.secondarySubtitle) || this.state.secondarySubtitle}
                </span>
              </div>
              <ActionIcon
                size="sm"
                color="gray"
                variant="subtle"
                onClick={() => this.setSecondarySubtitle("")}
                title="Remove secondary subtitle"
              >
                <WPIconClose size={14} />
              </ActionIcon>
            </div>
          )}

          {/* Search OpenSubtitles Section */}
          <div className={styles.searchSection}>
            <div className={styles.searchBarRow}>
              <TextInput
                size="sm"
                style={{ flex: 1, minWidth: 0 }}
                placeholder="Movie or series name..."
                value={this.state.titleQuery}
                onChange={(e) => this.setState({ titleQuery: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && canControl) {
                    this.searchByTitle();
                  }
                }}
                disabled={!canControl}
              />
              <Button
                size="sm"
                loading={this.state.loading}
                color="indigo"
                style={{ flexShrink: 0 }}
                disabled={!canControl || !this.state.titleQuery.trim()}
                onClick={this.searchByTitle}
                leftSection={<WPIconSearch size={14} />}
              >
                Search
              </Button>
            </div>

            <div className={styles.searchActions}>
              <div className={styles.seInputGroup}>
                <TextInput
                  size="xs"
                  type="number"
                  min={0}
                  aria-label="Season"
                  title="Season (leave empty for movies)"
                  leftSection={<span className={styles.sePrefix}>S</span>}
                  leftSectionWidth={22}
                  className={styles.seInput}
                  placeholder="-"
                  value={this.state.season > 0 ? String(this.state.season) : ""}
                  onChange={(e) =>
                    this.setState({ season: Math.max(0, Number(e.target.value) || 0) })
                  }
                  disabled={!canControl}
                />
                <TextInput
                  size="xs"
                  type="number"
                  min={0}
                  aria-label="Episode"
                  title="Episode (leave empty for movies)"
                  leftSection={<span className={styles.sePrefix}>E</span>}
                  leftSectionWidth={22}
                  className={styles.seInput}
                  placeholder="-"
                  value={this.state.episode > 0 ? String(this.state.episode) : ""}
                  onChange={(e) =>
                    this.setState({ episode: Math.max(0, Number(e.target.value) || 0) })
                  }
                  disabled={!canControl}
                />
              </div>
              <Button
                size="xs"
                loading={this.state.loading}
                color="gray"
                variant="subtle"
                disabled={!canControl}
                onClick={this.searchByHash}
                leftSection={<WPIconDatabase size={13} />}
              >
                Match by Hash
              </Button>
            </div>

            {/* Language Filter Chips if results are present */}
            {distinctLanguages.length > 1 && !this.state.loading && (
              <div className={styles.filterRow}>
                <button
                  type="button"
                  className={`${styles.filterChip} ${this.state.selectedLanguage === "ALL" ? styles.filterChipActive : ""}`}
                  onClick={() => {
                    this.setState({ selectedLanguage: "ALL" });
                    saveSubPrefs({ lang: "en" });
                  }}
                >
                  All <span className={styles.chipCount}>({this.state.searchResults.length})</span>
                </button>
                {distinctLanguages.map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    className={`${styles.filterChip} ${this.state.selectedLanguage === lang ? styles.filterChipActive : ""}`}
                    onClick={() => {
                      this.setState({ selectedLanguage: lang });
                      saveSubPrefs({ lang: lang.toLowerCase() });
                    }}
                  >
                    {lang} <span className={styles.chipCount}>({languageCounts[lang]})</span>
                  </button>
                ))}
              </div>
            )}

            {/* Search Results Display Area */}
            {this.state.loading && (
              <div className={styles.emptyState}>
                <Loader size="sm" color="indigo" />
                <span>Searching subtitle databases...</span>
              </div>
            )}

            {!this.state.loading && filteredResults.length > 0 && (
              <div className={styles.resultsContainer}>
                {filteredResults.map((result) => {
                  const isDownloading = this.state.downloadingId === result.id;
                  const lang = (result.attributes?.language || "EN").toUpperCase();
                  const release =
                    result.attributes?.release ||
                    result.attributes?.files?.[0]?.file_name ||
                    "Subtitle track";
                  const downloadUrl = (result.attributes as any).downloadUrl || "";
                  const isCurrentActive =
                    roomSubtitle &&
                    (roomSubtitle.includes(result.id) ||
                      (downloadUrl && roomSubtitle.includes(downloadUrl)));

                  return (
                    <div
                      key={result.id}
                      className={`${styles.resultCard} ${isCurrentActive ? styles.resultCardActive : ""}`}
                    >
                      <div className={styles.resultInfo}>
                        <div className={styles.resultTitle} title={release}>
                          {release}
                        </div>
                        <div className={styles.resultMeta}>
                          <span className={styles.langBadge}>{lang}</span>
                          <span className={styles.formatBadge}>
                            {result.attributes?.format || "SRT"}
                          </span>
                        </div>
                      </div>

                      {isCurrentActive ? (
                        <Button
                          size="xs"
                          color="teal"
                          variant="light"
                          disabled
                          leftSection={<WPIconCheck size={14} />}
                        >
                          Active
                        </Button>
                      ) : (
                        <div style={{ display: "flex", gap: 6 }}>
                          <Button
                            size="xs"
                            color="indigo"
                            variant="filled"
                            loading={isDownloading}
                            disabled={!canControl || isDownloading}
                            onClick={() => this.applyOpenSubtitle(result)}
                            leftSection={
                              isDownloading ? undefined : (
                                <WPIconDownload size={14} />
                              )
                            }
                          >
                            Apply
                          </Button>
                          {(result.attributes.files?.[0]?.file_id || downloadUrl) && (
                            <Button
                              size="xs"
                              color="gray"
                              variant="light"
                              loading={isDownloading}
                              disabled={isDownloading}
                              onClick={() => this.applySecondarySubtitle(result)}
                              title="Set as Secondary Subtitle (Dual-Language)"
                            >
                              + 2nd
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {!this.state.loading &&
              this.state.hasSearched &&
              this.state.searchResults.length === 0 && (
                <div className={styles.emptyState}>
                  <span>No subtitles found. Try editing the search title above or upload an .srt file.</span>
                </div>
              )}

            {/* Collapsible Direct URL Link Input */}
            <div className={styles.urlToggleRow}>
              <button
                type="button"
                className={styles.urlToggleBtn}
                onClick={() =>
                  this.setState({ showUrlInput: !this.state.showUrlInput })
                }
              >
                {this.state.showUrlInput
                  ? "Hide Direct Subtitle URL"
                  : "+ Direct Subtitle URL"}
              </button>
            </div>

            {this.state.showUrlInput && (
              <div className={styles.urlInputRow}>
                <TextInput
                  style={{ flex: 1 }}
                  size="xs"
                  placeholder="https://.../subtitles.vtt or .srt URL"
                  value={this.state.manualSubtitleUrl}
                  disabled={!canControl}
                  onChange={(e) => {
                    const val = e.target.value;
                    // Update local state immediately
                    this.setState({ manualSubtitleUrl: val });
                    // Debounce: only emit on Enter/blur or after 300ms
                    if (this.subtitleInputDebounceTimer !== null) {
                      clearTimeout(this.subtitleInputDebounceTimer);
                    }
                    this.subtitleInputDebounceTimer = window.setTimeout(() => {
                      let url = val;
                      // Prepend serverPath for relative URLs
                      if (url.startsWith("/")) {
                        url = serverPath + url;
                      }
                      this.props.socket.emit("CMD:subtitle", url);
                    }, 300);
                  }}
                  onBlur={(e) => {
                    if (!canControl) return;
                    if (this.subtitleInputDebounceTimer !== null) {
                      clearTimeout(this.subtitleInputDebounceTimer);
                      this.subtitleInputDebounceTimer = null;
                    }
                    let url = e.target.value;
                    if (url.startsWith("/")) {
                      url = serverPath + url;
                    }
                    this.props.socket.emit("CMD:subtitle", url);
                  }}
                  onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                    if (e.key === "Enter" && canControl) {
                      if (this.subtitleInputDebounceTimer !== null) {
                        clearTimeout(this.subtitleInputDebounceTimer);
                        this.subtitleInputDebounceTimer = null;
                      }
                      let url = e.currentTarget.value;
                      if (url.startsWith("/")) {
                        url = serverPath + url;
                      }
                      this.props.socket.emit("CMD:subtitle", url);
                    }
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </Modal>
    );
  }
}
