import { useState } from 'react';
import { ArrowLeft, Eye, EyeOff, Loader2, Shield, UserCheck, UserPlus } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { useSupabase } from '../lib/SupabaseContext';
import { LOCALITIES, type User } from '../types';

interface CitizenAuthPageProps {
  mode: 'login' | 'register';
  onSwitchMode: (mode: 'login' | 'register') => void;
  onAuthenticated: (user: User) => void;
  onNavigate: (path: string) => void;
}

export default function CitizenAuthPage({
  mode,
  onSwitchMode,
  onAuthenticated,
  onNavigate,
}: CitizenAuthPageProps) {
  const { isConfigured, signInWithEmail, signUpWithEmail } = useSupabase();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [locality, setLocality] = useState<string>(LOCALITIES[0]);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const resetMessages = () => {
    setError(null);
    setInfo(null);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    setLoading(true);
    try {
      if (isConfigured) {
        const authed = await signInWithEmail(email, password);
        onAuthenticated(authed);
      } else {
        const res = await apiFetch<{ token: string; user: User }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Check your email and password.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();

    if (name.trim().length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      if (isConfigured) {
        const res = await signUpWithEmail({
          name: name.trim(),
          email: email.trim(),
          password,
          locality,
        });
        if (res.needsEmailConfirmation) {
          setInfo(
            'Your citizen account has been created. Please confirm your email address using the link sent to your inbox, then sign in here.'
          );
          setPassword('');
          setConfirmPassword('');
          onSwitchMode('login');
          return;
        }
        if (res.user) {
          onAuthenticated(res.user);
        }
      } else {
        const res = await apiFetch<{ token: string; user: User }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            name: name.trim(),
            email: email.trim(),
            locality,
            password,
          }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create your account right now.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Bar */}
      <header className="bg-white border-b border-slate-200 px-4 sm:px-8 h-16 flex items-center justify-between">
        <button
          type="button"
          onClick={() => onNavigate('/citizen/dashboard')}
          className="flex items-center gap-2.5 text-slate-900 cursor-pointer"
        >
          <span className="w-8 h-8 rounded-lg bg-teal-600 text-white flex items-center justify-center font-bold text-sm">
            CP
          </span>
          <div className="text-left leading-tight">
            <div className="text-sm font-display font-bold tracking-tight">CivicPulse AI</div>
            <div className="text-[10px] text-slate-500">Visakhapatnam Citizen Portal</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('/admin/login')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 border border-slate-200 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
        >
          <Shield className="w-3.5 h-3.5" />
          Admin Login
        </button>
      </header>

      {/* Main Auth Card */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-6 pt-6 pb-4 border-b border-slate-100">
              <h1 className="text-xl font-bold text-slate-900">
                {mode === 'login' ? 'Citizen Sign In' : 'Create Citizen Account'}
              </h1>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                {mode === 'login'
                  ? 'Sign in with your email and password to report civic issues and track progress in real time.'
                  : 'Register as a citizen of Visakhapatnam to submit complaints, upload photos, and follow resolutions.'}
              </p>

              <div className="mt-4 flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    resetMessages();
                    onSwitchMode('login');
                  }}
                  className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    mode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    resetMessages();
                    onSwitchMode('register');
                  }}
                  className={`flex-1 py-2 text-xs font-semibold rounded-md transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    mode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Register
                </button>
              </div>
            </div>

            <div className="p-6">
              {error && (
                <div
                  role="alert"
                  className="mb-4 px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 leading-relaxed"
                >
                  {error}
                </div>
              )}
              {info && (
                <div
                  role="status"
                  className="mb-4 px-3.5 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 leading-relaxed"
                >
                  {info}
                </div>
              )}

              {mode === 'login' ? (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label htmlFor="citizen-login-email" className="block text-xs font-medium text-slate-700 mb-1">
                      Email address
                    </label>
                    <input
                      id="citizen-login-email"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
                    />
                  </div>

                  <div>
                    <label htmlFor="citizen-login-password" className="block text-xs font-medium text-slate-700 mb-1">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        id="citizen-login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full px-3.5 py-2.5 pr-10 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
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
                    className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                    {loading ? 'Signing in...' : 'Sign In to Citizen Portal'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleRegister} className="space-y-3.5">
                  <div>
                    <label htmlFor="citizen-reg-name" className="block text-xs font-medium text-slate-700 mb-1">
                      Full name
                    </label>
                    <input
                      id="citizen-reg-name"
                      type="text"
                      autoComplete="name"
                      required
                      minLength={2}
                      maxLength={120}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Priya Sharma"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
                    />
                  </div>

                  <div>
                    <label htmlFor="citizen-reg-email" className="block text-xs font-medium text-slate-700 mb-1">
                      Email address
                    </label>
                    <input
                      id="citizen-reg-email"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.com"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
                    />
                  </div>

                  <div>
                    <label htmlFor="citizen-reg-locality" className="block text-xs font-medium text-slate-700 mb-1">
                      Primary locality (Visakhapatnam)
                    </label>
                    <select
                      id="citizen-reg-locality"
                      value={locality}
                      onChange={(e) => setLocality(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
                    >
                      {LOCALITIES.map((loc) => (
                        <option key={loc} value={loc}>
                          {loc}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="citizen-reg-password" className="block text-xs font-medium text-slate-700 mb-1">
                        Password
                      </label>
                      <input
                        id="citizen-reg-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Min. 6 characters"
                        className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
                      />
                    </div>
                    <div>
                      <label htmlFor="citizen-reg-confirm" className="block text-xs font-medium text-slate-700 mb-1">
                        Confirm password
                      </label>
                      <input
                        id="citizen-reg-confirm"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        minLength={6}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Repeat password"
                        className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-600/30 focus:border-teal-600"
                      />
                    </div>
                  </div>

                  <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showPassword}
                      onChange={(e) => setShowPassword(e.target.checked)}
                      className="rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                    />
                    Show password
                  </label>

                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    New accounts are created with the standard <strong>Citizen</strong> role by default.
                  </p>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition-colors inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                    {loading ? 'Creating account...' : 'Create Citizen Account'}
                  </button>
                </form>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 px-1">
            <button
              type="button"
              onClick={() => onNavigate('/citizen/dashboard')}
              className="inline-flex items-center gap-1.5 hover:text-slate-900 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Citizen Portal
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/admin/login')}
              className="hover:text-slate-900 font-medium cursor-pointer"
            >
              Authorized Admin Login →
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
