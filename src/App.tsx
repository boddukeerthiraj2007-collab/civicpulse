/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useEffect, useState } from 'react';
import { apiFetch, setAuthToken, setUnauthorizedHandler } from './lib/api';
import { useSupabase } from './lib/SupabaseContext';
import { usePathname } from './lib/router';
import AdminDashboard from './components/AdminDashboard';
import AdminLoginPage from './components/AdminLoginPage';
import AuthModal from './components/AuthModal';
import CitizenAuthPage from './components/CitizenAuthPage';
import CitizenDashboard from './components/CitizenDashboard';
import type { AuthStatus, User } from './types';

export default function App() {
  const [pathname, navigate] = usePathname();
  const { supabaseUser, profile: supabaseProfile, loading: authLoading, passwordRecoveryActive, signOutSupabase } = useSupabase();
  const [user, setUser] = useState<User | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [authTab, setAuthTab] = useState<'demo' | 'login' | 'register'>('login');
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'error' } | null>(null);

  // Sync verified Supabase Auth profile into app state (and clear on sign-out unless in local demo mode)
  useEffect(() => {
    if (supabaseProfile) {
      setUser(supabaseProfile);
    } else if (!authLoading) {
      setUser((prev) => (prev && !prev.is_demo && !supabaseUser ? null : prev));
    }
  }, [supabaseProfile, supabaseUser, authLoading]);

  useEffect(() => {
    apiFetch<AuthStatus>('/api/auth/status')
      .then(setAuthStatus)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (pathname === '/' || pathname === '') {
      navigate('/citizen/dashboard', true);
    }
  }, [pathname, navigate]);

  const notify = (message: string, tone: 'success' | 'error' = 'success') => {
    setToast({ message, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4200);
  };

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      if (pathname.startsWith('/admin')) {
        navigate('/admin/login', true);
      } else {
        setAuthTab('login');
        setAuthOpen(true);
      }
      setToast({ message: 'Your session expired. Please sign in again.', tone: 'error' });
    });
    return () => setUnauthorizedHandler(null);
  }, [pathname, navigate]);

  const openAuth = (tab: 'demo' | 'login' | 'register' = 'login') => {
    setAuthTab(tab === 'demo' ? 'login' : tab);
    setAuthOpen(true);
  };

  const handleAuthenticated = (authed: User) => {
    setUser(authed);
    if (authed.role === 'admin') {
      navigate('/admin/dashboard');
    } else {
      navigate('/citizen/dashboard');
    }
    notify(`Signed in as ${authed.name}.`, 'success');
  };

  const handleSignOut = () => {
    const wasAdminRoute = pathname.startsWith('/admin');
    setAuthToken(null);
    setUser(null);
    void signOutSupabase().catch(() => {});
    navigate(wasAdminRoute ? '/admin/login' : '/citizen/login', true);
    notify('Signed out.', 'success');
  };

  const isCitizenLoginRoute = pathname === '/citizen/login' || pathname === '/login';
  const isCitizenRegisterRoute = pathname === '/citizen/register' || pathname === '/register';
  const isAdminLoginRoute = pathname === '/admin/login';
  const isAdminRoute = pathname.startsWith('/admin') && !isAdminLoginRoute;

  // Redirect already-authenticated users away from login/register pages to their matching dashboard
  useEffect(() => {
    if (!user || passwordRecoveryActive) return;
    if (isCitizenLoginRoute || isCitizenRegisterRoute) {
      navigate(user.role === 'admin' ? '/admin/dashboard' : '/citizen/dashboard', true);
    } else if (isAdminLoginRoute && user.role === 'admin') {
      navigate('/admin/dashboard', true);
    }
  }, [user, passwordRecoveryActive, isCitizenLoginRoute, isCitizenRegisterRoute, isAdminLoginRoute, navigate]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {isCitizenLoginRoute || isCitizenRegisterRoute ? (
        <CitizenAuthPage
          mode={isCitizenRegisterRoute ? 'register' : 'login'}
          onSwitchMode={(nextMode) => navigate(nextMode === 'register' ? '/citizen/register' : '/citizen/login')}
          onAuthenticated={handleAuthenticated}
          onNavigate={navigate}
        />
      ) : isAdminLoginRoute ? (
        <AdminLoginPage
          currentUser={user}
          onAuthenticated={handleAuthenticated}
          onNavigate={navigate}
          onSignOutCurrent={handleSignOut}
        />
      ) : isAdminRoute ? (
        user?.role === 'admin' ? (
          <AdminDashboard
            pathname={pathname}
            user={user}
            onNavigate={navigate}
            onSignOut={handleSignOut}
            onNotify={notify}
            onOpenCitizenDemo={() => navigate('/citizen/report')}
          />
        ) : (
          <AdminLoginPage
            currentUser={user}
            onAuthenticated={handleAuthenticated}
            onNavigate={navigate}
            onSignOutCurrent={handleSignOut}
          />
        )
      ) : (
        <CitizenDashboard
          pathname={pathname}
          user={user}
          onNavigate={navigate}
          onRequestAuth={openAuth}
          onSignOut={handleSignOut}
          onUserUpdated={setUser}
          onNotify={notify}
        />
      )}

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        authStatus={authStatus}
        defaultTab={authTab}
        onNavigate={navigate}
        onAuthenticated={handleAuthenticated}
      />

      {toast && (
        <div
          role="status"
          className={`fixed bottom-16 lg:bottom-6 right-4 sm:right-6 z-50 max-w-sm px-4 py-3 rounded-xl text-xs font-medium shadow-lg border ${
            toast.tone === 'error'
              ? 'bg-red-950 text-white border-red-800'
              : 'bg-slate-900 text-white border-slate-700'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
