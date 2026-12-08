import React, { useState, useEffect, useRef } from "react";
import styles from "./MovieModal.module.css";
import {
  type MovieSearchResult,
  type MovieDetails,
  type MovieSeasonEpisode,
  type MovieServer,
  type MovieDirectStream,
  createMovieProtocolUrl,
  buildMovieEmbedUrl,
  serverPath,
} from "../../utils/utils";
import { withStreamKey } from "../../utils/streamAuth";
import { Loader } from "@mantine/core";
import firebase from "firebase/compat/app";
import {
  tmdbDetails,
  tmdbSearch,
  tmdbSeason,
  tmdbTrending,
  tmdbDiscover,
  tmdbRecent,
  tmdbSimilar,
  tmdbFallbackAvailable,
} from "../../utils/tmdbClient";

interface MovieNavSnapshot {
  searchQuery: string;
  filterType: "trending" | "movie" | "tv";
  items: MovieSearchResult[];
  scrollTop: number;
}

interface MovieModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPlay: (movieUrl: string) => void;
  onQueue: (movieUrl: string) => void;
  canControl?: boolean;
  onOpenVBrowser?: (url: string) => void;
  onAddToRoulette?: (title: string, url: string) => void;
  roulettePool?: Array<{
    id: string;
    clientId: string;
    userName: string;
    title: string;
    url: string;
  }>;
  canSpinRoulette?: boolean;
  onSpinRoulette?: () => void;
  onClearRoulette?: () => void;
}

const MOVIE_GENRES = [
  { label: "Action", id: 28 },
  { label: "Thriller", id: 53 },
  { label: "Comedy", id: 35 },
  { label: "Horror", id: 27 },
  { label: "Romance", id: 10749 },
  { label: "Sci-Fi", id: 878 },
  { label: "Drama", id: 18 },
  { label: "Crime", id: 80 },
  { label: "Animation", id: 16 },
] as const;

const TV_GENRES = [
  { label: "Crime & Thriller", id: 80 },
  { label: "Sci-Fi & Fantasy", id: 10765 },
  { label: "Drama", id: 18 },
  { label: "Comedy", id: 35 },
  { label: "Action & Adventure", id: 10759 },
  { label: "Mystery", id: 9648 },
  { label: "Animation", id: 16 },
  { label: "Documentary", id: 99 },
] as const;

const SERVER_OPTIONS: Array<{ id: MovieServer; name: string; tag: string }> = [
  { id: "vidlink", name: "VidLink HD", tag: "Primary • Fast CDN • Auto Subs • Sync" },
  { id: "vidsrc_pm", name: "VidSrc PM", tag: "Reliable Mirror • Multiple Streams" },
  { id: "twoembed", name: "2Embed Multi", tag: "Direct Stream Mirror" },
  { id: "apiplayer", name: "APIPlayer", tag: "Global Mirror" },
];

// TMDB matches titles literally, so "begins batman" returns nothing. These
// helpers fire a few word-order / stopword variants and merge the hits.
const SEARCH_STOPWORDS = new Set([
  "the", "a", "an", "movie", "film", "full", "hd", "hindi", "dubbed",
  "subbed", "part", "series", "watch", "online",
]);

const normalizeForSearch = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const buildSearchVariants = (raw: string): string[] => {
  const base = raw.trim();
  const words = normalizeForSearch(raw).split(" ").filter(Boolean);
  const core = words.filter((w) => !SEARCH_STOPWORDS.has(w));
  const variants = new Set<string>();

  if (base) variants.add(base);
  if (words.length > 1) variants.add([...words].reverse().join(" "));
  if (core.length > 0 && core.join(" ") !== normalizeForSearch(base)) {
    variants.add(core.join(" "));
  }
  if (core.length > 1) {
    variants.add(`${core[core.length - 1]} ${core[0]}`);
    variants.add(core.slice(0, 2).join(" "));
  }

  return [...variants].filter(Boolean).slice(0, 4);
};

const searchRelevance = (title: string, query: string): number => {
  const hay = normalizeForSearch(title);
  const tokens = normalizeForSearch(query).split(" ").filter(Boolean);
  if (!tokens.length) return 0;
  return tokens.filter((token) => hay.includes(token)).length / tokens.length;
};

export const MovieModal: React.FC<MovieModalProps> = ({
  isOpen,
  onClose,
  onPlay,
  onQueue,
  canControl = true,
  onAddToRoulette,
  roulettePool = [],
  canSpinRoulette = false,
  onSpinRoulette,
  onClearRoulette,
  onOpenVBrowser,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterType, setFilterType] = useState<"trending" | "movie" | "tv">("movie");
  const [items, setItems] = useState<MovieSearchResult[]>([]);
  const [loading, setLoading] = useState(false);

  // Netflix Browse UI states
  const [viewMode, setViewMode] = useState<"rows" | "grid">("rows");
  const [gridSort, setGridSort] = useState<"suggested" | "year" | "az">("suggested");
  const [genresMenuOpen, setGenresMenuOpen] = useState(false);
  const [activeGenre, setActiveGenre] = useState<{ label: string; id: number } | null>(null);
  const [heroMuted, setHeroMuted] = useState(true);
  const [navScrolled, setNavScrolled] = useState(false);
  const [myListIds, setMyListIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("dipkri-my-list");
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [likedIds, setLikedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("dipkri-liked-list");
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [genreRails, setGenreRails] = useState<Record<number, MovieSearchResult[]>>({});
  const [similarItems, setSimilarItems] = useState<MovieSearchResult[]>([]);
  const [rowPages, setRowPages] = useState<Record<string, number>>({});
  const railRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Detail View State
  const [selectedMedia, setSelectedMedia] = useState<MovieDetails | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [listError, setListError] = useState("");
  const [streamNotice, setStreamNotice] = useState("");
  const [directStreams, setDirectStreams] = useState<MovieDirectStream[]>([]);
  const [loadingStreams, setLoadingStreams] = useState(false);
  const [selectedStreamIndex, setSelectedStreamIndex] = useState(0);
  const [audioFilter, setAudioFilter] = useState<
    "sub" | "dub" | "dual" | "hindi"
  >("sub");
  // Quality filter: "auto" keeps the current best pick, otherwise the user pins
  // a resolution and we auto-select that tier's best-seeded stream.
  const [qualityFilter, setQualityFilter] = useState<string>("auto");
  const [detailsError, setDetailsError] = useState("");
  const lastSelectedRef = useRef<MovieSearchResult | null>(null);

  const [selectedServer, setSelectedServer] = useState<MovieServer>("vidlink");
  const [selectedSeason, setSelectedSeason] = useState(1);
  const [selectedEpisode, setSelectedEpisode] = useState(1);
  const [episodes, setEpisodes] = useState<MovieSeasonEpisode[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [recommendedItems, setRecommendedItems] = useState<MovieSearchResult[]>([]);
  const [recentItems, setRecentItems] = useState<MovieSearchResult[]>([]);
  const [genreItems, setGenreItems] = useState<MovieSearchResult[]>([]);
  const [loadingGenre, setLoadingGenre] = useState(false);

  const toggleMyList = (item: MovieSearchResult) => {
    const key = `${item.type}-${item.id}`;
    setMyListIds((prev) => {
      const next = prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key];
      try {
        localStorage.setItem("dipkri-my-list", JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const toggleLiked = (item: MovieSearchResult) => {
    const key = `${item.type}-${item.id}`;
    setLikedIds((prev) => {
      const next = prev.includes(key) ? prev.filter((x) => x !== key) : [...prev, key];
      try {
        localStorage.setItem("dipkri-liked-list", JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const scrollRail = (railKey: string, dir: -1 | 1) => {
    const el = railRefs.current[railKey];
    if (!el) return;
    const step = Math.max(320, el.clientWidth * 0.78);
    el.scrollBy({ left: dir * step, behavior: "smooth" });
    setRowPages((prev) => {
      const cur = prev[railKey] || 0;
      const next = Math.max(0, Math.min(3, cur + dir));
      return { ...prev, [railKey]: next };
    });
  };

  const searchDebounceRef = useRef<any>(null);
  const prewarmedRef = useRef<Set<string>>(new Set());
  const modalBodyRef = useRef<HTMLDivElement | null>(null);
  const navHistoryRef = useRef<MovieNavSnapshot[]>([]);
  const restoredScrollRef = useRef<number | null>(null);

  const pushNavSnapshot = () => {
    const snap: MovieNavSnapshot = {
      searchQuery,
      filterType,
      items,
      scrollTop: modalBodyRef.current?.scrollTop || 0,
    };
    const stack = navHistoryRef.current;
    const top = stack[stack.length - 1];
    if (
      top &&
      top.searchQuery === snap.searchQuery &&
      top.filterType === snap.filterType &&
      top.items === snap.items
    ) {
      return;
    }
    stack.push(snap);
    if (stack.length > 20) stack.shift();
  };

  const restoreScrollLater = (top: number) => {
    restoredScrollRef.current = top;
    requestAnimationFrame(() => {
      if (modalBodyRef.current && restoredScrollRef.current !== null) {
        modalBodyRef.current.scrollTop = restoredScrollRef.current;
        restoredScrollRef.current = null;
      }
    });
  };

  // Start fetching torrent metadata the moment a stream is highlighted, so the
  // player does not spend its first minute waiting for peers.
  const prewarmStream = (magnet: string) => {
    if (!magnet || prewarmedRef.current.has(magnet)) return;
    prewarmedRef.current.add(magnet);
    const baseStreamUrl = `${serverPath}/stream?torrent=${encodeURIComponent(magnet)}&raw=1`;
    const baseDataUrl = `${serverPath}/data?torrent=${encodeURIComponent(magnet)}`;
    void withStreamKey(baseDataUrl)
      .then((signedDataUrl) => fetch(signedDataUrl))
      .catch(() => { });
    void withStreamKey(baseStreamUrl)
      .then((signedUrl) => {
        // Head: first megabyte for the container + first frames.
        fetch(signedUrl, { headers: { Range: "bytes=0-1048575" } })
          .then((r) => r.arrayBuffer())
          .catch(() => { });
        // Tail: MP4 keeps its moov atom at the end.
        fetch(signedUrl, { headers: { Range: "bytes=-1048576" } })
          .then((r) => r.arrayBuffer())
          .catch(() => { });
      })
      .catch(() => { });
  };

  // 2160p / 4K / 1080p / 720p / 480p all collapse into one comparable label.
  const qualityTier = (q?: string): string => {
    const t = (q || "").toUpperCase();
    if (t.includes("2160") || t.includes("4K")) return "4K";
    if (t.includes("1080")) return "1080p";
    if (t.includes("720")) return "720p";
    if (t.includes("480")) return "480p";
    return "HD";
  };

  const QUALITY_TIERS = ["4K", "1080p", "720p", "480p", "HD"] as const;

  const availableQualities = QUALITY_TIERS.map((tier) => ({
    tier,
    count: directStreams.filter((s) => qualityTier(s.quality) === tier).length,
  })).filter((q) => q.count > 0);

  const passesFilters = (s: MovieDirectStream) => {
    if (qualityFilter !== "auto" && qualityTier(s.quality) !== qualityFilter) {
      return false;
    }
    const t = (s.cleanTitle || "").toLowerCase();
    if (audioFilter === "hindi") {
      return /\bhindi\b|\bhin\b|hindi[\s._-]*dubbed/.test(t);
    }
    if (audioFilter === "sub") return true;
    const dual = /dual[\s._-]*audio|multi[\s._-]*audio/.test(t);
    const dub = /\bdub(bed)?\b|english[\s._-]*audio/.test(t);
    return audioFilter === "dual" ? dual : dub || dual;
  };

  const visibleStreamCount = directStreams.filter(passesFilters).length;

  // Pin a resolution and highlight that tier's best-seeded stream right away,
  // so pressing Play uses exactly what the user just picked.
  const applyQualityFilter = (tier: string) => {
    setQualityFilter(tier);
    if (tier === "auto") return;
    const candidates = directStreams
      .map((s, idx) => ({ s, idx }))
      .filter(({ s }) => qualityTier(s.quality) === tier)
      .sort((a, b) => (b.s.seeders || 0) - (a.s.seeders || 0));
    if (candidates.length === 0) return;
    setSelectedStreamIndex(candidates[0].idx);
    prewarmStream(candidates[0].s.magnet);
  };

  const goBackStep = () => {
    if (selectedMedia || loadingDetails || detailsError) {
      setSelectedMedia(null);
      setLoadingDetails(false);
      setDetailsError("");
      setIsPreviewing(false);
      setDirectStreams([]);
      const snap = navHistoryRef.current.pop();
      if (snap) {
        setSearchQuery(snap.searchQuery);
        setFilterType(snap.filterType);
        if (snap.items.length > 0) {
          setItems(snap.items);
        } else {
          fetchTrending(snap.filterType);
        }
        restoreScrollLater(snap.scrollTop);
      }
      return;
    }

    if (navHistoryRef.current.length > 0) {
      const snap = navHistoryRef.current.pop()!;
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
      setSearchQuery(snap.searchQuery);
      setFilterType(snap.filterType);
      if (snap.items.length > 0) {
        setItems(snap.items);
      } else if (snap.searchQuery.trim()) {
        executeSearch(snap.searchQuery.trim(), snap.filterType === "trending" ? "all" : snap.filterType);
      } else {
        fetchTrending(snap.filterType);
      }
      restoreScrollLater(snap.scrollTop);
      return;
    }

    if (searchQuery.trim() !== "") {
      handleSearchChange("");
      return;
    }

    if (filterType !== "trending") {
      setFilterType("trending");
      fetchTrending("trending");
      return;
    }

    onClose();
  };

  useEffect(() => {
    if (!isOpen) return;
    if (items.length === 0 && !searchQuery) {
      fetchTrending();
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        goBackStep();
      }
    };
    const handleHardwareBack = (e: Event) => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      goBackStep();
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("dipkri-back", handleHardwareBack);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("dipkri-back", handleHardwareBack);
    };
  }, [isOpen, selectedMedia, loadingDetails, detailsError, searchQuery, filterType, items]);

  useEffect(() => {
    if (!isOpen || !tmdbFallbackAvailable) return;
    let cancelled = false;
    const scopeType: "movie" | "tv" = filterType === "tv" ? "tv" : "movie";
    const railGenres = (scopeType === "tv" ? TV_GENRES : MOVIE_GENRES).slice(0, 5);
    Promise.all([
      tmdbDiscover({ type: scopeType, sortBy: "vote_average.desc" }),
      tmdbRecent(scopeType),
      ...railGenres.map((g) =>
        tmdbDiscover({ type: scopeType, genreId: g.id }).then((r) => ({ id: g.id, results: r.results || [] })),
      ),
    ])
      .then(([recRes, recentRes, ...genreResults]) => {
        if (cancelled) return;
        setRecommendedItems(recRes.results || []);
        setRecentItems(recentRes.results || []);
        const map: Record<number, MovieSearchResult[]> = {};
        for (const gr of genreResults) {
          map[gr.id] = gr.results;
        }
        setGenreRails(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, filterType]);

  useEffect(() => {
    if (!isOpen || !tmdbFallbackAvailable || !activeGenre) return;
    let cancelled = false;
    setLoadingGenre(true);
    tmdbDiscover({
      type: filterType === "tv" ? "tv" : "movie",
      genreId: activeGenre.id,
    })
      .then((res) => {
        if (!cancelled) setGenreItems(res.results || []);
      })
      .catch(() => {
        if (!cancelled) setGenreItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingGenre(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeGenre, filterType]);

  useEffect(() => {
    if (!selectedMedia || !tmdbFallbackAvailable) {
      setSimilarItems([]);
      return;
    }
    let cancelled = false;
    tmdbSimilar(selectedMedia.id, selectedMedia.type)
      .then((res) => {
        if (!cancelled) setSimilarItems(res.results || []);
      })
      .catch(() => {
        if (!cancelled) setSimilarItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedMedia?.id, selectedMedia?.type]);

  const fetchTrending = async (type: "trending" | "movie" | "tv" = "trending") => {
    setLoading(true);
    setListError("");
    const scope: "all" | "movie" | "tv" = type === "trending" ? "all" : type;

    try {
      const res = await fetch(`${serverPath}/api/movies/trending?type=${scope}`);
      if (res.ok) {
        const data = await res.json();
        setItems(data.results || []);
        setLoading(false);
        return;
      }
      throw new Error(`trending HTTP ${res.status}`);
    } catch (e) {
      console.warn("Trending via server failed, trying browser TMDB:", e);
    }

    try {
      if (!tmdbFallbackAvailable) {
        setItems([]);
        setListError("Couldn't load movies right now. Check your connection and retry.");
        return;
      }
      const data = await tmdbTrending(scope);
      setItems(data.results || []);
    } catch (e) {
      console.error("Failed to load trending:", e);
      setItems([]);
      setListError("Couldn't load movies right now. Check your connection and retry.");
    } finally {
      setLoading(false);
    }
  };

  const handleSearchChange = (val: string) => {
    const wasEmpty = !searchQuery.trim();
    const isNowNonEmpty = Boolean(val.trim());
    if (wasEmpty && isNowNonEmpty) {
      pushNavSnapshot();
    }
    setSearchQuery(val);
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }

    if (!val.trim()) {
      fetchTrending(filterType);
      return;
    }

    searchDebounceRef.current = setTimeout(() => {
      executeSearch(val.trim(), filterType === "trending" ? "all" : filterType);
    }, 400);
  };

  const executeSearch = async (query: string, type: "all" | "movie" | "tv") => {
    setLoading(true);
    setListError("");
    try {
      const variants = buildSearchVariants(query);
      let anyRequestSucceeded = false;
      const batches = await Promise.all(
        variants.map(async (variant) => {
          try {
            const res = await fetch(
              `${serverPath}/api/movies/search?q=${encodeURIComponent(variant)}&type=${type}`,
            );
            if (!res.ok) return [] as MovieSearchResult[];
            anyRequestSucceeded = true;
            const data = await res.json();
            return (data.results || []) as MovieSearchResult[];
          } catch {
            return [] as MovieSearchResult[];
          }
        }),
      );

      const merged = new Map<string, MovieSearchResult>();
      batches.flat().forEach((item) => {
        merged.set(`${item.type}-${item.id}`, item);
      });

      const ranked = [...merged.values()]
        .map((item) => ({ item, score: searchRelevance(item.title, query) }))
        .sort(
          (a, b) =>
            b.score - a.score ||
            (b.item.voteCount || 0) - (a.item.voteCount || 0),
        )
        .map(({ item }) => item);

      if (ranked.length === 0 && tmdbFallbackAvailable) {
        let anyTmdbSucceeded = false;
        const fallbacks = await Promise.all(
          variants.map(async (variant) => {
            try {
              const data = await tmdbSearch(variant, type);
              anyTmdbSucceeded = true;
              return data.results || [];
            } catch {
              return [] as MovieSearchResult[];
            }
          }),
        );

        if (!anyRequestSucceeded && !anyTmdbSucceeded) {
          setItems([]);
          setListError("Search failed. Check your connection and retry.");
          return;
        }

        const fb = new Map<string, MovieSearchResult>();
        fallbacks.flat().forEach((item) => {
          fb.set(`${item.type}-${item.id}`, item);
        });

        setItems(
          [...fb.values()]
            .map((item) => ({ item, score: searchRelevance(item.title, query) }))
            .sort(
              (a, b) =>
                b.score - a.score ||
                (b.item.voteCount || 0) - (a.item.voteCount || 0),
            )
            .map(({ item }) => item),
        );
        return;
      }

      if (ranked.length === 0 && !anyRequestSucceeded) {
        setItems([]);
        setListError("Search failed. Check your connection and retry.");
        return;
      }

      setItems(ranked);
    } catch (e) {
      console.error("Search failed:", e);
      setListError("Search failed. Check your connection and retry.");
    } finally {
      setLoading(false);
    }
  };

  const handleFilterChange = (type: "trending" | "movie" | "tv") => {
    if (type !== filterType) {
      pushNavSnapshot();
    }
    setFilterType(type);
    if (type === "trending") {
      setSearchQuery("");
      fetchTrending("trending");
      return;
    }
    if (searchQuery.trim()) {
      executeSearch(searchQuery.trim(), type);
    } else {
      // No active search: load that category's trending list instead of leaving
      // the previous tab's results on screen.
      fetchTrending(type);
    }
  };

  const fetchDirectStreams = async (media: MovieDetails, season = 1, episode = 1) => {
    setLoadingStreams(true);
    setQualityFilter("auto");

    try {
      let streams: MovieDirectStream[] = [];
      let imdbForFallback = media.imdbId;

      // Try the existing backend first.
      try {
        const params = new URLSearchParams({
          tmdbId: String(media.id),
          type: media.type,
          title: media.title,
        });

        if (media.imdbId) params.set("imdbId", media.imdbId);

        if (media.type === "tv") {
          params.set("season", String(season));
          params.set("episode", String(episode));
        }

        const res = await fetch(`${serverPath}/api/movies/streams?${params}`);

        if (res.ok) {
          const data = await res.json();
          streams = data.streams || [];
          if (!imdbForFallback && data.imdbId) imdbForFallback = data.imdbId;
        }
      } catch (error) {
        console.warn("Backend stream lookup failed:", error);
      }

      // Browser fallback if the backend returns no streams.
      if (streams.length === 0 && imdbForFallback) {
        const endpoint =
          media.type === "tv"
            ? `https://torrentio.strem.fun/stream/series/${imdbForFallback}:${season}:${episode}.json`
            : `https://torrentio.strem.fun/stream/movie/${imdbForFallback}.json`;

        const res = await fetch(endpoint);

        if (!res.ok) {
          throw new Error(`Torrentio HTTP ${res.status}`);
        }

        const data = await res.json();

        streams = (data.streams || [])
          .map((s: any, idx: number): MovieDirectStream | null => {
            if (!s.infoHash) return null;

            const combined = `${s.name || ""} ${s.title || ""}`;
            const seederMatch = (s.title || "").match(/👤\s*(\d+)/);
            const sizeMatch = (s.title || "").match(/💾\s*([\d.]+\s*[GM]B)/i);
            const qualityMatch = combined.match(/(2160p|4k|1080p|720p|480p)/i);

            const quality = qualityMatch
              ? qualityMatch[1].toUpperCase()
              : "HD";
            const seeders = seederMatch ? Number(seederMatch[1]) : 0;
            const size = sizeMatch ? sizeMatch[1] : "";

            let codec = "";
            if (/x265|hevc/i.test(combined)) codec = "HEVC";
            else if (/x264|h264|avc/i.test(combined)) codec = "x264";

            const lines = (s.title || "")
              .split("\n")
              .map((line: string) => line.trim())
              .filter(Boolean);

            const cleanTitle =
              s.behaviorHints?.filename ||
              lines.find((line: string) =>
                !line.includes("👤") && !line.includes("💾")
              ) ||
              media.title;

            const dnTitle = cleanTitle || `${media.title} ${quality}`;
            const magnetParams = new URLSearchParams({
              xt: `urn:btih:${s.infoHash}`,
              dn: dnTitle,
              fileName: dnTitle,
              isMovie: "1",
            });

            if (media.type === "tv") {
              magnetParams.set("season", String(season));
              magnetParams.set("episode", String(episode));
            }

            if (s.fileIdx != null) {
              magnetParams.set("fileIndex", String(s.fileIdx));
            }

            (s.sources || [])
              .filter((src: string) => typeof src === "string" && src.startsWith("tracker:"))
              .forEach((src: string) => magnetParams.append("tr", src.slice(8)));

            return {
              id: idx,
              label: `${quality}${codec ? ` ${codec}` : ""}${size ? ` • ${size}` : ""}${seeders ? ` (${seeders} seeders)` : ""}`,
              quality,
              codec,
              seeders,
              size,
              cleanTitle,
              infoHash: s.infoHash,
              fileIdx: s.fileIdx,
              magnet: `magnet:?${magnetParams.toString()}`,
            };
          })
          .filter((s: MovieDirectStream | null): s is MovieDirectStream => s !== null);

        console.info("Browser Torrentio streams:", streams.length);
      }

      // Remove HEVC / x265 / H.265 streams so only universally playable streams are shown
      streams = streams.filter(
        (s) =>
          (s.codec || "").toUpperCase() !== "HEVC" &&
          !/\b(x265|hevc|h\.?265)\b/i.test(`${s.cleanTitle || ""} ${s.label || ""}`),
      );

      setDirectStreams(streams);

      if (streams.length > 0) {
        const preferred =
          streams.find((s) => {
            const q = (s.quality || "").toUpperCase();
            return (q === "1080P" || q === "4K" || q === "2160P") && s.seeders > 10;
          }) ||
          streams[0];

        const bestIdx = streams.indexOf(preferred);
        setSelectedStreamIndex(bestIdx !== -1 ? bestIdx : 0);
        setStreamNotice("");
      } else {
        console.warn("No direct streams found:", media.title);
      }
    } catch (error) {
      console.warn("Failed to fetch direct streams:", error);
      setDirectStreams([]);
    } finally {
      setLoadingStreams(false);
    }
  };

  const selectMediaItem = async (item: MovieSearchResult) => {
    pushNavSnapshot();
    setLoadingDetails(true);
    setDetailsError("");
    lastSelectedRef.current = item;
    setSelectedMedia(null);
    setIsPreviewing(false);
    setDirectStreams([]);
    try {
      let details: MovieDetails | null = null;

      try {
        // One retry: the VM<->TMDB link resets often, and a second attempt
        // costs nothing next to showing an empty screen.
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          const res = await fetch(
            `${serverPath}/api/movies/details?id=${item.id}&type=${item.type}`,
          );
          if (res.ok) {
            details = await res.json();
            break;
          }
          if (attempt === 2) throw new Error(`details HTTP ${res.status}`);
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
      } catch (serverError) {
        console.warn("Details via server failed, trying browser TMDB:", serverError);
        if (tmdbFallbackAvailable) {
          details = await tmdbDetails(item.id, item.type);
        }
      }

      if (!details) {
        setDetailsError(
          `Couldn't load "${item.title}". Tap Retry — if it keeps failing, the server can't reach TMDB right now.`,
        );
        return;
      }

      setSelectedMedia(details);
      if (details.type === "tv" && details.seasons && details.seasons.length > 0) {
        const firstSeasonNum = details.seasons[0].seasonNumber || 1;
        setSelectedSeason(firstSeasonNum);
        setSelectedEpisode(1);
        fetchSeasonEpisodes(details.id, firstSeasonNum);
        fetchDirectStreams(details, firstSeasonNum, 1);
      } else {
        fetchDirectStreams(details);
      }
    } catch (e) {
      console.error("Failed to load details:", e);
    } finally {
      setLoadingDetails(false);
    }
  };

  const fetchSeasonEpisodes = async (id: number, seasonNum: number) => {
    setLoadingEpisodes(true);
    try {
      const res = await fetch(`${serverPath}/api/movies/season?id=${id}&season=${seasonNum}`);
      if (res.ok) {
        const data = await res.json();
        setEpisodes(data.episodes || []);
        return;
      }
      throw new Error(`season HTTP ${res.status}`);
    } catch (e) {
      console.warn("Season via server failed, trying browser TMDB:", e);
      if (tmdbFallbackAvailable) {
        try {
          const data = await tmdbSeason(id, seasonNum);
          setEpisodes(data.episodes || []);
        } catch (fallbackError) {
          console.error("Failed to load season:", fallbackError);
        }
      }
    } finally {
      setLoadingEpisodes(false);
    }
  };

  const handleSeasonSelect = (seasonNum: number) => {
    setSelectedSeason(seasonNum);
    setSelectedEpisode(1);
    if (selectedMedia) {
      fetchSeasonEpisodes(selectedMedia.id, seasonNum);
      fetchDirectStreams(selectedMedia, seasonNum, 1);
    }
  };

  const handleSelectEpisode = (episodeNum: number) => {
    setSelectedEpisode(episodeNum);
    if (selectedMedia) {
      fetchDirectStreams(selectedMedia, selectedSeason, episodeNum);
    }
  };

  const handlePlaySelectedStream = (streamIdx?: number) => {
    if (!selectedMedia || !canControl) return;
    const targetIdx = typeof streamIdx === "number" ? streamIdx : selectedStreamIndex;
    const stream = directStreams[targetIdx] || directStreams[0];
    if (stream && stream.magnet) {
      onPlay(stream.magnet);
      onClose();
    }
  };

  const handlePlayMedia = (_season = selectedSeason, _episode = selectedEpisode) => {
    if (!selectedMedia) return;

    if (directStreams.length > 0) {
      const stream = directStreams[selectedStreamIndex] || directStreams[0];
      if (stream && stream.magnet) {
        setStreamNotice("");
        onPlay(stream.magnet);
        onClose();
        return;
      }
    }
    setStreamNotice("No direct streams available right now for this title.");
  };

  const handleQueueMedia = (season = selectedSeason, episode = selectedEpisode) => {
    if (!selectedMedia || !canControl) return;

    if (directStreams.length > 0) {
      const stream = directStreams[selectedStreamIndex] || directStreams[0];
      if (stream && stream.magnet) {
        onQueue(stream.magnet);
        return;
      }
    }

    const protocolUrl = createMovieProtocolUrl({
      tmdbId: String(selectedMedia.id),
      type: selectedMedia.type,
      title: selectedMedia.title,
      season: selectedMedia.type === "tv" ? season : undefined,
      episode: selectedMedia.type === "tv" ? episode : undefined,
      server: selectedServer,
    });
    onQueue(protocolUrl);
  };

  const handleAddToRoulette = (season = selectedSeason, episode = selectedEpisode) => {
    if (!selectedMedia || !onAddToRoulette || !canControl) return;
    if (directStreams.length > 0) {
      const stream = directStreams[selectedStreamIndex] || directStreams[0];
      if (stream && stream.magnet) {
        onAddToRoulette(selectedMedia.title, stream.magnet);
        return;
      }
    }
    const protocolUrl = createMovieProtocolUrl({
      tmdbId: String(selectedMedia.id),
      type: selectedMedia.type,
      title: selectedMedia.title,
      season: selectedMedia.type === "tv" ? season : undefined,
      episode: selectedMedia.type === "tv" ? episode : undefined,
      server: selectedServer,
    });
    const label =
      selectedMedia.type === "tv"
        ? `${selectedMedia.title} S${season}E${episode}`
        : selectedMedia.title;
    onAddToRoulette(label, protocolUrl);
  };

  const handlePlayEpisode = async (seasonNum: number, episodeNum: number) => {
    if (!selectedMedia) return;
    setSelectedSeason(seasonNum);
    setSelectedEpisode(episodeNum);
    setStreamNotice("");

    if (seasonNum === selectedSeason && episodeNum === selectedEpisode && directStreams.length > 0) {
      const stream = directStreams[selectedStreamIndex] || directStreams[0];
      if (stream && stream.magnet) {
        onPlay(stream.magnet);
        onClose();
        return;
      }
    }

    await fetchDirectStreams(selectedMedia, seasonNum, episodeNum);
  };

  if (!isOpen) return null;

  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modalContent} onClick={(e) => e.stopPropagation()}>
        {/* Sticky Netflix-Style Top Navbar */}
        <div className={`${styles.nfNavbar} ${navScrolled ? styles.nfNavbarScrolled : ""}`}>
          <div className={styles.nfNavLeft}>
            {Boolean(selectedMedia || detailsError || searchQuery.trim() || navHistoryRef.current.length > 0) && (
              <button
                type="button"
                className={styles.nfIconCircleBtn}
                onClick={goBackStep}
                title="Back"
              >
                ←
              </button>
            )}
            <span className={styles.nfBrandWordmark}>DIPKRI</span>
            {!selectedMedia && (
              <div className={styles.nfNavTabs}>
                <button
                  type="button"
                  className={`${styles.nfNavTab} ${filterType !== "tv" ? styles.nfNavTabActive : ""}`}
                  onClick={() => {
                    setActiveGenre(null);
                    setGenresMenuOpen(false);
                    handleFilterChange("movie");
                  }}
                >
                  Movies
                </button>
                <button
                  type="button"
                  className={`${styles.nfNavTab} ${filterType === "tv" ? styles.nfNavTabActive : ""}`}
                  onClick={() => {
                    setActiveGenre(null);
                    setGenresMenuOpen(false);
                    handleFilterChange("tv");
                  }}
                >
                  Web Series
                </button>
              </div>
            )}
          </div>

          <div className={styles.nfNavRight}>
            {!selectedMedia && (
              <div className={styles.nfSearchWrap}>
                <span className={styles.nfSearchIcon}>🔍</span>
                <input
                  type="text"
                  className={styles.nfSearchInput}
                  placeholder={filterType === "tv" ? "Search web series..." : "Search movies..."}
                  value={searchQuery}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  autoFocus={
                    typeof window !== "undefined" &&
                    window.innerWidth > 900 &&
                    !document.body.classList.contains("native-android")
                  }
                />
                {searchQuery && (
                  <button
                    type="button"
                    className={styles.nfSearchClear}
                    onClick={() => handleSearchChange("")}
                  >
                    ✕
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              className={styles.nfIconCircleBtn}
              onClick={onClose}
              title="Close"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Exact Netflix Sub-Header (Movies / Web Series + Genres Dropdown + Rows/Grid Toggle) */}
        {!selectedMedia && (
          <div className={styles.nfSubHeader}>
            <div className={styles.nfSubHeaderLeft}>
              <h2 className={styles.nfPageHeading}>
                {filterType === "tv" ? "Web Series" : "Movies"}
                {activeGenre ? ` • ${activeGenre.label}` : ""}
              </h2>
              <div style={{ position: "relative" }}>
                <button
                  type="button"
                  className={styles.nfGenresBtn}
                  onClick={() => setGenresMenuOpen((v) => !v)}
                >
                  <span>{activeGenre ? activeGenre.label : "Genres"}</span>
                  <span style={{ fontSize: 10 }}>▾</span>
                </button>
                {genresMenuOpen && (
                  <div className={styles.nfGenresDropdown}>
                    <button
                      type="button"
                      className={`${styles.nfGenreMenuItem} ${!activeGenre ? styles.nfGenreMenuItemActive : ""}`}
                      onClick={() => {
                        setActiveGenre(null);
                        setGenresMenuOpen(false);
                      }}
                    >
                      All {filterType === "tv" ? "Series" : "Movies"}
                    </button>
                    {(filterType === "tv" ? TV_GENRES : MOVIE_GENRES).map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        className={`${styles.nfGenreMenuItem} ${activeGenre?.id === g.id ? styles.nfGenreMenuItemActive : ""}`}
                        onClick={() => {
                          setActiveGenre(g);
                          setGenresMenuOpen(false);
                          setViewMode("grid");
                        }}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className={styles.nfSubHeaderRight}>
              {viewMode === "grid" && (
                <select
                  className={styles.nfSortSelect}
                  value={gridSort}
                  onChange={(e) => setGridSort(e.target.value as any)}
                  aria-label="Sort titles"
                >
                  <option value="suggested">Suggestions for you</option>
                  <option value="year">Year Released</option>
                  <option value="az">A–Z</option>
                </select>
              )}
              <div className={styles.nfViewToggle}>
                <button
                  type="button"
                  className={`${styles.nfViewToggleBtn} ${viewMode === "rows" ? styles.nfViewToggleBtnActive : ""}`}
                  onClick={() => setViewMode("rows")}
                  title="Browse Rows View"
                >
                  ☰
                </button>
                <button
                  type="button"
                  className={`${styles.nfViewToggleBtn} ${viewMode === "grid" ? styles.nfViewToggleBtnActive : ""}`}
                  onClick={() => setViewMode("grid")}
                  title="Grid View"
                >
                  ⊞
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Body */}
        <div
          ref={modalBodyRef}
          className={styles.modalBody}
          onScroll={(e) => setNavScrolled(e.currentTarget.scrollTop > 16)}
        >
          {(listError || streamNotice) && (
            <div
              role="alert"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                padding: "10px 14px",
                marginBottom: 12,
                borderRadius: 10,
                background: "rgba(255, 255, 255, 0.06)",
                border: "1px solid rgba(255, 255, 255, 0.16)",
                color: "#e4e4e7",
                fontSize: 13,
              }}
            >
              <span>{streamNotice || listError}</span>
              <button
                type="button"
                onClick={() => {
                  if (streamNotice) {
                    setStreamNotice("");
                  } else if (searchQuery.trim()) {
                    executeSearch(searchQuery.trim(), filterType === "trending" ? "all" : filterType);
                  } else {
                    fetchTrending(filterType);
                  }
                }}
                style={{
                  background: "#242832",
                  color: "#ffffff",
                  border: "none",
                  borderRadius: 6,
                  padding: "5px 10px",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                  flexShrink: 0,
                }}
              >
                {streamNotice ? "Dismiss" : "Retry"}
              </button>
            </div>
          )}
          {loading || loadingDetails ? (
            !selectedMedia && !detailsError && !searchQuery.trim() ? (
              <div className={styles.cinemaWrap}>
                <div className={styles.cinemaSkeletonHero} />
                <div className={styles.cinemaScroller}>
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className={styles.cinemaSkeletonCard} />
                  ))}
                </div>
              </div>
            ) : (
              <div className={styles.loadingSpinner}>
                <Loader size="md" color="gray" />
                <span>Fetching media library...</span>
              </div>
            )
          ) : selectedMedia ? (
            /* Exact Netflix Detail Modal (#191C24 Surface) + WatchParty Streams */
            <div className={styles.nfDetailShell}>
              <div className={styles.nfDetailHero}>
                {(selectedMedia.backdrop || selectedMedia.poster) && (
                  <img
                    src={selectedMedia.backdrop || selectedMedia.poster || ""}
                    alt={selectedMedia.title}
                    className={styles.nfDetailHeroImg}
                  />
                )}
                <div className={styles.nfDetailHeroGrad} />
                <button
                  type="button"
                  className={styles.nfDetailCloseCircle}
                  onClick={goBackStep}
                  title="Back to Browse"
                >
                  ✕
                </button>
                <div className={styles.nfDetailHeroOverlay}>
                  <h3 className={styles.nfDetailTitle}>{selectedMedia.title}</h3>
                  <div className={styles.nfDetailHeroActions}>
                    <button
                      type="button"
                      disabled={!canControl || directStreams.length === 0}
                      className={styles.cinemaPrimaryBtn}
                      style={!canControl ? { opacity: 0.45, cursor: "not-allowed" } : undefined}
                      onClick={() => handlePlaySelectedStream(0)}
                    >
                      ▶ {canControl ? "Play" : "Host Only"}
                    </button>
                    <button
                      type="button"
                      className={styles.nfCircleActionBtn}
                      onClick={() => toggleMyList(selectedMedia)}
                      title="Add to My List"
                    >
                      {myListIds.includes(`${selectedMedia.type}-${selectedMedia.id}`) ? "✓" : "+"}
                    </button>
                    <button
                      type="button"
                      className={styles.nfCircleActionBtn}
                      onClick={() => toggleLiked(selectedMedia)}
                      title="Like"
                    >
                      {likedIds.includes(`${selectedMedia.type}-${selectedMedia.id}`) ? "♥" : "👍"}
                    </button>
                  </div>
                </div>
              </div>

              {/* Two-Column Metadata Split (65% / 35%) */}
              <div className={styles.nfDetailMetaGrid}>
                <div className={styles.nfDetailMetaLeft}>
                  <div className={styles.nfMetaBadgesRow}>
                    <span className={styles.nfMatchText}>
                      {Math.min(99, Math.max(78, Math.round((selectedMedia.rating || 7.5) * 10)))}% Match
                    </span>
                    {selectedMedia.year && <span>{selectedMedia.year}</span>}
                    <span className={styles.nfMaturityBox}>
                      {selectedMedia.type === "tv" ? "TV-MA" : "U/A 16+"}
                    </span>
                    <span>
                      {selectedMedia.runtime
                        ? `${Math.floor(selectedMedia.runtime / 60)}h ${selectedMedia.runtime % 60}m`
                        : selectedMedia.numberOfSeasons
                          ? `${selectedMedia.numberOfSeasons} Seasons`
                          : "HD"}
                    </span>
                    <span className={styles.nfHdPill}>HD</span>
                  </div>
                  <p className={styles.nfDetailSynopsis}>
                    {selectedMedia.overview || "No overview available for this title."}
                  </p>
                </div>

                <div className={styles.nfDetailMetaRight}>
                  {selectedMedia.genres && selectedMedia.genres.length > 0 && (
                    <div>
                      <span className={styles.nfMetaLabel}>Genres: </span>
                      <span className={styles.nfMetaValue}>{selectedMedia.genres.join(", ")}</span>
                    </div>
                  )}
                  <div>
                    <span className={styles.nfMetaLabel}>This title is: </span>
                    <span className={styles.nfMetaValue}>
                      {selectedMedia.type === "tv" ? "Binge-Worthy, Suspenseful" : "Cinematic, Gripping"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Web Series ONLY: Netflix Episodes Section with Season Dropdown */}
              {selectedMedia.type === "tv" && (
                <div className={styles.nfEpisodesSection}>
                  <div className={styles.nfEpisodesHeader}>
                    <h4 className={styles.nfSectionHeading}>Episodes</h4>
                    <select
                      className={styles.nfSortSelect}
                      value={selectedSeason}
                      onChange={(e) => handleSeasonSelect(Number(e.target.value))}
                      aria-label="Select Season"
                    >
                      {(selectedMedia.seasons || []).map((s) => (
                        <option key={s.id} value={s.seasonNumber}>
                          {s.name} ({s.episodeCount} Episodes)
                        </option>
                      ))}
                    </select>
                  </div>

                  {loadingEpisodes ? (
                    <div className={styles.loadingSpinner}>
                      <Loader size="sm" color="gray" />
                      <span>Loading episodes...</span>
                    </div>
                  ) : (
                    <div className={styles.nfEpisodeStack}>
                      {episodes.map((ep) => (
                        <div
                          key={ep.id}
                          className={`${styles.nfEpisodeRow} ${selectedEpisode === ep.episodeNumber ? styles.nfEpisodeRowActive : ""}`}
                          onClick={() => handleSelectEpisode(ep.episodeNumber)}
                        >
                          <span className={styles.nfEpisodeNum}>{ep.episodeNumber}</span>
                          <div className={styles.nfEpisodeThumbWrap}>
                            {ep.still ? (
                              <img src={ep.still} alt={ep.name} className={styles.nfEpisodeThumb} />
                            ) : (
                              <div className={styles.nfEpisodeThumb} />
                            )}
                            <button
                              type="button"
                              disabled={!canControl}
                              className={styles.nfEpisodeThumbPlay}
                              onClick={(e) => {
                                e.stopPropagation();
                                handlePlayEpisode(selectedSeason, ep.episodeNumber);
                              }}
                              title="Play Episode"
                            >
                              ▶
                            </button>
                          </div>
                          <div className={styles.nfEpisodeInfo}>
                            <div className={styles.nfEpisodeTitleRow}>
                              <span className={styles.nfEpisodeName}>{ep.name}</span>
                              <span className={styles.nfEpisodeRuntime}>45m</span>
                            </div>
                            <p className={styles.nfEpisodeDesc}>
                              {ep.overview || "No episode synopsis."}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* DIRECT NATIVE PLAYER MODE */}
              {true && (
                <div className={styles.serverSection}>
                  {availableQualities.length > 0 && (
                    <div className={styles.compactFilterStrip}>
                      {[
                        { tier: "auto", count: directStreams.length },
                        ...availableQualities,
                      ].map(({ tier, count }) => {
                        const active = qualityFilter === tier;
                        return (
                          <button
                            key={tier}
                            type="button"
                            onClick={() => applyQualityFilter(tier)}
                            className={`${styles.compactChip} ${active ? styles.compactChipCyan : ""}`}
                            title={
                              tier === "auto"
                                ? "Let dipkri pick the best stream"
                                : `Show only ${tier} streams`
                            }
                          >
                            {tier === "auto" ? "Auto" : tier} <span>({count})</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className={styles.compactFilterStrip}>
                    {(["sub", "dub", "dual", "hindi"] as const).map((mode) => {
                      const count = directStreams.filter((s) => {
                        if (qualityFilter !== "auto" && qualityTier(s.quality) !== qualityFilter) return false;
                        const t = (s.cleanTitle || "").toLowerCase();
                        if (mode === "sub") return true;
                        if (mode === "hindi") return /\bhindi\b|\bhin\b|hindi[\s._-]*dubbed/.test(t);
                        const dual = /dual[\s._-]*audio|multi[\s._-]*audio/.test(t);
                        const dub = /\bdub(bed)?\b|english[\s._-]*audio/.test(t);
                        return mode === "dual" ? dual : dub || dual;
                      }).length;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => {
                            setAudioFilter(mode);
                            const firstIdx = directStreams.findIndex((s) => {
                              const t = `${s.cleanTitle || ""} ${s.label || ""}`.toLowerCase();
                              if (mode === "sub") return true;
                              if (mode === "hindi") return /\bhindi\b|\bhin\b|hindi[\s._-]*dubbed/.test(t);
                              const dual = /dual[\s._-]*audio|multi[\s._-]*audio/.test(t);
                              const dub = /\bdub(bed)?\b|english[\s._-]*audio/.test(t);
                              return mode === "dual" ? dual : dub || dual;
                            });
                            if (firstIdx !== -1) setSelectedStreamIndex(firstIdx);
                          }}
                          className={`${styles.compactChip} ${audioFilter === mode ? styles.compactChipIndigo : ""}`}
                        >
                          {mode === "sub"
                            ? "Subbed"
                            : mode === "dub"
                              ? "Dubbed"
                              : mode === "hindi"
                                ? "Hindi"
                                : "Dual Audio"}{" "}
                          <span>({count})</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className={styles.streamHeaderBar}>
                    <span className={styles.streamHeaderTitle}>
                      Streams ({visibleStreamCount})
                      {selectedMedia.type === "tv" ? ` · S${selectedSeason}E${selectedEpisode}` : ""}
                    </span>
                  </div>

                  {loadingStreams ? (
                    <div className={styles.loadingSpinner} style={{ padding: "24px 0" }}>
                      <Loader size="sm" color="gray" />
                      <span>Loading streams…</span>
                    </div>
                  ) : directStreams.length > 0 ? (
                    <>
                      <div className={styles.streamListGrid}>
                        {directStreams
                          .map((s, idx) => ({ s, idx }))
                          .filter(({ s }) => passesFilters(s))
                          // Best-seeded first: a 167 B/s stream should never be
                          // the default choice.
                          .sort((a, b) => (b.s.seeders || 0) - (a.s.seeders || 0))
                          .map(({ s, idx }) => {
                            const isSelected = selectedStreamIndex === idx;
                            const maybeSilent = /\b(ddp|dd\+|ac3|eac3|dts)\b/i.test(s.cleanTitle || "");
                            return (
                              <div
                                key={s.id}
                                className={`${styles.streamCard} ${isSelected ? styles.streamCardActive : ""}`}
                                role="button"
                                tabIndex={0}
                                aria-label={`${s.quality} stream, ${s.seeders} seeders`}
                                onClick={() => { setSelectedStreamIndex(idx); prewarmStream(s.magnet); }}
                                onDoubleClick={() => handlePlaySelectedStream(idx)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    setSelectedStreamIndex(idx);
                                  }
                                }}
                              >
                                <div className={styles.streamInfoCol}>
                                  <div className={styles.streamBadgesLeft}>
                                    <span className={styles.streamQualityBadge}>
                                      {isSelected ? "✓ " : ""}
                                      {s.quality}
                                    </span>
                                    {s.codec && (
                                      <span className={styles.streamCodecBadge}>
                                        {s.codec === "x264" ? "x264" : s.codec}
                                      </span>
                                    )}
                                    <span className={styles.streamInlineStat}>{s.size || "Stream"}</span>
                                    <span className={styles.streamSeedersMuted}>
                                      {s.seeders} seeds
                                    </span>
                                    {maybeSilent && (
                                      <span
                                        className={styles.streamWarnBadge}
                                        title="DTS/AC3 audio cannot be decoded by browsers — video may play silent"
                                      >
                                        No Audio
                                      </span>
                                    )}
                                  </div>
                                  <span className={styles.streamReleaseTitle} title={s.cleanTitle}>
                                    {s.cleanTitle}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  disabled={!canControl}
                                  className={styles.cardPlayBtn}
                                  style={!canControl ? { opacity: 0.4, cursor: "not-allowed" } : undefined}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handlePlaySelectedStream(idx);
                                  }}
                                  title={canControl ? "Play this stream immediately in room" : "Host only"}
                                  aria-label={`Play ${s.quality} stream`}
                                >
                                  ▶
                                </button>
                              </div>
                            );
                          })}
                      </div>

                      {visibleStreamCount === 0 && (
                        <p
                          style={{
                            fontSize: 12,
                            color: "#A1A5AE",
                            margin: "6px 0 0",
                          }}
                        >
                          No streams match this quality/audio filter. Pick
                          another quality or switch back to Auto.
                        </p>
                      )}

                      {/* Compact Single-Row Bottom Action Dock */}
                      <div className={styles.stickyBottomActionRow}>
                        <button
                          type="button"
                          disabled={!canControl}
                          className={styles.playRoomBtn}
                          style={!canControl ? { opacity: 0.45, cursor: "not-allowed" } : undefined}
                          title={!canControl ? "Host only" : undefined}
                          onClick={() => handlePlaySelectedStream()}
                        >
                          {canControl ? "▶ Play in Room" : "🔒 Host Only"}
                        </button>
                        <button
                          type="button"
                          disabled={!canControl}
                          className={styles.queueBtn}
                          style={!canControl ? { opacity: 0.45, cursor: "not-allowed" } : undefined}
                          title={!canControl ? "Host only" : undefined}
                          onClick={() => handleQueueMedia(selectedSeason, selectedEpisode)}
                        >
                          + Queue
                        </button>
                        {onAddToRoulette && (
                          <button
                            type="button"
                            disabled={!canControl}
                            className={styles.queueBtn}
                            style={{
                              borderColor: "rgba(255, 255, 255, 0.24)",
                              color: "#e4e4e7",
                              ...(!canControl ? { opacity: 0.45, cursor: "not-allowed" } : {}),
                            }}
                            title={!canControl ? "Host only" : undefined}
                            onClick={() => handleAddToRoulette(selectedSeason, selectedEpisode)}
                          >
                            🎲 Roulette
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    <div style={{ padding: "16px", textAlign: "center", color: "#A1A5AE", fontSize: "13px" }}>
                      No direct peer streams currently active for this specific release.
                      <br />
                    </div>
                  )}
                </div>
              )}

              {/* More Like This (3-column Netflix grid) */}
              {similarItems.length > 0 && (
                <div className={styles.nfMoreLikeThisSection}>
                  <h4 className={styles.nfSectionHeading}>More Like This</h4>
                  <div className={styles.nfMoreLikeGrid}>
                    {similarItems.slice(0, 6).map((sim) => (
                      <div
                        key={`sim-${sim.type}-${sim.id}`}
                        className={styles.nfMoreLikeCard}
                        onClick={() => selectMediaItem(sim)}
                      >
                        <div className={styles.nfMoreLikeImgWrap}>
                          {(sim.backdrop || sim.poster) && (
                            <img
                              src={sim.backdrop || sim.poster || ""}
                              alt={sim.title}
                              className={styles.nfMoreLikeImg}
                            />
                          )}
                        </div>
                        <div className={styles.nfMoreLikeBody}>
                          <div className={styles.nfMoreLikeTop}>
                            <div className={styles.nfMoreLikeMeta}>
                              <span className={styles.nfMaturityBox}>
                                {sim.type === "tv" ? "TV-MA" : "U/A 16+"}
                              </span>
                              <span>{sim.year}</span>
                            </div>
                            <button
                              type="button"
                              className={styles.nfCircleActionBtn}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleMyList(sim);
                              }}
                              title="Add to My List"
                            >
                              {myListIds.includes(`${sim.type}-${sim.id}`) ? "✓" : "+"}
                            </button>
                          </div>
                          <div className={styles.nfMoreLikeTitle}>{sim.title}</div>
                          <p className={styles.nfMoreLikeDesc}>
                            {sim.overview || "Stream together in HD."}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : detailsError ? (
            <div
              style={{
                margin: "0 16px 12px",
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid rgba(255, 255, 255, 0.2)",
                background: "rgba(255, 255, 255, 0.06)",
                color: "#e4e4e7",
                fontSize: 13,
                display: "flex",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <span style={{ flex: "1 1 220px" }}>{detailsError}</span>
              <button
                type="button"
                onClick={() => {
                  const again = lastSelectedRef.current;
                  if (again) selectMediaItem(again);
                }}
                style={{
                  padding: "6px 14px",
                  borderRadius: 999,
                  border: "1px solid rgba(255,255,255,0.25)",
                  background: "rgba(255,255,255,0.08)",
                  color: "#fff",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Retry
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className={styles.emptyState}>
              <div className={styles.emptyStateIcon}>🎬</div>
              <h3>No titles found</h3>
            </div>
          ) : !searchQuery.trim() && viewMode === "rows" && !activeGenre ? (
            /* Exact Netflix Movies / Web Series Browse Rows */
            <div className={styles.cinemaWrap}>
              {/* 16:9 Full-Bleed Billboard Hero */}
              {items[0] && (
                <div className={styles.cinemaHero}>
                  {(items[0].backdrop || items[0].poster) && (
                    <img
                      src={items[0].backdrop || items[0].poster || ""}
                      alt={items[0].title}
                      className={styles.cinemaHeroImg}
                    />
                  )}
                  <div className={styles.cinemaHeroGrad} />
                  <div className={styles.cinemaHeroContent}>
                    <div className={styles.cinemaHeroMeta}>
                      <span className={styles.cinemaHeroBadge}>
                        {filterType === "tv" ? "ORIGINAL SERIES" : "FEATURED FILM"}
                      </span>
                      {items[0].rating > 0 && (
                        <span className={styles.cinemaGoldRating}>★ {items[0].rating.toFixed(1)}</span>
                      )}
                      {items[0].year && <span>{items[0].year}</span>}
                    </div>
                    <h3 className={styles.cinemaHeroTitle}>{items[0].title}</h3>
                    <p className={styles.cinemaHeroSynopsis}>
                      {items[0].overview || "Select to browse direct HD streams and watch together in sync."}
                    </p>
                    <div className={styles.cinemaHeroActions}>
                      <button
                        type="button"
                        className={styles.cinemaPrimaryBtn}
                        onClick={() => selectMediaItem(items[0])}
                      >
                        ▶ {canControl ? "Play" : "Streams"}
                      </button>
                      <button
                        type="button"
                        className={styles.cinemaSecondaryBtn}
                        onClick={() => selectMediaItem(items[0])}
                      >
                        ⓘ More Info
                      </button>
                    </div>
                  </div>
                  {/* Right-edge docked maturity rating + mute/preview button */}
                  <div className={styles.nfHeroRightDock}>
                    <button
                      type="button"
                      className={styles.nfHeroMuteBtn}
                      onClick={() => setHeroMuted((m) => !m)}
                      title={heroMuted ? "Unmute preview" : "Mute preview"}
                    >
                      {heroMuted ? "🔇" : "🔊"}
                    </button>
                    <div className={styles.nfHeroMaturityPill}>
                      {filterType === "tv" ? "TV-MA" : "U/A 16+"}
                    </div>
                  </div>
                </div>
              )}

              {/* Helper Carousels (overlapping hero bottom slightly) */}
              <div className={styles.nfRowsOverlapStack}>
                {/* 1. Continue Watching */}
                {items.length > 2 && (
                  <div className={styles.cinemaRow}>
                    <div className={styles.nfRowTopBar}>
                      <h4 className={styles.cinemaRowTitle}>
                        Continue Watching {filterType === "tv" ? "(Series)" : "(Movies)"}
                      </h4>
                      <div className={styles.nfPaginationDashes}>
                        {[0, 1, 2, 3].map((d) => (
                          <span
                            key={d}
                            className={`${styles.nfDash} ${(rowPages["continue"] || 0) === d ? styles.nfDashActive : ""}`}
                          />
                        ))}
                      </div>
                    </div>
                    <div className={styles.nfRailShell}>
                      <button type="button" className={`${styles.nfRailArrow} ${styles.nfRailArrowLeft}`} onClick={() => scrollRail("continue", -1)}>‹</button>
                      <div ref={(el) => { railRefs.current["continue"] = el; }} className={styles.cinemaScroller}>
                        {items.slice(1, 8).map((item, idx) => (
                          <div
                            key={`cont-${item.type}-${item.id}`}
                            className={styles.cinemaPosterCard}
                            onClick={() => selectMediaItem(item)}
                            role="button"
                            tabIndex={0}
                          >
                            {item.poster ? (
                              <img src={item.poster} alt={item.title} className={styles.mediaPoster} loading="lazy" />
                            ) : (
                              <div className={styles.mediaPoster} style={{ background: "#191C24" }} />
                            )}
                            {filterType === "tv" && (
                              <span className={styles.nfEpProgressTag}>S1:E{(idx % 5) + 1}</span>
                            )}
                            <div className={styles.cinemaProgressTrack}>
                              <div className={styles.cinemaProgressFill} style={{ width: `${[68, 42, 85, 24, 55, 76, 38][idx % 7]}%` }} />
                            </div>
                            <div className={styles.cinemaCardOverlay}>
                              <div className={styles.nfCardIconRow}>
                                <span className={styles.nfCardPlayCircle}>▶</span>
                                <button type="button" className={styles.nfCardMiniCircle} onClick={(e) => { e.stopPropagation(); toggleMyList(item); }}>
                                  {myListIds.includes(`${item.type}-${item.id}`) ? "✓" : "+"}
                                </button>
                                <button type="button" className={styles.nfCardMiniCircle} onClick={(e) => { e.stopPropagation(); toggleLiked(item); }}>
                                  {likedIds.includes(`${item.type}-${item.id}`) ? "♥" : "👍"}
                                </button>
                                <span className={styles.nfCardMiniCircle} style={{ marginLeft: "auto" }}>⌄</span>
                              </div>
                              <div className={styles.cinemaCardTitle}>{item.title}</div>
                              <div className={styles.nfCardMetaLine}>
                                <span className={styles.nfMatchText}>94% Match</span>
                                <span className={styles.nfMaturityBox}>{item.type === "tv" ? "TV-MA" : "U/A 16+"}</span>
                                <span className={styles.nfHdPill}>HD</span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                      <button type="button" className={`${styles.nfRailArrow} ${styles.nfRailArrowRight}`} onClick={() => scrollRail("continue", 1)}>›</button>
                    </div>
                  </div>
                )}

                {/* 2. Trending Movies / Web Series Now */}
                {[
                  {
                    key: "trending",
                    title: filterType === "tv" ? "Trending Web Series Now" : "Trending Movies Now",
                    list: items,
                  },
                  {
                    key: "recommended",
                    title: filterType === "tv" ? "Binge-Worthy Shows" : "Recommended For You",
                    list: recommendedItems.length > 0 ? recommendedItems : items.slice().reverse(),
                  },
                ].map((row) => (
                  <div key={row.key} className={styles.cinemaRow}>
                    <div className={styles.nfRowTopBar}>
                      <h4 className={styles.cinemaRowTitle} onClick={() => setViewMode("grid")} style={{ cursor: "pointer" }}>
                        {row.title} <span className={styles.nfExploreAll}>Explore All ›</span>
                      </h4>
                      <div className={styles.nfPaginationDashes}>
                        {[0, 1, 2, 3].map((d) => (
                          <span
                            key={d}
                            className={`${styles.nfDash} ${(rowPages[row.key] || 0) === d ? styles.nfDashActive : ""}`}
                          />
                        ))}
                      </div>
                    </div>
                    <div className={styles.nfRailShell}>
                      <button type="button" className={`${styles.nfRailArrow} ${styles.nfRailArrowLeft}`} onClick={() => scrollRail(row.key, -1)}>‹</button>
                      <div ref={(el) => { railRefs.current[row.key] = el; }} className={styles.cinemaScroller}>
                        {row.list.map((item) => (
                          <div
                            key={`${row.key}-${item.type}-${item.id}`}
                            className={styles.cinemaPosterCard}
                            onClick={() => selectMediaItem(item)}
                            role="button"
                            tabIndex={0}
                          >
                            {item.poster ? (
                              <img src={item.poster} alt={item.title} className={styles.mediaPoster} loading="lazy" />
                            ) : (
                              <div className={styles.mediaPoster} style={{ background: "#191C24" }} />
                            )}
                            <div className={styles.cinemaCardOverlay}>
                              <div className={styles.nfCardIconRow}>
                                <span className={styles.nfCardPlayCircle}>▶</span>
                                <button type="button" className={styles.nfCardMiniCircle} onClick={(e) => { e.stopPropagation(); toggleMyList(item); }}>
                                  {myListIds.includes(`${item.type}-${item.id}`) ? "✓" : "+"}
                                </button>
                                <button type="button" className={styles.nfCardMiniCircle} onClick={(e) => { e.stopPropagation(); toggleLiked(item); }}>
                                  {likedIds.includes(`${item.type}-${item.id}`) ? "♥" : "👍"}
                                </button>
                                <span className={styles.nfCardMiniCircle} style={{ marginLeft: "auto" }}>⌄</span>
                              </div>
                              <div className={styles.cinemaCardTitle}>{item.title}</div>
                              <div className={styles.nfCardMetaLine}>
                                <span className={styles.nfMatchText}>
                                  {Math.min(99, Math.max(76, Math.round((item.rating || 7.2) * 10)))}% Match
                                </span>
                                <span className={styles.nfMaturityBox}>{item.type === "tv" ? "TV-MA" : "U/A 16+"}</span>
                                <span>{item.type === "tv" ? "Series" : item.year || "2h"}</span>
                                <span className={styles.nfHdPill}>HD</span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                      <button type="button" className={`${styles.nfRailArrow} ${styles.nfRailArrowRight}`} onClick={() => scrollRail(row.key, 1)}>›</button>
                    </div>
                  </div>
                ))}

                {/* 3. Top 10 Today */}
                <div className={styles.cinemaRow}>
                  <div className={styles.nfRowTopBar}>
                    <h4 className={styles.cinemaRowTitle}>
                      {filterType === "tv" ? "Top 10 Web Series Today" : "Top 10 Movies Today"}
                    </h4>
                  </div>
                  <div className={styles.nfRailShell}>
                    <button type="button" className={`${styles.nfRailArrow} ${styles.nfRailArrowLeft}`} onClick={() => scrollRail("top10", -1)}>‹</button>
                    <div ref={(el) => { railRefs.current["top10"] = el; }} className={styles.cinemaScroller}>
                      {items.slice(0, 10).map((item, idx) => (
                        <div key={`top10-${item.type}-${item.id}`} className={styles.cinemaTop10Item}>
                          <span className={styles.cinemaTop10Rank}>{idx + 1}</span>
                          <div
                            className={styles.cinemaPosterCard}
                            onClick={() => selectMediaItem(item)}
                            role="button"
                            tabIndex={0}
                          >
                            {item.poster ? (
                              <img src={item.poster} alt={item.title} className={styles.mediaPoster} loading="lazy" />
                            ) : (
                              <div className={styles.mediaPoster} style={{ background: "#191C24" }} />
                            )}
                            <div className={styles.cinemaCardOverlay}>
                              <div className={styles.nfCardIconRow}>
                                <span className={styles.nfCardPlayCircle}>▶</span>
                                <button type="button" className={styles.nfCardMiniCircle} onClick={(e) => { e.stopPropagation(); toggleMyList(item); }}>
                                  {myListIds.includes(`${item.type}-${item.id}`) ? "✓" : "+"}
                                </button>
                                <span className={styles.nfCardMiniCircle} style={{ marginLeft: "auto" }}>⌄</span>
                              </div>
                              <div className={styles.cinemaCardTitle}>{item.title}</div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                    <button type="button" className={`${styles.nfRailArrow} ${styles.nfRailArrowRight}`} onClick={() => scrollRail("top10", 1)}>›</button>
                  </div>
                </div>

                {/* 4. Genre Rails (Movies vs Web Series) */}
                {(filterType === "tv" ? TV_GENRES : MOVIE_GENRES).slice(0, 5).map((g) => {
                  const list = genreRails[g.id]?.length ? genreRails[g.id] : items;
                  const railKey = `genre-${g.id}`;
                  return (
                    <div key={railKey} className={styles.cinemaRow}>
                      <div className={styles.nfRowTopBar}>
                        <h4
                          className={styles.cinemaRowTitle}
                          style={{ cursor: "pointer" }}
                          onClick={() => {
                            setActiveGenre(g);
                            setViewMode("grid");
                          }}
                        >
                          {g.label} <span className={styles.nfExploreAll}>Explore All ›</span>
                        </h4>
                        <div className={styles.nfPaginationDashes}>
                          {[0, 1, 2, 3].map((d) => (
                            <span
                              key={d}
                              className={`${styles.nfDash} ${(rowPages[railKey] || 0) === d ? styles.nfDashActive : ""}`}
                            />
                          ))}
                        </div>
                      </div>
                      <div className={styles.nfRailShell}>
                        <button type="button" className={`${styles.nfRailArrow} ${styles.nfRailArrowLeft}`} onClick={() => scrollRail(railKey, -1)}>‹</button>
                        <div ref={(el) => { railRefs.current[railKey] = el; }} className={styles.cinemaScroller}>
                          {list.map((item) => (
                            <div
                              key={`${railKey}-${item.type}-${item.id}`}
                              className={styles.cinemaPosterCard}
                              onClick={() => selectMediaItem(item)}
                              role="button"
                              tabIndex={0}
                            >
                              {item.poster ? (
                                <img src={item.poster} alt={item.title} className={styles.mediaPoster} loading="lazy" />
                              ) : (
                                <div className={styles.mediaPoster} style={{ background: "#191C24" }} />
                              )}
                              <div className={styles.cinemaCardOverlay}>
                                <div className={styles.nfCardIconRow}>
                                  <span className={styles.nfCardPlayCircle}>▶</span>
                                  <button type="button" className={styles.nfCardMiniCircle} onClick={(e) => { e.stopPropagation(); toggleMyList(item); }}>
                                    {myListIds.includes(`${item.type}-${item.id}`) ? "✓" : "+"}
                                  </button>
                                  <span className={styles.nfCardMiniCircle} style={{ marginLeft: "auto" }}>⌄</span>
                                </div>
                                <div className={styles.cinemaCardTitle}>{item.title}</div>
                                <div className={styles.nfCardMetaLine}>
                                  <span className={styles.nfMaturityBox}>{item.type === "tv" ? "TV-MA" : "U/A 16+"}</span>
                                  <span>{g.label}</span>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                        <button type="button" className={`${styles.nfRailArrow} ${styles.nfRailArrowRight}`} onClick={() => scrollRail(railKey, 1)}>›</button>
                      </div>
                    </div>
                  );
                })}

                {/* 5. Recently Added */}
                <div className={styles.cinemaRow}>
                  <div className={styles.nfRowTopBar}>
                    <h4 className={styles.cinemaRowTitle}>
                      {filterType === "tv" ? "New Episodes & Recently Added" : "Recently Added Movies"}
                    </h4>
                  </div>
                  <div className={styles.nfRailShell}>
                    <button type="button" className={`${styles.nfRailArrow} ${styles.nfRailArrowLeft}`} onClick={() => scrollRail("recent", -1)}>‹</button>
                    <div ref={(el) => { railRefs.current["recent"] = el; }} className={styles.cinemaScroller}>
                      {(recentItems.length > 0 ? recentItems : items).map((item) => (
                        <div
                          key={`recent-${item.type}-${item.id}`}
                          className={styles.cinemaPosterCard}
                          onClick={() => selectMediaItem(item)}
                          role="button"
                          tabIndex={0}
                        >
                          {item.poster ? (
                            <img src={item.poster} alt={item.title} className={styles.mediaPoster} loading="lazy" />
                          ) : (
                            <div className={styles.mediaPoster} style={{ background: "#191C24" }} />
                          )}
                          <div className={styles.cinemaCardOverlay}>
                            <div className={styles.nfCardIconRow}>
                              <span className={styles.nfCardPlayCircle}>▶</span>
                              <button type="button" className={styles.nfCardMiniCircle} onClick={(e) => { e.stopPropagation(); toggleMyList(item); }}>
                                {myListIds.includes(`${item.type}-${item.id}`) ? "✓" : "+"}
                              </button>
                              <span className={styles.nfCardMiniCircle} style={{ marginLeft: "auto" }}>⌄</span>
                            </div>
                            <div className={styles.cinemaCardTitle}>{item.title}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                    <button type="button" className={`${styles.nfRailArrow} ${styles.nfRailArrowRight}`} onClick={() => scrollRail("recent", 1)}>›</button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Search Results / Grid View Poster Grid (with Sort) */
            <div className={styles.gridContainer}>
              {(() => {
                const base = activeGenre && !searchQuery.trim()
                  ? (genreItems.length > 0 ? genreItems : items)
                  : items;
                const sorted = [...base];
                if (gridSort === "year") {
                  sorted.sort((a, b) => Number(b.year || 0) - Number(a.year || 0));
                } else if (gridSort === "az") {
                  sorted.sort((a, b) => a.title.localeCompare(b.title));
                }
                if (loadingGenre) {
                  return Array.from({ length: 10 }).map((_, i) => (
                    <div key={i} className={styles.cinemaSkeletonCard} style={{ width: "100%" }} />
                  ));
                }
                return sorted.map((item) => (
                <div
                  key={`${item.type}-${item.id}`}
                  className={styles.mediaCard}
                  role="button"
                  tabIndex={0}
                  aria-label={`${item.title} (${item.year || item.type})`}
                  onClick={() => selectMediaItem(item)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      selectMediaItem(item);
                    }
                  }}
                >
                  <div className={styles.posterWrapper}>
                    {item.poster ? (
                      <img
                        src={item.poster}
                        alt={item.title}
                        className={styles.mediaPoster}
                        loading="lazy"
                      />
                    ) : (
                      <div className={styles.mediaPoster} style={{ background: "#1e293b" }} />
                    )}
                    <span
                      className={`${styles.typeBadge} ${item.type === "movie" ? styles.typeMovie : styles.typeTv}`}
                    >
                      {item.type.toUpperCase()}
                    </span>
                    {item.rating > 0 && (
                      <span className={styles.ratingBadge}>⭐ {item.rating}</span>
                    )}
                  </div>
                  <div className={styles.cardInfo}>
                    <h4 className={styles.cardTitle}>{item.title}</h4>
                    <span className={styles.cardYear}>{item.year || "Release"}</span>
                  </div>
                </div>
              ));
              })()}
            </div>
          )}
          {roulettePool.length > 0 && (
            <div
              style={{
                marginTop: 12,
                padding: "10px 12px",
                background: "#111318",
                border: "1px solid #292D36",
                borderRadius: 10,
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 12.5, fontWeight: 700, color: "#FAFAFA" }}>
                  🎲 Watch Roulette Pool ({roulettePool.length})
                </span>
                <div style={{ display: "flex", gap: 6 }}>
                  {canSpinRoulette && onSpinRoulette && (
                    <button
                      type="button"
                      onClick={() => {
                        onSpinRoulette();
                        onClose();
                      }}
                      style={{
                        background: "#242832",
                        color: "#FAFAFA",
                        border: "none",
                        borderRadius: 6,
                        padding: "5px 12px",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Spin
                    </button>
                  )}
                  {canSpinRoulette && onClearRoulette && (
                    <button
                      type="button"
                      onClick={onClearRoulette}
                      style={{
                        background: "#292D36",
                        color: "#A1A1AA",
                        border: "none",
                        borderRadius: 6,
                        padding: "5px 10px",
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {roulettePool.map((entry) => (
                  <span
                    key={entry.id}
                    style={{
                      background: "#08090D",
                      border: "1px solid #292D36",
                      color: "#FAFAFA",
                      borderRadius: 999,
                      padding: "3px 10px",
                      fontSize: 11.5,
                    }}
                  >
                    <strong style={{ color: "#d4d4d8" }}>{entry.userName}:</strong> {entry.title}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

