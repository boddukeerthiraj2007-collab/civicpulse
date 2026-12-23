import { useState } from 'react';
import { ArrowLeft, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { useSupabase } from '../lib/SupabaseContext';
import type { User } from '../types';

interface AdminLoginPageProps {
  currentUser: User | null;
  onAuthenticated: (user: User) => void;
  onNavigate: (path: string) => void;
  onSignOutCurrent: () => void;
}

export default function AdminLoginPage({
  currentUser,
  onAuthenticated,
  onNavigate,
  onSignOutCurrent,
}: AdminLoginPageProps) {
  const {
    isConfigured,
    passwordRecoveryActive,
    signInWithEmail,
    requestPasswordReset,
    updatePassword,
  } = useSupabase();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [mode, setMode] = useState<'login' | 'reset'>('login');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      if (isConfigured) {
        // Strictly verifies profiles.role === 'admin'; signs out immediately if not authorized
        const authed = await signInWithEmail(email, password, { requireAdmin: true });
        onAuthenticated(authed);
      } else {
        const res = await apiFetch<{ token: string; user: User }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        if (res.user.role !== 'admin') {
          setError('This account does not have administrator privileges. Please use the Citizen Portal login.');
          return;
        }
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to sign in to the administrator console. Check your credentials.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSendReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      await requestPasswordReset(email, '/admin/login');
      setInfo('If that administrator account exists, a password reset link has been sent to your email.');
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send password reset email.');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveNewPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      await updatePassword(newPassword);
      setNewPassword('');
      setConfirmNewPassword('');
      setInfo('Administrator password updated. Sign in with your new password below.');
      setMode('login');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 text-slate-100 flex flex-col">
      {/* Top Bar */}
      <header className="border-b border-slate-800 px-4 sm:px-8 h-16 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-lg bg-teal-600 text-white flex items-center justify-center">
            <ShieldCheck className="w-4 h-4" />
          </span>
          <div className="leading-tight">
            <div className="text-sm font-display font-bold tracking-tight text-white">CivicPulse AI</div>
            <div className="text-[10px] text-slate-400">Municipal Command Center</div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('/citizen/login')}
          className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-300 border border-slate-700 hover:bg-slate-800 hover:text-white cursor-pointer"
        >
          Citizen Login
        </button>
      </header>

      {/* Admin Login Card */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md space-y-4">
          <div className="bg-white text-slate-900 rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="bg-slate-950 px-6 py-5 text-white">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-6 h-6 text-teal-400 shrink-0" />
                <div>
                  <h1 className="text-lg font-bold tracking-tight">
                    {passwordRecoveryActive
                      ? 'Set New Admin Password'
                      : mode === 'reset'
                        ? 'Reset Admin Password'
                        : 'Administrator Sign In'}
                  </h1>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Restricted access for authorized Visakhapatnam municipal officials
                  </p>
                </div>
              </div>
            </div>

            <div className="p-6 space-y-4">
              {currentUser && currentUser.role !== 'admin' && (
                <div className="px-3.5 py-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1.5">
                  <p>
                    You are currently signed in as citizen <strong>{currentUser.name}</strong> ({currentUser.email}).
                    Sign in below with an authorized administrator account to access the command center.
                  </p>
                  <button
                    type="button"
                    onClick={onSignOutCurrent}
                    className="underline font-semibold text-amber-950 cursor-pointer"
                  >
                    Sign out citizen account
                  </button>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed"
                >
                  {error}
                </div>
              )}
              {info && (
                <div
                  role="status"
                  className="px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 leading-relaxed"
                >
                  {info}
                </div>
              )}

              {passwordRecoveryActive ? (
                <form onSubmit={handleSaveNewPassword} className="space-y-4">
                  <div>
                    <label htmlFor="admin-new-password" className="block text-xs font-medium text-slate-700 mb-1">
                      New password (min. 8 characters)
                    </label>
                    <input
                      id="admin-new-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Choose a strong password"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="admin-confirm-password" className="block text-xs font-medium text-slate-700 mb-1">
                      Confirm new password
                    </label>
                    <input
                      id="admin-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={8}
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      placeholder="Repeat new password"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                    {loading ? 'Saving password...' : 'Save New Password'}
                  </button>
                </form>
              ) : mode === 'reset' ? (
                <form onSubmit={handleSendReset} className="space-y-4">
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Enter your authorized administrator email to receive a password reset link that brings you back to this page.
                  </p>
                  <div>
                    <label htmlFor="admin-reset-email" className="block text-xs font-medium text-slate-700 mb-1">
                      Administrator email
                    </label>
                    <input
                      id="admin-reset-email"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@municipality.gov.in"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                    {loading ? 'Sending reset link...' : 'Send Reset Link'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setInfo(null);
                      setMode('login');
                    }}
                    className="w-full text-xs text-slate-600 hover:text-slate-900 underline cursor-pointer"
                  >
                    Back to Sign In
                  </button>
                </form>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label htmlFor="admin-login-email" className="block text-xs font-medium text-slate-700 mb-1">
                      Administrator email
                    </label>
                    <input
                      id="admin-login-email"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@municipality.gov.in"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor="admin-login-password" className="block text-xs font-medium text-slate-700">
                        Password
                      </label>
                      {isConfigured && (
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setInfo(null);
                            setMode('reset');
                          }}
                          className="text-[11px] font-medium text-teal-700 hover:underline cursor-pointer"
                        >
                          Forgot / Set password?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id="admin-login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter administrator password"
                        className="w-full px-3.5 py-2.5 pr-10 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-slate-900/20 focus:border-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                    {loading ? 'Verifying credentials...' : 'Sign In to Admin Dashboard'}
                  </button>
                </form>
              )}

              <p className="text-[11px] text-slate-500 text-center leading-relaxed pt-1">
                Administrator accounts are provisioned securely via Supabase Auth and authorized by <code className="font-mono">profiles.role</code>.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 px-1">
            <button
              type="button"
              onClick={() => onNavigate('/citizen/dashboard')}
              className="inline-flex items-center gap-1.5 hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Return to Citizen Portal
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/citizen/register')}
              className="hover:text-white cursor-pointer"
            >
              Need a citizen account? Register →
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
