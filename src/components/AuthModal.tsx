import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Mail,
  ShieldCheck,
  Smartphone,
  UserPlus,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { PHONE_AUTH_STATUS } from '../firebase/authService';
import { extractFriendlyErrorMessage } from '../firebase/errorHandler';

type AuthTab = 'signin' | 'register' | 'reset';

export function AuthModal() {
  const {
    authModalOpen,
    setAuthModalOpen,
    loginWithGoogle,
    loginWithEmail,
    registerCustomerAccount,
    requestPasswordReset,
  } = useApp();

  const [tab, setTab] = useState<AuthTab>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('New Delhi');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    if (!authModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAuthModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [authModalOpen, setAuthModalOpen]);

  if (!authModalOpen) return null;

  const resetMessages = () => {
    setError('');
    setSuccessMsg('');
  };

  const handleGoogle = async () => {
    resetMessages();
    setBusy(true);
    try {
      await loginWithGoogle();
      setAuthModalOpen(false);
    } catch (err) {
      if ((err as {code?:string})?.code === 'auth/unauthorized-domain') {
        setError('Google sign-in is unavailable on this domain. Ask the project owner to check Firebase Authentication → Authorized domains for '+window.location.hostname);
      } else {
        setError(extractFriendlyErrorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    if (!email.trim()) {
      setError('Please enter your email address.');
      return;
    }

    setBusy(true);
    try {
      if (tab === 'signin') {
        if (!password) {
          setError('Please enter your password.');
          setBusy(false);
          return;
        }
        await loginWithEmail(email, password);
        setAuthModalOpen(false);
      } else if (tab === 'register') {
        if (!displayName.trim() || password.length < 6) {
          setError('Please enter your full name and a password of at least 6 characters.');
          setBusy(false);
          return;
        }
        await registerCustomerAccount({
          displayName,
          email,
          password,
          phone,
          city,
        });
        setSuccessMsg('Account created! Please check your inbox to verify your email address.');
        setTimeout(() => setAuthModalOpen(false), 1400);
      } else {
        await requestPasswordReset(email);
        setSuccessMsg('Password reset link sent. Please check your email inbox.');
      }
    } catch (err) {
      setError(extractFriendlyErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#292929]/50 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={() => setAuthModalOpen(false)}
    >
      <div
        className="bg-white w-full max-w-md rounded-3xl border border-[#E8E2D8] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#EDE6DB] flex items-center justify-between bg-[#FAF8F2]">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8C6D3F]">
              WALLDECOR99 Account
            </p>
            <h2 id="auth-modal-title" className="font-display text-lg font-semibold text-[#292929]">
              {tab === 'signin'
                ? 'Sign In to Sync Your Space'
                : tab === 'register'
                  ? 'Create Customer Account'
                  : 'Reset Password'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setAuthModalOpen(false)}
            aria-label="Close authentication modal"
            className="w-9 h-9 rounded-xl hover:bg-[#EDE6DB] flex items-center justify-center text-[#292929]/70 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {/* Mode Switcher */}
          <div className="grid grid-cols-3 bg-[#FAF8F2] p-1 rounded-xl border border-[#E8E2D8] text-xs font-semibold">
            <button
              type="button"
              onClick={() => {
                setTab('signin');
                resetMessages();
              }}
              className={`h-9 rounded-lg transition-colors cursor-pointer ${
                tab === 'signin' ? 'bg-[#292929] text-white' : 'text-[#292929]/65'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('register');
                resetMessages();
              }}
              className={`h-9 rounded-lg transition-colors cursor-pointer ${
                tab === 'register' ? 'bg-[#292929] text-white' : 'text-[#292929]/65'
              }`}
            >
              Register
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('reset');
                resetMessages();
              }}
              className={`h-9 rounded-lg transition-colors cursor-pointer ${
                tab === 'reset' ? 'bg-[#292929] text-white' : 'text-[#292929]/65'
              }`}
            >
              Reset
            </button>
          </div>

          {/* Google Sign-In Primary CTA */}
          {tab !== 'reset' && (
            <button
              type="button"
              disabled={busy}
              onClick={handleGoogle}
              className="w-full h-11 rounded-xl bg-white border border-[#292929]/15 hover:border-[#C5A574] text-[#292929] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#8C6D3F]" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-[#8C6D3F]" />
              )}
              Continue with Google (Recommended)
            </button>
          )}

          {tab !== 'reset' && (
            <div className="flex items-center gap-3 text-[11px] text-[#292929]/45">
              <span className="h-px flex-1 bg-[#EDE6DB]" />
              <span>or with email &amp; password</span>
              <span className="h-px flex-1 bg-[#EDE6DB]" />
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-3 leading-relaxed"
            >
              {error}
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex items-start gap-2"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3">
            {tab === 'register' && (
              <div>
                <label htmlFor="auth-name" className="block text-xs text-[#292929]/65 mb-1">
                  Full Name *
                </label>
                <input
                  id="auth-name"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Meera Kapoor"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm focus:outline-none focus:border-[#C5A574]"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-xs text-[#292929]/65 mb-1">
                Email Address *
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm focus:outline-none focus:border-[#C5A574]"
              />
            </div>

            {tab !== 'reset' && (
              <div>
                <label htmlFor="auth-password" className="block text-xs text-[#292929]/65 mb-1">
                  Password *
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm focus:outline-none focus:border-[#C5A574]"
                />
              </div>
            )}

            {tab === 'register' && (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="auth-phone" className="block text-xs text-[#292929]/65 mb-1">
                    Phone (Optional)
                  </label>
                  <input
                    id="auth-phone"
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 98XXX..."
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm focus:outline-none focus:border-[#C5A574]"
                  />
                </div>
                <div>
                  <label htmlFor="auth-city" className="block text-xs text-[#292929]/65 mb-1">
                    City
                  </label>
                  <input
                    id="auth-city"
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl border border-[#E8E2D8] text-sm focus:outline-none focus:border-[#C5A574]"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full h-11 rounded-xl bg-[#292929] hover:bg-[#3D3D3D] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#C5A574]" />
              ) : tab === 'signin' ? (
                <Mail className="w-4 h-4 text-[#C5A574]" />
              ) : tab === 'register' ? (
                <UserPlus className="w-4 h-4 text-[#C5A574]" />
              ) : (
                <KeyRound className="w-4 h-4 text-[#C5A574]" />
              )}
              {tab === 'signin'
                ? 'Sign In with Email'
                : tab === 'register'
                  ? 'Create Account & Send Verification'
                  : 'Send Password Reset Link'}
            </button>
          </form>

          {/* Transparent Future Phone OTP Note */}
          <div className="rounded-xl bg-[#FAF8F2] border border-[#E8E2D8] p-3 flex items-start gap-2.5 text-[11px] text-[#292929]/65">
            <Smartphone className="w-4 h-4 text-[#8C6D3F] shrink-0 mt-0.5" />
            <p>
              <strong className="text-[#292929]">Phone OTP Sign-In:</strong> {PHONE_AUTH_STATUS.reason}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
