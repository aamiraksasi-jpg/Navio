import { Capacitor, registerPlugin } from '@capacitor/core';
import { initializeApp, getApp, getApps } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

// Minimum least-privilege scope: access ONLY files and the NAVIO folder created by this app.
export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;

export interface GoogleDriveAccount {
  displayName: string | null;
  email: string | null;
  uid?: string;
}

export class GoogleDriveAuthError extends Error {
  public readonly code: string;
  public readonly sha1?: string;
  public readonly packageName?: string;
  public readonly statusCode?: number;

  constructor(
    message: string,
    code = 'UNKNOWN',
    extras?: { sha1?: string; packageName?: string; statusCode?: number }
  ) {
    super(message);
    this.name = 'GoogleDriveAuthError';
    this.code = code;
    this.sha1 = extras?.sha1;
    this.packageName = extras?.packageName;
    this.statusCode = extras?.statusCode;
  }
}

interface NavioGoogleAuthPlugin {
  authorizeDrive(): Promise<{ accessToken: string }>;
  getAppSignatureSha1(): Promise<{ packageName: string; sha1: string }>;
  signOut(): Promise<void>;
}

const NavioGoogleAuth = registerPlugin<NavioGoogleAuthPlugin>('NavioGoogleAuth');

export function isNativeAndroidApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of DRIVE_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

// Strictly in-memory token cache — NEVER persisted to localStorage or sessionStorage.
let cachedAccessToken: string | null = null;
let cachedAccount: GoogleDriveAccount | null = null;
let isSigningIn = false;

function toDriveAccount(user: User): GoogleDriveAccount {
  return {
    displayName: user.displayName,
    email: user.email,
    uid: user.uid,
  };
}

async function fetchDriveAccountInfo(accessToken: string): Promise<GoogleDriveAccount> {
  try {
    const res = await fetch(
      'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)',
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (!res.ok) {
      return { displayName: null, email: null };
    }
    const data = (await res.json()) as {
      user?: { displayName?: string; emailAddress?: string };
    };
    return {
      displayName: data.user?.displayName ?? null,
      email: data.user?.emailAddress ?? null,
    };
  } catch {
    return { displayName: null, email: null };
  }
}

export function initGoogleDriveAuth(
  onAuthSuccess?: (user: GoogleDriveAccount, token: string) => void,
  onAuthFailure?: () => void
): () => void {
  if (isNativeAndroidApp()) {
    if (cachedAccessToken && cachedAccount) {
      onAuthSuccess?.(cachedAccount, cachedAccessToken);
    } else {
      cachedAccessToken = null;
      cachedAccount = null;
      onAuthFailure?.();
    }
    return () => {};
  }

  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        const account = toDriveAccount(user);
        cachedAccount = account;
        onAuthSuccess?.(account, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        cachedAccount = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      cachedAccount = null;
      onAuthFailure?.();
    }
  });
}

export async function googleDriveSignIn(): Promise<{
  user: GoogleDriveAccount;
  accessToken: string;
}> {
  if (isNativeAndroidApp()) {
    if (!Capacitor.isPluginAvailable('NavioGoogleAuth')) {
      throw new GoogleDriveAuthError(
        'Native Google Auth plugin is not available in this APK build.',
        'PLUGIN_UNAVAILABLE'
      );
    }

    try {
      isSigningIn = true;
      const result = await NavioGoogleAuth.authorizeDrive();
      if (!result?.accessToken) {
        throw new GoogleDriveAuthError('Google did not return an access token', 'NO_TOKEN');
      }
      cachedAccessToken = result.accessToken;
      const account = await fetchDriveAccountInfo(result.accessToken);
      cachedAccount = account;
      return { user: account, accessToken: result.accessToken };
    } catch (err) {
      if (err instanceof GoogleDriveAuthError) throw err;
      const raw = err as {
        code?: string;
        message?: string;
        data?: { sha1?: string; packageName?: string; statusCode?: number };
      };
      const code = raw?.code || 'UNKNOWN';
      let sha1 = raw?.data?.sha1;
      let packageName = raw?.data?.packageName;
      if (!sha1 && (code === 'DEVELOPER_ERROR' || code === 'CANCELLED' || code.startsWith('API_'))) {
        try {
          const sig = await NavioGoogleAuth.getAppSignatureSha1();
          sha1 = sig.sha1;
          packageName = sig.packageName;
        } catch {
          // Ignore secondary diagnostic error
        }
      }
      throw new GoogleDriveAuthError(raw?.message || 'Google Drive sign-in failed', code, {
        sha1,
        packageName,
        statusCode: raw?.data?.statusCode,
      });
    } finally {
      isSigningIn = false;
    }
  }

  // Web browser flow (Firebase Auth popup)
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new GoogleDriveAuthError(
        'Failed to get Google Drive access token from Firebase Auth',
        'NO_TOKEN'
      );
    }
    cachedAccessToken = credential.accessToken;
    const account = toDriveAccount(result.user);
    cachedAccount = account;
    return { user: account, accessToken: cachedAccessToken };
  } catch (err) {
    if (err instanceof GoogleDriveAuthError) throw err;
    const raw = err as { code?: string; message?: string };
    const firebaseCode = raw?.code || 'UNKNOWN';
    if (
      firebaseCode === 'auth/popup-closed-by-user' ||
      firebaseCode === 'auth/cancelled-popup-request'
    ) {
      throw new GoogleDriveAuthError(raw?.message || 'Sign-in cancelled', 'CANCELLED');
    }
    if (firebaseCode === 'auth/popup-blocked') {
      throw new GoogleDriveAuthError(raw?.message || 'Popup blocked', 'POPUP_BLOCKED');
    }
    if (firebaseCode === 'auth/network-request-failed') {
      throw new GoogleDriveAuthError(raw?.message || 'Network error', 'NETWORK_ERROR');
    }
    throw new GoogleDriveAuthError(raw?.message || 'Sign-in failed', firebaseCode);
  } finally {
    isSigningIn = false;
  }
}

export function getGoogleDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearGoogleDriveAccessToken(): void {
  cachedAccessToken = null;
  cachedAccount = null;
}

export function getCurrentGoogleDriveUser(): GoogleDriveAccount | null {
  if (cachedAccount) return cachedAccount;
  if (!isNativeAndroidApp() && auth.currentUser) {
    return toDriveAccount(auth.currentUser);
  }
  return null;
}

export async function googleDriveSignOut(): Promise<void> {
  cachedAccessToken = null;
  cachedAccount = null;
  if (isNativeAndroidApp()) {
    try {
      if (Capacitor.isPluginAvailable('NavioGoogleAuth')) {
        await NavioGoogleAuth.signOut();
      }
    } catch {
      // Ignore native sign-out error; in-memory token is already cleared
    }
    return;
  }
  await auth.signOut();
}
