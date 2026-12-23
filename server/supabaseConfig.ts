import { createClient } from '@supabase/supabase-js';

export const COMPLAINT_IMAGES_BUCKET = 'complaint-images';
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface ServerSupabaseEnv {
  url: string;
  publishableKey: string;
  serviceRoleKey: string;
  hasUrl: boolean;
  hasPublishableKey: boolean;
  hasAnonKeyFallback: boolean;
  hasServiceRoleKey: boolean;
  urlValid: boolean;
  projectRef: string | null;
}

function isValidSupabaseUrl(url: string): boolean {
  if (!url) return false;
  if (!/^https?:\/\/.+/i.test(url)) return false;
  const lower = url.toLowerCase();
  if (lower.includes('your-project') || lower.includes('placeholder') || lower.includes('example.com')) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isValidKey(key: string): boolean {
  if (!key) return false;
  const lower = key.toLowerCase();
  if (lower.includes('your_supabase') || lower.includes('placeholder') || key.length < 20) {
    return false;
  }
  return true;
}

function extractProjectRef(url: string): string | null {
  try {
    const host = new URL(url).hostname;
    if (!host) return null;
    return host.split('.')[0] || null;
  } catch {
    return null;
  }
}

/**
 * Reads Supabase configuration strictly from server-side process.env at runtime.
 * Never logs or exposes SUPABASE_SERVICE_ROLE_KEY to clients.
 */
export function getServerSupabaseEnv(): ServerSupabaseEnv {
  const rawUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const primaryPublishable = (process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim();
  const anonFallback = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  const chosenPublishable = primaryPublishable || anonFallback;
  const urlValid = isValidSupabaseUrl(rawUrl);

  return {
    url: rawUrl,
    publishableKey: isValidKey(chosenPublishable) ? chosenPublishable : '',
    serviceRoleKey: isValidKey(serviceRoleKey) ? serviceRoleKey : '',
    hasUrl: Boolean(rawUrl),
    hasPublishableKey: isValidKey(primaryPublishable),
    hasAnonKeyFallback: isValidKey(anonFallback),
    hasServiceRoleKey: isValidKey(serviceRoleKey),
    urlValid,
    projectRef: urlValid ? extractProjectRef(rawUrl) : null,
  };
}

/**
 * Safe public runtime configuration returned to the browser via GET /api/config/supabase.
 * Only exposes the public project URL and the RLS-protected publishable/anon key.
 */
export function getPublicSupabaseConfig(): {
  configured: boolean;
  url: string | null;
  publishableKey: string | null;
  projectRef: string | null;
  bucket: string;
  maxImageBytes: number;
} {
  const env = getServerSupabaseEnv();
  const configured = env.urlValid && Boolean(env.publishableKey);
  return {
    configured,
    url: configured ? env.url : null,
    publishableKey: configured ? env.publishableKey : null,
    projectRef: configured ? env.projectRef : null,
    bucket: COMPLAINT_IMAGES_BUCKET,
    maxImageBytes: MAX_IMAGE_BYTES,
  };
}

function sanitizeErrorMessage(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : raw instanceof Error ? raw.message : String(raw || 'Unknown error');
  // Strip any accidental JWT/key-like substrings
  return text
    .replace(/sb_[a-zA-Z0-9_-]{12,}/g, '[redacted-key]')
    .replace(/eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g, '[redacted-token]')
    .slice(0, 200);
}

export interface TableHealthResult {
  table: string;
  status: 'ok' | 'missing' | 'rls_restricted' | 'error';
  code?: string;
  message?: string;
}

export interface SupabaseHealthReport {
  configured: boolean;
  has_supabase_url: boolean;
  has_publishable_key: boolean;
  has_anon_key_fallback: boolean;
  has_service_role_key: boolean;
  url_valid: boolean;
  project_ref: string | null;
  auth: {
    reachable: boolean;
    error?: string;
  };
  database: {
    connected: boolean;
    tables: TableHealthResult[];
    missing_tables: string[];
  };
  storage: {
    bucket: string;
    status: 'exists' | 'missing' | 'restricted_or_private' | 'unknown';
    is_public?: boolean;
    message?: string;
  };
  integrity?: {
    incidents: number | null;
    complaints: number | null;
    sample_complaints: number | null;
    sample_incidents: number | null;
    incident_reporters: number | null;
    complaint_updates: number | null;
    sample_ground_truth: number | null;
    profiles: number | null;
    admin_profiles: number | null;
    nearby_view_ok: boolean;
  };
  checked_at: string;
}

const REQUIRED_TABLES = [
  'profiles',
  'incidents',
  'complaints',
  'complaint_updates',
  'incident_reporters',
  'sample_ground_truth',
] as const;

export async function testSupabaseConnection(): Promise<SupabaseHealthReport> {
  const env = getServerSupabaseEnv();
  const checkedAt = new Date().toISOString();

  const baseReport: SupabaseHealthReport = {
    configured: env.urlValid && Boolean(env.publishableKey),
    has_supabase_url: env.hasUrl,
    has_publishable_key: env.hasPublishableKey,
    has_anon_key_fallback: env.hasAnonKeyFallback,
    has_service_role_key: env.hasServiceRoleKey,
    url_valid: env.urlValid,
    project_ref: env.projectRef,
    auth: { reachable: false },
    database: {
      connected: false,
      tables: [],
      missing_tables: [],
    },
    storage: {
      bucket: COMPLAINT_IMAGES_BUCKET,
      status: 'unknown',
    },
    checked_at: checkedAt,
  };

  if (!env.urlValid || !env.publishableKey) {
    if (!env.hasUrl) {
      baseReport.auth.error = 'SUPABASE_URL is not set in server runtime environment.';
    } else if (!env.urlValid) {
      baseReport.auth.error = 'SUPABASE_URL is invalid or uses a placeholder value.';
    } else {
      baseReport.auth.error = 'SUPABASE_PUBLISHABLE_KEY is not set in server runtime environment.';
    }
    return baseReport;
  }

  // 1. Check Supabase Auth reachability (/auth/v1/settings)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const authRes = await fetch(`${env.url}/auth/v1/settings`, {
      method: 'GET',
      headers: {
        apikey: env.publishableKey,
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (authRes.ok) {
      baseReport.auth.reachable = true;
    } else {
      baseReport.auth.reachable = false;
      baseReport.auth.error = `Auth endpoint returned HTTP ${authRes.status}`;
    }
  } catch (err) {
    baseReport.auth.reachable = false;
    baseReport.auth.error = sanitizeErrorMessage(err);
  }

  // 2. Check PostgREST database tables using GET ?limit=0 (HEAD can mask 404 PGRST205 responses)
  let anyTableResponded = false;
  const tables: TableHealthResult[] = [];
  const missingTables: string[] = [];

  for (const table of REQUIRED_TABLES) {
    try {
      const tableRes = await fetch(`${env.url}/rest/v1/${encodeURIComponent(table)}?select=*&limit=0`, {
        method: 'GET',
        headers: {
          apikey: env.publishableKey,
          Authorization: `Bearer ${env.publishableKey}`,
        },
      });

      if (tableRes.ok) {
        anyTableResponded = true;
        tables.push({ table, status: 'ok' });
        continue;
      }

      anyTableResponded = true;
      const bodyText = await tableRes.text().catch(() => '');
      let code = '';
      let msg = `HTTP ${tableRes.status}`;
      try {
        const parsed = JSON.parse(bodyText) as { code?: string; message?: string; error?: string };
        code = parsed.code || '';
        msg = sanitizeErrorMessage(parsed.message || parsed.error || msg);
      } catch {
        msg = sanitizeErrorMessage(bodyText || msg);
      }

      if (
        tableRes.status === 404 ||
        code === 'PGRST205' ||
        code === '42P01' ||
        /could not find the table/i.test(msg) ||
        /does not exist/i.test(msg)
      ) {
        missingTables.push(table);
        tables.push({ table, status: 'missing', code: code || '404', message: msg });
      } else if (tableRes.status === 401 || tableRes.status === 403 || code === '42501' || /permission denied|row-level security/i.test(msg)) {
        tables.push({ table, status: 'rls_restricted', code: code || String(tableRes.status), message: msg });
      } else {
        tables.push({ table, status: 'error', code, message: msg });
      }
    } catch (err) {
      tables.push({ table, status: 'error', message: sanitizeErrorMessage(err) });
    }
  }

  baseReport.database.connected = anyTableResponded;
  baseReport.database.tables = tables;
  baseReport.database.missing_tables = missingTables;

  // 3. Check private Storage bucket `complaint-images`
  try {
    if (env.serviceRoleKey) {
      const adminClient = createClient(env.url, env.serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: buckets, error: bucketErr } = await adminClient.storage.listBuckets();
      if (bucketErr) {
        baseReport.storage = {
          bucket: COMPLAINT_IMAGES_BUCKET,
          status: 'unknown',
          message: sanitizeErrorMessage(bucketErr.message),
        };
      } else {
        const found = buckets?.find((b) => b.name === COMPLAINT_IMAGES_BUCKET);
        if (found) {
          baseReport.storage = {
            bucket: COMPLAINT_IMAGES_BUCKET,
            status: 'exists',
            is_public: Boolean(found.public),
            message: found.public ? 'Bucket exists (currently public).' : 'Private bucket exists and is ready.',
          };
        } else {
          baseReport.storage = {
            bucket: COMPLAINT_IMAGES_BUCKET,
            status: 'missing',
            message: `Bucket "${COMPLAINT_IMAGES_BUCKET}" was not found.`,
          };
        }
      }

      // Non-PII aggregate row counts to confirm sample data & relationships (zero names/emails/IDs exposed)
      const countOf = async (table: string, filterCol?: string, filterVal?: string): Promise<number | null> => {
        try {
          let q = adminClient.from(table).select('*', { head: true, count: 'exact' });
          if (filterCol && filterVal) q = q.eq(filterCol, filterVal);
          const { count, error } = await q;
          return error ? null : (count ?? 0);
        } catch {
          return null;
        }
      };

      let nearbyViewOk = false;
      try {
        const viewRes = await fetch(`${env.url}/rest/v1/nearby_incidents?select=id&limit=1`, {
          headers: { apikey: env.publishableKey, Authorization: `Bearer ${env.publishableKey}` },
        });
        nearbyViewOk = viewRes.ok;
      } catch {
        nearbyViewOk = false;
      }

      const [
        incidentsCount,
        complaintsCount,
        sampleComplaintsCount,
        sampleIncidentsCount,
        reportersCount,
        updatesCount,
        gtCount,
        profilesCount,
        adminProfilesCount,
      ] = await Promise.all([
        countOf('incidents'),
        countOf('complaints'),
        countOf('complaints', 'seed_batch_id', 'vizag-500-v1'),
        countOf('incidents', 'seed_batch_id', 'vizag-500-v1'),
        countOf('incident_reporters'),
        countOf('complaint_updates'),
        countOf('sample_ground_truth'),
        countOf('profiles'),
        countOf('profiles', 'role', 'admin'),
      ]);

      baseReport.integrity = {
        incidents: incidentsCount,
        complaints: complaintsCount,
        sample_complaints: sampleComplaintsCount,
        sample_incidents: sampleIncidentsCount,
        incident_reporters: reportersCount,
        complaint_updates: updatesCount,
        sample_ground_truth: gtCount,
        profiles: profilesCount,
        admin_profiles: adminProfilesCount,
        nearby_view_ok: nearbyViewOk,
      };
    } else {
      const storageRes = await fetch(`${env.url}/storage/v1/object/list/${encodeURIComponent(COMPLAINT_IMAGES_BUCKET)}`, {
        method: 'POST',
        headers: {
          apikey: env.publishableKey,
          Authorization: `Bearer ${env.publishableKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ prefix: '', limit: 1 }),
      });

      const bodyText = await storageRes.text().catch(() => '');
      let parsedMsg = '';
      try {
        const parsed = JSON.parse(bodyText) as { message?: string; error?: string };
        parsedMsg = parsed.message || parsed.error || '';
      } catch {
        parsedMsg = bodyText.slice(0, 160);
      }

      if (storageRes.ok) {
        // Note: Supabase Storage list() can return 200 [] under RLS for both private and missing buckets when using only a publishable key.
        baseReport.storage = {
          bucket: COMPLAINT_IMAGES_BUCKET,
          status: 'restricted_or_private',
          message:
            'Storage API reachable. Exact existence of a private bucket cannot be verified using only the publishable key (RLS hides unauthenticated bucket metadata).',
        };
      } else if (storageRes.status === 404 || /bucket not found/i.test(parsedMsg)) {
        baseReport.storage = {
          bucket: COMPLAINT_IMAGES_BUCKET,
          status: 'missing',
          message: `Bucket "${COMPLAINT_IMAGES_BUCKET}" was not found.`,
        };
      } else if (storageRes.status === 400 || storageRes.status === 401 || storageRes.status === 403) {
        baseReport.storage = {
          bucket: COMPLAINT_IMAGES_BUCKET,
          status: 'restricted_or_private',
          message: sanitizeErrorMessage(
            parsedMsg || 'Storage access requires an authenticated session (expected for a private RLS bucket).'
          ),
        };
      } else {
        baseReport.storage = {
          bucket: COMPLAINT_IMAGES_BUCKET,
          status: 'unknown',
          message: `Storage returned HTTP ${storageRes.status}`,
        };
      }
    }
  } catch (err) {
    baseReport.storage = {
      bucket: COMPLAINT_IMAGES_BUCKET,
      status: 'unknown',
      message: sanitizeErrorMessage(err),
    };
  }

  return baseReport;
}
