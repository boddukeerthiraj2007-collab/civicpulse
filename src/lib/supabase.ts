import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const COMPLAINT_IMAGES_BUCKET = 'complaint-images';
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const ALLOWED_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'] as const;
export const BOOTSTRAPPED_ADMIN_EMAIL = 'boddukeerthiraj2007@gmail.com';

const viteEnv: Record<string, string | undefined> =
  typeof import.meta !== 'undefined' && (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ? (import.meta as unknown as { env: Record<string, string | undefined> }).env
    : {};
const nodeEnv: Record<string, string | undefined> =
  typeof process !== 'undefined' && process.env ? process.env : {};

const initialUrl = (
  viteEnv.VITE_SUPABASE_URL ??
  nodeEnv.SUPABASE_URL ??
  nodeEnv.VITE_SUPABASE_URL ??
  ''
).trim().replace(/\/+$/, '');

const initialPublishableKey = (
  viteEnv.VITE_SUPABASE_PUBLISHABLE_KEY ??
  viteEnv.VITE_SUPABASE_ANON_KEY ??
  nodeEnv.SUPABASE_PUBLISHABLE_KEY ??
  nodeEnv.SUPABASE_ANON_KEY ??
  nodeEnv.VITE_SUPABASE_PUBLISHABLE_KEY ??
  nodeEnv.VITE_SUPABASE_ANON_KEY ??
  ''
).trim();

function looksConfigured(url: string, key: string): boolean {
  if (!url || !key) return false;
  if (!/^https?:\/\/.+/i.test(url)) return false;
  const lowerUrl = url.toLowerCase();
  const lowerKey = key.toLowerCase();
  if (lowerUrl.includes('your-project') || lowerUrl.includes('placeholder') || lowerUrl.includes('example.com')) {
    return false;
  }
  if (lowerKey.includes('your_supabase') || lowerKey.includes('placeholder') || key.length < 20) {
    return false;
  }
  return true;
}

function buildClient(url: string, key: string): SupabaseClient {
  return createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  });
}

let currentUrl = initialUrl;
let currentPublishableKey = initialPublishableKey;
let currentConfigured = looksConfigured(initialUrl, initialPublishableKey);
let currentClient: SupabaseClient | null = currentConfigured ? buildClient(initialUrl, initialPublishableKey) : null;
let serverInitPromise: Promise<{ configured: boolean; projectRef: string | null }> | null = null;

// Backwards-compatible exports (always prefer getters/hooks for runtime-hydrated config)
export let isSupabaseConfigured = currentConfigured;
export let SUPABASE_URL = currentUrl;
export let SUPABASE_ANON_KEY = currentPublishableKey;
export let supabase: SupabaseClient | null = currentClient;

export function getSupabaseUrl(): string {
  return currentUrl;
}

export function getSupabasePublishableKey(): string {
  return currentPublishableKey;
}

export function isSupabaseConfiguredRuntime(): boolean {
  return currentConfigured && Boolean(currentClient);
}

export function getSupabaseClient(): SupabaseClient | null {
  return currentClient;
}

export function getSupabaseProjectRef(): string | null {
  if (!currentConfigured || !currentUrl) return null;
  try {
    const host = new URL(currentUrl).hostname;
    return host.split('.')[0] || null;
  } catch {
    return null;
  }
}

interface RuntimeConfigResponse {
  configured?: boolean;
  url?: string | null;
  publishableKey?: string | null;
  projectRef?: string | null;
}

/**
 * Loads public Supabase runtime configuration from Express (`GET /api/config/supabase`),
 * which reads `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` from server-side `process.env`.
 */
export async function initSupabaseFromServer(): Promise<{ configured: boolean; projectRef: string | null }> {
  if (typeof window === 'undefined') {
    return { configured: currentConfigured, projectRef: getSupabaseProjectRef() };
  }

  if (currentConfigured && currentClient) {
    return { configured: true, projectRef: getSupabaseProjectRef() };
  }

  if (serverInitPromise) {
    return serverInitPromise;
  }

  serverInitPromise = (async () => {
    try {
      const res = await fetch('/api/config/supabase', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!res.ok) {
        return { configured: currentConfigured, projectRef: getSupabaseProjectRef() };
      }
      const data = (await res.json()) as RuntimeConfigResponse;
      const nextUrl = typeof data.url === 'string' ? data.url.trim().replace(/\/+$/, '') : '';
      const nextKey = typeof data.publishableKey === 'string' ? data.publishableKey.trim() : '';

      if (data.configured && looksConfigured(nextUrl, nextKey)) {
        const sameConfig =
          currentClient && currentUrl === nextUrl && currentPublishableKey === nextKey;
        if (!sameConfig) {
          currentUrl = nextUrl;
          currentPublishableKey = nextKey;
          currentConfigured = true;
          currentClient = buildClient(nextUrl, nextKey);

          // Sync live module bindings
          SUPABASE_URL = currentUrl;
          SUPABASE_ANON_KEY = currentPublishableKey;
          isSupabaseConfigured = true;
          supabase = currentClient;
        }
        return { configured: true, projectRef: getSupabaseProjectRef() };
      }
      return { configured: false, projectRef: null };
    } catch {
      return { configured: currentConfigured, projectRef: getSupabaseProjectRef() };
    }
  })().finally(() => {
    // Allow retry if it failed to configure so user can reload or re-check
    if (!currentConfigured) {
      serverInitPromise = null;
    }
  });

  return serverInitPromise;
}

export function requireSupabase(): SupabaseClient {
  if (!currentClient) {
    throw new Error(
      'Supabase is not configured. Add SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in Settings → Secrets, then reload the app.'
    );
  }
  return currentClient;
}
