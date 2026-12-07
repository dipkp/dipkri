import React, { useContext, useState, useEffect, useRef } from "react";
import { Avatar } from "@mantine/core";
import firebase from "firebase/compat/app";
import "firebase/compat/auth";
import { MetadataContext } from "../../MetadataContext";
import { createRoom } from "../TopBar/TopBar";
import {
  getUserImage,
  isNativeAndroidShell,
  serverPath,
  createMovieProtocolUrl,
  type MovieSearchResult,
  type MovieDetails,
} from "../../utils/utils";
import { performGoogleSignIn } from "../../utils/googleAuth";
import {
  tmdbTrending,
  tmdbDiscover,
  tmdbRecent,
  tmdbSearch,
  tmdbDetails,
  tmdbFallbackAvailable,
} from "../../utils/tmdbClient";
import {
  WPIconPlus,
  WPIconLink,
  WPIconGoogle,
  WPIconPlay,
  WPIconSearch,
  WPIconDownload,
} from "../Icons/CustomIcons";
import styles from "./Home.module.css";

const GENRE_OPTIONS = [
  { label: "Action", id: 28 },
  { label: "Thriller", id: 53 },
  { label: "Comedy", id: 35 },
  { label: "Horror", id: 27 },
  { label: "Romance", id: 10749 },
] as const;

type ContinueItem = MovieSearchResult & { progressPct: number };

export const Home = () => {
  const context = useContext(MetadataContext);
  const [authResolved, setAuthResolved] = useState(
    Boolean(context.user || firebase.auth().currentUser),
  );
  const [isCreating, setIsCreating] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [roomInput, setRoomInput] = useState("");
  const [userImage, setUserImage] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [lastRoom] = useState<string | null>(() => {
    try {
      return localStorage.getItem("wp_last_room");
    } catch {
      return null;
    }
  });
  const shouldAutoResume = Boolean(
    lastRoom &&
      typeof window !== "undefined" &&
      !new URLSearchParams(window.location.search).has("home"),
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
  const [profileOpen, setProfileOpen] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [isPrivateRoom, setIsPrivateRoom] = useState(true);
  const [roomPassword, setRoomPassword] = useState("");
  const [showRoomPassword, setShowRoomPassword] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);

  // Cinema Homepage States
  const [navFilter, setNavFilter] = useState<"all" | "movie" | "tv">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<MovieSearchResult[] | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [trending, setTrending] = useState<MovieSearchResult[]>([]);
  const [recommended, setRecommended] = useState<MovieSearchResult[]>([]);
  const [recentlyAdded, setRecentlyAdded] = useState<MovieSearchResult[]>([]);
  const [selectedGenre, setSelectedGenre] = useState<(typeof GENRE_OPTIONS)[number]>(
    GENRE_OPTIONS[0],
  );
  const [genreItems, setGenreItems] = useState<MovieSearchResult[]>([]);
  const [loadingGenre, setLoadingGenre] = useState(false);
  const [infoMovie, setInfoMovie] = useState<MovieSearchResult | null>(null);
  const [infoDetails, setInfoDetails] = useState<MovieDetails | null>(null);

  const profileRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const genresRef = useRef<HTMLElement>(null);

  const showToast = (message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  };

  useEffect(() => {
    if (typeof navigator !== "undefined") {
      setIsAndroidUser(/Android/i.test(navigator.userAgent));
    }
    const onScroll = () => setScrolled(window.scrollY > 24);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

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

  useEffect(() => {
    if (!confirmEnd) return;
    const timer = window.setTimeout(() => setConfirmEnd(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmEnd]);

  useEffect(() => {
    if (context.user) {
      setAuthResolved(true);
      getUserImage(context.user).then((src) => setUserImage(src));
      return;
    }
    const current = firebase.auth().currentUser;
    if (current) {
      setAuthResolved(true);
      getUserImage(current).then((src) => setUserImage(src));
      return;
    }
    const unsubscribe = firebase.auth().onAuthStateChanged(() => setAuthResolved(true));
    const timer = window.setTimeout(() => setAuthResolved(true), 1500);
    return () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, [context.user]);

  // Load Cinema Homepage Rows
  useEffect(() => {
    let cancelled = false;
    const loadCatalog = async () => {
      setLoadingCatalog(true);
      try {
        if (tmdbFallbackAvailable) {
          const scopeType = navFilter === "tv" ? "tv" : "movie";
          const [trendRes, recRes, recentRes] = await Promise.all([
            tmdbTrending(navFilter),
            tmdbDiscover({ type: scopeType, sortBy: "vote_average.desc" }),
            tmdbRecent(scopeType),
          ]);
          if (cancelled) return;
          setTrending(trendRes.results || []);
          setRecommended(recRes.results || []);
          setRecentlyAdded(recentRes.results || []);
        } else {
          const res = await fetch(`${serverPath}/api/movies/trending?type=${navFilter}`);
          if (res.ok) {
            const data = await res.json();
            if (!cancelled && Array.isArray(data?.results)) {
              setTrending(data.results);
              setRecommended(data.results.slice().reverse());
              setRecentlyAdded(data.results);
            }
          }
        }
      } catch (err) {
        console.warn("Catalog fetch failed:", err);
      } finally {
        if (!cancelled) setLoadingCatalog(false);
      }
    };
    loadCatalog();
    return () => {
      cancelled = true;
    };
  }, [navFilter]);

  // Load Selected Genre Row
  useEffect(() => {
    let cancelled = false;
    const loadGenre = async () => {
      if (!tmdbFallbackAvailable) return;
      setLoadingGenre(true);
      try {
        const res = await tmdbDiscover({
          type: navFilter === "tv" ? "tv" : "movie",
          genreId: selectedGenre.id,
        });
        if (!cancelled) setGenreItems(res.results || []);
      } catch {
        if (!cancelled) setGenreItems([]);
      } finally {
        if (!cancelled) setLoadingGenre(false);
      }
    };
    loadGenre();
    return () => {
      cancelled = true;
    };
  }, [selectedGenre, navFilter]);

  // Search TMDB
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        if (tmdbFallbackAvailable) {
          const res = await tmdbSearch(q, navFilter);
          setSearchResults(res.results || []);
        } else {
          const res = await fetch(
            `${serverPath}/api/movies/search?q=${encodeURIComponent(q)}&type=${navFilter}`,
          );
          if (res.ok) {
            const data = await res.json();
            setSearchResults(data?.results || []);
          }
        }
      } catch {
        setSearchResults([]);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchQuery, navFilter]);

  const handleGoogleSignIn = async () => {
    setIsLoggingIn(true);
    setError("");
    try {
      await performGoogleSignIn();
    } catch (e: any) {
      console.error("Login failed:", e);
      const code = e?.code || "";
      if (code === "auth/popup-blocked") {
        setError("Popup was blocked by your browser. Allow popups and try again.");
      } else if (code !== "auth/popup-closed-by-user" && code !== "auth/cancelled-popup-request") {
        setError(e?.message || "Failed to sign in with Google.");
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

  const handleStartInstantRoom = async (preloadMovie?: MovieSearchResult) => {
    setIsCreating(true);
    setError("");
    try {
      const preloadUrl = preloadMovie
        ? createMovieProtocolUrl({
            tmdbId: String(preloadMovie.id),
            type: preloadMovie.type,
            title: preloadMovie.title,
            server: "vidlink",
          })
        : "";
      await createRoom(context.user, false, preloadUrl, isPrivateRoom, {
        password: roomPassword.trim() || undefined,
      });
    } catch (e: any) {
      console.error("Failed to create room:", e);
      setError(e?.message || "Could not create a room right now. Please try again.");
      setIsCreating(false);
    }
  };

  const handleInlineJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = roomInput.trim();
    if (!cleaned) return;
    if (cleaned.startsWith("http://") || cleaned.startsWith("https://")) {
      try {
        const parsed = new URL(cleaned);
        if (parsed.origin === window.location.origin) {
          window.location.assign(parsed.pathname + parsed.search + parsed.hash);
        } else {
          const match = parsed.pathname.match(/\/watch\/(.+)$/);
          if (match?.[1]) {
            window.location.assign("/watch/" + encodeURIComponent(match[1]));
          }
        }
      } catch {
        window.location.assign("/watch/" + encodeURIComponent(cleaned));
      }
      return;
    }
    const normalized = cleaned.replace(/^\/?(watch\/)?/, "");
    window.location.assign("/watch/" + encodeURIComponent(normalized));
  };

  const handleCopyCode = (roomId: string) => {
    navigator.clipboard?.writeText(`${window.location.origin}/watch/${roomId}`).catch(() => {});
    setCopiedCode(true);
    showToast("Room invite link copied");
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleTerminateParty = async () => {
    const targetRoomId = activeParty?.roomId || lastRoom;
    if (!targetRoomId) return;
    const cleanId = targetRoomId.replace(/^\//, "");
    try {
      const hostToken = localStorage.getItem(`wp_host_${cleanId}`) || "";
      const uid = context.user?.uid;
      const token = await context.user?.getIdToken?.().catch(() => undefined);
      await fetch(`${serverPath}/terminateRoom`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId: cleanId, hostToken, uid, token }),
      });
    } catch { }
    try {
      localStorage.removeItem("wp_last_room");
      localStorage.removeItem("wp_active_party");
      localStorage.removeItem(`wp_playback_${cleanId}`);
    } catch { }
    setActiveParty(null);
    setConfirmEnd(false);
    showToast("Party ended");
  };

  const openMoreInfo = async (movie: MovieSearchResult) => {
    setInfoMovie(movie);
    setInfoDetails(null);
    if (tmdbFallbackAvailable) {
      try {
        const det = await tmdbDetails(movie.id, movie.type);
        setInfoDetails(det);
      } catch { }
    }
  };

  const heroMovie = trending[0] || recommended[0] || null;
  const activeRoomId = (activeParty?.roomId || lastRoom || "").replace(/^\//, "");
  const displayName =
    context.user?.displayName ||
    context.user?.email?.split("@")[0] ||
    "Guest";

  const continueWatchingItems: ContinueItem[] = trending.slice(1, 7).map((item, idx) => ({
    ...item,
    progressPct: [68, 42, 85, 24, 55, 76][idx % 6],
  }));

  const renderPosterCard = (movie: MovieSearchResult, progressPct?: number) => (
    <div
      key={`${movie.type}-${movie.id}`}
      className={styles.posterCard}
      onClick={() => openMoreInfo(movie)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter") openMoreInfo(movie);
      }}
    >
      {movie.poster ? (
        <img
          src={movie.poster}
          alt={movie.title}
          className={styles.posterImg}
          loading="lazy"
        />
      ) : (
        <div className={styles.posterFallback}>{movie.title}</div>
      )}
      {typeof progressPct === "number" && (
        <div className={styles.progressTrack}>
          <div className={styles.progressFill} style={{ width: `${progressPct}%` }} />
        </div>
      )}
      <div className={styles.cardRevealOverlay}>
        <div className={styles.cardTitle}>{movie.title}</div>
        <div className={styles.cardMetaRow}>
          {movie.rating > 0 && (
            <span className={styles.cardRating}>★ {movie.rating.toFixed(1)}</span>
          )}
          {movie.year && <span>{movie.year}</span>}
          <span>{movie.type === "tv" ? "Series" : "Movie"}</span>
        </div>
        <button
          type="button"
          className={styles.cardPlayMiniBtn}
          onClick={(e) => {
            e.stopPropagation();
            handleStartInstantRoom(movie);
          }}
        >
          <WPIconPlay size={12} />
          <span>Watch</span>
        </button>
      </div>
    </div>
  );

  const renderSkeletonRow = (count = 8) => (
    <div className={styles.rowScroller}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={styles.skeletonCard} />
      ))}
    </div>
  );

  if (shouldAutoResume) {
    return (
      <div className={styles.pageShell} style={{ justifyContent: "center", alignItems: "center" }}>
        <div style={{ color: "#A1A5AE", fontSize: 14 }}>Rejoining room...</div>
      </div>
    );
  }

  return (
    <div className={styles.pageShell}>
      {/* 1. NAVBAR */}
      <nav className={`${styles.navbar} ${scrolled ? styles.navbarScrolled : ""}`}>
        <div className={styles.navLeft}>
          <div
            className={styles.brandGroup}
            onClick={() => {
              setNavFilter("all");
              setSearchQuery("");
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            <img src="/app-logo.png?v=dipkri3" alt="dipkri" className={styles.brandLogoImg} />
            <span className={styles.brandWordmark}>DIPKRI</span>
          </div>

          <div className={styles.navLinks}>
            <button
              type="button"
              className={`${styles.navLinkBtn} ${navFilter === "all" ? styles.navLinkBtnActive : ""}`}
              onClick={() => setNavFilter("all")}
            >
              Home
            </button>
            <button
              type="button"
              className={`${styles.navLinkBtn} ${navFilter === "movie" ? styles.navLinkBtnActive : ""}`}
              onClick={() => setNavFilter("movie")}
            >
              Movies
            </button>
            <button
              type="button"
              className={`${styles.navLinkBtn} ${navFilter === "tv" ? styles.navLinkBtnActive : ""}`}
              onClick={() => setNavFilter("tv")}
            >
              TV Shows
            </button>
            <button
              type="button"
              className={styles.navLinkBtn}
              onClick={() => genresRef.current?.scrollIntoView({ behavior: "smooth" })}
            >
              Genres
            </button>
          </div>
        </div>

        <div className={styles.navRight}>
          <div className={styles.searchForm}>
            <span className={styles.searchIcon}>
              <WPIconSearch size={14} />
            </span>
            <input
              type="search"
              placeholder="Search titles..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className={styles.searchInput}
              aria-label="Search movies and TV shows"
            />
            {searchQuery && (
              <button
                type="button"
                className={styles.searchClearBtn}
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
              >
                ✕
              </button>
            )}
          </div>

          {!authResolved ? null : context.user ? (
            <div className={styles.profileWrapper} ref={profileRef}>
              <button
                type="button"
                className={styles.profileBtn}
                onClick={() => setProfileOpen((v) => !v)}
              >
                <Avatar src={userImage} size={26} radius={6} color="gray">
                  {displayName.slice(0, 1).toUpperCase()}
                </Avatar>
                <span>{displayName}</span>
              </button>
              {profileOpen && (
                <div className={styles.profileDropdown}>
                  <div className={styles.profileHeader}>
                    <span className={styles.profileName}>{displayName}</span>
                    <span className={styles.profileEmail}>{context.user.email}</span>
                  </div>
                  <button
                    type="button"
                    className={styles.profileMenuBtn}
                    onClick={handleSignOut}
                  >
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              className={styles.signInBtn}
              onClick={handleGoogleSignIn}
              disabled={isLoggingIn}
            >
              <WPIconGoogle size={14} />
              <span>{isLoggingIn ? "Signing in..." : "Sign In"}</span>
            </button>
          )}
        </div>
      </nav>

      {/* 2. HERO BANNER (16:9 Cinema Artwork + Bebas Neue Title) */}
      <header className={styles.heroSection}>
        {heroMovie?.backdrop && (
          <img
            src={heroMovie.backdrop}
            alt={heroMovie.title}
            className={styles.heroBackdrop}
          />
        )}
        <div className={styles.heroGradient} />
        <div className={styles.heroContent}>
          <div className={styles.heroKickerRow}>
            <span className={styles.heroBadge}>Featured Cinema</span>
            {heroMovie?.rating ? (
              <span className={styles.heroRating}>★ {heroMovie.rating.toFixed(1)}</span>
            ) : null}
            {heroMovie?.year && (
              <span className={styles.heroMetaText}>{heroMovie.year}</span>
            )}
            <span className={styles.heroMetaText}>
              {heroMovie?.type === "tv" ? "Series" : "Movie"} • Watch Together
            </span>
          </div>
          <h1 className={styles.heroTitle}>
            {heroMovie?.title || "WATCH TOGETHER IN PERFECT SYNC"}
          </h1>
          <p className={styles.heroSynopsis}>
            {heroMovie?.overview ||
              "Start an instant watch party room with friends, lock host controls, and stream movies together with real-time chat."}
          </p>
          <div className={styles.heroActions}>
            <button
              type="button"
              className={styles.primaryBtn}
              disabled={isCreating}
              onClick={() => handleStartInstantRoom(heroMovie || undefined)}
            >
              <WPIconPlay size={16} />
              <span>{isCreating ? "Starting Room..." : heroMovie ? "Play in Room" : "Create Room"}</span>
            </button>
            {heroMovie && (
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={() => openMoreInfo(heroMovie)}
              >
                More Info
              </button>
            )}
          </div>
        </div>
      </header>

      <main className={styles.mainBody}>
        {error && <div className={styles.errorBanner}>{error}</div>}

        {/* SEARCH RESULTS OVERRIDE */}
        {searchResults !== null && (
          <section className={styles.rowSection}>
            <div className={styles.rowHeader}>
              <h2 className={styles.rowTitle}>
                Search Results for “{searchQuery.trim()}” ({searchResults.length})
              </h2>
            </div>
            {searchResults.length > 0 ? (
              <div className={styles.rowScroller}>
                {searchResults.map((m) => renderPosterCard(m))}
              </div>
            ) : (
              <div style={{ color: "#A1A5AE", fontSize: 13.5 }}>
                No titles found. Try another keyword.
              </div>
            )}
          </section>
        )}

        {/* WATCH PARTY ROOM COMMAND DOCK */}
        <section className={styles.partyDock} aria-label="Watch Party Controls">
          {activeRoomId && (
            <div className={styles.activePartyBanner}>
              <div className={styles.activePartyInfo}>
                <span className={styles.liveDot} />
                <span style={{ fontSize: 13.5, fontWeight: 700, color: "#F5F5F5" }}>
                  Active Party
                </span>
                <span
                  className={styles.activeRoomCode}
                  onClick={() => handleCopyCode(activeRoomId)}
                  title="Copy invite link"
                >
                  #{activeRoomId} {copiedCode ? "✓" : ""}
                </span>
                {activeParty?.mediaTitle && (
                  <span style={{ fontSize: 12.5, color: "#A1A5AE" }}>
                    {activeParty.mediaTitle}
                  </span>
                )}
              </div>
              <div className={styles.dockRow}>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  style={{ height: 34, padding: "0 14px", fontSize: 13 }}
                  onClick={() => window.location.assign(`/watch/${activeRoomId}`)}
                >
                  Resume Party
                </button>
                {!confirmEnd ? (
                  <button
                    type="button"
                    className={styles.dangerOutlineBtn}
                    style={{ height: 34 }}
                    onClick={() => setConfirmEnd(true)}
                  >
                    End
                  </button>
                ) : (
                  <button
                    type="button"
                    className={styles.dangerOutlineBtn}
                    style={{ height: 34 }}
                    onClick={handleTerminateParty}
                  >
                    Confirm End
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Create Room Panel */}
          <div className={styles.dockPanel}>
            <div className={styles.dockHeader}>
              <div>
                <div className={styles.dockTitle}>New Watch Party</div>
                <div className={styles.dockSub}>Set an optional password before starting</div>
              </div>
              <button
                type="button"
                className={styles.visibilityToggle}
                onClick={() => {
                  const next = !isPrivateRoom;
                  setIsPrivateRoom(next);
                  showToast(
                    next ? "Private: Host controls locked" : "Public: Open room controls",
                  );
                }}
              >
                <span
                  className={`${styles.visibilityDot} ${isPrivateRoom ? styles.dotPrivate : styles.dotPublic}`}
                />
                <span>{isPrivateRoom ? "Private" : "Public"}</span>
              </button>
            </div>
            <div className={styles.dockRow}>
              <input
                type={showRoomPassword ? "text" : "password"}
                placeholder="Room password (optional)"
                value={roomPassword}
                onChange={(e) => setRoomPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !isCreating) handleStartInstantRoom();
                }}
                maxLength={100}
                autoComplete="new-password"
                className={styles.dockInput}
              />
              {roomPassword && (
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  style={{ height: 38, padding: "0 12px", fontSize: 12 }}
                  onClick={() => setShowRoomPassword((v) => !v)}
                >
                  {showRoomPassword ? "Hide" : "Show"}
                </button>
              )}
              <button
                type="button"
                className={styles.primaryBtn}
                style={{ height: 38 }}
                disabled={isCreating}
                onClick={() => handleStartInstantRoom()}
              >
                <WPIconPlus size={15} />
                <span>{isCreating ? "Creating..." : "Create Room"}</span>
              </button>
            </div>
          </div>

          {/* Join Room Panel */}
          <form className={styles.dockPanel} onSubmit={handleInlineJoin}>
            <div className={styles.dockHeader}>
              <div>
                <div className={styles.dockTitle}>Join a Room</div>
                <div className={styles.dockSub}>Paste a 6-digit code or invite link</div>
              </div>
            </div>
            <div className={styles.dockRow}>
              <input
                type="text"
                placeholder="Enter room code or link..."
                value={roomInput}
                onChange={(e) => setRoomInput(e.target.value)}
                className={styles.dockInput}
              />
              <button
                type="submit"
                className={styles.secondaryBtn}
                style={{ height: 38 }}
                disabled={!roomInput.trim()}
              >
                <WPIconLink size={15} />
                <span>Join</span>
              </button>
            </div>
          </form>
        </section>

        {/* 3. TRENDING NOW */}
        <section className={styles.rowSection}>
          <div className={styles.rowHeader}>
            <h2 className={styles.rowTitle}>Trending Now</h2>
          </div>
          {loadingCatalog ? (
            renderSkeletonRow()
          ) : (
            <div className={styles.rowScroller}>
              {trending.map((m) => renderPosterCard(m))}
            </div>
          )}
        </section>

        {/* 4. CONTINUE WATCHING */}
        {continueWatchingItems.length > 0 && (
          <section className={styles.rowSection}>
            <div className={styles.rowHeader}>
              <h2 className={styles.rowTitle}>Continue Watching</h2>
            </div>
            <div className={styles.rowScroller}>
              {continueWatchingItems.map((m) => renderPosterCard(m, m.progressPct))}
            </div>
          </section>
        )}

        {/* 5. RECOMMENDED FOR YOU */}
        <section className={styles.rowSection}>
          <div className={styles.rowHeader}>
            <h2 className={styles.rowTitle}>Recommended For You</h2>
          </div>
          {loadingCatalog ? (
            renderSkeletonRow()
          ) : (
            <div className={styles.rowScroller}>
              {recommended.map((m) => renderPosterCard(m))}
            </div>
          )}
        </section>

        {/* 6. TOP 10 */}
        <section className={styles.rowSection}>
          <div className={styles.rowHeader}>
            <h2 className={styles.rowTitle}>Top 10 This Week</h2>
          </div>
          {loadingCatalog ? (
            renderSkeletonRow(6)
          ) : (
            <div className={styles.rowScroller}>
              {trending.slice(0, 10).map((m, idx) => (
                <div key={`top10-${m.id}`} className={styles.top10Item}>
                  <span className={styles.top10Rank}>{idx + 1}</span>
                  {renderPosterCard(m)}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 7. GENRES */}
        <section ref={genresRef} className={styles.rowSection}>
          <div className={styles.rowHeader}>
            <h2 className={styles.rowTitle}>Browse by Genre</h2>
            <div className={styles.genreTabs}>
              {GENRE_OPTIONS.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className={`${styles.genreChip} ${
                    selectedGenre.id === g.id ? styles.genreChipActive : ""
                  }`}
                  onClick={() => setSelectedGenre(g)}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>
          {loadingGenre ? (
            renderSkeletonRow()
          ) : (
            <div className={styles.rowScroller}>
              {(genreItems.length > 0 ? genreItems : trending).map((m) => renderPosterCard(m))}
            </div>
          )}
        </section>

        {/* 8. RECENTLY ADDED */}
        <section className={styles.rowSection}>
          <div className={styles.rowHeader}>
            <h2 className={styles.rowTitle}>Recently Added</h2>
          </div>
          {loadingCatalog ? (
            renderSkeletonRow()
          ) : (
            <div className={styles.rowScroller}>
              {recentlyAdded.map((m) => renderPosterCard(m))}
            </div>
          )}
        </section>
      </main>

      {/* MORE INFO MODAL */}
      {infoMovie && (
        <div className={styles.modalOverlay} onClick={() => setInfoMovie(null)}>
          <div className={styles.infoModal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.infoHeroWrap}>
              {(infoDetails?.backdrop || infoMovie.backdrop || infoMovie.poster) && (
                <img
                  src={infoDetails?.backdrop || infoMovie.backdrop || infoMovie.poster || ""}
                  alt={infoMovie.title}
                  className={styles.infoHeroImg}
                />
              )}
              <div className={styles.infoHeroOverlay} />
              <button
                type="button"
                className={styles.infoCloseBtn}
                onClick={() => setInfoMovie(null)}
                aria-label="Close"
              >
                ✕
              </button>
            </div>
            <div className={styles.infoBody}>
              <h3 className={styles.infoTitle}>{infoMovie.title}</h3>
              <div className={styles.cardMetaRow}>
                {infoMovie.rating > 0 && (
                  <span className={styles.cardRating}>★ {infoMovie.rating.toFixed(1)}</span>
                )}
                {infoMovie.year && <span>{infoMovie.year}</span>}
                {infoDetails?.runtime ? <span>{infoDetails.runtime} min</span> : null}
                {infoDetails?.genres?.length ? (
                  <span>{infoDetails.genres.slice(0, 3).join(" • ")}</span>
                ) : null}
              </div>
              <p className={styles.infoOverview}>
                {infoDetails?.overview || infoMovie.overview || "No synopsis available."}
              </p>
              <div className={styles.heroActions}>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  disabled={isCreating}
                  onClick={() => handleStartInstantRoom(infoMovie)}
                >
                  <WPIconPlay size={15} />
                  <span>{isCreating ? "Starting Room..." : "Play in Watch Party"}</span>
                </button>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => setInfoMovie(null)}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={styles.toastPill}>{toast}</div>}

      <footer className={styles.footerBar}>
        <span>dipkri — Synchronized Cinema Watch Party</span>
        {isAndroidUser && !isNativeAndroidShell && (
          <a
            href="/downloads/dipkri.apk"
            style={{ color: "#A1A5AE", textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            <WPIconDownload size={14} />
            <span>Android App</span>
          </a>
        )}
      </footer>
    </div>
  );
};
