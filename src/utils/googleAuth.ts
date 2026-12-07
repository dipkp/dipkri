import firebase from "firebase/compat/app";
import "firebase/compat/auth";
import { isNativeAndroidShell } from "./utils";

interface GoogleAuthResult {
  user: firebase.User | null;
  error?: string;
}

interface NativeGoogleBridge {
  startNativeGoogleSignIn?: () => void;
}

interface NativeGoogleChannel {
  postMessage?: (message: string) => void;
}

declare global {
  interface Window {
    dipkriAndroid?: NativeGoogleBridge & { isNative?: boolean };
    dipkriAndroidChannel?: NativeGoogleChannel;
    onNativeGoogleToken?: (idToken: string) => void;
    onNativeGoogleError?: (message: string) => void;
  }
}

/** True when the APK shell exposes its native sign-in hook. */
function hasNativeGoogleSignIn(): boolean {
  const win = window as any;
  return Boolean(
    typeof win?.dipkriAndroidChannel?.postMessage === "function" ||
      win?.dipkriAndroid?.startNativeGoogleSignIn,
  );
}

let activeNativeSignIn: Promise<firebase.User> | null = null;

/**
 * Native path: Android Credential Manager shows the system account sheet and
 * pushes the Google ID token back through `window.onNativeGoogleToken`, which we
 * exchange for a Firebase session. No WebView popup, no website auth page.
 */
async function signInWithNativeShell(): Promise<firebase.User> {
  if (activeNativeSignIn) {
    return activeNativeSignIn;
  }

  activeNativeSignIn = (async () => {
    try {
      const channelPost = window.dipkriAndroidChannel?.postMessage;
      const startFn = window.dipkriAndroid?.startNativeGoogleSignIn;
      if (typeof channelPost !== "function" && typeof startFn !== "function") {
        throw new Error("Native Google Sign-In bridge is unavailable in this Android build.");
      }

      const idToken = await new Promise<string>((resolve, reject) => {
        let settled = false;
        const timeoutId = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error("Google Sign-In timed out."));
        }, 90000);

        const cleanup = () => {
          window.clearTimeout(timeoutId);
          delete window.onNativeGoogleToken;
          delete window.onNativeGoogleError;
        };

        window.onNativeGoogleToken = (token: string) => {
          if (settled) return;
          settled = true;
          cleanup();
          if (!token) {
            reject(new Error("Google Sign-In returned no ID token."));
            return;
          }
          resolve(token);
        };

        window.onNativeGoogleError = (message: string) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error(message || "Google Sign-In failed."));
        };

        try {
          if (typeof window.dipkriAndroidChannel?.postMessage === "function") {
            window.dipkriAndroidChannel.postMessage(
              JSON.stringify({ action: "startNativeGoogleSignIn" }),
            );
          } else {
            window.dipkriAndroid!.startNativeGoogleSignIn!();
          }
        } catch (err: any) {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error(err?.message || "Google Sign-In could not start."));
        }
      });

      const credential = firebase.auth.GoogleAuthProvider.credential(idToken);
      const userCredential = await firebase.auth().signInWithCredential(credential);
      if (!userCredential.user) {
        throw new Error("Firebase authentication succeeded without a user record.");
      }
      return userCredential.user;
    } finally {
      activeNativeSignIn = null;
    }
  })();

  try {
    return await activeNativeSignIn;
  } finally {
    activeNativeSignIn = null;
  }
}

/**
 * Universal Google Sign-In handler supporting:
 * 1. Native dipkri Android WebView bridge (Credential Manager)
 * 2. Capacitor native platforms (@capacitor-firebase/authentication or @codetrix-studio/capacitor-google-auth)
 * 3. Standard Web browsers (signInWithPopup with graceful fallback to signInWithRedirect)
 */
export async function performGoogleSignIn(): Promise<firebase.User | null> {
  const win = window as any;

  // 1. Native APK shell — sole Google Sign-In path on Android.
  if (hasNativeGoogleSignIn()) {
    return signInWithNativeShell();
  }

  if (isNativeAndroidShell) {
    throw new Error("Native Google Sign-In bridge is unavailable in this Android build.");
  }

  // 2. Capacitor native environment
  if (win?.Capacitor?.isNativePlatform?.()) {
    try {
      let idToken: string | null = null;

      // Option A: @capacitor-firebase/authentication plugin
      if (win?.Capacitor?.Plugins?.FirebaseAuthentication?.signInWithGoogle) {
        const result = await win.Capacitor.Plugins.FirebaseAuthentication.signInWithGoogle();
        idToken = result?.credential?.idToken || result?.idToken || null;
      }
      // Option B: @codetrix-studio/capacitor-google-auth plugin
      else if (win?.Capacitor?.Plugins?.GoogleAuth?.signIn) {
        const result = await win.Capacitor.Plugins.GoogleAuth.signIn();
        idToken = result?.authentication?.idToken || result?.idToken || null;
      }

      if (idToken) {
        const credential = firebase.auth.GoogleAuthProvider.credential(idToken);
        const userCredential = await firebase.auth().signInWithCredential(credential);
        return userCredential.user;
      }
    } catch (capErr: any) {
      console.warn("Capacitor native Google Auth failed, falling back:", capErr);
      if (capErr?.message && !capErr.message.includes("cancelled") && !capErr.message.includes("canceled")) {
        throw new Error(capErr.message || "Native Android Google Sign-In failed.");
      }
      throw capErr;
    }
  }

  // 3. Web browser standard flow (signInWithPopup)
  const provider = new firebase.auth.GoogleAuthProvider();
  provider.addScope("profile");
  provider.addScope("email");

  try {
    const result = await firebase.auth().signInWithPopup(provider);
    return result.user;
  } catch (popupErr: any) {
    // If popup is blocked by browser, try redirect fallback
    if (popupErr?.code === "auth/popup-blocked" || popupErr?.code === "auth/cancelled-popup-request") {
      await firebase.auth().signInWithRedirect(provider);
      return null;
    }
    throw popupErr;
  }
}
