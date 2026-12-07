import "@mantine/core/styles.css";
import "./index.css";

import React, { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Switch, Redirect } from "react-router-dom";

import { App } from "./components/App/App";
import { Home } from "./components/Home/Home";
import { Privacy, Terms, FAQ } from "./components/Pages/Pages";
import { TopBar } from "./components/TopBar/TopBar";
import { Footer } from "./components/Footer/Footer";
import firebase from "firebase/compat/app";
import "firebase/compat/auth";
import { serverPath, softWhite } from "./utils/utils";
import { Create } from "./components/Create/Create";
import { Discord } from "./components/Discord/Discord";
import config from "./config";
import { DEFAULT_STATE, MetadataContext } from "./MetadataContext";
import { createTheme, MantineProvider } from "@mantine/core";

const theme = createTheme({
  primaryColor: 'indigo',
  defaultRadius: 'md',
  fontFamily: 'Inter, sans-serif',
  white: softWhite,
});

/**
 * The Android APK shell loads this same bundle, so mark the document before the
 * first render: CSS can then drop browser affordances (selection, bounce) and the
 * React tree can hide website-only sections.
 */
import { isNativeAndroidShell } from './utils/utils';

export const isNativeAndroid = isNativeAndroidShell;

if (isNativeAndroid && typeof document !== "undefined") {
  document.documentElement.classList.add("native-android");
  document.body?.classList.add("native-android");

  // Hardware Back: close whatever overlay is open before leaving the screen.
  (window as any).onNativeBackPressed = () => {
    const selector = [
      '.mantine-Modal-content',
      '.mantine-Drawer-content',
      '[role="dialog"]',
      '[data-dipkri-overlay="true"]',
      '[class*="Drawer"]',
    ].join(',');
    // Only an actually visible overlay counts, otherwise a hidden modal wrapper
    // would swallow every Back press.
    const overlay = (Array.from(document.querySelectorAll(selector)) as HTMLElement[]).find((el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return (
        rect.width > 8 &&
        rect.height > 8 &&
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number(style.opacity || 1) > 0.01
      );
    });
    if (!overlay) return false;
    const closeBtn = overlay.querySelector<HTMLElement>(
      '.mantine-Modal-close, .mantine-Drawer-close, [data-dipkri-close], button[aria-label="Close"], [class*="close"]',
    );
    if (closeBtn) {
      closeBtn.click();
      return true;
    }
    // Fall back to Escape: most of the app's drawers listen for it.
    const esc = new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
    });
    overlay.dispatchEvent(esc);
    window.dispatchEvent(esc);
    document.dispatchEvent(esc);
    return true;
  };
}

const Debug = lazy(() => import("./components/Debug/Debug"));

const firebaseConfig = config.VITE_FIREBASE_CONFIG;
if (firebaseConfig) {
  firebase.initializeApp(JSON.parse(firebaseConfig));
}

// Redirect old-style URLs
if (window.location.hash && window.location.pathname === "/") {
  const hashRoomId = window.location.hash.substring(1).trim();
  if (/^[a-zA-Z0-9_-]{1,64}$/.test(hashRoomId)) {
    window.location.href = "/watch/" + encodeURIComponent(hashRoomId);
  }
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error?: Error;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.warn("Caught in dipkri ErrorBoundary:", error, errorInfo);
    // Send error details to server log for diagnosis
    try {
      const payload = {
        message: error?.message || String(error),
        stack: error?.stack?.slice(0, 1200),
        component: errorInfo?.componentStack?.slice(0, 800),
        url: window.location.href,
        ua: navigator.userAgent.slice(0, 200),
        ts: new Date().toISOString(),
      };
      navigator.sendBeacon("/api/client-error", JSON.stringify(payload));
    } catch { }
  }

  render() {
    if (this.state.hasError) {
      const errMsg = this.state.error?.message || "";
      return (
        <div
          style={{
            minHeight: "100vh",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            background: "#090A0F",
            color: "#F0F0F5",
            padding: "24px",
            textAlign: "center",
            fontFamily: "Inter, sans-serif",
          }}
        >
          <h2 style={{ fontSize: "22px", marginBottom: "12px", color: "#6366f1" }}>
            Something went wrong
          </h2>
          <p style={{ color: "#9CA3AF", maxWidth: "420px", fontSize: "14px", marginBottom: "20px" }}>
            dipkri recovered from a display error. Tap below to resume watching.
          </p>
          {errMsg && (
            <p style={{ color: "#6B7280", maxWidth: "480px", fontSize: "12px", marginBottom: "16px", fontFamily: "monospace", wordBreak: "break-all" }}>
              {errMsg}
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false });
              window.location.reload();
            }}
            style={{
              padding: "10px 24px",
              background: "linear-gradient(135deg, #6366f1, #06b6d4)",
              color: "#ffffff",
              border: "none",
              borderRadius: "12px",
              fontSize: "15px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Reload Room
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

class Dipkri extends React.Component<{}, typeof DEFAULT_STATE & { authResolved: boolean }> {
  public state = {
    ...DEFAULT_STATE,
    authResolved: !firebaseConfig,
  };
  async componentDidMount() {
    if (firebaseConfig) {
      firebase.auth().onAuthStateChanged(async (user: firebase.User | null) => {
        if (user) {
          this.setState({ user, authResolved: true });
          try {
            const token = await user.getIdToken();
            const response = await window.fetch(
              serverPath + `/metadata?uid=${user.uid}`,
              { headers: { Authorization: `Bearer ${token}` } },
            );
            if (!response.ok) return;
            const data = await response.json();
            this.setState({
              isSubscriber: data.isSubscriber,
              streamPath: data.streamPath,
              beta: data.beta,
            });
          } catch (err) {
            console.warn("Metadata fetch failed:", err);
          }
        } else {
          this.setState({
            user: undefined,
            isSubscriber: undefined,
            streamPath: undefined,
            authResolved: true,
          });
        }
      });
    } else {
      // Firebase isn't set up so enable subscriber features
      this.setState({
        isSubscriber: true,
        authResolved: true,
      });
    }
  }
  render() {
    return (
      // <React.StrictMode>
      <MantineProvider theme={theme} forceColorScheme="dark">
        <MetadataContext.Provider value={this.state}>
          <BrowserRouter>
            <Switch>
              <Route
                path="/"
                exact
                render={(props) => {
                  return (
                    <React.Fragment>
                      {!isNativeAndroid && this.state.authResolved && !this.state.user && <TopBar hideNewRoom />}
                      <Home />
                      <Footer />
                    </React.Fragment>
                  );
                }}
              />
              <Route
                path="/create"
                exact
                render={() => {
                  return <Create />;
                }}
              />
              <Route
                path="/watch/:roomId"
                exact
                render={(props) => {
                  return <App urlRoomId={props.match.params.roomId} />;
                }}
              />
              <Route
                path="/r/:vanity"
                exact
                render={(props) => {
                  return <App vanity={props.match.params.vanity} />;
                }}
              />
              <Route path="/terms">
                <TopBar />
                <Terms />
                <Footer />
              </Route>
              <Route path="/privacy">
                <TopBar />
                <Privacy />
                <Footer />
              </Route>
              <Route path="/faq">
                <TopBar />
                <FAQ />
                <Footer />
              </Route>
              <Route path="/discord/auth" exact>
                <Discord />
              </Route>
              <Route path="/debug">
                <TopBar />
                <Suspense fallback={null}>
                  <Debug />
                </Suspense>
                <Footer />
              </Route>
              <Route path="*">
                <Redirect to="/" />
              </Route>
            </Switch>
          </BrowserRouter>
        </MetadataContext.Provider>
      </MantineProvider>
      // </React.StrictMode>
    );
  }
}
const container = document.getElementById("root");
// One-time migration: carry settings stored under the old key prefix so users
// keep their name, layout and player settings after the rename.
try {
  const stale: string[] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const key = window.localStorage.key(i);
    if (key && key.startsWith("watchparty-")) stale.push(key);
  }
  for (const key of stale) {
    const nextKey = "dipkri-" + key.slice("watchparty-".length);
    if (window.localStorage.getItem(nextKey) === null) {
      const value = window.localStorage.getItem(key);
      if (value !== null) window.localStorage.setItem(nextKey, value);
    }
  }
} catch { }

const root = createRoot(container!);
root.render(
  <ErrorBoundary>
    <Dipkri />
  </ErrorBoundary>,
);

if (typeof window !== "undefined" && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => regs.forEach((r) => r.unregister().catch(() => { })))
      .catch(() => { });
  });
}
