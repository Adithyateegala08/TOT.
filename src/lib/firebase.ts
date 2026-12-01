import { getApps, initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { getPortalRouteParams } from './portalRouting';

const { portalMode } = getPortalRouteParams();
const appName = portalMode === 'patient' ? 'tot-patient-portal' : '[DEFAULT]';
const existingApp = getApps().find((a) => a.name === appName);
const app =
  existingApp ||
  (appName === '[DEFAULT]'
    ? initializeApp(firebaseConfig)
    : initializeApp(firebaseConfig, appName));

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const BOOTSTRAP_RECEPTION_EMAIL = 'adithyateegala07@gmail.com';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    console.log('Firebase Connection Status: Success');
    return true;
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(`Firebase Connection Error: ${errorMessage}`);
    if (errorMessage.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
    return false;
  }
}

export function formatAuthError(error: unknown, fallback = 'Authentication failed. Please try again.'): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg = error instanceof Error ? error.message : String(error);

  switch (code) {
    case 'auth/operation-not-allowed':
    case 'auth/admin-restricted-operation':
    case 'auth/configuration-not-found':
      return 'Email/Password sign-in is not enabled yet in Firebase Authentication Console. Click "Continue with Google" below for instant access with zero setup.';
    case 'auth/email-already-in-use':
      return 'This email address already has an account. Switch to Existing Mail Sign In or Continue with Google.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect email or password. Please check your credentials or try Continue with Google.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment or use Continue with Google.';
    case 'auth/network-request-failed':
      return 'Network request failed while contacting authentication service. Please check your connection and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized in Firebase Authentication Settings. Add this app URL to Authorized domains in Firebase Console.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in popup was closed before completing. Please try again.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Please allow popups for this site or use Email sign-in.';
    default:
      if (msg.includes('OPERATION_NOT_ALLOWED') || msg.includes('CONFIGURATION_NOT_FOUND')) {
        return 'Email/Password sign-in is not enabled yet in Firebase Authentication Console. Click "Continue with Google" below for instant access with zero setup.';
      }
      return msg || fallback;
  }
}

