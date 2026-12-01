import React, { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Mail,
  ShieldCheck,
  X,
} from 'lucide-react';
import { auth, formatAuthError, googleProvider } from '../lib/firebase';
import { ensureUserProfile } from '../services/hospitalService';

type AuthTab = 'google' | 'email';
type EmailMode = 'signin' | 'signup';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccessMessage?: (msg: string) => void;
  defaultTab?: AuthTab;
  title?: string;
  subtitle?: string;
}

export function AuthModal({
  isOpen,
  onClose,
  onSuccessMessage,
  defaultTab = 'google',
  title = 'Sign In to TOT Hospital',
  subtitle = 'Continue with Google (recommended) or any registered email account.',
}: AuthModalProps) {
  const [activeTab, setActiveTab] = useState<AuthTab>(defaultTab);
  const [emailMode, setEmailMode] = useState<EmailMode>('signin');

  // Shared state
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Email/Password state
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (isOpen) {
      setActiveTab(defaultTab);
    } else {
      setError(null);
      setInfoMsg(null);
      setBusy(false);
    }
  }, [isOpen, defaultTab]);

  if (!isOpen) return null;

  function switchTab(nextTab: AuthTab) {
    setActiveTab(nextTab);
    setError(null);
    setInfoMsg(null);
  }

  async function handleGoogleSignIn() {
    setBusy(true);
    setError(null);
    setInfoMsg(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      await ensureUserProfile(cred.user);
      onSuccessMessage?.(`Signed in as ${cred.user.email || 'Google user'}.`);
      onClose();
    } catch (err) {
      setError(formatAuthError(err, 'Google Sign-In failed. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfoMsg(null);
    const cleanEmail = email.trim();

    try {
      if (emailMode === 'signup') {
        const cleanName = fullName.trim();
        if (cleanName.length < 2) {
          throw new Error('Please enter your full name (at least 2 characters).');
        }
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        await updateProfile(cred.user, { displayName: cleanName });
        await ensureUserProfile(cred.user);
        onSuccessMessage?.(`Account created and signed in as ${cleanEmail}.`);
        onClose();
      } else {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
        await ensureUserProfile(cred.user);
        onSuccessMessage?.(`Signed in as ${cred.user.email || cleanEmail}.`);
        onClose();
      }
    } catch (err) {
      setError(formatAuthError(err, 'Email authentication failed. Please check your details.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotPassword() {
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError('Enter your email address above first to receive a password reset link.');
      return;
    }
    setBusy(true);
    setError(null);
    setInfoMsg(null);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setInfoMsg(`Password reset email sent to ${cleanEmail}. Check your inbox or spam folder.`);
    } catch (err) {
      setError(formatAuthError(err, 'Could not send password reset email.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl p-6 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h2 id="auth-modal-title" className="font-display text-lg font-bold text-slate-900">
              {title}
            </h2>
            <p className="text-xs text-slate-600 mt-1">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Auth Method Selector (Google / Email) */}
        <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 border border-slate-200 mb-5">
          <button
            type="button"
            onClick={() => switchTab('google')}
            className={`min-h-[40px] px-2 py-2 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'google'
                ? 'bg-white text-blue-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Google Account
          </button>
          <button
            type="button"
            onClick={() => switchTab('email')}
            className={`min-h-[40px] px-2 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all ${
              activeTab === 'email'
                ? 'bg-white text-blue-700 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            <span>Email &amp; Password</span>
          </button>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2.5 text-xs text-rose-800">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
              <span>{error}</span>
            </div>
            {activeTab === 'email' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleGoogleSignIn()}
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 transition-colors"
              >
                Continue with Google Instead
              </button>
            )}
          </div>
        )}

        {infoMsg && (
          <div className="mb-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-2 text-xs text-emerald-900">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
            <span>{infoMsg}</span>
          </div>
        )}

        {/* Tab 1: Google Sign-In */}
        {activeTab === 'google' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-100 text-xs text-slate-700 space-y-1">
              <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-blue-700" />
                <span>Any Google Account Supported</span>
              </p>
              <p>
                Sign in quickly with any Gmail or Google account to access the Patient Page, book slots, and track your tokens.
              </p>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={handleGoogleSignIn}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-60 inline-flex items-center justify-center gap-2 transition-colors"
            >
              <span>{busy ? 'Connecting to Google...' : 'Continue with Google'}</span>
            </button>
          </div>
        )}

        {/* Tab 2: Any Email & Password */}
        {activeTab === 'email' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setEmailMode('signin');
                  setError(null);
                  setInfoMsg(null);
                }}
                className={`flex-1 min-h-[38px] rounded-lg border font-semibold transition-colors ${
                  emailMode === 'signin'
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                Existing Mail Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmailMode('signup');
                  setError(null);
                  setInfoMsg(null);
                }}
                className={`flex-1 min-h-[38px] rounded-lg border font-semibold transition-colors ${
                  emailMode === 'signup'
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                Register New Mail
              </button>
            </div>

            <form onSubmit={handleEmailSubmit} className="space-y-3.5">
              {emailMode === 'signup' && (
                <div>
                  <label
                    htmlFor="auth-fullname"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Full Name
                  </label>
                  <input
                    id="auth-fullname"
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-email"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Email Address (Gmail, Yahoo, Outlook, etc.)
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label
                  htmlFor="auth-password"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Password (min 6 characters)
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-blue-600"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-60 transition-colors"
              >
                {busy
                  ? 'Please wait...'
                  : emailMode === 'signup'
                    ? 'Create Account & Access Page'
                    : 'Sign In with Email'}
              </button>

              {emailMode === 'signin' && (
                <div className="text-right">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleForgotPassword}
                    className="text-xs font-semibold text-blue-700 hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
              )}
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
