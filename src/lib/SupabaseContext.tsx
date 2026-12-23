import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User as SupabaseAuthUser } from '@supabase/supabase-js';
import type { User } from '../types';
import { setAuthToken } from './api';
import {
  getSupabaseClient,
  getSupabaseProjectRef,
  initSupabaseFromServer,
  isSupabaseConfiguredRuntime,
  requireSupabase,
} from './supabase';
import { syncSupabaseProfile } from './supabaseService';

interface SignInOptions {
  requireAdmin?: boolean;
}

interface SupabaseContextValue {
  supabaseUser: SupabaseAuthUser | null;
  session: Session | null;
  profile: User | null;
  isConfigured: boolean;
  projectRef: string | null;
  isSupabaseAdmin: boolean;
  loading: boolean;
  passwordRecoveryActive: boolean;
  signInWithEmail: (email: string, password: string, options?: SignInOptions) => Promise<User>;
  signUpWithEmail: (params: {
    name: string;
    email: string;
    password: string;
    locality: string;
    preferred_language?: string;
  }) => Promise<{ user: User | null; needsEmailConfirmation: boolean }>;
  requestPasswordReset: (email: string, redirectPath?: string) => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
  signOutSupabase: () => Promise<void>;
  refreshProfile: () => Promise<User | null>;
}

const SupabaseContext = createContext<SupabaseContextValue | null>(null);

export function SupabaseProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [supabaseUser, setSupabaseUser] = useState<SupabaseAuthUser | null>(null);
  const [profile, setProfile] = useState<User | null>(null);
  const [isConfigured, setIsConfigured] = useState<boolean>(() => isSupabaseConfiguredRuntime());
  const [projectRef, setProjectRef] = useState<string | null>(() => getSupabaseProjectRef());
  const [loading, setLoading] = useState<boolean>(true);
  const [passwordRecoveryActive, setPasswordRecoveryActive] = useState<boolean>(false);
  // Prevents transient onAuthStateChange flashes during strict admin role verification
  const verifyingAdminRef = useRef(false);

  const hydrateFromSession = useCallback(async (nextSession: Session | null) => {
    if (verifyingAdminRef.current) return null;

    setSession(nextSession);
    const nextUser = nextSession?.user ?? null;
    setSupabaseUser(nextUser);

    if (nextSession?.access_token) {
      setAuthToken(nextSession.access_token);
    }

    if (!nextUser) {
      setProfile(null);
      return null;
    }

    try {
      const synced = await syncSupabaseProfile(nextUser);
      if (verifyingAdminRef.current) return null;
      setProfile(synced);
      return synced;
    } catch (err) {
      console.error('Failed to sync Supabase profile:', err);
      setProfile(null);
      return null;
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    let unsubscribe: (() => void) | null = null;

    initSupabaseFromServer()
      .then(async (status) => {
        if (!mounted) return;
        setIsConfigured(status.configured);
        setProjectRef(status.projectRef);

        const client = getSupabaseClient();
        if (!client || !status.configured) {
          return;
        }

        const { data } = await client.auth.getSession();
        if (!mounted) return;
        await hydrateFromSession(data.session ?? null);

        const { data: subscription } = client.auth.onAuthStateChange((event, nextSession) => {
          if (!mounted || verifyingAdminRef.current) return;
          if (event === 'PASSWORD_RECOVERY') {
            setPasswordRecoveryActive(true);
            setSession(nextSession);
            setSupabaseUser(nextSession?.user ?? null);
            return;
          }
          void hydrateFromSession(nextSession);
        });
        unsubscribe = () => subscription.subscription.unsubscribe();
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, [hydrateFromSession]);

  const signInWithEmail = useCallback(
    async (email: string, password: string, options?: SignInOptions): Promise<User> => {
      const client = requireSupabase();
      const requireAdmin = Boolean(options?.requireAdmin);
      if (requireAdmin) {
        verifyingAdminRef.current = true;
      }

      try {
        const { data, error } = await client.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });
        if (error || !data.session || !data.user) {
          throw new Error(error?.message || 'Invalid email or password.');
        }

        const synced = await syncSupabaseProfile(data.user);

        if (requireAdmin && synced.role !== 'admin') {
          await client.auth.signOut();
          setAuthToken(null);
          setSession(null);
          setSupabaseUser(null);
          setProfile(null);
          throw new Error(
            'This account is registered as a citizen and does not have administrator access. Please sign in through the Citizen Portal.'
          );
        }

        setAuthToken(data.session.access_token);
        setSession(data.session);
        setSupabaseUser(data.user);
        setProfile(synced);
        return synced;
      } finally {
        verifyingAdminRef.current = false;
      }
    },
    []
  );

  const signUpWithEmail = useCallback(
    async (params: {
      name: string;
      email: string;
      password: string;
      locality: string;
      preferred_language?: string;
    }): Promise<{ user: User | null; needsEmailConfirmation: boolean }> => {
      const client = requireSupabase();
      const cleanName = params.name.trim().slice(0, 120);
      const cleanLocality = params.locality.trim().slice(0, 80);
      const cleanLang = (params.preferred_language || 'en').trim().slice(0, 16);

      const { data, error } = await client.auth.signUp({
        email: params.email.trim().toLowerCase(),
        password: params.password,
        options: {
          emailRedirectTo: `${window.location.origin}/citizen/login`,
          data: {
            full_name: cleanName,
            name: cleanName,
            locality: cleanLocality,
            preferred_language: cleanLang,
          },
        },
      });
      if (error) {
        throw new Error(error.message || 'Unable to create citizen account.');
      }

      if (!data.session || !data.user) {
        return { user: null, needsEmailConfirmation: true };
      }

      setAuthToken(data.session.access_token);
      setSession(data.session);
      setSupabaseUser(data.user);
      const synced = await syncSupabaseProfile(data.user, {
        name: cleanName,
        locality: cleanLocality,
        preferred_language: cleanLang,
      });
      setProfile(synced);
      return { user: synced, needsEmailConfirmation: false };
    },
    []
  );

  const requestPasswordReset = useCallback(
    async (email: string, redirectPath: string = '/admin/login'): Promise<void> => {
      const client = requireSupabase();
      const { error } = await client.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
        redirectTo: `${window.location.origin}${redirectPath}`,
      });
      if (error) {
        throw new Error(error.message || 'Unable to send password reset email.');
      }
    },
    []
  );

  const updatePassword = useCallback(async (newPassword: string): Promise<void> => {
    const client = requireSupabase();
    if (newPassword.length < 8) {
      throw new Error('Password must be at least 8 characters long.');
    }
    const { error } = await client.auth.updateUser({ password: newPassword });
    if (error) {
      throw new Error(error.message || 'Unable to update password.');
    }
    setPasswordRecoveryActive(false);
    const { data } = await client.auth.getSession();
    await hydrateFromSession(data.session ?? null);
  }, [hydrateFromSession]);

  const signOutSupabase = useCallback(async (): Promise<void> => {
    const client = getSupabaseClient();
    if (client) {
      await client.auth.signOut();
    }
    setPasswordRecoveryActive(false);
    setAuthToken(null);
    setSession(null);
    setSupabaseUser(null);
    setProfile(null);
  }, []);

  const refreshProfile = useCallback(async (): Promise<User | null> => {
    if (!supabaseUser) return null;
    const synced = await syncSupabaseProfile(supabaseUser);
    setProfile(synced);
    return synced;
  }, [supabaseUser]);

  const value = useMemo<SupabaseContextValue>(
    () => ({
      supabaseUser,
      session,
      profile,
      isConfigured,
      projectRef,
      isSupabaseAdmin: Boolean(profile && profile.role === 'admin'),
      loading,
      passwordRecoveryActive,
      signInWithEmail,
      signUpWithEmail,
      requestPasswordReset,
      updatePassword,
      signOutSupabase,
      refreshProfile,
    }),
    [
      supabaseUser,
      session,
      profile,
      isConfigured,
      projectRef,
      loading,
      passwordRecoveryActive,
      signInWithEmail,
      signUpWithEmail,
      requestPasswordReset,
      updatePassword,
      signOutSupabase,
      refreshProfile,
    ]
  );

  return <SupabaseContext.Provider value={value}>{children}</SupabaseContext.Provider>;
}

export function useSupabase(): SupabaseContextValue {
  const ctx = useContext(SupabaseContext);
  if (!ctx) {
    throw new Error('useSupabase must be used inside <SupabaseProvider>.');
  }
  return ctx;
}
